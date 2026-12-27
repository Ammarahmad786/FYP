// Render planning shared by both render engines (FFmpeg and Remotion): which source ranges survive
// the edit, where every word and crop keyframe lands on the output timeline, and the output size.

import { ASPECT_RATIOS, type AspectRatio, type Range, type Word } from "./types";
import { mergeRanges } from "./edl";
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

/**
 * Everything a clip plays, in playing order: an optional opening line (`intro`, taken from anywhere
 * in the video), then the clip itself. The preview and the export both use this list.
 */
export function clipSegments(cuts: Range[], durationMs: number, clip?: Range, intro?: Range | null): Range[] {
  const body = keepSegments(cuts, durationMs, clip);
  // Without a clip left to introduce, the opening line alone would be a misleading render.
  return intro && body.length ? [...keepSegments(cuts, durationMs, intro), ...body] : body;
}

/**
 * Words inside the kept ranges, re-timed onto the output timeline. Ranges play in the order given
 * and may repeat a part of the source (a clip's opening line can come from inside the clip).
 */
export function outputWords(words: Word[], keep: Range[]): Word[] {
  const out: Word[] = [];
  const seen = new Map<string, number>();
  let offset = 0;
  for (const k of keep) {
    const at = (t: number) => offset + Math.min(Math.max(t, k.startMs), k.endMs) - k.startMs;
    for (const w of words) {
      const mid = (w.startMs + w.endMs) / 2;
      if (mid < k.startMs || mid >= k.endMs) continue;
      const startMs = at(w.startMs);
      out.push({ ...w, id: seen.has(w.id) ? `${w.id}-${seen.get(w.id)}` : w.id, index: out.length, startMs, endMs: Math.max(startMs + 40, at(w.endMs)) });
      seen.set(w.id, (seen.get(w.id) ?? 0) + 1);
    }
    offset += k.endMs - k.startMs;
  }
  return out;
}

/**
 * Crop path re-timed onto the output timeline; each edit point becomes a 1 ms hard cut. A piece with
 * its own `frameX` holds that framing instead of following the speaker.
 */
export function remapKeyframes(keyframes: Keyframe[], keep: (Range & { frameX?: number | null })[]): Keyframe[] {
  const out: Keyframe[] = [];
  let offset = 0;
  keep.forEach((k, i) => {
    const fixed = k.frameX ?? null;
    const cxAt = (t: number) => fixed ?? cropXAt(keyframes, t);
    const inside = fixed === null ? keyframes.filter((f) => f.tMs > k.startMs && f.tMs < k.endMs) : [];
    const start = offset;
    out.push({ tMs: i > 0 ? start : 0, cx: cxAt(k.startMs) });
    for (const f of inside) out.push({ tMs: start + (f.tMs - k.startMs), cx: f.cx });
    offset += k.endMs - k.startMs;
    out.push({ tMs: Math.max(start, offset - 1), cx: cxAt(k.endMs) });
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
