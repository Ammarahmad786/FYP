from types import SimpleNamespace

from app import asr


def test_loops_are_dropped_but_real_repetition_is_kept():
    assert asr._is_loop("-h -ve -h -ve -h -ve -h -ve -h -ve")
    assert asr._is_loop("میں " * 12)
    assert not asr._is_loop("no, no, no")
    assert not asr._is_loop("The more you keep your discipline consistent, the more successful you will be")


def _segment(start, end, text):
    words = text.split()
    step = (end - start) / len(words)
    return SimpleNamespace(start=start, end=end, text=text, words=[SimpleNamespace(word=f" {w}", start=start + i * step, end=start + (i + 1) * step, probability=0.6) for i, w in enumerate(words)])


def test_transcribe_keeps_all_speech_and_reports_the_spoken_language(monkeypatch):
    seen = {}

    class Model:
        def transcribe(self, _path, **kwargs):
            seen.update(kwargs)
            segments = [_segment(0, 2, "make a plan"), _segment(2, 6, "-h -ve " * 8), _segment(6, 8, "be consistent")]
            return iter(segments), SimpleNamespace(language="ur", language_probability=1.0, duration=8.0)

    monkeypatch.setattr(asr, "_load_model", lambda _name: Model())
    out = asr.transcribe("x", language="ur", model_name=None, diarize=False, keep_fillers=False, task="translate", progress=lambda _p: None)
    assert [w["text"] for w in out["words"]] == ["make", "a", "plan", "be", "consistent."]
    assert out["language"] == "en" and out["detected_language"] == "ur"
    # This option skips real speech in long unpunctuated stretches.
    assert seen.get("hallucination_silence_threshold") is None


def _fake_models(monkeypatch, spoken):
    used = []

    class Model:
        def __init__(self, name):
            self.name = name

        def transcribe(self, _path, **kwargs):
            if "word_timestamps" in kwargs:
                used.append(self.name)
            return iter([_segment(0, 2, "a b")]), SimpleNamespace(language=spoken, language_probability=1.0, duration=2.0)

    for key in ("WHISPER_MODEL", "WHISPER_MODEL_UR"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setattr(asr, "_load_model", Model)
    return used


def _run(**kwargs):
    args = {"language": None, "model_name": None, "diarize": False, "keep_fillers": False, "progress": lambda _p: None}
    return asr.transcribe("x", **(args | kwargs))


def test_detected_urdu_uses_the_full_model_and_other_languages_keep_turbo(monkeypatch):
    used = _fake_models(monkeypatch, "ur")
    assert _run()["model"] == "faster-whisper/large-v3"
    _run(language="ur")
    _run(language="en")
    assert used == ["large-v3", "large-v3", "large-v3-turbo"]


def test_a_named_or_configured_model_wins(monkeypatch):
    used = _fake_models(monkeypatch, "ur")
    _run(model_name="small")
    monkeypatch.setenv("WHISPER_MODEL_UR", "/weights/tuned")
    _run()
    assert used == ["small", "/weights/tuned"]


def test_translated_sentences_get_their_full_stops_and_hyphenated_words_stay_whole(monkeypatch):
    greeting = _segment(1.2, 2.4, "Assalam -o -Alaikum Friends")
    greeting.words[1].word, greeting.words[2].word = "-o", "-Alaikum"
    said = [greeting, _segment(2.4, 5.8, "Today I will tell you"), _segment(5.8, 7, "how to make videos"), _segment(7.3, 9, "Views will be less,"), _segment(9, 10, "I know")]

    class Model:
        def transcribe(self, _path, **_kwargs):
            return iter(said), SimpleNamespace(language="ur", language_probability=1.0, duration=10.0)

    monkeypatch.setattr(asr, "_load_model", lambda _name: Model())
    text = " ".join(w["text"] for w in _run(language="ur", task="translate")["words"])
    assert text == "Assalam-o-Alaikum Friends. Today I will tell you how to make videos. Views will be less, I know."
    # A transcript is left as spoken.
    assert "." not in " ".join(w["text"] for w in _run(language="ur")["words"])
