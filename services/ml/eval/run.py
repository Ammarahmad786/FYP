"""Scores Whisper on a folder of clips, using the same transcription code as the platform.

    uv run --group eval python -m eval.run eval/data                  # speech → text, WER / accuracy
    uv run --group eval python -m eval.run eval/data --task translate # speech → English, BLEU / chrF++

Each clip is a folder holding the media file and the ground truth (see eval/README.md):

    eval/data/clip-01/video.mp4  ref.ur.txt  ref.en.txt  group.txt (optional, e.g. "mixed")
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
import time
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from . import metrics

MEDIA = {".mp4", ".mov", ".mkv", ".webm", ".m4a", ".mp3", ".wav", ".flac", ".aac", ".ogg"}


@dataclass
class Clip:
    name: str
    media: Path | None
    ref: str
    group: str


def load_clips(root: Path, suffix: str) -> list[Clip]:
    clips = []
    for folder in sorted(p for p in root.iterdir() if p.is_dir()):
        ref = folder / f"ref.{suffix}.txt"
        if not ref.is_file() or not ref.read_text("utf-8").strip():
            print(f"skipped {folder.name}: no {ref.name}", file=sys.stderr)
            continue
        media = next((f for f in sorted(folder.iterdir()) if f.suffix.lower() in MEDIA), None)
        group = folder / "group.txt"
        clips.append(Clip(folder.name, media, ref.read_text("utf-8"), group.read_text("utf-8").strip() if group.is_file() else ""))
    return clips


def load_spellings(path: Path) -> dict[str, str]:
    """Two columns, variant and standard form, separated by a tab or a comma."""
    if not path.is_file():
        return {}
    rows = (line.replace("\t", ",").split(",", 1) for line in path.read_text("utf-8").splitlines() if line.strip() and not line.startswith("#"))
    return {a.strip(): b.strip() for a, b in rows}


def score(refs: list[str], hyps: list[str], task: str, language: str, spellings: dict[str, str], *, ranges: bool = False) -> dict[str, float | None]:
    if task == "translate":
        out: dict[str, float | None] = dict(metrics.score_translations(refs, hyps))
        key, fn = "bleu", lambda r, h: metrics.score_translations(r, h)["bleu"]
    else:
        out = dict(metrics.score_transcripts(refs, hyps, language))
        if spellings:
            out["wer_lenient"] = metrics.score_transcripts(refs, hyps, language, spellings)["wer"]
        key, fn = "wer", lambda r, h: metrics.score_transcripts(r, h, language)["wer"]
    if ranges:
        out[f"{key}_low"], out[f"{key}_high"] = metrics.interval(refs, hyps, fn) or (None, None)
    return out


def main() -> None:
    ap = argparse.ArgumentParser(prog="eval.run", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("data", type=Path, help="folder with one sub-folder per clip")
    ap.add_argument("--task", choices=["transcribe", "translate"], default="transcribe")
    ap.add_argument("--language", default="ur", help="language spoken in the clips (default: ur)")
    ap.add_argument("--auto-language", action="store_true", help="let Whisper detect the language, as an upload does, and report how often it is right")
    ap.add_argument("--model", help="Whisper model name or folder (default: the platform's)")
    ap.add_argument("--hyp", metavar="FILE", help="score this text file in each clip folder (e.g. an export) instead of running Whisper")
    ap.add_argument("--label", default="", help="name for this run in the results")
    ap.add_argument("--out", type=Path, default=Path("eval/results"))
    args = ap.parse_args()
    if args.hyp and (args.model or args.auto_language):
        ap.error("--hyp scores existing text, so --model and --auto-language do not apply")

    clips = load_clips(args.data, "en" if args.task == "translate" else args.language)
    if not clips:
        sys.exit(f"No clips with ground truth in {args.data}")
    spellings = load_spellings(args.data / "spellings.csv") if args.task == "transcribe" else {}

    rows: list[dict] = []
    models: set[str] = set()
    for clip in clips:
        row: dict = {"clip": clip.name, "group": clip.group}
        if args.hyp:
            file = args.data / clip.name / args.hyp
            if not file.is_file():
                # Leaving it out would quietly raise the score.
                sys.exit(f"{clip.name} has no {args.hyp}")
            hyp = file.read_text("utf-8")
        else:
            if clip.media is None:
                sys.exit(f"{clip.name} has no media file")
            from app import asr

            started = time.monotonic()
            result = asr.transcribe(
                str(clip.media),
                language=None if args.auto_language else args.language,
                model_name=args.model,
                diarize=False,
                keep_fillers=False,
                task=args.task,
                progress=lambda _p: None,
            )
            took = time.monotonic() - started
            hyp = " ".join(w["text"] for w in result["words"])
            models.add(result["model"])
            row |= {"detected": result["detected_language"] if args.auto_language else "", "seconds": round(took, 1), "speed": round(took / max(0.001, result["duration_ms"] / 1000), 2)}
        row |= {"ref": " ".join(clip.ref.split()), "hyp": " ".join(hyp.split())}
        row |= score([clip.ref], [hyp], args.task, args.language, spellings)
        rows.append(row)
        print(f"{clip.name:24} {summary(row, args.task)}", flush=True)

    def total(part: list[dict], *, ranges: bool) -> dict:
        return score([r["ref"] for r in part], [r["hyp"] for r in part], args.task, args.language, spellings, ranges=ranges)

    groups = {g: total([r for r in rows if r["group"] == g], ranges=False) for g in sorted({r["group"] for r in rows} - {""})}
    overall = total(rows, ranges=True)
    if args.auto_language:
        overall["language_correct"] = 100 * sum(r["detected"] == args.language for r in rows) / len(rows)

    print()
    for g, s in groups.items():
        print(f"{g:24} {summary(s, args.task)}")
    print(f"{f'ALL ({len(rows)} clips)':24} {summary(overall, args.task)}")
    key = "bleu" if args.task == "translate" else "wer"
    if overall.get(f"{key}_low") is not None:
        print(f"{'95% range':24} {key.upper()} {overall[f'{key}_low']:.1f} to {overall[f'{key}_high']:.1f}")
    else:
        print("Fewer than 5 clips: no 95% range, so treat this score as a first look.")

    args.out.mkdir(parents=True, exist_ok=True)
    stem = "-".join(x for x in (datetime.now().strftime("%Y%m%d-%H%M%S"), args.task, args.label.replace("/", "_").replace(" ", "_")) if x)
    with open(args.out / f"{stem}.csv", "w", newline="", encoding="utf-8-sig") as f:  # BOM: Excel needs it for Urdu
        writer = csv.DictWriter(f, fieldnames=list(dict.fromkeys(k for r in rows for k in r)))
        writer.writeheader()
        writer.writerows(rows)
    run = {"task": args.task, "language": args.language, "source": args.hyp or sorted(models), "clips": len(rows), "overall": overall, "groups": groups}
    (args.out / f"{stem}.json").write_text(json.dumps(run, ensure_ascii=False, indent=2), "utf-8")
    print(f"\nSaved {args.out / stem}.csv and .json")


def summary(s: dict, task: str) -> str:
    if task == "translate":
        return f"BLEU {s['bleu']:5.1f}  chrF++ {s['chrf']:5.1f}"
    lenient = f"  WER lenient {s['wer_lenient']:5.1f}%" if s.get("wer_lenient") is not None else ""
    return f"WER {s['wer']:5.1f}%  accuracy {s['accuracy']:5.1f}%  CER {s['cer']:5.1f}%  wrong {s['substitutions']} missing {s['deletions']} extra {s['insertions']}{lenient}"


if __name__ == "__main__":
    main()
