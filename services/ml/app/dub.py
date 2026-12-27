"""Translation (NLLB-200) and speech synthesis (Piper, or Meta MMS-TTS) for dubbing. All run on CPU.

Models load on first use and stay cached; `unload()` frees them (NLLB is 1.5–2.5 GB of RAM).
Licences: NLLB-200 and MMS-TTS are CC-BY-NC 4.0 (non-commercial use only); the Piper engine is
GPL-3.0 and its voices carry their own (mostly permissive) licences.
"""

from __future__ import annotations

import base64
import gc
import io
import logging
import os
import re
import threading
import wave
from functools import lru_cache

import numpy as np

log = logging.getLogger("ml.dub")

NLLB_MODEL = "facebook/nllb-200-distilled-600M"
# NLLB-1.3B converted to CTranslate2 int8 (~1.4 GB): more accurate and faster on CPU than 600M in PyTorch.
NLLB_CT2_DIR = os.getenv("NLLB_CT2_DIR", "/weights/nllb-200-1.3B-ct2-int8")
PIPER_REPO = "rhasspy/piper-voices"

# The worker sends codes and voice models from the app's language table (packages/core/src/languages.ts);
# these patterns keep requests to real NLLB codes and to the two voice model families.
NLLB_CODE = re.compile(r"^[a-z]{3}_[A-Z][a-z]{3}$")
MMS_MODEL = re.compile(r"^facebook/mms-tts-[a-z0-9_-]+$")
ESPEAK_VOICE = re.compile(r"^[a-z]{2,3}(-[a-z0-9]+)?$")
PIPER_KEY = re.compile(r"^([a-z]{2,3})_([A-Z]{2})-([a-z0-9_]+)-(x_low|low|medium|high)$")

# A one-speaker voice reads every person's lines; a pitch shift per speaker keeps them apart.
VOICE_SEMITONES = [0.0, -3.0, 3.0, -5.0, 5.0, -1.5]

# Piper's randomness in sound and in rhythm. At its defaults (0.667, 0.8) some takes blur short or
# foreign words, which voice cloning then turns into different words; steadier takes stay clear.
PIPER_NOISE = 0.333

_lock = threading.Lock()


@lru_cache(maxsize=1)
def _nllb():
    """(tokenizer, ctranslate2.Translator) for the int8 NLLB-1.3B when present, else (tokenizer, HF model) for 600M."""
    from transformers import AutoTokenizer

    if os.path.isfile(os.path.join(NLLB_CT2_DIR, "model.bin")):
        import ctranslate2

        log.info("loading %s", NLLB_CT2_DIR)
        threads = max(1, (os.cpu_count() or 2))
        return AutoTokenizer.from_pretrained(NLLB_CT2_DIR), ctranslate2.Translator(NLLB_CT2_DIR, device="cpu", compute_type="int8", intra_threads=threads)
    from transformers import AutoModelForSeq2SeqLM

    log.info("loading %s (no %s)", NLLB_MODEL, NLLB_CT2_DIR)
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
    # Chinese voices fetch a pronunciation model on first use; keep it with the other models, not in /app.
    return PiperVoice.load(onnx, download_dir=os.path.join(os.getenv("HF_HOME", "/models"), "piper"))


@lru_cache(maxsize=1)
def _uroman():
    import uroman

    return uroman.Uroman()


# NLLB was trained on single sentences: given a long run-on line it tends to translate the first
# clause and drop the rest. Lines are cut into sentences, and long sentences into clauses, first.
SENTENCE_END = re.compile(r"(?<=[.!?…。！？؟।])\s+")
CLAUSE_BREAK = re.compile(r"(?<=[,;:،，、])\s+")
MAX_PIECE_WORDS = 14


def split_for_translation(text: str) -> list[str]:
    pieces: list[str] = []
    for sentence in SENTENCE_END.split(text.strip()):
        if len(sentence.split()) <= MAX_PIECE_WORDS:
            pieces.append(sentence)
            continue
        current = ""
        for clause in CLAUSE_BREAK.split(sentence):
            joined = f"{current} {clause}".strip()
            if current and len(joined.split()) > MAX_PIECE_WORDS:
                pieces.append(current)
                current = clause
            else:
                current = joined
        if current:
            pieces.append(current)
    return [p for p in (p.strip() for p in pieces) if p]


def translate(texts: list[str], source: str, target: str, batch_size: int = 16) -> list[str]:
    """Translates each text from NLLB language `source` to `target` (e.g. eng_Latn → urd_Arab)."""
    for code in (source, target):
        if not NLLB_CODE.match(code):
            raise ValueError(f"Not an NLLB language code: {code}")
    if source == target:
        return list(texts)
    pieces: list[str] = []
    owner: list[int] = []
    for i, t in enumerate(texts):
        for p in split_for_translation(t):
            pieces.append(p)
            owner.append(i)
    with _lock:
        tok, model = _nllb()
        bos = tok.convert_tokens_to_ids(target)
        if bos is None or bos == tok.unk_token_id:
            raise ValueError(f"NLLB does not know {target}")
        # Speakers mix in English ("Hinglish"): Whisper writes those parts in Latin letters, and NLLB
        # told they are Hindi copies them through untranslated. Such pieces are translated as English.
        sources = [_piece_source(p, source) for p in pieces]
        done = ["" for _ in pieces]
        for src in sorted(set(sources)):
            idx = [k for k, s in enumerate(sources) if s == src]
            if src == target:
                for k in idx:
                    done[k] = pieces[k]
                continue
            tok.src_lang = src
            group = [pieces[k] for k in idx]
            res = _translate_ct2(tok, model, group, target, batch_size) if not hasattr(model, "generate") else _translate_hf(tok, model, group, bos, batch_size)
            for k, r in zip(idx, res):
                done[k] = r
    joiner = "" if target in UNSPACED_NLLB else " "
    out = ["" for _ in texts]
    for i, d in zip(owner, done):
        out[i] = f"{out[i]}{joiner}{d}".strip() if out[i] else d
    return out


LATIN_LETTER = re.compile(r"[A-Za-z]")
ANY_LETTER = re.compile(r"[^\W\d_]")


def _piece_source(piece: str, source: str) -> str:
    """eng_Latn for a mostly Latin-letter piece of a non-Latin-script source, else the source."""
    if source.endswith("_Latn"):
        return source
    letters = len(ANY_LETTER.findall(piece))
    return "eng_Latn" if letters >= 4 and len(LATIN_LETTER.findall(piece)) / letters > 0.6 else source


# NLLB-1.3B sometimes writes an ASCII quote where a digit belongs in CJK output ("ヶ月 for 1ヶ月).
# These scripts quote with 「」/“”, so the ASCII quote is never wanted there.
SUPPRESS = {code: [['"'], ['▁"']] for code in ("jpn_Jpan", "zho_Hans", "zho_Hant", "yue_Hant", "kor_Hang")}

# Scripts written without spaces between sentences.
UNSPACED_NLLB = {"jpn_Jpan", "zho_Hans", "zho_Hant", "yue_Hant"}


# NLLB can stop half-way ("after a week I got the visa," and nothing about the waiting). A piece of
# 8+ words whose translation has under this share of its source tokens is retried as two halves.
MIN_COVERAGE = 0.5
MIN_SPLIT_WORDS = 8


def _translate_ct2(tok, translator, pieces: list[str], target: str, batch_size: int, retry: bool = True) -> list[str]:
    done, lengths = _ct2_batches(tok, translator, pieces, target, batch_size)
    if retry:
        for i, piece in enumerate(pieces):
            words = piece.split()
            src_len, out_len = lengths[i]
            # Also cut off: the source ends a sentence but the translation stops on a comma.
            stopped_mid = piece.rstrip()[-1:] in ".!?…" and done[i].rstrip()[-1:] in ",，、;:،"
            if len(words) >= MIN_SPLIT_WORDS and (out_len < MIN_COVERAGE * src_len or stopped_mid):
                mid = len(words) // 2
                halves = _translate_ct2(tok, translator, [" ".join(words[:mid]), " ".join(words[mid:])], target, batch_size, retry=False)
                joined = ("" if target in UNSPACED_NLLB else " ").join(h for h in halves if h)
                if len(joined) > len(done[i]):
                    done[i] = joined
    return done


def _ct2_batches(tok, translator, pieces: list[str], target: str, batch_size: int) -> tuple[list[str], list[tuple[int, int]]]:
    done: list[str] = []
    lengths: list[tuple[int, int]] = []
    for i in range(0, len(pieces), batch_size):
        batch = pieces[i : i + batch_size]
        tokens = [tok.convert_ids_to_tokens(tok.encode(p, truncation=True, max_length=400)) for p in batch]
        results = translator.translate_batch(
            tokens,
            target_prefix=[[target]] * len(batch),
            beam_size=4,
            # Stops "a month, a month, a month…" loops; a per-token penalty would also block real
            # repeats such as the digit in "1 month… 1 week".
            no_repeat_ngram_size=4,
            suppress_sequences=SUPPRESS.get(target),
            max_decoding_length=int(max(len(t) for t in tokens) * 2) + 16,
        )
        for src, r in zip(tokens, results):
            hyp = r.hypotheses[0][1:] if r.hypotheses[0][:1] == [target] else r.hypotheses[0]
            done.append(tok.decode(tok.convert_tokens_to_ids(hyp), skip_special_tokens=True).strip())
            lengths.append((len(src) - 2, len(hyp)))  # source minus language tag and </s>
    return done, lengths


def _translate_hf(tok, model, pieces: list[str], bos: int, batch_size: int) -> list[str]:
    import torch

    done: list[str] = []
    for i in range(0, len(pieces), batch_size):
        enc = tok(pieces[i : i + batch_size], return_tensors="pt", padding=True, truncation=True, max_length=400)
        with torch.inference_mode():
            gen = model.generate(**enc, forced_bos_token_id=bos, num_beams=4, no_repeat_ngram_size=4, max_new_tokens=int(enc["input_ids"].shape[1] * 1.8) + 16)
        done.extend(x.strip() for x in tok.batch_decode(gen, skip_special_tokens=True))
    return done


def speak(text: str, engine: str, model: str, voice: int = 0, speakers: int = 1, espeak: str | None = None, romanize: bool = False) -> tuple[np.ndarray, int]:
    """Mono float32 speech for `text` and its sample rate. `voice` is the person (0, 1, 2…).

    `espeak` (Piper only) pronounces the text with another language's espeak-ng rules: how languages
    without a voice of their own are read by a related language's voice. `romanize` first writes the
    text in Latin letters (for scripts espeak-ng can't read in that language).
    """
    if romanize:
        text = _uroman().romanize_string(text)
    if engine == "piper":
        if not PIPER_KEY.match(model):
            raise ValueError(f"Not a Piper voice: {model}")
        if espeak is not None and not ESPEAK_VOICE.match(espeak):
            raise ValueError(f"Not an espeak-ng voice: {espeak}")
        wav, rate = _speak_piper(text, model, voice, speakers, espeak)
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


def _speak_piper(text: str, key: str, voice: int, speakers: int, espeak: str | None = None) -> tuple[np.ndarray, int]:
    from piper_tts import SynthesisConfig

    with _lock:
        pv = _piper(key)
        rate = int(pv.config.sample_rate)
        if not text.strip():
            return np.zeros(0, dtype=np.float32), rate
        n = max(speakers, int(getattr(pv.config, "num_speakers", 1) or 1))
        cfg = SynthesisConfig(speaker_id=_speaker_id(voice, n) if n > 1 else None, noise_scale=PIPER_NOISE, noise_w_scale=PIPER_NOISE)
        own = pv.config.espeak_voice
        try:
            if espeak:
                pv.config.espeak_voice = espeak
            chunks = [c.audio_float_array for c in pv.synthesize(text, syn_config=cfg)]
        finally:
            pv.config.espeak_voice = own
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
