import pytest

from app import asr, urdu


def _fix(text):
    words = [{"text": t, "start_ms": i, "end_ms": i + 1} for i, t in enumerate(text.split())]
    urdu.correct(words)
    assert [w["start_ms"] for w in words] == list(range(len(words)))
    return " ".join(w["text"] for w in words)


@pytest.mark.parametrize(
    ("heard", "right"),
    [
        ("گلتیاں", "غلطیاں"),
        ("مالوم", "معلوم"),
        ("تالیم", "تعلیم"),
        ("اورت", "عورت"),
        ("آدت", "عادت"),
        ("مہنت", "محنت"),
        ("زروری", "ضروری"),
        ("کانون", "قانون"),
        ("قییٹر", "کریئیٹر"),
        ("گلتیاں،", "غلطیاں،"),  # punctuation stays
        ("اسلام علیکم دوستو", "السلام علیکم دوستو"),
    ],
)
def test_sound_alike_spellings_are_corrected(heard, right):
    assert _fix(heard) == right


def test_real_words_that_sound_like_others_are_left_alone():
    # Islam, Kabul, Turkey, poison, noise, like, doubt, met, pocket, exercise, medicine, matter, wind
    text = "اسلام کابل ترکی زہر شور لائک شبہ ملی جیب کسرت دوا امر باد نذر سورت"
    assert _fix(text) == text


def test_correct_spellings_never_change():
    assert _fix(" ".join(urdu.WORDS)) == " ".join(urdu.WORDS)
    assert not set(urdu.FIXES) & set(urdu.WORDS)


def test_only_urdu_transcripts_are_corrected(monkeypatch):
    from types import SimpleNamespace

    def run(spoken):
        class Model:
            def transcribe(self, _path, **_kwargs):
                seg = SimpleNamespace(start=0, end=1, text="گلتیاں", words=[SimpleNamespace(word=" گلتیاں", start=0, end=1, probability=0.9)])
                return iter([seg]), SimpleNamespace(language=spoken, language_probability=1.0, duration=1.0)

        monkeypatch.setattr(asr, "_load_model", lambda _name: Model())
        out = asr.transcribe("x", language=spoken, model_name=None, diarize=False, keep_fillers=False, progress=lambda _p: None)
        return out["words"][0]["text"]

    assert run("ur") == "غلطیاں"
    assert run("fa") == "گلتیاں"
