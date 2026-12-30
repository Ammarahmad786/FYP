"""Background removal: a grey "matte" video, white where a person is and black elsewhere.

Robust Video Matting (GPL-3.0) keeps a memory of earlier frames, so edges don't flicker the way they
do when each frame is cut out on its own. Only the matte is returned; the worker puts the new
background behind the person with FFmpeg, so changing the background doesn't run the model again.
"""

from __future__ import annotations

import os
import tempfile
import threading
from collections.abc import Callable
from typing import Any

import numpy as np

# The model works on a small copy (longest side about this) and refines edges at full size.
WORK_SIDE = 512
_lock = threading.Lock()
_session: Any = None


def checkpoint_path() -> str:
    return os.getenv("RVM_CHECKPOINT", "/weights/rvm/rvm_mobilenetv3_fp32.onnx")


def available() -> bool:
    return os.path.exists(checkpoint_path())


def _load() -> Any:
    global _session
    with _lock:
        if _session is None:
            import onnxruntime as ort

            _session = ort.InferenceSession(checkpoint_path(), providers=["CPUExecutionProvider"])
        return _session


class Matter:
    """Mattes one shot after another; feed it frames in order."""

    def __init__(self) -> None:
        self.session = _load()
        self.reset()

    def reset(self) -> None:
        self.memory = [np.zeros((1, 1, 1, 1), np.float32)] * 4

    def __call__(self, rgb: np.ndarray) -> np.ndarray:
        """HxWx3 uint8 → HxW uint8 matte."""
        h, w = rgb.shape[:2]
        src = (rgb.astype(np.float32) / 255).transpose(2, 0, 1)[None]
        ratio = np.array([min(1.0, WORK_SIDE / max(h, w))], np.float32)
        feed = {"src": src, "downsample_ratio": ratio, **{f"r{i + 1}i": m for i, m in enumerate(self.memory)}}
        pha, *self.memory = self.session.run(["pha", "r1o", "r2o", "r3o", "r4o"], feed)
        return (pha[0, 0] * 255 + 0.5).clip(0, 255).astype(np.uint8)


def run(video: str, out_url: str, progress: Callable[[float], None]) -> dict[str, Any]:
    import av
    import httpx

    matter = Matter()
    frames, covered = 0, 0.0
    fd, path = tempfile.mkstemp(suffix=".mp4")
    os.close(fd)
    try:
        with av.open(video) as src, av.open(path, "w") as dst:
            stream = src.streams.video[0]
            stream.thread_type = "AUTO"
            total = stream.frames or 1
            out = None
            for frame in src.decode(stream):
                alpha = matter(frame.to_ndarray(format="rgb24"))
                if out is None:
                    out = dst.add_stream("libx264", rate=stream.average_rate or 30)
                    out.width, out.height, out.pix_fmt = alpha.shape[1], alpha.shape[0], "yuv420p"
                    out.options = {"crf": "18", "preset": "veryfast"}
                    out.codec_context.time_base = stream.time_base
                # Same timestamps as the source, so the matte stays in step even at a varying frame rate.
                grey = av.VideoFrame.from_ndarray(alpha, format="gray")
                grey.pts, grey.time_base = frame.pts, stream.time_base
                dst.mux(out.encode(grey))
                covered += float((alpha > 127).mean())
                frames += 1
                progress(0.95 * frames / total)
            if out is None:
                raise ValueError("The video has no frames")
            dst.mux(out.encode(None))
        size = os.path.getsize(path)
        with open(path, "rb") as f:
            r = httpx.put(out_url, content=f, headers={"content-type": "video/mp4", "content-length": str(size)}, timeout=httpx.Timeout(60.0, write=600.0))
        r.raise_for_status()
    finally:
        os.remove(path)
    progress(1.0)
    return {"frames": frames, "person_share": round(covered / frames, 4)}
