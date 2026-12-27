import pytest

pytest.importorskip("jiwer")
pytest.importorskip("sacrebleu")

from eval import metrics
from eval.run import load_clips, load_spellings


def test_same_urdu_text_in_different_code_points_scores_zero():
    s = metrics.score_transcripts(["آپ کا کام اچھا ہے۔"], ["آپ كا كام اچھا ہے"], "ur")
    assert s["wer"] == 0 and s["accuracy"] == 100


def test_counts_each_kind_of_error():
    s = metrics.score_transcripts(["a b c d e"], ["a x c d f g"], "en")
    assert (s["substitutions"], s["deletions"], s["insertions"], s["words"]) == (2, 0, 1, 5)
    assert s["wer"] == pytest.approx(60)
    s = metrics.score_transcripts(["a b c d e"], ["a b"], "en")
    assert s["deletions"] == 3


def test_accuracy_can_go_below_zero_when_text_is_invented():
    assert metrics.score_transcripts(["a"], ["b c d"], "en")["accuracy"] < 0


def test_lenient_wer_accepts_english_in_urdu_letters():
    refs, hyps = ["method سیکھیں"], ["میتھڈ سیکھیں"]
    assert metrics.score_transcripts(refs, hyps, "ur")["wer"] == 50
    assert metrics.score_transcripts(refs, hyps, "ur", {"میتھڈ": "method"})["wer"] == 0


def test_urdu_digits_and_vowel_signs():
    assert metrics.normalize("۵ دِن", "ur") == "5 دن"


def test_hindi_keeps_its_vowel_signs():
    assert metrics.normalize("की", "hi") != metrics.normalize("का", "hi")
    assert metrics.normalize("हिन्दी में।", "hi") == "हिन्दी में"


def test_corpus_score_weights_by_length():
    s = metrics.score_transcripts(["a", "b c d e f g h i j"], ["x", "b c d e f g h i j"], "en")
    assert s["wer"] == pytest.approx(10)


def test_empty_reference_is_refused_and_empty_output_is_all_missing():
    with pytest.raises(ValueError):
        metrics.score_transcripts(["۔"], ["x"], "ur")
    assert metrics.score_transcripts(["a b"], [""], "en")["wer"] == 100


def test_translation_scores():
    perfect = metrics.score_translations(["Do the work that you love today"], ["Do the work that you love today"])
    assert perfect["bleu"] == pytest.approx(100) and perfect["chrf"] == pytest.approx(100)
    assert metrics.score_translations(["Do the work that you love today"], ["Nothing in common"])["chrf"] < 30


def test_interval_needs_five_clips_and_brackets_the_score():
    def wer(r, h):
        return metrics.score_transcripts(r, h, "en")["wer"]

    assert metrics.interval(["a"] * 4, ["a"] * 4, wer) is None
    low, high = metrics.interval(["a b"] * 6, ["a b", "a x", "a b", "x y", "a b", "a b"], wer, rounds=200)
    assert low <= 25 <= high


def test_load_clips_skips_folders_without_ground_truth(tmp_path):
    good = tmp_path / "one"
    good.mkdir()
    (good / "ref.ur.txt").write_text("سلام", "utf-8")
    (good / "video.mp4").touch()
    (good / "group.txt").write_text("mixed\n", "utf-8")
    (tmp_path / "two").mkdir()
    clips = load_clips(tmp_path, "ur")
    assert [(c.name, c.group, c.media.name) for c in clips] == [("one", "mixed", "video.mp4")]
    (tmp_path / "spellings.csv").write_text("# variant,standard\nمیتھڈ,method\n", "utf-8")
    assert load_spellings(tmp_path / "spellings.csv") == {"میتھڈ": "method"}
