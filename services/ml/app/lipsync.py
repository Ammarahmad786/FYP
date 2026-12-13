"""Lip sync with Wav2Lip: regenerate the talking face's mouth so it matches a new (dubbed) audio track.

The caller says who talks when (`targets`: time ranges with the speaker's face position). For each
video frame inside a range, the face nearest that position is detected, its lower half is predicted
by Wav2Lip from the matching 0.2 s of mel spectrogram, and the prediction is feathered back into
the frame. Frames outside every range are copied unchanged, so listeners keep their own faces.
The output is video only; the caller muxes the audio.
"""

from __future__ import annotations

import logging
import os
import tempfile
import threading
from collections.abc import Callable
from dataclasses import dataclass
from fractions import Fraction
from functools import lru_cache
from typing import Any

import cv2
import numpy as np

from .faces import _Detector

log = logging.getLogger("ml.lipsync")

IMG = 96
MEL_STEP = 16
BATCH = 32
DETECT_SIDE = 640
# Box smoothing between frames (0 = frozen, 1 = raw detections).
SMOOTH = 0.45

_lock = threading.Lock()


def checkpoint_path() -> str:
    return os.getenv("WAV2LIP_CHECKPOINT", "/weights/wav2lip_gan.pth")


def available() -> bool:
    return os.path.isfile(checkpoint_path())


@lru_cache(maxsize=1)
def _model():
    import torch

    from .wav2lip.wav2lip import Wav2Lip

    torch.set_num_threads(max(1, os.cpu_count() or 1))
    # weights_only: the checkpoint is a plain dict of tensors, so no pickled code can run.
    ckpt = torch.load(checkpoint_path(), map_location="cpu", weights_only=True)
    state = {k.removeprefix("module."): v for k, v in ckpt["state_dict"].items()}
    model = Wav2Lip()
    model.load_state_dict(state)
    log.info("loaded Wav2Lip from %s", checkpoint_path())
    return model.eval()


@dataclass
class Target:
    start_ms: int
    end_ms: int
    cx: float
    cy: float


def _target_at(targets: list[Target], t_ms: float, hint: int) -> tuple[Target | None, int]:
    """Active target at t (targets sorted by start), with a moving index for linear scans."""
    i = hint
    while i < len(targets) and targets[i].end_ms <= t_ms:
        i += 1
    if i < len(targets) and targets[i].start_ms <= t_ms:
        return targets[i], i
    return None, i


def _feather(h: int, w: int) -> np.ndarray:
    """Blend weights for the pasted face: the lower half (mouth, jaw), soft at every edge."""
    ys = np.linspace(0, 1, h, dtype=np.float32)[:, None]
    xs = np.linspace(0, 1, w, dtype=np.float32)[None, :]
    vertical = np.clip((ys - 0.45) / 0.15, 0, 1) * np.clip((1 - ys) / 0.06, 0, 1)
    horizontal = np.clip(xs / 0.12, 0, 1) * np.clip((1 - xs) / 0.12, 0, 1)
    return (vertical * horizontal)[..., None]


def run(video: str, audio: str, targets_in: list[dict[str, Any]], out_url: str, progress: Callable[[float], None]) -> dict[str, Any]:
    import av
    import httpx
    import torch
    from faster_whisper.audio import decode_audio

    from .wav2lip.mel import melspectrogram

    targets = sorted((Target(**t) for t in targets_in), key=lambda t: t.start_ms)
    mel = melspectrogram(decode_audio(audio, sampling_rate=16000))
    mel_frames = mel.shape[1]
    detector = _Detector()

    fd, out_path = tempfile.mkstemp(suffix=".mp4", prefix="cs-lips-")
    os.close(fd)
    synced = 0
    total = 0
    try:
        with _lock, av.open(video) as src, av.open(out_path, "w") as dst:
            model = _model()
            vin = src.streams.video[0]
            vin.thread_type = "AUTO"
            rate = vin.average_rate or Fraction(30)
            fps = float(rate)
            expected = vin.frames or int(float(vin.duration * vin.time_base) * fps if vin.duration else 0)
            vout = dst.add_stream("libx264", rate=rate)
            vout.width, vout.height = vin.codec_context.width, vin.codec_context.height
            vout.pix_fmt = "yuv420p"
            vout.options = {"crf": "17", "preset": "veryfast"}

            pending: list[tuple[np.ndarray, tuple[int, int, int, int] | None, int]] = []
            box_state: dict[int, np.ndarray] = {}
            hint = 0

            def flush() -> None:
                nonlocal synced
                jobs = [(i, p) for i, p in enumerate(pending) if p[1] is not None]
                if jobs:
                    faces, mels = [], []
                    for _, (frame, (x1, y1, x2, y2), idx) in jobs:
                        face = cv2.resize(frame[y1:y2, x1:x2], (IMG, IMG))
                        masked = face.copy()
                        masked[IMG // 2 :] = 0
                        faces.append(np.concatenate([masked, face], axis=2))
                        start = min(int(idx / fps * 80), max(0, mel_frames - MEL_STEP))
                        chunk = mel[:, start : start + MEL_STEP]
                        if chunk.shape[1] < MEL_STEP:
                            chunk = np.pad(chunk, ((0, 0), (0, MEL_STEP - chunk.shape[1])), mode="edge")
                        mels.append(chunk)
                    img = torch.from_numpy(np.stack(faces).transpose(0, 3, 1, 2).astype(np.float32) / 255.0)
                    aud = torch.from_numpy(np.stack(mels)[:, None])
                    with torch.inference_mode():
                        pred = (model(aud, img).numpy().transpose(0, 2, 3, 1) * 255.0).clip(0, 255)
                    for (_, (frame, (x1, y1, x2, y2), _)), p in zip(jobs, pred):
                        w, h = x2 - x1, y2 - y1
                        patch = cv2.resize(p.astype(np.uint8), (w, h)).astype(np.float32)
                        region = frame[y1:y2, x1:x2].astype(np.float32)
                        m = _feather(h, w)
                        frame[y1:y2, x1:x2] = (m * patch + (1 - m) * region).astype(np.uint8)
                    synced += len(jobs)
                for frame, _, _ in pending:
                    for packet in vout.encode(av.VideoFrame.from_ndarray(frame, format="bgr24")):
                        dst.mux(packet)
                pending.clear()

            for idx, vf in enumerate(src.decode(vin)):
                frame = vf.to_ndarray(format="bgr24")
                total += 1
                target, hint = _target_at(targets, idx * 1000 / fps, hint)
                box = None
                if target is not None:
                    box = _face_box(detector, frame, target, box_state, id(target))
                else:
                    box_state.clear()
                pending.append((frame, box, idx))
                if len(pending) >= BATCH:
                    flush()
                    if expected:
                        progress(0.95 * min(1.0, total / expected))
            flush()
            for packet in vout.encode():
                dst.mux(packet)

        size = os.path.getsize(out_path)
        with open(out_path, "rb") as f:
            r = httpx.put(out_url, content=f, headers={"content-type": "video/mp4", "content-length": str(size)}, timeout=httpx.Timeout(60.0, write=600.0))
        if r.status_code >= 300:
            raise RuntimeError(f"Upload failed with HTTP {r.status_code}: {r.text[:200]}")
        progress(1.0)
        return {"frames": total, "synced_frames": synced, "fps": fps, "bytes": size}
    finally:
        os.remove(out_path)


def _face_box(detector: _Detector, frame: np.ndarray, target: Target, state: dict[int, np.ndarray], key: int) -> tuple[int, int, int, int] | None:
    """Detected face nearest the target, padded to include the chin and smoothed over time."""
    h, w = frame.shape[:2]
    scale = min(1.0, DETECT_SIDE / max(w, h))
    small = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else frame
    faces = detector(small)
    if not faces:
        return _clamp(state.get(key), w, h)
    tx, ty = target.cx * w, target.cy * h
    x, y, bw, bh, _ = min(faces, key=lambda f: ((f[0] + f[2] / 2) / scale - tx) ** 2 + ((f[1] + f[3] / 2) / scale - ty) ** 2)
    x, y, bw, bh = x / scale, y / scale, bw / scale, bh / scale
    # A different face than the one asked for (the speaker is off screen): leave the frame alone.
    if abs(x + bw / 2 - tx) > 0.25 * w:
        return None
    raw = np.array([x, y, x + bw, y + bh * 1.1], dtype=np.float32)
    prev = state.get(key)
    box = raw if prev is None else prev + SMOOTH * (raw - prev)
    state.clear()
    state[key] = box
    return _clamp(box, w, h)


def _clamp(box: np.ndarray | None, w: int, h: int) -> tuple[int, int, int, int] | None:
    if box is None:
        return None
    x1, y1, x2, y2 = (int(round(v)) for v in box)
    x1, y1, x2, y2 = max(0, x1), max(0, y1), min(w, x2), min(h, y2)
    return (x1, y1, x2, y2) if x2 - x1 >= 24 and y2 - y1 >= 24 else None
