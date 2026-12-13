"""Translation (NLLB-200) and speech synthesis (Piper, or Meta MMS-TTS) for dubbing. All run on CPU.

Models load on first use and stay cached; `unload()` frees them (NLLB alone is ~2.5 GB of RAM).
Licences: NLLB-200 and MMS-TTS are CC-BY-NC 4.0 (non-commercial use only); the Piper engine is
GPL-3.0 and its voices carry their own (mostly permissive) licences.
"""

from __future__ import annotations

import base64
import gc
import io
import logging
import re
import threading
import wave
from functools import lru_cache

import numpy as np

log = logging.getLogger("ml.dub")

NLLB_MODEL = "facebook/nllb-200-distilled-600M"
PIPER_REPO = "rhasspy/piper-voices"

# The worker sends codes and voice models from the app's language table (packages/core/src/languages.ts);
# these patterns keep requests to real NLLB codes and to the two voice model families.
NLLB_CODE = re.compile(r"^[a-z]{3}_[A-Z][a-z]{3}$")
MMS_MODEL = re.compile(r"^facebook/mms-tts-[a-z0-9_-]+$")
PIPER_KEY = re.compile(r"^([a-z]{2,3})_([A-Z]{2})-([a-z0-9_]+)-(x_low|low|medium|high)$")

# A one-speaker voice reads every person's lines; a pitch shift per speaker keeps them apart.
VOICE_SEMITONES = [0.0, -3.0, 3.0, -5.0, 5.0, -1.5]

_lock = threading.Lock()


@lru_cache(maxsize=1)
def _nllb():
    from transformers import AutoModelForSeq2SeqLM, AutoTokenizer

    log.info("loading %s", NLLB_MODEL)
    return AutoTokenizer.from_pretrained(NLLB_MODEL), AutoModelForSeq2SeqLM.from_pretrained(NLLB_MODEL).eval()


@lru_cache(maxsize=2)
def _mms(checkpoint: str):
    from transformers import AutoTokenizer, VitsModel

    log.info("loading %s", checkpoint)
    return AutoTokenizer.from_pretrained(checkpoint), VitsModel.from_pretrained(checkpoint).eval()


@lru_cache(maxsize=2)
def _piper(key: str):
    from huggingface_hub import hf_hub_download
    from piper_tts import PiperVoice

    family, region, name, quality = PIPER_KEY.match(key).groups()  # type: ignore[union-attr]
    folder = f"{family}/{family}_{region}/{name}/{quality}"
    log.info("loading piper voice %s", key)
    onnx = hf_hub_download(PIPER_REPO, f"{folder}/{key}.onnx")
    hf_hub_download(PIPER_REPO, f"{folder}/{key}.onnx.json")
    return PiperVoice.load(onnx)


@lru_cache(maxsize=1)
def _uroman():
    import uroman

    return uroman.Uroman()


def translate(texts: list[str], source: str, target: str, batch_size: int = 8) -> list[str]:
    """Translates each text from NLLB language `source` to `target` (e.g. eng_Latn → urd_Arab)."""
    import torch

    for code in (source, target):
        if not NLLB_CODE.match(code):
            raise ValueError(f"Not an NLLB language code: {code}")
    if source == target:
        return list(texts)
    out: list[str] = []
    with _lock:
        tok, model = _nllb()
        bos = tok.convert_tokens_to_ids(target)
        if bos is None or bos == tok.unk_token_id:
            raise ValueError(f"NLLB does not know {target}")
        tok.src_lang = source
        for i in range(0, len(texts), batch_size):
            batch = [t.strip() or "." for t in texts[i : i + batch_size]]
            enc = tok(batch, return_tensors="pt", padding=True, truncation=True, max_length=400)
            with torch.inference_mode():
                gen = model.generate(**enc, forced_bos_token_id=bos, num_beams=2, max_new_tokens=int(enc["input_ids"].shape[1] * 1.8) + 16)
            out.extend(s.strip() for s in tok.batch_decode(gen, skip_special_tokens=True))
    return [o if t.strip() else "" for o, t in zip(out, texts)]


def speak(text: str, engine: str, model: str, voice: int = 0, speakers: int = 1) -> tuple[np.ndarray, int]:
    """Mono float32 speech for `text` and its sample rate. `voice` is the person (0, 1, 2…)."""
    if engine == "piper":
        if not PIPER_KEY.match(model):
            raise ValueError(f"Not a Piper voice: {model}")
        wav, rate = _speak_piper(text, model, voice, speakers)
    elif engine == "mms":
        if not MMS_MODEL.match(model):
            raise ValueError(f"Not an MMS voice: {model}")
        wav, rate = _speak_mms(text, model, voice)
    else:
        raise ValueError(f"Unknown voice engine: {engine}")
    if not wav.size:
        return wav, rate
    # Several people on a one-speaker voice: tell them apart by pitch.
    shift = VOICE_SEMITONES[voice % len(VOICE_SEMITONES)] if speakers <= 1 else 0.0
    if shift:
        import librosa

        wav = librosa.effects.pitch_shift(wav, sr=rate, n_steps=shift).astype(np.float32)
    return _trim_silence(wav, rate), rate


def _speaker_id(voice: int, speakers: int) -> int:
    # Spread people across the model's speakers rather than taking neighbours (often similar).
    return 0 if speakers <= 1 else (voice * 37) % speakers


def _speak_piper(text: str, key: str, voice: int, speakers: int) -> tuple[np.ndarray, int]:
    from piper_tts import SynthesisConfig

    with _lock:
        pv = _piper(key)
        rate = int(pv.config.sample_rate)
        if not text.strip():
            return np.zeros(0, dtype=np.float32), rate
        n = max(speakers, int(getattr(pv.config, "num_speakers", 1) or 1))
        cfg = SynthesisConfig(speaker_id=_speaker_id(voice, n) if n > 1 else None)
        chunks = [c.audio_float_array for c in pv.synthesize(text, syn_config=cfg)]
    return (np.concatenate(chunks).astype(np.float32) if chunks else np.zeros(0, dtype=np.float32)), rate


def _speak_mms(text: str, checkpoint: str, voice: int) -> tuple[np.ndarray, int]:
    import torch

    with _lock:
        tok, model = _mms(checkpoint)
        rate = int(model.config.sampling_rate)
        if not text.strip():
            return np.zeros(0, dtype=np.float32), rate
        if getattr(tok, "is_uroman", False):
            text = _uroman().romanize_string(text)
        enc = tok(text, return_tensors="pt")
        if enc["input_ids"].shape[1] == 0:
            return np.zeros(0, dtype=np.float32), rate
        torch.manual_seed(voice)  # VITS samples durations/noise; a fixed seed keeps a voice stable
        with torch.inference_mode():
            wav = model(**enc).waveform[0].numpy().astype(np.float32)
    return wav, rate


def _trim_silence(wav: np.ndarray, rate: int, floor: float = 0.01) -> np.ndarray:
    loud = np.flatnonzero(np.abs(wav) > floor)
    if not loud.size:
        return wav
    pad = rate // 50
    return wav[max(0, loud[0] - pad) : loud[-1] + pad]


def wav_b64(wav: np.ndarray, rate: int) -> str:
    pcm = (np.clip(wav, -1, 1) * 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())
    return base64.b64encode(buf.getvalue()).decode()


def unload() -> None:
    _nllb.cache_clear()
    _mms.cache_clear()
    _piper.cache_clear()
    gc.collect()
