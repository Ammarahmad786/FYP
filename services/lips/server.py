"""MuseTalk 1.5 on the Mac's GPU, for the ML service in Docker.

Only the neural part runs here; the ML service (`app/lipsync.py`) finds, crops and blends faces.
It holds no files and listens on this computer only. The models (~5 GB of memory in use) load with
the first request and are released after IDLE_S without work.

  POST /v1/audio  float32 mono 16 kHz samples            → float16 features, (50 per second, 5, 384)
  POST /v1/faces  .npz {crops: n×256×256×3 BGR uint8,
                        audio: n×50×384 float16}         → n×256×256×3 BGR uint8
"""

from __future__ import annotations

import io
import logging
import os
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

import mlx.core as mx
import numpy as np
from fastapi import Depends, FastAPI, HTTPException, Request, Response

from musetalk_mlx.pipeline_mlx import MuseTalkPipeline, preprocess_img
from musetalk_mlx.whisper.log_mel import N_SAMPLES, log_mel_spectrogram

log = logging.getLogger("uvicorn.error")
MODEL_DIR = Path(os.getenv("MUSETALK_DIR", Path(__file__).resolve().parents[2] / ".data/models/musetalk-1.5-mlx"))
IDLE_S = float(os.getenv("LIPS_IDLE_SECONDS", "120"))
BATCH = 8
MAX_BODY = 256 * 1024 * 1024

_lock = threading.Lock()
_pipe: MuseTalkPipeline | None = None
_used = 0.0


def installed() -> bool:
    return all((MODEL_DIR / f).is_file() for f in ("config.json", "unet.safetensors", "vae.safetensors", "whisper_encoder.safetensors"))


def _pipeline() -> MuseTalkPipeline:
    """Call with the lock held."""
    global _pipe
    if _pipe is None:
        t = time.time()
        _pipe = MuseTalkPipeline.from_pretrained_mlx(MODEL_DIR)
        log.info("loaded MuseTalk in %.1f s", time.time() - t)
    return _pipe


def _release_when_idle(stop: threading.Event) -> None:
    global _pipe
    while not stop.wait(min(10.0, IDLE_S)):
        with _lock:
            if _pipe is not None and time.time() - _used > IDLE_S:
                _pipe = None
                mx.clear_cache()
                log.info("released MuseTalk after %.0f s without work", IDLE_S)


@asynccontextmanager
async def _lifespan(_: FastAPI):
    stop = threading.Event()
    threading.Thread(target=_release_when_idle, args=(stop,), daemon=True).start()
    yield
    stop.set()


app = FastAPI(title="CreatorSync lips", lifespan=_lifespan)


async def _body(req: Request) -> bytes:
    data = bytearray()
    async for part in req.stream():
        data += part
        if len(data) > MAX_BODY:
            raise HTTPException(413, "Request too large")
    return bytes(data)


@app.get("/healthz")
def healthz() -> dict[str, object]:
    return {"ok": True, "installed": installed(), "loaded": _pipe is not None}


# Plain `def` handlers: FastAPI runs them in a thread, so /healthz still answers during a batch.
@app.post("/v1/audio")
def audio(data: bytes = Depends(_body)) -> Response:
    global _used
    if not data or len(data) % 4:
        raise HTTPException(422, "Expected float32 samples")
    wav = np.frombuffer(data, dtype="<f4")
    with _lock:
        pipe = _pipeline()
        parts = []
        for i in range(0, len(wav), N_SAMPLES):
            states = pipe.whisper_encoder(log_mel_spectrogram(mx.array(wav[i : i + N_SAMPLES])).astype(mx.float16))
            parts.append(np.array(states.astype(mx.float16))[0])
        _used = time.time()
    # Whisper pads the last 30 s with silence: cut back to the real length (50 per second).
    return Response(np.concatenate(parts)[: max(1, len(wav) // 320)].astype("<f2").tobytes(), media_type="application/octet-stream")


@app.post("/v1/faces")
def faces(data: bytes = Depends(_body)) -> Response:
    global _used
    try:
        with np.load(io.BytesIO(data), allow_pickle=False) as z:
            crops, sound = z["crops"], z["audio"]
    except Exception as e:  # noqa: BLE001 - whatever is wrong with it, the caller sent it
        raise HTTPException(422, "Expected an .npz with crops and audio") from e
    if crops.dtype != np.uint8 or crops.shape[1:] != (256, 256, 3) or sound.shape != (len(crops), 50, 384) or not len(crops):
        raise HTTPException(422, f"Wrong shapes: crops {crops.shape}, audio {sound.shape}")
    out = []
    with _lock:
        pipe = _pipeline()
        for i in range(0, len(crops), BATCH):
            batch = crops[i : i + BATCH]
            masked, whole = (mx.array(np.concatenate([preprocess_img(c, half_mask=half) for c in batch])).astype(mx.float16) for half in (True, False))
            latents = pipe.scaling_factor * mx.concatenate([pipe.vae.encode(masked).mean, pipe.vae.encode(whole).mean], axis=1)
            out.append(pipe.generate_faces(latents.astype(mx.float16), mx.array(sound[i : i + BATCH]).astype(mx.float16)))
        _used = time.time()
    return Response(np.ascontiguousarray(np.concatenate(out)).tobytes(), media_type="application/octet-stream")
