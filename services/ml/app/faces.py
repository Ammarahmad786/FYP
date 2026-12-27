"""Face detection sampled at a few fps, with a cheap per-face mouth-motion signal.

The output is raw per-sample detections. Tracking, speaker↔face matching and the camera path are
done in TypeScript (`packages/core/src/reframe.ts`) so they can be unit-tested and tuned without
re-running detection.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from typing import Any

import cv2
import numpy as np

YUNET_MODEL = os.getenv("YUNET_MODEL_PATH", "")
MOUTH_SIZE = (32, 16)


def detector_name() -> str:
    return "yunet" if YUNET_MODEL and os.path.exists(YUNET_MODEL) else "haar"


class _Detector:
    """YuNet (DNN, robust to profile/lighting) when its ONNX model is configured, else Haar cascades."""

    def __init__(self) -> None:
        self.kind = detector_name()
        if self.kind == "yunet":
            self.net = cv2.FaceDetectorYN.create(YUNET_MODEL, "", (320, 320), score_threshold=0.7)
        else:
            self.cascade = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")

    def with_mouths(self, frame: np.ndarray) -> list[tuple[float, ...]]:
        """(x, y, w, h, mouth centre x, mouth centre y, mouth width) per face, in pixels."""
        if self.kind != "yunet":
            return [(x, y, w, h, x + 0.5 * w, y + 0.78 * h, 0.4 * w) for x, y, w, h, _ in self(frame)]
        self.net.setInputSize((frame.shape[1], frame.shape[0]))
        _, faces = self.net.detect(frame)
        out = []
        for f in faces if faces is not None else []:
            x, y, w, h = (float(v) for v in f[:4])
            rx, ry, lx, ly = (float(v) for v in f[10:14])  # mouth corners
            # In profile the corners nearly meet; the mouth to repaint is still about a third of the face.
            out.append((x, y, w, h, (rx + lx) / 2, (ry + ly) / 2, max(float(np.hypot(lx - rx, ly - ry)), 0.3 * w)))
        return out

    def __call__(self, frame: np.ndarray) -> list[tuple[int, int, int, int, float]]:
        h, w = frame.shape[:2]
        if self.kind == "yunet":
            self.net.setInputSize((w, h))
            _, faces = self.net.detect(frame)
            if faces is None:
                return []
            return [(int(f[0]), int(f[1]), int(f[2]), int(f[3]), float(f[-1])) for f in faces]
        gray = cv2.equalizeHist(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY))
        min_side = max(24, int(min(w, h) * 0.06))
        boxes = self.cascade.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=6, minSize=(min_side, min_side))
        return [(int(x), int(y), int(bw), int(bh), 0.8) for (x, y, bw, bh) in boxes]


def _mouth_patch(gray: np.ndarray, box: tuple[int, int, int, int, float]) -> np.ndarray | None:
    x, y, w, h, _ = box
    y0, y1 = y + int(h * 0.62), y + int(h * 0.98)
    x0, x1 = x + int(w * 0.22), x + int(w * 0.78)
    patch = gray[max(0, y0) : max(0, y1), max(0, x0) : max(0, x1)]
    if patch.size == 0:
        return None
    return cv2.resize(patch, MOUTH_SIZE, interpolation=cv2.INTER_AREA).astype(np.float32)


def detect(path: str, *, sample_fps: float, max_side: int, progress: Callable[[float], None]) -> dict[str, Any]:
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise RuntimeError("Could not open video")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    src_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    src_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    step = max(1, round(fps / sample_fps))
    scale = min(1.0, max_side / max(src_w, src_h))

    detector = _Detector()
    samples: list[dict[str, Any]] = []
    prev: list[tuple[float, float, np.ndarray]] = []  # (cx, cy, mouth patch) from the previous sample
    index = 0

    while True:
        if index % step:
            if not cap.grab():
                break
            index += 1
            continue
        ok, frame = cap.read()
        if not ok:
            break
        if scale < 1:
            frame = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        fh, fw = frame.shape[:2]
        gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)

        faces_out = []
        current: list[tuple[float, float, np.ndarray]] = []
        for box in detector(frame):
            x, y, w, h, score = box
            cx, cy = (x + w / 2) / fw, (y + h / 2) / fh
            patch = _mouth_patch(gray, box)
            mouth = None
            if patch is not None:
                current.append((cx, cy, patch))
                # Compare with the nearest face in the previous sample (same person if close).
                near = min(prev, key=lambda p: (p[0] - cx) ** 2 + (p[1] - cy) ** 2, default=None)
                if near is not None and (near[0] - cx) ** 2 + (near[1] - cy) ** 2 < 0.01:
                    # Normalise by patch contrast so lighting changes don't read as talking.
                    diff = float(np.mean(np.abs(patch - near[2])))
                    mouth = round(min(1.0, diff / (float(np.std(patch)) + 8.0)), 4)
            faces_out.append({"x": round(x / fw, 4), "y": round(y / fh, 4), "w": round(w / fw, 4), "h": round(h / fh, 4), "score": round(score, 3), "mouth": mouth})

        samples.append({"t_ms": round(index / fps * 1000), "faces": faces_out})
        prev = current
        index += 1
        if total:
            progress(index / total)

    cap.release()
    progress(1.0)
    return {"width": src_w, "height": src_h, "fps": fps, "sample_fps": fps / step, "detector": detector.kind, "samples": samples}
