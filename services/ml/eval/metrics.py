"""Scores transcripts and translations against a human-written ground truth.

Transcription: WER and CER (accuracy = 100 − WER). Translation: BLEU and chrF++, because two correct
translations can use different words. Both sides of every comparison are normalised the same way.
"""

from __future__ import annotations

import random
import re
import unicodedata
from collections.abc import Callable, Sequence

import jiwer
import sacrebleu

# Arabic code points that keyboards and models use for the same Urdu letters.
URDU_LETTERS = str.maketrans({"ي": "ی", "ى": "ی", "ك": "ک", "ه": "ہ", "ة": "ہ"})
# Invisible joiners and direction marks: never spoken, and they would split or glue words.
INVISIBLE = re.compile("[​-‏‪-‮⁦-⁩﻿]")


def normalize(text: str, language: str, spellings: dict[str, str] | None = None) -> str:
    """Comparable words: one code point per letter, ASCII digits, no punctuation, marks or case.

    `spellings` maps a variant to its standard form (میتھڈ → method), for the lenient WER that
    accepts English words written in Urdu letters.
    """
    text = INVISIBLE.sub("", unicodedata.normalize("NFKC", text)).lower()
    if language == "ur":
        text = text.translate(URDU_LETTERS)
        # Vowel signs are optional in written Urdu. In Hindi and others they are part of the word.
        text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    text = "".join(str(unicodedata.digit(c)) if c.isdigit() else c for c in text)
    # Letters, marks and digits stay (\w alone would cut Devanagari vowel signs out); "don't" = "dont".
    text = re.sub(r"['’]", "", text)
    text = "".join(c if unicodedata.category(c)[0] in "LMN" else " " for c in text)
    return " ".join((spellings or {}).get(w, w) for w in text.split())


def score_transcripts(refs: Sequence[str], hyps: Sequence[str], language: str, spellings: dict[str, str] | None = None) -> dict[str, float]:
    """Corpus scores: errors are summed over all clips, so long clips count for more than short ones."""
    table = {normalize(k, language): normalize(v, language) for k, v in (spellings or {}).items()}
    r, h = ([normalize(x, language, table) for x in side] for side in (refs, hyps))
    if not all(r):
        raise ValueError("A reference transcript is empty")
    out = jiwer.process_words(r, h)
    return {
        "wer": 100 * out.wer,
        "accuracy": 100 * (1 - out.wer),
        "cer": 100 * jiwer.cer(r, h),
        "substitutions": out.substitutions,
        "deletions": out.deletions,
        "insertions": out.insertions,
        "words": out.hits + out.substitutions + out.deletions,
    }


def score_translations(refs: Sequence[str], hyps: Sequence[str]) -> dict[str, float]:
    refs, hyps = [" ".join(x.split()) for x in refs], [" ".join(x.split()) for x in hyps]
    return {
        "bleu": sacrebleu.corpus_bleu(hyps, [refs]).score,
        "chrf": sacrebleu.corpus_chrf(hyps, [refs], word_order=2).score,
    }


def interval(refs: Sequence[str], hyps: Sequence[str], score: Callable[[list[str], list[str]], float], rounds: int = 1000, seed: int = 1) -> tuple[float, float] | None:
    """95% bootstrap range over clips, or None with fewer than 5 clips (too few to resample)."""
    n = len(refs)
    if n < 5:
        return None
    rng = random.Random(seed)
    runs = []
    for _ in range(rounds):
        pick = [rng.randrange(n) for _ in range(n)]
        runs.append(score([refs[i] for i in pick], [hyps[i] for i in pick]))
    runs.sort()
    return runs[int(0.025 * rounds)], runs[int(0.975 * rounds) - 1]
