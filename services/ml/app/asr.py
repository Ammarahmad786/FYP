"""Speech recognition with faster-whisper (CTranslate2), plus diarization: pyannote when a Hugging Face
token is configured, otherwise local ECAPA clustering (`diarize.py`)."""

from __future__ import annotations

import logging
import os
import re
import threading
from collections.abc import Callable
from functools import lru_cache
from typing import Any

from . import omni, urdu

log = logging.getLogger("ml.asr")

# Whisper normally drops disfluencies. Priming it with a prompt full of them keeps "um"/"uh" in the
# transcript, which the editor needs for one-click filler removal.
FILLER_PROMPT = "Umm, let me think like, hmm... Okay, uh, here's what I'm, like, thinking."

_model_lock = threading.Lock()


def translate_model_name() -> str:
    # Only the full large-v3 translates speech well; turbo was trained without translation and
    # just transcribes again.
    return os.getenv("WHISPER_TRANSLATE_MODEL", "large-v3")


# Languages where turbo skips whole sentences of fast speech that the full model keeps.
LANGUAGE_MODELS = {"ur": "large-v3"}


def default_model_name(language: str | None = None) -> str:
    """The model for a language: WHISPER_MODEL_UR (or _HI, …) if set, e.g. a fine-tuned one, else the default."""
    if language:
        chosen = os.getenv(f"WHISPER_MODEL_{language.upper()}") or LANGUAGE_MODELS.get(language)
        if chosen:
            return chosen
    # large-v3-turbo: near large-v3 accuracy (it hears mixed Urdu/Hindi-English speech that `small`
    # garbles) at a fraction of its cost, about real time on 10 CPU cores.
    return os.getenv("WHISPER_MODEL", "large-v3-turbo")


@lru_cache(maxsize=2)
def _load_model(name: str):
    from faster_whisper import WhisperModel

    device = os.getenv("WHISPER_DEVICE", "auto")
    compute_type = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
    log.info("loading whisper model %s on %s (%s)", name, device, compute_type)
    return WhisperModel(
        name,
        device=device,
        compute_type=compute_type,
        cpu_threads=os.cpu_count() or 4,
        download_root=os.path.join(os.getenv("HF_HOME", "/models"), "whisper"),
    )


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
    task: str = "transcribe",
) -> dict[str, Any]:
    translating = task == "translate"
    if not translating and not model_name and omni.handles(language):
        return _transcribe_omni(path, language, 1.0, diarize, progress)
    name = translate_model_name() if translating else (model_name or default_model_name(language))
    with _model_lock:
        model = _load_model(name)

    if language is None:
        # Detect first (segments are lazy, so this only runs language ID): the English filler
        # prompt below would nudge non-English speech toward English.
        _, detected = model.transcribe(path, vad_filter=True)
        language = detected.language
        if not translating and not model_name and omni.handles(language):
            return _transcribe_omni(path, language, float(detected.language_probability), diarize, progress)
        if not translating and not model_name and default_model_name(language) != name:
            name = default_model_name(language)
            with _model_lock:
                model = _load_model(name)
    segments, info = model.transcribe(
        path,
        language=language,
        word_timestamps=True,
        vad_filter=True,
        vad_parameters={"min_silence_duration_ms": 500},
        task=task,
        initial_prompt=FILLER_PROMPT if keep_fillers and language == "en" and not translating else None,
        # Translating, the default search (5) can settle on a wording that drops a phrase ("3 videos on it
        # every week"); a wider one finds the likelier, complete sentence for ~10% more time.
        beam_size=10 if translating else 5,
        condition_on_previous_text=False,
        # Not hallucination_silence_threshold: on long unpunctuated speech it takes real sentences for
        # inventions and skips them (11 s of an 80 s reel). `_is_loop` drops the invented loops instead.
    )

    words: list[dict[str, Any]] = []
    duration = max(info.duration, 0.001)
    asr_share = 0.85 if diarize and diarization_available() else 1.0
    for seg in segments:  # lazy generator: decoding happens while iterating
        if _is_loop(seg.text):
            log.info("dropped a repeated loop at %.1f-%.1f s", seg.start, seg.end)
            continue
        if translating and words and seg.words:
            _end_sentence(words[-1], seg.words[0].word, round(seg.words[0].start * 1000))
        for w in seg.words or []:
            text = w.word.strip()
            if not text:
                continue
            # "Assalam-o-Alaikum" arrives as "Assalam", "-o", "-Alaikum": one word, said in one go.
            if words and HYPHENATED.match(w.word):
                words[-1]["text"] += text
                words[-1]["end_ms"] = round(w.end * 1000)
                continue
            words.append({"text": text, "start_ms": round(w.start * 1000), "end_ms": round(w.end * 1000), "confidence": round(float(w.probability), 3), "speaker": None})
        progress(asr_share * seg.end / duration)

    if translating and words:
        _end_sentence(words[-1], None, 0)
    if not translating and info.language == "ur":
        log.info("corrected the spelling of %d Urdu word(s)", urdu.correct(words))

    backend = _add_speakers(path, words) if diarize else None
    progress(1.0)

    return {
        "language": "en" if translating else info.language,
        # What was spoken, whichever task ran.
        "detected_language": info.language,
        "language_probability": round(float(info.language_probability), 3),
        "duration_ms": round(info.duration * 1000),
        "model": f"faster-whisper/{name}",
        "diarized": backend is not None,
        "diarization": backend,
        "words": words,
    }


def _transcribe_omni(path: str, language: str, probability: float, diarize: bool, progress: Callable[[float], None]) -> dict[str, Any]:
    """Punjabi and Pashto, which Whisper gets almost entirely wrong."""
    words, seconds = omni.transcribe(path, lambda p: progress(0.85 * p))
    backend = _add_speakers(path, words) if diarize else None
    progress(1.0)
    return {
        "language": language,
        "detected_language": language,
        "language_probability": round(probability, 3),
        "duration_ms": round(seconds * 1000),
        "model": "omniasr-ctc-1b-v2",
        "diarized": backend is not None,
        "diarization": backend,
        "words": words,
    }


def _add_speakers(path: str, words: list[dict[str, Any]]) -> str | None:
    """Labels each word with its speaker; returns what did it, or None when nothing can."""
    backend = diarization_backend()
    if backend == "pyannote":
        _assign_speakers(words, _diarize(path))
    elif backend == "ecapa":
        from . import diarize as ecapa

        ecapa.diarize(path, words)
    return backend


HYPHENATED = re.compile(r"-[^\W\d_]")
I_WORD = re.compile(r"I\b")


def _end_sentence(last: dict[str, Any], following: str | None, following_ms: int) -> None:
    """Adds the full stop Whisper's English leaves out between segments, so the dub can tell where a
    sentence ends. A segment that starts with a small letter carries on the sentence before it."""
    if not last["text"][-1].isalnum():
        return
    if following is not None:
        word = following.strip()
        if not word[:1].isupper() or (I_WORD.match(word) and following_ms - last["end_ms"] < 500):
            return
    last["text"] += "."


def _is_loop(text: str) -> bool:
    """Text Whisper invents over music or silence: a word or two repeated many times ("-h -ve -h -ve …").

    Same rule as `isLoop` in packages/core/src/dub.ts. Real speech repeats words too, but not this much.
    """
    tokens = [t for t in (re.sub(r"[\W_]", "", w) for w in text.lower().split()) if t]
    return len(tokens) >= 8 and len(set(tokens)) / len(tokens) < 0.25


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
