// Render planning shared by both render engines (FFmpeg and Remotion): which source ranges survive
// the edit, where every word and crop keyframe lands on the output timeline, and the output size.

import { ASPECT_RATIOS, type AspectRatio, type Range, type Word } from "./types";
import { mergeRanges, sourceToOutput } from "./edl";
import { cropXAt, type Keyframe } from "./reframe";

/** Source ranges that are kept, in order. `scope` limits the render to one clip. */
export function keepSegments(cuts: Range[], durationMs: number, scope?: Range): Range[] {
  const from = Math.max(0, scope?.startMs ?? 0);
  const to = Math.min(durationMs, scope?.endMs ?? durationMs);
  const keep: Range[] = [];
  let cursor = from;
  for (const cut of mergeRanges(cuts)) {
    if (cut.endMs <= cursor) continue;
    if (cut.startMs >= to) break;
    if (cut.startMs > cursor) keep.push({ startMs: cursor, endMs: cut.startMs });
    cursor = Math.max(cursor, cut.endMs);
  }
  if (cursor < to) keep.push({ startMs: cursor, endMs: to });
  // Sub-frame slivers only produce glitches.
  return keep.filter((r) => r.endMs - r.startMs >= 40);
}

/** The cuts implied by a keep list (inverse of keepSegments), for reusing source→output maths. */
export function cutsFromKeep(keep: Range[], durationMs: number): Range[] {
  const cuts: Range[] = [];
  let cursor = 0;
  for (const k of keep) {
    if (k.startMs > cursor) cuts.push({ startMs: cursor, endMs: k.startMs });
    cursor = k.endMs;
  }
  if (cursor < durationMs) cuts.push({ startMs: cursor, endMs: durationMs });
  return cuts;
}

export function outputDurationOf(keep: Range[]): number {
  return keep.reduce((s, k) => s + (k.endMs - k.startMs), 0);
}

/** Words fully inside the kept ranges, re-timed onto the output timeline. */
export function outputWords(words: Word[], keep: Range[], durationMs: number): Word[] {
  const cuts = cutsFromKeep(keep, durationMs);
  return words
    .filter((w) => keep.some((k) => (w.startMs + w.endMs) / 2 >= k.startMs && (w.startMs + w.endMs) / 2 < k.endMs))
    .map((w, i) => ({
      ...w,
      index: i,
      startMs: sourceToOutput(cuts, w.startMs),
      endMs: Math.max(sourceToOutput(cuts, w.startMs) + 40, sourceToOutput(cuts, w.endMs)),
    }));
}

/** Crop path re-timed onto the output timeline; each edit point becomes a 1 ms hard cut. */
export function remapKeyframes(keyframes: Keyframe[], keep: Range[]): Keyframe[] {
  const out: Keyframe[] = [];
  let offset = 0;
  keep.forEach((k, i) => {
    const inside = keyframes.filter((f) => f.tMs > k.startMs && f.tMs < k.endMs);
    const start = offset;
    if (i > 0) out.push({ tMs: start, cx: cropXAt(keyframes, k.startMs) });
    else out.push({ tMs: 0, cx: cropXAt(keyframes, k.startMs) });
    for (const f of inside) out.push({ tMs: start + (f.tMs - k.startMs), cx: f.cx });
    offset += k.endMs - k.startMs;
    out.push({ tMs: Math.max(start, offset - 1), cx: cropXAt(keyframes, k.endMs) });
  });
  return out;
}

export type Resolution = 720 | 1080 | 1440 | 2160;

/** Output size where `resolution` is the short edge (1080 → 1080×1920 for 9:16). Always even. */
export function outputSize(aspect: AspectRatio, resolution: Resolution): { width: number; height: number } {
  const { w, h } = ASPECT_RATIOS[aspect];
  const even = (n: number) => Math.round(n / 2) * 2;
  return w <= h ? { width: resolution, height: even((resolution * h) / w) } : { width: even((resolution * w) / h), height: resolution };
}
