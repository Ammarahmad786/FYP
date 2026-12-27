"""Client for the MuseTalk service (services/lips), which runs on the Mac itself to use its GPU.

It redraws the lower half of a 256 px face crop to match a stretch of audio. Finding, cropping and
blending faces stays in `lipsync.py`. When the service isn't running, lip sync uses Wav2Lip.
"""

from __future__ import annotations

import io
import logging
import os

import numpy as np

log = logging.getLogger("ml.musetalk")

SIZE = 256
FEATURES_PER_S = 50
# Audio features per video frame: 80 ms before it to 120 ms after, as in MuseTalk's own inference…
WINDOW, BEFORE = 10, 4
# …then this much earlier, which matched real mouths best when a reel was redrawn to its own sound.
LEAD_S = 0.08


def url() -> str:
    return os.getenv("LIPS_SERVICE_URL", "").rstrip("/")


def available() -> bool:
    import httpx

    if not url():
        return False
    try:
        r = httpx.get(f"{url()}/healthz", timeout=1.0)
        return r.status_code == 200 and bool(r.json().get("installed"))
    except (httpx.HTTPError, ValueError):
        return False


def _post(path: str, body: bytes) -> bytes:
    import httpx

    r = httpx.post(f"{url()}{path}", content=body, timeout=httpx.Timeout(10.0, read=300.0, write=60.0))
    if r.status_code != 200:
        raise RuntimeError(f"MuseTalk service: HTTP {r.status_code}: {r.text[:200]}")
    return r.content


def features(wav: np.ndarray) -> np.ndarray:
    """(50 per second, 5, 384) audio features of mono 16 kHz samples."""
    return np.frombuffer(_post("/v1/audio", wav.astype("<f4").tobytes()), dtype="<f2").reshape(-1, 5, 384)


def window(feats: np.ndarray, t: float) -> np.ndarray:
    """The features that drive the mouth at `t` seconds; silence beyond either end."""
    start = round((t - LEAD_S) * FEATURES_PER_S) - BEFORE
    out = np.zeros((WINDOW, *feats.shape[1:]), feats.dtype)
    a, b = max(0, start), min(len(feats), start + WINDOW)
    if a < b:
        out[a - start : b - start] = feats[a:b]
    return out.reshape(-1, feats.shape[-1])


def redraw(crops: np.ndarray, audio: np.ndarray) -> np.ndarray:
    """n×256×256×3 BGR faces, with the mouths n×50×384 features ask for."""
    body = io.BytesIO()
    np.savez(body, crops=crops, audio=audio)
    return np.frombuffer(_post("/v1/faces", body.getvalue()), np.uint8).reshape(crops.shape)
