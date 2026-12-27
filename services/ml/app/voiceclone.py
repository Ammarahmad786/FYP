"""Makes dubbed speech sound like the original speaker (OpenVoice V2 tone-colour conversion, MIT).

The stock TTS voice (Piper or MMS) says the translated words; the converter then swaps its timbre for
the speaker's, taken from their own speech in the source video. It works on sound, not text, so it
does the same for every language. Weights: /weights/openvoice_v2/{config.json,checkpoint.pth}.
"""

from __future__ import annotations

import json
import logging
import os
import threading
from functools import lru_cache
from typing import Iterable

import numpy as np

log = logging.getLogger("ml.voiceclone")

WEIGHTS_DIR = os.getenv("OPENVOICE_DIR", "/weights/openvoice_v2")
RATE = 22050
# How much of each speaker's speech to learn their voice from, and the piece size it's cut into.
REFERENCE_SECONDS = 60.0
PIECE_SECONDS = 8.0
MIN_REFERENCE_SECONDS = 1.5
# Randomness of the conversion. Higher garbles words (0.3 made "Assalam-o-Alaikum" unintelligible about
# half the time) without sounding any more like the speaker.
TAU = 0.1

_lock = threading.Lock()


def available() -> bool:
    return os.path.isfile(os.path.join(WEIGHTS_DIR, "checkpoint.pth")) and os.path.isfile(os.path.join(WEIGHTS_DIR, "config.json"))


@lru_cache(maxsize=1)
def _model():
    import torch

    from .openvoice.models import SynthesizerTrn

    with open(os.path.join(WEIGHTS_DIR, "config.json")) as f:
        hps = json.load(f)
    data = hps["data"]
    model = SynthesizerTrn(0, data["filter_length"] // 2 + 1, n_speakers=data["n_speakers"], **hps["model"])
    ckpt = torch.load(os.path.join(WEIGHTS_DIR, "checkpoint.pth"), map_location="cpu", weights_only=True)
    missing, unexpected = model.load_state_dict(ckpt["model"], strict=False)
    log.info("loaded openvoice converter (missing %d, unexpected %d keys)", len(missing), len(unexpected))
    return model.eval(), data


def _spec(wav: np.ndarray):
    import torch

    from .openvoice.mel_processing import spectrogram_torch

    _, data = _model()
    y = torch.from_numpy(np.clip(wav, -1, 1).astype(np.float32))[None]
    return spectrogram_torch(y, data["filter_length"], data["sampling_rate"], data["hop_length"], data["win_length"], center=False)


def _resample(wav: np.ndarray, rate: int) -> np.ndarray:
    if rate == RATE:
        return wav.astype(np.float32)
    import librosa

    return librosa.resample(wav.astype(np.float32), orig_sr=rate, target_sr=RATE).astype(np.float32)


def embedding(wav: np.ndarray, rate: int):
    """The voice ("tone colour") of 22.05 kHz-resampled `wav`, averaged over pieces of a few seconds."""
    import torch

    wav = _resample(wav, rate)
    piece = int(PIECE_SECONDS * RATE)
    pieces = [wav[i : i + piece] for i in range(0, len(wav), piece)]
    pieces = [p for p in pieces if len(p) >= RATE // 2] or [wav]
    with _lock, torch.inference_mode():
        model, _ = _model()
        gs = [model.ref_enc(_spec(p).transpose(1, 2)).unsqueeze(-1) for p in pieces]
    return torch.stack(gs).mean(0)


def speaker_reference(audio: np.ndarray, rate: int, ranges: Iterable[tuple[int, int]]) -> np.ndarray | None:
    """Up to REFERENCE_SECONDS of one speaker's speech (ranges in ms), or None if there's too little."""
    parts: list[np.ndarray] = []
    total = 0
    limit = int(REFERENCE_SECONDS * rate)
    for start_ms, end_ms in ranges:
        a, b = int(start_ms * rate / 1000), int(end_ms * rate / 1000)
        clip = audio[max(0, a) : min(len(audio), b)]
        if not len(clip):
            continue
        parts.append(clip[: limit - total])
        total += len(parts[-1])
        if total >= limit:
            break
    if total < MIN_REFERENCE_SECONDS * rate:
        return None
    return np.concatenate(parts)


def convert(wav: np.ndarray, rate: int, target, source) -> tuple[np.ndarray, int]:
    """`wav` re-voiced as the speaker whose embedding is `target`; returns 22.05 kHz audio.

    `source` is the embedding of the voice `wav` is in, learnt from several lines: one short line
    ("Hello friends.") says too little about its own voice, and its words come out garbled.
    """
    import torch

    if len(wav) < RATE // 10:
        return wav, rate
    wav = _resample(wav, rate)
    peak = float(np.abs(wav).max()) or 1.0
    with _lock, torch.inference_mode():
        model, _ = _model()
        spec = _spec(wav)
        out = model.voice_conversion(spec, torch.LongTensor([spec.size(-1)]), sid_src=source, sid_tgt=target, tau=TAU)[0][0, 0].numpy()
    # Keep the TTS loudness: the converter's output level drifts with the reference.
    out = out / (float(np.abs(out).max()) or 1.0) * peak
    return out.astype(np.float32), RATE


def unload() -> None:
    _model.cache_clear()
