"""Speech to text for languages Whisper can't write: Punjabi and Pashto.

Meta's Omnilingual ASR (CTC, 1B, Apache-2.0). It labels every 20 ms of sound with a piece of text, so
word times come straight from the labels. It writes no punctuation and takes no language hint.
"""

from __future__ import annotations

import gc
import os
import threading
from collections.abc import Callable
from typing import Any

import numpy as np

LANGUAGES = {"pa", "ps"}
RATE = 16000
FRAME_MS = 20
MAX_PIECE_S = 20
_lock = threading.Lock()
_loaded: Any = None


def checkpoint_path() -> str:
    return os.getenv("OMNIASR_CHECKPOINT", "/weights/omniasr-ctc-1b-v2")


def handles(language: str | None) -> bool:
    return language in LANGUAGES and os.path.exists(os.path.join(checkpoint_path(), "model.safetensors"))


def _load() -> Any:
    global _loaded
    with _lock:
        if _loaded is None:
            import torch
            from transformers import AutoProcessor, OmniASRForCTC

            # Full precision: half would save 2 GB, but takes 20 times as long on a processor.
            model = OmniASRForCTC.from_pretrained(checkpoint_path(), dtype=torch.float32, local_files_only=True).eval()
            _loaded = (AutoProcessor.from_pretrained(checkpoint_path(), local_files_only=True), model)
        return _loaded


def unload() -> None:
    global _loaded
    with _lock:
        _loaded = None
    gc.collect()


def pieces(speech: list[dict[str, int]], limit: int = MAX_PIECE_S * RATE) -> list[tuple[int, int]]:
    """Joins neighbouring stretches of speech (in samples) into pieces no longer than the limit."""
    out: list[tuple[int, int]] = []
    for s in speech:
        start, end = s["start"], s["end"]
        if out and end - out[-1][0] <= limit:
            out[-1] = (out[-1][0], end)
            continue
        while end - start > limit:
            out.append((start, start + limit))
            start += limit
        out.append((start, end))
    return out


def words_from_labels(ids: np.ndarray, probs: np.ndarray, blank: int, decode: Callable[[list[int]], str], offset_ms: int) -> list[dict[str, Any]]:
    """Groups the label of each frame into words. Repeats of a label with no blank between are one label."""
    kept = [(int(t), i) for i, t in enumerate(ids) if t != blank and (i == 0 or t != ids[i - 1])]
    words: list[dict[str, Any]] = []
    text = ""
    for n, (_, frame) in enumerate(kept):
        # Decoding everything so far keeps letters that are split over several labels whole.
        now = decode([t for t, _ in kept[: n + 1]])
        added, text = now[len(text) :], now
        if not added.strip():
            continue
        end = frame
        while end + 1 < len(ids) and ids[end + 1] == ids[frame]:
            end += 1
        start_ms, end_ms = offset_ms + frame * FRAME_MS, offset_ms + (end + 1) * FRAME_MS
        fresh = not words or added[0].isspace() or (len(now) > len(added) and now[len(now) - len(added) - 1].isspace())
        for i, part in enumerate(added.split()):
            if i or fresh:
                words.append({"text": part, "start_ms": start_ms, "end_ms": end_ms, "confidence": float(probs[frame]), "speaker": None})
            else:
                last = words[-1]
                last.update(text=last["text"] + part, end_ms=end_ms, confidence=min(last["confidence"], float(probs[frame])))
    for w in words:
        w["confidence"] = round(w["confidence"], 3)
    return words


def transcribe(path: str, progress: Callable[[float], None]) -> tuple[list[dict[str, Any]], float]:
    """(words, length in seconds)"""
    import torch
    from faster_whisper.audio import decode_audio
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    audio = decode_audio(path, sampling_rate=RATE)
    todo = pieces(get_speech_timestamps(audio, VadOptions(min_silence_duration_ms=500, max_speech_duration_s=MAX_PIECE_S)))
    words: list[dict[str, Any]] = []
    if todo:
        processor, model = _load()
        try:
            for i, (start, end) in enumerate(todo):
                inputs = processor(audio[start:end], sampling_rate=RATE, return_tensors="pt")
                with torch.inference_mode():
                    probs, ids = model(**inputs).logits[0].softmax(-1).max(-1)
                decode = lambda t: processor.tokenizer.decode(t, skip_special_tokens=True, group_tokens=False)  # noqa: E731
                words += words_from_labels(ids.numpy(), probs.numpy(), model.config.blank_token_id, decode, round(start * 1000 / RATE))
                progress((i + 1) / len(todo))
        finally:
            unload()  # 4 GB, and rarely needed
    return words, len(audio) / RATE
