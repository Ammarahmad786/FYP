# Scoring accuracy against ground truth

Runs the platform's own transcription code on your clips and compares the result with text written by
people. Run everything from `services/ml`.

## 1. Add clips

One folder per clip in `eval/data/` (not committed to Git, because it holds people's faces and voices):

```
eval/data/
  clip-01/
    video.mp4      the clip (any video or audio file)
    ref.ur.txt     exact Urdu words spoken
    ref.en.txt     correct English translation, by a person
    group.txt      optional condition, e.g. clear, natural, mixed, noise
  spellings.csv    optional: variant,standard  (میتھڈ,method)
```

Write the references from the audio. Do not correct Whisper's output: that hides its mistakes.

## 2. Score

```bash
uv run --group eval python -m eval.run eval/data                    # Urdu text: WER, accuracy, CER
uv run --group eval python -m eval.run eval/data --task translate   # English: BLEU, chrF++
```

| Option | Use |
|---|---|
| `--model large-v3` | Compare another Whisper model or a fine-tuned model folder |
| `--auto-language` | Let Whisper detect the language, as an upload does; reports how often it is right |
| `--hyp export.txt` | Score text saved in each clip folder instead of running Whisper |
| `--language hi` | Clips in another language (needs `ref.hi.txt`) |
| `--label name` | Name the run |

Results go to `eval/results/` as CSV (per clip) and JSON (totals). Whisper models download on first use.

TXT exports from the studio start each turn with the speaker's name. Remove the names before using `--hyp`.

## 3. Read the scores

- **WER** is wrong + missing + extra words, divided by the words in the reference. **Accuracy** is 100 − WER.
- **Lenient WER** also accepts the spellings in `spellings.csv`, for English words written in Urdu letters.
- **BLEU / chrF++** are for translation only, and are for comparing systems on the same clips.
- **95% range** appears from 5 clips. A change that stays inside it may be chance.
