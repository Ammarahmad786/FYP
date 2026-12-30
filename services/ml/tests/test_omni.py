import numpy as np

from app import asr, omni

LETTERS = {1: "a", 2: "b", 3: " ", 4: "c"}


def spell(ids):
    return "".join(LETTERS[i] for i in ids)


def test_labels_become_words_with_times():
    ids = np.array([0, 1, 1, 0, 2, 3, 0, 4, 4, 4, 0])
    probs = np.array([1, 0.9, 0.9, 1, 0.5, 1, 1, 0.8, 0.8, 0.8, 1])
    assert omni.words_from_labels(ids, probs, 0, spell, 1000) == [
        {"text": "ab", "start_ms": 1020, "end_ms": 1100, "confidence": 0.5, "speaker": None},
        {"text": "c", "start_ms": 1140, "end_ms": 1200, "confidence": 0.8, "speaker": None},
    ]


def test_a_letter_said_twice_needs_a_blank_between():
    ids = np.array([1, 1, 0, 1])
    assert omni.words_from_labels(ids, np.ones(4), 0, spell, 0)[0]["text"] == "aa"


def test_speech_is_joined_up_to_the_limit_and_long_speech_is_cut():
    speech = [{"start": 0, "end": 4}, {"start": 5, "end": 9}, {"start": 12, "end": 36}]
    assert omni.pieces(speech, 10) == [(0, 9), (12, 22), (22, 32), (32, 36)]


def test_only_punjabi_and_pashto_skip_whisper(monkeypatch):
    monkeypatch.setattr(omni.os.path, "exists", lambda _: True)
    assert omni.handles("pa") and omni.handles("ps")
    assert not omni.handles("ur") and not omni.handles(None)
    monkeypatch.setattr(omni, "transcribe", lambda _path, progress: ([{"text": "x"}], 2.0))
    r = asr.transcribe("f", language="ps", model_name=None, diarize=False, keep_fillers=True, progress=lambda _: None)
    assert r["model"].startswith("omniasr") and r["language"] == "ps" and r["duration_ms"] == 2000
