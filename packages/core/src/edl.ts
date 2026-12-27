// Edit decision list (EDL) maths. The source media is never modified: the output timeline is
// the source minus the active cut ranges. Shared by the preview player, the transcript editor,
// subtitle export and (in Phase 3) the render worker.

import type { EditDecision, Range, Word } from "./types";

/** Sorts and merges overlapping or touching ranges. */
export function mergeRanges(ranges: Range[]): Range[] {
  const sorted = ranges
    .filter((r) => r.endMs > r.startMs)
    .map((r) => ({ startMs: r.startMs, endMs: r.endMs }))
    .sort((a, b) => a.startMs - b.startMs);
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.startMs <= last.endMs) last.endMs = Math.max(last.endMs, r.endMs);
    else out.push(r);
  }
  return out;
}

export function activeRanges(cuts: EditDecision[]): Range[] {
  return mergeRanges(cuts.filter((c) => c.isActive));
}

/** The merged cut containing `t` (start inclusive, end exclusive), if any. */
export function findCutAt(ranges: Range[], t: number): Range | undefined {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = ranges[mid];
    if (t < r.startMs) hi = mid - 1;
    else if (t >= r.endMs) lo = mid + 1;
    else return r;
  }
  return undefined;
}

/** If `t` falls inside a cut, returns the cut's end; otherwise `t`. Ranges must be merged. */
export function skipCuts(ranges: Range[], t: number): number {
  return findCutAt(ranges, t)?.endMs ?? t;
}

/** Maps a source time to the output timeline. Times inside a cut map to the cut's start. */
export function sourceToOutput(ranges: Range[], t: number): number {
  let removed = 0;
  for (const r of ranges) {
    if (r.startMs >= t) break;
    removed += Math.min(r.endMs, t) - r.startMs;
  }
  return t - removed;
}

export function outputDuration(ranges: Range[], durationMs: number): number {
  return sourceToOutput(ranges, durationMs);
}

export function isWordCut(ranges: Range[], word: Word): boolean {
  return findCutAt(ranges, (word.startMs + word.endMs) / 2) !== undefined;
}

/**
 * Source range removed when words i..j are deleted in the transcript. The cut extends to the
 * next word's start so the pause after the deleted words goes with them.
 */
export function rangeForWords(words: Word[], i: number, j: number, durationMs: number): Range {
  const [a, b] = i <= j ? [i, j] : [j, i];
  const next = words[b + 1];
  return { startMs: words[a].startMs, endMs: next ? next.startMs : Math.max(words[b].endMs, durationMs) };
}

/** What the Clipper removes with one switch: filler words and pauses long enough to feel dead. */
export function cleanupCuts(words: Word[], durationMs: number): Range[] {
  const fillers = words.flatMap((w, i) => (w.isFiller ? [rangeForWords(words, i, i, durationMs)] : []));
  return mergeRanges([...fillers, ...detectSilences(words, durationMs, { minGapMs: 700, paddingMs: 120 })]);
}

export interface SilenceOptions {
  /** Gaps at least this long are cut. */
  minGapMs: number;
  /** Breathing room kept on each side of the gap. */
  paddingMs: number;
}

/** Silent gaps between words (plus leading/trailing silence) longer than the threshold. */
export function detectSilences(words: Word[], durationMs: number, opts: SilenceOptions): Range[] {
  const out: Range[] = [];
  const bounds = [{ endMs: 0 }, ...words, { startMs: durationMs, endMs: durationMs }];
  for (let k = 1; k < bounds.length; k++) {
    const gapStart = bounds[k - 1].endMs;
    const gapEnd = (bounds[k] as { startMs: number }).startMs;
    if (gapEnd - gapStart < opts.minGapMs) continue;
    const startMs = k === 1 ? gapStart : gapStart + opts.paddingMs;
    const endMs = k === bounds.length - 1 ? gapEnd : gapEnd - opts.paddingMs;
    if (endMs > startMs) out.push({ startMs, endMs });
  }
  return out;
}
