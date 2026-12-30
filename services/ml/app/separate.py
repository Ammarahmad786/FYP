"""Speech separation: splits a soundtrack into the voices and everything else (music, noise, effects).

Hybrid Demucs, through torchaudio. The model hears four instruments; "vocals" is the speech, and the
rest is whatever is left of the original once the speech is taken out, so the two always add back up
to exactly what was recorded.
"""

from __future__ import annotations

import os
import threading
from collections.abc import Callable
from typing import Any

import numpy as np

RATE = 44100
CHUNK_S = 10.0
OVERLAP_S = 1.0
_lock = threading.Lock()
_model: Any = None


def checkpoint_path() -> str:
    return os.getenv("HDEMUCS_CHECKPOINT", "/weights/hdemucs/hdemucs_high_trained.pt")


def available() -> bool:
    return os.path.exists(checkpoint_path())


def _load() -> Any:
    global _model
    with _lock:
        if _model is None:
            import torch
            from torchaudio.models import hdemucs_high

            model = hdemucs_high(sources=["drums", "bass", "other", "vocals"])
            model.load_state_dict(torch.load(checkpoint_path(), map_location="cpu", weights_only=True))
            _model = model.eval()
        return _model


def unload() -> None:
    global _model
    with _lock:
        _model = None


def split(mix: np.ndarray, progress: Callable[[float], None] = lambda _: None) -> tuple[np.ndarray, np.ndarray]:
    """2xN float audio at 44.1 kHz → (speech, everything else), both 2xN."""
    import torch

    model = _load()
    n = mix.shape[1]
    if not n:
        return mix, mix
    # The scale it was trained at: the whole track at mean 0, deviation 1.
    mono = mix.mean(0)
    mean, std = float(mono.mean()), float(mono.std())
    if std < 1e-6:
        return np.zeros_like(mix), mix
    x = (mix - mean) / std
    size, overlap = int(CHUNK_S * RATE), int(OVERLAP_S * RATE)
    speech, weight = np.zeros_like(x), np.zeros(n, np.float32)
    starts = list(range(0, max(1, n - overlap), size - overlap))
    for i, at in enumerate(starts):
        piece = x[:, at : at + size]
        length = piece.shape[1]
        padded = np.pad(piece, ((0, 0), (0, size - length)))
        with torch.inference_mode():
            vocals = model(torch.from_numpy(padded[None]).float())[0, 3].numpy()[:, :length]
        # Neighbouring pieces fade into each other.
        fade = np.ones(length, np.float32)
        ramp = np.linspace(0, 1, overlap + 2, dtype=np.float32)[1:-1]
        if at > 0:
            fade[: min(overlap, length)] = ramp[: min(overlap, length)]
        if at + length < n:
            fade[-overlap:] = ramp[::-1]
        speech[:, at : at + length] += vocals * fade
        weight[at : at + length] += fade
        progress((i + 1) / len(starts))
    speech = speech / np.maximum(weight, 1e-6) * std
    return speech.astype(np.float32), (mix - speech).astype(np.float32)


def run(audio: str, speech_url: str, music_url: str, progress: Callable[[float], None]) -> dict[str, Any]:
    import io

    import httpx
    import soundfile as sf

    mix, rate = sf.read(audio, dtype="float32", always_2d=True)
    if rate != RATE:
        raise ValueError(f"Expected {RATE} Hz audio, got {rate}")
    mix = np.repeat(mix, 2, axis=1) if mix.shape[1] == 1 else mix[:, :2]
    speech, music = split(mix.T, lambda p: progress(p * 0.95))
    for url, part in ((speech_url, speech), (music_url, music)):
        buf = io.BytesIO()
        sf.write(buf, part.T.clip(-1, 1), RATE, format="FLAC", subtype="PCM_16")
        httpx.put(url, content=buf.getvalue(), headers={"content-type": "audio/flac"}, timeout=httpx.Timeout(60.0, write=600.0)).raise_for_status()
    progress(1.0)
    rms = lambda a: float(np.sqrt((a**2).mean()))  # noqa: E731
    return {"duration_ms": round(mix.shape[0] * 1000 / RATE), "speech_rms": round(rms(speech), 5), "music_rms": round(rms(music), 5)}
