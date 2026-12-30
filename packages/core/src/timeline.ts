// The editor's timeline: what plays, in what order, and what sits on top of it. Pure functions over
// plain data, shared by the editor (preview and editing), the API (validation) and the render worker,
// so an export is exactly what the preview showed.
//
//   main track   Segment[]       pieces of the source video, played back to back in array order. Each
//                                piece is independent: it can be moved, trimmed, split, copied, muted
//                                or reframed without touching the others. There are never gaps.
//   other tracks TimelineItem[]  text, pictures/video overlays and audio, placed freely in timeline time.
//
// Two clocks: *source* time (position in the uploaded video; words and AI clips use it) and *timeline*
// time (position in the edited result; the playhead and items use it).

import { mergeRanges } from "./edl";
import { sameLook, type Look } from "./look";
import type { AspectRatio, CaptionStyle, ClipLayout, Range, Word } from "./types";

/** A piece of the source video. startMs/endMs are source time. */
export interface Segment extends Range {
  id: string;
  /** 0–2; 1 = as recorded. */
  volume: number;
  /** Horizontal centre of the crop (0–1); null follows the speaker automatically. */
  frameX: number | null;
  /** Colour filter; absent = as recorded. */
  look?: Look | null;
}

export type TrackKind = "TEXT" | "OVERLAY" | "AUDIO";

interface ItemBase extends Range {
  id: string;
  kind: TrackKind;
  /** Lane within its kind, 0-based. Higher overlay and text lanes are drawn on top. */
  track: number;
}

export interface TextItem extends ItemBase {
  kind: "TEXT";
  text: string;
  /** Centre of the text in the frame (0–1). */
  x: number;
  y: number;
  /** Against a 1080 px short edge, like caption sizes. */
  sizePx: number;
  color: string;
  background: string | null;
  fontFamily: string;
}

export interface OverlayItem extends ItemBase {
  kind: "OVERLAY";
  assetId: string;
  media: "video" | "image";
  /** Where in the asset it starts playing (video only). */
  trimMs: number;
  /** Fills the whole frame; otherwise it is `w` of the frame's width, centred on x/y. */
  full: boolean;
  x: number;
  y: number;
  w: number;
  opacity: number;
  volume: number;
}

export interface AudioItem extends ItemBase {
  kind: "AUDIO";
  assetId: string;
  trimMs: number;
  volume: number;
}

export type TimelineItem = TextItem | OverlayItem | AudioItem;

/** An uploaded picture, video or sound that items point at. */
export interface ProjectAsset {
  id: string;
  name: string;
  type: "video" | "image" | "audio";
  url: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
}

/** Everything the editor saves. */
export interface EditorDoc {
  version: 1;
  segments: Segment[];
  items: TimelineItem[];
  /** Corrected spellings by word id. */
  wordEdits: Record<string, string>;
  style: CaptionStyle;
  captions: boolean;
  aspectRatio: AspectRatio;
  layout: ClipLayout;
  watermark: boolean;
  /** Lanes switched off (hidden or muted), e.g. "TEXT:0", "AUDIO:1", "VIDEO". */
  offTracks: string[];
}

export const MIN_PIECE_MS = 100;
/** The main track's key in `offTracks`: switching it off mutes the source audio. */
export const VIDEO_TRACK = "VIDEO";
export const trackKey = (kind: TrackKind, track: number) => `${kind}:${track}`;
export const isTrackOff = (offTracks: string[], item: TimelineItem) => offTracks.includes(trackKey(item.kind, item.track));

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const len = (r: Range) => r.endMs - r.startMs;

export type NewId = () => string;

// ── Main track ─────────────────────────────────────────────────────────────────────────────────

export const wholeVideo = (durationMs: number, id = "seg_0"): Segment[] => (durationMs > 0 ? [{ id, startMs: 0, endMs: durationMs, volume: 1, frameX: null }] : []);

export const timelineDuration = (segments: Range[]): number => segments.reduce((sum, s) => sum + len(s), 0);

export interface PlacedSegment extends Segment {
  index: number;
  /** Timeline position. */
  at: number;
  until: number;
}

export function placeSegments(segments: Segment[]): PlacedSegment[] {
  let at = 0;
  return segments.map((s, index) => {
    const placed = { ...s, index, at, until: at + len(s) };
    at = placed.until;
    return placed;
  });
}

/** The segment playing at timeline time `t` and the matching source time. Past the end: the last frame. */
export function locate(segments: Segment[], t: number): { segment: Segment; index: number; at: number; sourceMs: number } | null {
  let at = 0;
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index];
    const last = index === segments.length - 1;
    if (t < at + len(segment) || last) return { segment, index, at, sourceMs: clamp(segment.startMs + (t - at), segment.startMs, segment.endMs) };
    at += len(segment);
  }
  return null;
}

/** Timeline time of a moment in the source, or null where it was cut. `preferId` settles duplicates. */
export function sourceToTimeline(segments: Segment[], sourceMs: number, preferId?: string): number | null {
  let first: number | null = null;
  for (const p of placeSegments(segments)) {
    if (sourceMs < p.startMs || sourceMs >= p.endMs) continue;
    const t = p.at + (sourceMs - p.startMs);
    if (p.id === preferId) return t;
    first ??= t;
  }
  return first;
}

/** Splits whatever plays at `t`. Null when the cut would leave a sliver. The left part keeps its id. */
export function splitSegments(segments: Segment[], t: number, newId: NewId): Segment[] | null {
  const hit = locate(segments, t);
  if (!hit || hit.sourceMs - hit.segment.startMs < MIN_PIECE_MS || hit.segment.endMs - hit.sourceMs < MIN_PIECE_MS) return null;
  const cut = Math.round(hit.sourceMs);
  return segments.flatMap((s, i) => (i === hit.index ? [{ ...s, endMs: cut }, { ...s, id: newId(), startMs: cut }] : [s]));
}

/** Removes parts of the source from every segment that plays them (deleted words, pauses, fillers). */
export function removeFromSource(segments: Segment[], ranges: Range[], newId: NewId): Segment[] {
  const cuts = mergeRanges(ranges);
  return segments.flatMap((s) => {
    const kept: Range[] = [];
    let cursor = s.startMs;
    for (const c of cuts) {
      if (c.endMs <= cursor || c.startMs >= s.endMs) continue;
      if (c.startMs > cursor) kept.push({ startMs: cursor, endMs: c.startMs });
      cursor = Math.max(cursor, c.endMs);
    }
    if (cursor < s.endMs) kept.push({ startMs: cursor, endMs: s.endMs });
    // An untouched segment keeps its identity; slivers shorter than a frame would only flash.
    return kept.filter((k) => len(k) >= 40).map((k, i) => ({ ...s, ...k, id: i === 0 ? s.id : newId() }));
  });
}

/**
 * Puts a cut part of the source back where it belongs: joined to the piece that ends or starts there,
 * else as its own piece after whatever comes before it in the source.
 */
export function restoreToSource(segments: Segment[], sourceMs: number, durationMs: number, newId: NewId): Segment[] {
  if (segments.some((s) => sourceMs >= s.startMs && sourceMs < s.endMs)) return segments;
  const covered = mergeRanges(segments);
  const gap = {
    startMs: covered.filter((r) => r.endMs <= sourceMs).at(-1)?.endMs ?? 0,
    endMs: covered.find((r) => r.startMs > sourceMs)?.startMs ?? durationMs,
  };
  const before = segments.findIndex((s) => s.endMs === gap.startMs);
  const after = segments.findIndex((s) => s.startMs === gap.endMs);
  const joins = before >= 0 && after === before + 1 && segments[before].volume === segments[after].volume && segments[before].frameX === segments[after].frameX && sameLook(segments[before].look, segments[after].look);
  if (joins) return segments.flatMap((s, i) => (i === before ? [{ ...s, endMs: segments[after].endMs }] : i === after ? [] : [s]));
  if (before >= 0) return segments.map((s, i) => (i === before ? { ...s, endMs: gap.endMs } : s));
  if (after >= 0) return segments.map((s, i) => (i === after ? { ...s, startMs: gap.startMs } : s));
  const at = segments.findLastIndex((s) => s.endMs <= gap.startMs) + 1;
  return [...segments.slice(0, at), { id: newId(), ...gap, volume: 1, frameX: null }, ...segments.slice(at)];
}

/** Moves one edge of a piece; the pieces after it close up. `edgeMs` is the new source time of the edge. */
export function trimSegment(segments: Segment[], id: string, edge: "start" | "end", edgeMs: number, durationMs: number): Segment[] {
  return segments.map((s) => {
    if (s.id !== id) return s;
    return edge === "start" ? { ...s, startMs: Math.round(clamp(edgeMs, 0, s.endMs - MIN_PIECE_MS)) } : { ...s, endMs: Math.round(clamp(edgeMs, s.startMs + MIN_PIECE_MS, durationMs)) };
  });
}

/** Moves pieces (kept in their current order) so they start before the piece now at `toIndex`. */
export function moveSegments(segments: Segment[], ids: Set<string>, toIndex: number): Segment[] {
  const moving = segments.filter((s) => ids.has(s.id));
  const before = segments.slice(0, toIndex).filter((s) => !ids.has(s.id));
  const after = segments.slice(toIndex).filter((s) => !ids.has(s.id));
  return [...before, ...moving, ...after];
}

/** Copies pieces, each copy right after its original. */
export function duplicateSegments(segments: Segment[], ids: Set<string>, newId: NewId): { segments: Segment[]; copies: string[] } {
  const copies: string[] = [];
  const out = segments.flatMap((s) => {
    if (!ids.has(s.id)) return [s];
    const copy = { ...s, id: newId() };
    copies.push(copy.id);
    return [s, copy];
  });
  return { segments: out, copies };
}

/** The part of the timeline that plays a source range (an AI clip), or null if it was cut away. */
export function timelineRangeOf(segments: Segment[], range: Range): Range | null {
  const hits = placeSegments(segments).filter((p) => p.startMs < range.endMs && p.endMs > range.startMs);
  if (!hits.length) return null;
  const at = (p: PlacedSegment, src: number) => p.at + clamp(src, p.startMs, p.endMs) - p.startMs;
  return { startMs: Math.min(...hits.map((p) => at(p, range.startMs))), endMs: Math.max(...hits.map((p) => at(p, range.endMs))) };
}

/** Parts of the segments inside a source range, in timeline order (exporting one AI clip). */
export function segmentsWithin(segments: Segment[], range: Range): Segment[] {
  return segments.map((s) => ({ ...s, startMs: Math.max(s.startMs, range.startMs), endMs: Math.min(s.endMs, range.endMs) })).filter((s) => len(s) >= 40);
}

/** Joins neighbours that already continue each other, so a split with nothing removed is seamless. */
export function joinSegments(segments: Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const s of segments) {
    const last = out[out.length - 1];
    if (last && last.endMs === s.startMs && last.volume === s.volume && last.frameX === s.frameX && sameLook(last.look, s.look)) last.endMs = s.endMs;
    else out.push({ ...s });
  }
  return out;
}

/** Words as captions show them: corrected spellings, minus words whose correction is blank (hidden). */
export function applyWordEdits(words: Word[], edits: Record<string, string>): Word[] {
  if (!Object.keys(edits).length) return words;
  return words.flatMap((w) => {
    const text = edits[w.id];
    return text === undefined ? [w] : text.trim() ? [{ ...w, text: text.trim() }] : [];
  });
}

// ── Items ──────────────────────────────────────────────────────────────────────────────────────

export const overlaps = (a: Range, b: Range) => a.startMs < b.endMs && b.startMs < a.endMs;

/** The lane an item can go on without covering another: the wanted one if it is free, else the next free one. */
export function freeTrack(items: TimelineItem[], kind: TrackKind, range: Range, wanted = 0, ignore: Set<string> = new Set()): number {
  const busy = (track: number) => items.some((i) => i.kind === kind && i.track === track && !ignore.has(i.id) && overlaps(i, range));
  let track = wanted;
  while (busy(track)) track++;
  return track;
}

/** Renumbers lanes so none is empty (after deleting or moving the last item off one). */
export function compactTracks(items: TimelineItem[], offTracks: string[]): { items: TimelineItem[]; offTracks: string[] } {
  const map = new Map<string, string>();
  const out = new Map<string, number>();
  for (const kind of ["TEXT", "OVERLAY", "AUDIO"] as const) {
    [...new Set(items.filter((i) => i.kind === kind).map((i) => i.track))]
      .sort((a, b) => a - b)
      .forEach((track, n) => {
        out.set(trackKey(kind, track), n);
        map.set(trackKey(kind, track), trackKey(kind, n));
      });
  }
  return {
    items: items.map((i) => {
      const track = out.get(trackKey(i.kind, i.track))!;
      return track === i.track ? i : { ...i, track };
    }),
    offTracks: offTracks.flatMap((k) => (k === VIDEO_TRACK ? [k] : (map.get(k) ?? []))),
  };
}

const playsMedia = (i: TimelineItem): i is AudioItem | OverlayItem => i.kind === "AUDIO" || (i.kind === "OVERLAY" && i.media === "video");

export function splitItem(item: TimelineItem, t: number, newId: NewId): [TimelineItem, TimelineItem] | null {
  const cut = Math.round(t);
  if (cut - item.startMs < MIN_PIECE_MS || item.endMs - cut < MIN_PIECE_MS) return null;
  const right = { ...item, id: newId(), startMs: cut };
  if (playsMedia(right)) right.trimMs += cut - item.startMs;
  return [{ ...item, endMs: cut }, right];
}

/** Moves one edge of an item. Media can't be stretched past what the file holds. */
export function trimItem(item: TimelineItem, edge: "start" | "end", t: number, assetDurationMs: number | null): TimelineItem {
  if (edge === "end") {
    const max = playsMedia(item) && assetDurationMs !== null ? item.startMs + Math.max(MIN_PIECE_MS, assetDurationMs - item.trimMs) : Infinity;
    return { ...item, endMs: Math.round(clamp(t, item.startMs + MIN_PIECE_MS, max)) };
  }
  const min = playsMedia(item) ? Math.max(0, item.startMs - item.trimMs) : 0;
  const startMs = Math.round(clamp(t, min, item.endMs - MIN_PIECE_MS));
  return playsMedia(item) ? { ...item, startMs, trimMs: item.trimMs + (startMs - item.startMs) } : { ...item, startMs };
}

/**
 * Keeps text and overlays on the moment they were placed on when the main track changes under them:
 * delete two seconds at the start and a title over the third sentence stays on the third sentence.
 * Audio (music) isn't tied to a moment and stays put.
 */
export function relinkItems(items: TimelineItem[], before: Segment[], after: Segment[]): TimelineItem[] {
  if (before === after || !after.length) return items;
  const end = timelineDuration(before);
  return items.map((item) => {
    if (item.kind === "AUDIO" || item.startMs >= end) return item;
    const hit = locate(before, item.startMs);
    if (!hit) return item;
    // If its moment was cut, it moves to the next thing that still plays from the same piece onwards.
    const next = sourceToTimeline(after, hit.sourceMs, hit.segment.id) ?? placeSegments(after).find((p) => p.startMs >= hit.sourceMs)?.at ?? null;
    if (next === null || Math.round(next) === item.startMs) return item;
    const startMs = Math.round(next);
    return { ...item, startMs, endMs: startMs + len(item) };
  });
}

/** Snaps `t` to the nearest point within `tolerance`; returns the point used so the UI can show it. */
export function snap(t: number, points: number[], tolerance: number): { t: number; point: number | null } {
  let point: number | null = null;
  let best = tolerance;
  for (const p of points) {
    const d = Math.abs(p - t);
    if (d <= best) {
      best = d;
      point = p;
    }
  }
  return { t: point ?? t, point };
}

/**
 * Items as they fall in an export: cut to the exported part of the timeline and re-timed to start at 0.
 * `parts` are timeline ranges in playing order.
 */
export function sliceItems(items: TimelineItem[], parts: Range[]): TimelineItem[] {
  const joined: { from: Range; at: number }[] = [];
  let at = 0;
  for (const p of parts) {
    const last = joined[joined.length - 1];
    if (last && last.from.endMs === p.startMs) last.from = { startMs: last.from.startMs, endMs: p.endMs };
    else joined.push({ from: { ...p }, at });
    at += len(p);
  }
  return items.flatMap((item) =>
    joined.flatMap(({ from, at }, n) => {
      const startMs = Math.max(item.startMs, from.startMs);
      const endMs = Math.min(item.endMs, from.endMs);
      if (endMs - startMs < 40) return [];
      const moved = { ...item, id: n ? `${item.id}-${n}` : item.id, startMs: startMs - from.startMs + at, endMs: endMs - from.startMs + at };
      if (playsMedia(moved)) moved.trimMs += startMs - item.startMs;
      return [moved];
    }),
  );
}

/** Where a set of segments sits on the timeline, limited to a source range when exporting one clip. */
export function timelineParts(segments: Segment[], range?: Range | null): Range[] {
  return placeSegments(segments).flatMap((p) => {
    const startMs = Math.max(p.startMs, range?.startMs ?? 0);
    const endMs = Math.min(p.endMs, range?.endMs ?? Infinity);
    return endMs - startMs >= 40 ? [{ startMs: p.at + startMs - p.startMs, endMs: p.at + endMs - p.startMs }] : [];
  });
}
