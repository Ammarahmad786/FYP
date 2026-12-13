"""Speech recognition with faster-whisper (CTranslate2), plus diarization: pyannote when a Hugging Face
token is configured, otherwise local ECAPA clustering (`diarize.py`)."""

from __future__ import annotations

import logging
import os
import threading
from collections.abc import Callable
from functools import lru_cache
from typing import Any

log = logging.getLogger("ml.asr")

# Whisper normally drops disfluencies. Priming it with a prompt full of them keeps "um"/"uh" in the
# transcript, which the editor needs for one-click filler removal.
FILLER_PROMPT = "Umm, let me think like, hmm... Okay, uh, here's what I'm, like, thinking."

_model_lock = threading.Lock()


def default_model_name() -> str:
    return os.getenv("WHISPER_MODEL", "small")


@lru_cache(maxsize=2)
def _load_model(name: str):
    from faster_whisper import WhisperModel

    device = os.getenv("WHISPER_DEVICE", "auto")
    compute_type = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
    log.info("loading whisper model %s on %s (%s)", name, device, compute_type)
    return WhisperModel(name, device=device, compute_type=compute_type)


def diarization_backend() -> str | None:
    if _pyannote_available():
        return "pyannote"
    from . import diarize

    return "ecapa" if diarize.available() else None


def diarization_available() -> bool:
    return diarization_backend() is not None


def _pyannote_available() -> bool:
    if not os.getenv("HF_TOKEN"):
        return False
    try:
        import pyannote.audio  # noqa: F401
    except ImportError:
        return False
    return True


def transcribe(
    path: str,
    *,
    language: str | None,
    model_name: str | None,
    diarize: bool,
    keep_fillers: bool,
    progress: Callable[[float], None],
) -> dict[str, Any]:
    name = model_name or default_model_name()
    with _model_lock:
        model = _load_model(name)

    if language is None:
        # Detect first (segments are lazy, so this only runs language ID): the English filler
        # prompt below would nudge non-English speech toward English.
        _, detected = model.transcribe(path, vad_filter=True)
        language = detected.language
    segments, info = model.transcribe(
        path,
        language=language,
        word_timestamps=True,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 500},
        initial_prompt=FILLER_PROMPT if keep_fillers and language == "en" else None,
        condition_on_previous_text=False,
    )

    words: list[dict[str, Any]] = []
    duration = max(info.duration, 0.001)
    asr_share = 0.85 if diarize and diarization_available() else 1.0
    for seg in segments:  # lazy generator: decoding happens while iterating
        for w in seg.words or []:
            text = w.word.strip()
            if not text:
                continue
            words.append({"text": text, "start_ms": round(w.start * 1000), "end_ms": round(w.end * 1000), "confidence": round(float(w.probability), 3), "speaker": None})
        progress(asr_share * seg.end / duration)

    diarized = False
    backend = diarization_backend() if diarize else None
    if backend == "pyannote":
        _assign_speakers(words, _diarize(path))
        diarized = True
    elif backend == "ecapa":
        from . import diarize as ecapa

        ecapa.diarize(path, words)
        diarized = True
    progress(1.0)

    return {
        "language": info.language,
        "language_probability": round(float(info.language_probability), 3),
        "duration_ms": round(info.duration * 1000),
        "model": f"faster-whisper/{name}",
        "diarized": diarized,
        "diarization": backend if diarized else None,
        "words": words,
    }


def _diarize(path: str) -> list[tuple[float, float, str]]:
    from pyannote.audio import Pipeline

    pipeline = Pipeline.from_pretrained("pyannote/speaker-diarization-3.1", use_auth_token=os.environ["HF_TOKEN"])
    annotation = pipeline(path)
    labels: dict[str, str] = {}
    turns = []
    for turn, _, label in annotation.itertracks(yield_label=True):
        # Relabel in order of first appearance: SPEAKER_00, SPEAKER_01, …
        labels.setdefault(label, f"SPEAKER_{len(labels):02d}")
        turns.append((turn.start * 1000, turn.end * 1000, labels[label]))
    return turns


def _assign_speakers(words: list[dict[str, Any]], turns: list[tuple[float, float, str]]) -> None:
    """Gives each word the speaker whose turn overlaps it most (nearest turn if none overlaps)."""
    if not turns:
        return
    for w in words:
        best, best_overlap, best_dist = None, 0.0, float("inf")
        for start, end, label in turns:
            overlap = min(end, w["end_ms"]) - max(start, w["start_ms"])
            if overlap > best_overlap:
                best, best_overlap = label, overlap
            elif best_overlap == 0:
                dist = min(abs(start - w["end_ms"]), abs(end - w["start_ms"]))
                if dist < best_dist:
                    best, best_dist = label, dist
        w["speaker"] = best
