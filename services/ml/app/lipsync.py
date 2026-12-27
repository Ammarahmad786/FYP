"""Lip sync: regenerate the talking face's mouth so it matches a new (dubbed) audio track.

Two models can draw the mouth: MuseTalk (256 px, needs the GPU service in services/lips) when that
service is running, else Wav2Lip (96 px, runs here on the CPU).

The caller says who talks when (`targets`: time ranges with the speaker's face position). For each
video frame inside a range, the face nearest that position is located, its lower half is predicted
by the model from the matching 0.2 s of sound, and the predicted lips and chin are blended
back into the frame. Frames outside every range are copied unchanged, so listeners keep their own
faces. The video is read twice: first to track the face (so its path can be smoothed without
lagging behind the head), then to repaint it.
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

from . import musetalk
from .faces import _Detector

log = logging.getLogger("ml.lipsync")

IMG = 96
MEL_STEP = 16
BATCH = 32
DETECT_SIDE = 640
# Smoothing of the face's path, in seconds (standard deviation, both directions in time).
SMOOTH_S = 0.066
# The crop Wav2Lip sees: the detected face plus these shares of its height. Much more chin than
# this and it paints the mouth on the chin.
PAD_TOP, PAD_BOTTOM = 0.06, 0.08
# MuseTalk's crop starts a little below the top of the face, which puts the nose at its centre as in its
# training. Any lower and it copies the original mouth instead of following the sound.
MUSETALK_PADS = (-0.05, 0.08)
# Faces missing for up to this long (blur, a hand) are filled in between their neighbours.
MAX_GAP_S = 0.4
# The repainted mouth fades in and out over this long where a target starts and ends.
FADE_S = 0.1
# Mel frames (80 per second) to start each frame's audio window before the frame. Starting it at the
# frame itself, as Wav2Lip's inference script does, moves the lips ~90 ms ahead of the voice.
MEL_LEAD = 5

_lock = threading.Lock()


def checkpoint_path() -> str:
    return os.getenv("WAV2LIP_CHECKPOINT", "/weights/wav2lip_gan.pth")


def engine() -> str | None:
    """The model a job would use now, best first."""
    if musetalk.available():
        return "musetalk"
    return "wav2lip" if os.path.isfile(checkpoint_path()) else None


def available() -> bool:
    return engine() is not None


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


def _mouth_mask(h: int, w: int, cx: float, cy: float, mouth_w: float) -> np.ndarray:
    """Blend weights for the pasted face: lips and chin, soft at the edge. It reaches less far up than
    down, so a moustache and the cheeks keep the original's detail."""
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    dy = ys - cy
    reach = np.where(dy < 0, 0.45 * mouth_w, 1.15 * mouth_w)
    d = np.sqrt(((xs - cx) / (1.25 * mouth_w)) ** 2 + (dy / reach) ** 2)
    edge = np.minimum(np.minimum(xs, w - 1 - xs) / (0.06 * w), np.minimum(ys, h - 1 - ys) / (0.05 * h))
    return (np.clip((1 - d) / 0.35, 0, 1) * np.clip(edge, 0, 1))[..., None]


def _lips_mask(h: int, w: int, cx: float, cy: float, mouth_w: float) -> np.ndarray:
    """Blend weights for MuseTalk's face. It thins moustaches, so above the lips the patch narrows to
    the lips themselves and the real moustache stays."""
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    dy = ys - cy
    side = (0.62 + 0.63 * np.clip(dy / (0.35 * mouth_w) + 0.5, 0, 1)) * mouth_w
    reach = np.where(dy < 0, 0.28 * mouth_w, 1.15 * mouth_w)
    d = np.sqrt(((xs - cx) / side) ** 2 + (dy / reach) ** 2)
    edge = np.minimum(np.minimum(xs, w - 1 - xs) / (0.06 * w), np.minimum(ys, h - 1 - ys) / (0.05 * h))
    return (np.clip((1 - d) / 0.35, 0, 1) * np.clip(edge, 0, 1))[..., None]


def _match_color(patch: np.ndarray, original: np.ndarray) -> np.ndarray:
    """The predicted face (BGR, 0-255) with its colours held to those of the real lower face. Wav2Lip's
    GAN tints lips and open mouths violet; its brightness (the mouth's shape) is kept, except that
    shadows are softened towards the face's own darkest tones instead of reaching pure black."""
    pred = cv2.cvtColor((patch / 255).astype(np.float32), cv2.COLOR_BGR2Lab)
    real = cv2.cvtColor((original / 255).astype(np.float32), cv2.COLOR_BGR2Lab)
    h, w = real.shape[:2]
    lower = real[int(h * 0.6) : int(h * 0.95), int(w * 0.25) : int(w * 0.75)].reshape(-1, 3)
    low, high = np.percentile(lower, 5, axis=0), np.percentile(lower, 98, axis=0)
    # Capped: a shaven face with its mouth closed has no dark tones to go by.
    darkest = min(20.0, float(np.percentile(lower[:, 0], 1)))
    light = pred[..., 0]
    pred[..., 0] = np.where(light < darkest, darkest - 0.35 * (darkest - light), light)
    for c in (1, 2):
        pred[..., c] = np.clip(pred[..., c], low[c], high[c])
    return (cv2.cvtColor(pred, cv2.COLOR_Lab2BGR) * 255).clip(0, 255)


def _upscale(patch: np.ndarray, w: int, h: int) -> np.ndarray:
    """Wav2Lip's 96 px face, enlarged to the face's real size. A big face (a close-up reel) would
    otherwise get a visibly soft mouth, so the enlargement is sharpened in proportion to its scale."""
    scale = max(w, h) / IMG
    out = cv2.resize(patch, (w, h), interpolation=cv2.INTER_LANCZOS4 if scale > 1 else cv2.INTER_AREA).astype(np.float32)
    if scale > 1.5:
        amount = min(0.8, 0.25 * scale)
        blur = cv2.GaussianBlur(out, (0, 0), sigmaX=0.5 * scale)
        out = np.clip(out * (1 + amount) - blur * amount, 0, 255)
    return out


class _Wav2Lip:
    name = "wav2lip"
    pads = (PAD_TOP, PAD_BOTTOM)
    mask = staticmethod(_mouth_mask)

    def __init__(self, wav: np.ndarray) -> None:
        from .wav2lip.mel import melspectrogram

        self.mel = melspectrogram(wav)
        self.model = _model()

    def _sound(self, t: float) -> np.ndarray:
        frames = self.mel.shape[1]
        start = max(0, min(int(t * 80) - MEL_LEAD, frames - MEL_STEP))
        chunk = self.mel[:, start : start + MEL_STEP]
        if chunk.shape[1] < MEL_STEP:
            chunk = np.pad(chunk, ((0, 0), (0, MEL_STEP - chunk.shape[1])), mode="edge")
        return chunk

    def draw(self, regions: list[np.ndarray], times: list[float]) -> list[np.ndarray]:
        import torch

        faces = []
        for region in regions:
            face = cv2.resize(region, (IMG, IMG), interpolation=cv2.INTER_AREA)
            masked = face.copy()
            masked[IMG // 2 :] = 0
            faces.append(np.concatenate([masked, face], axis=2))
        img = torch.from_numpy(np.stack(faces).transpose(0, 3, 1, 2).astype(np.float32) / 255.0)
        aud = torch.from_numpy(np.stack([self._sound(t) for t in times])[:, None])
        with torch.inference_mode():
            pred = (self.model(aud, img).numpy().transpose(0, 2, 3, 1) * 255.0).clip(0, 255)
        return [_match_color(_upscale(p.astype(np.uint8), r.shape[1], r.shape[0]), r.astype(np.float32)) for p, r in zip(pred, regions)]


class _MuseTalk:
    name = "musetalk"
    pads = MUSETALK_PADS
    mask = staticmethod(_lips_mask)

    def __init__(self, wav: np.ndarray) -> None:
        self.feats = musetalk.features(wav)

    def draw(self, regions: list[np.ndarray], times: list[float]) -> list[np.ndarray]:
        side = musetalk.SIZE
        crops = np.stack([cv2.resize(r, (side, side), interpolation=cv2.INTER_AREA if min(r.shape[:2]) > side else cv2.INTER_LANCZOS4) for r in regions])
        out = []
        for p, r in zip(musetalk.redraw(crops, np.stack([musetalk.window(self.feats, t) for t in times])), regions):
            h, w = r.shape[:2]
            face = cv2.resize(p, (w, h), interpolation=cv2.INTER_LANCZOS4).astype(np.float32)
            # Its faces are softer than a phone camera's.
            out.append(np.clip(2 * face - cv2.GaussianBlur(face, (0, 0), 0.009 * w), 0, 255))
        return out


def run(video: str, audio: str, targets_in: list[dict[str, Any]], out_url: str, progress: Callable[[float], None]) -> dict[str, Any]:
    import av
    import httpx
    from faster_whisper.audio import decode_audio

    targets = sorted((Target(**t) for t in targets_in), key=lambda t: t.start_ms)
    wav = decode_audio(audio, sampling_rate=16000)
    painter = _MuseTalk if engine() == "musetalk" else _Wav2Lip

    fd, out_path = tempfile.mkstemp(suffix=".mp4", prefix="cs-lips-")
    os.close(fd)
    synced = 0
    total = 0
    try:
        faces_at = _track(video, targets, lambda p: progress(0.3 * p), painter.pads)
        with _lock, av.open(video) as src, av.open(out_path, "w") as dst:
            model = painter(wav)
            vin = src.streams.video[0]
            vin.thread_type = "AUTO"
            rate = vin.average_rate or Fraction(30)
            fps = float(rate)
            expected = vin.frames or int(float(vin.duration * vin.time_base) * fps if vin.duration else 0)
            vout = dst.add_stream("libx264", rate=rate)
            vout.width, vout.height = vin.codec_context.width, vin.codec_context.height
            vout.pix_fmt = "yuv420p"
            vout.options = {"crf": "17", "preset": "veryfast"}

            pending: list[tuple[np.ndarray, Face | None, int]] = []

            def flush() -> None:
                nonlocal synced
                jobs = [(i, p) for i, p in enumerate(pending) if p[1] is not None]
                if jobs:
                    boxes = [face_at.box for _, (_, face_at, _) in jobs]
                    regions = [frame[y1:y2, x1:x2] for (_, (frame, _, _)), (x1, y1, x2, y2) in zip(jobs, boxes)]
                    patches = model.draw(regions, [idx / fps for _, (_, _, idx) in jobs])
                    for (_, (_, face_at, _)), region, patch in zip(jobs, regions, patches):
                        h, w = region.shape[:2]
                        m = face_at.strength * model.mask(h, w, face_at.mouth_x - face_at.box[0], face_at.mouth_y - face_at.box[1], face_at.mouth_w)
                        region[:] = (m * patch + (1 - m) * region).astype(np.uint8)
                    synced += len(jobs)
                for frame, _, _ in pending:
                    for packet in vout.encode(av.VideoFrame.from_ndarray(frame, format="bgr24")):
                        dst.mux(packet)
                pending.clear()

            for idx, vf in enumerate(src.decode(vin)):
                frame = vf.to_ndarray(format="bgr24")
                total += 1
                pending.append((frame, faces_at.get(idx), idx))
                if len(pending) >= BATCH:
                    flush()
                    if expected:
                        progress(0.3 + 0.65 * min(1.0, total / expected))
            flush()
            for packet in vout.encode():
                dst.mux(packet)

        size = os.path.getsize(out_path)
        with open(out_path, "rb") as f:
            r = httpx.put(out_url, content=f, headers={"content-type": "video/mp4", "content-length": str(size)}, timeout=httpx.Timeout(60.0, write=600.0))
        if r.status_code >= 300:
            raise RuntimeError(f"Upload failed with HTTP {r.status_code}: {r.text[:200]}")
        progress(1.0)
        return {"frames": total, "synced_frames": synced, "engine": painter.name, "fps": fps, "bytes": size}
    finally:
        os.remove(out_path)


@dataclass
class Face:
    """Where to repaint one frame."""

    box: tuple[int, int, int, int]
    mouth_x: float
    mouth_y: float
    mouth_w: float
    strength: float


def _track(video: str, targets: list[Target], progress: Callable[[float], None], pads: tuple[float, float] = (PAD_TOP, PAD_BOTTOM)) -> dict[int, Face]:
    """The speaker's face in every frame that needs it, by frame index."""
    import av

    detector = _Detector()
    found: dict[int, np.ndarray | None] = {}
    of_target: dict[int, int] = {}
    with av.open(video) as src:
        vin = src.streams.video[0]
        vin.thread_type = "AUTO"
        fps = float(vin.average_rate or 30)
        width, height = vin.codec_context.width, vin.codec_context.height
        expected = vin.frames or 0
        hint = 0
        for idx, vf in enumerate(src.decode(vin)):
            target, hint = _target_at(targets, idx * 1000 / fps, hint)
            if target is not None:
                found[idx] = _find_face(detector, vf.to_ndarray(format="bgr24"), target, pads)
                of_target[idx] = hint
            if expected and idx % 30 == 0:
                progress(min(1.0, idx / expected))
    faces: dict[int, Face] = {}
    for run, path in _smooth_paths(found, of_target, fps):
        fade = max(1.0, FADE_S * fps)
        for k, (idx, (x1, y1, x2, y2, mx, my, mw)) in enumerate(zip(run, path)):
            box = _clamp(np.array([x1, y1, x2, y2]), width, height)
            if box is not None:
                faces[idx] = Face(box, float(mx), float(my), float(mw), min(1.0, (k + 1) / fade, (len(run) - k) / fade))
    return faces


def _find_face(detector: _Detector, frame: np.ndarray, target: Target, pads: tuple[float, float]) -> np.ndarray | None:
    """[x1, y1, x2, y2, mouth x, mouth y, mouth width] of the face nearest the target, else None."""
    h, w = frame.shape[:2]
    scale = min(1.0, DETECT_SIDE / max(w, h))
    small = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA) if scale < 1 else frame
    faces = detector.with_mouths(small)
    if not faces:
        return None
    tx, ty = target.cx * w * scale, target.cy * h * scale
    x, y, bw, bh, mx, my, mw = min(faces, key=lambda f: (f[0] + f[2] / 2 - tx) ** 2 + (f[1] + f[3] / 2 - ty) ** 2)
    # A different face than the one asked for (the speaker is off screen): leave the frame alone.
    if abs(x + bw / 2 - tx) > 0.25 * w * scale:
        return None
    return np.array([x, y - pads[0] * bh, x + bw, y + (1 + pads[1]) * bh, mx, my, mw], dtype=np.float32) / scale


def _smooth_paths(found: dict[int, np.ndarray | None], of_target: dict[int, int], fps: float) -> list[tuple[list[int], np.ndarray]]:
    """Splits detections into continuous runs (same target, no cut, no long gap), fills short gaps and
    smooths each run with a centred Gaussian, which doesn't trail behind a moving head."""
    seen = [i for i in sorted(found) if found[i] is not None]
    runs: list[list[int]] = []
    for i in seen:
        last = runs[-1][-1] if runs else None
        if last is not None and of_target[i] == of_target[last] and i - last <= max(1, MAX_GAP_S * fps):
            a, b = found[last], found[i]
            # A jump of a third of the face is a cut in the video, not a movement.
            if max(abs(b[0] + b[2] - a[0] - a[2]), abs(b[1] + b[3] - a[1] - a[3])) / 2 < (i - last) * 0.33 * (a[2] - a[0]):
                runs[-1].append(i)
                continue
        runs.append([i])
    out = []
    sigma = max(0.5, SMOOTH_S * fps)
    radius = int(np.ceil(3 * sigma))
    kernel = np.exp(-0.5 * (np.arange(-radius, radius + 1) / sigma) ** 2)
    kernel /= kernel.sum()
    for run in runs:
        frames = list(range(run[0], run[-1] + 1))
        raw = np.stack([found[i] for i in run])
        filled = np.stack([np.interp(frames, run, raw[:, c]) for c in range(raw.shape[1])], axis=1)
        path = np.stack([np.convolve(np.pad(filled[:, c], radius, mode="edge"), kernel, "valid") for c in range(raw.shape[1])], axis=1)
        out.append((frames, path))
    return out


def _clamp(box: np.ndarray, w: int, h: int) -> tuple[int, int, int, int] | None:
    x1, y1, x2, y2 = (int(round(v)) for v in box)
    x1, y1, x2, y2 = max(0, x1), max(0, y1), min(w, x2), min(h, y2)
    return (x1, y1, x2, y2) if x2 - x1 >= 24 and y2 - y1 >= 24 else None
