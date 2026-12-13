// Speaker reframing: 16:9 → 9:16 (or any narrower aspect) by moving a crop window across the
// source. Pipeline: raw face detections → tracks → speaker↔face mapping (mouth motion vs. who is
// talking) → a camera path with dead zone, smoothing, debounced speaker switches and hard cuts.
// All coordinates are normalised to the source frame (0–1) so the path is resolution independent.

import { lastStartedIndex } from "./captions/paging";
import type { Word } from "./types";

export interface FaceBox {
  /** Top-left corner and size, normalised to the source frame. */
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
  /** Lower-face pixel change since the previous sample (0–1). Higher while talking. */
  mouth?: number;
}

export interface FaceSample {
  tMs: number;
  faces: FaceBox[];
}

export interface TrackPoint {
  tMs: number;
  cx: number;
  cy: number;
  w: number;
  mouth: number | null;
}

export interface FaceTrack {
  id: string;
  points: TrackPoint[];
  /** Median centre and width over the track, used as a fallback position. */
  cx: number;
  cy: number;
  w: number;
}

export interface Keyframe {
  tMs: number;
  /** Centre of the crop window, normalised to source width. */
  cx: number;
}

export interface CropPath {
  /** Crop window size as a fraction of the source frame. */
  width: number;
  height: number;
  keyframes: Keyframe[];
}

export interface TrackOptions {
  /** Max centre movement between consecutive samples, as a fraction of frame width. */
  maxJump: number;
  /** A track not seen for this long is closed. */
  maxMissMs: number;
  /** Tracks present in fewer than this fraction of samples are dropped (false positives, passers-by). */
  minPresence: number;
}

const DEFAULT_TRACK_OPTIONS: TrackOptions = { maxJump: 0.12, maxMissMs: 1500, minPresence: 0.08 };

export function trackFaces(samples: FaceSample[], options: Partial<TrackOptions> = {}): FaceTrack[] {
  const opts = { ...DEFAULT_TRACK_OPTIONS, ...options };
  const tracks: { points: TrackPoint[] }[] = [];

  for (const sample of samples) {
    const open = tracks.filter((t) => sample.tMs - t.points[t.points.length - 1].tMs <= opts.maxMissMs);
    const faces = sample.faces.map((f) => ({ cx: f.x + f.w / 2, cy: f.y + f.h / 2, w: f.w, mouth: f.mouth ?? null }));

    // Greedy association: closest (track, face) pairs first.
    const pairs: { t: number; f: number; d: number }[] = [];
    open.forEach((track, ti) => {
      const last = track.points[track.points.length - 1];
      faces.forEach((f, fi) => {
        const d = Math.hypot(f.cx - last.cx, f.cy - last.cy);
        if (d <= opts.maxJump) pairs.push({ t: ti, f: fi, d });
      });
    });
    pairs.sort((a, b) => a.d - b.d);
    const usedT = new Set<number>();
    const usedF = new Set<number>();
    for (const p of pairs) {
      if (usedT.has(p.t) || usedF.has(p.f)) continue;
      usedT.add(p.t);
      usedF.add(p.f);
      open[p.t].points.push({ tMs: sample.tMs, ...faces[p.f] });
    }
    faces.forEach((f, fi) => {
      if (!usedF.has(fi)) tracks.push({ points: [{ tMs: sample.tMs, ...f }] });
    });
  }

  const minPoints = Math.max(2, Math.ceil(samples.length * opts.minPresence));
  return tracks
    .filter((t) => t.points.length >= minPoints)
    .map((t) => ({
      points: t.points,
      cx: median(t.points.map((p) => p.cx)),
      cy: median(t.points.map((p) => p.cy)),
      w: median(t.points.map((p) => p.w)),
    }))
    .sort((a, b) => a.cx - b.cx)
    .map((t, i) => ({ id: `face_${i}`, ...t }));
}

/**
 * Maps each diarised speaker to the face that is talking while they talk. With mouth-motion data
 * this is a contrast score (mouth activity while the speaker talks minus while they don't); without
 * it, speakers in order of first appearance take the most-present faces from left to right.
 */
export function assignSpeakers(tracks: FaceTrack[], words: Word[], speakers: string[]): Record<string, string | null> {
  const result: Record<string, string | null> = Object.fromEntries(speakers.map((s) => [s, null]));
  if (!tracks.length || !speakers.length) return result;

  const hasMouth = tracks.some((t) => t.points.some((p) => p.mouth !== null));
  const pairs: { speaker: string; track: string; score: number }[] = [];

  if (hasMouth) {
    for (const track of tracks) {
      for (const speaker of speakers) {
        const on: number[] = [];
        const off: number[] = [];
        for (const p of track.points) {
          if (p.mouth === null) continue;
          (speakerAt(words, p.tMs) === speaker ? on : off).push(p.mouth);
        }
        if (on.length >= 3) pairs.push({ speaker, track: track.id, score: mean(on) - (off.length ? mean(off) : 0) });
      }
    }
    pairs.sort((a, b) => b.score - a.score);
    const used = new Set<string>();
    for (const p of pairs) {
      if (p.score <= 0 || used.has(p.track) || result[p.speaker]) continue;
      result[p.speaker] = p.track;
      used.add(p.track);
    }
  }

  // Fill whatever the contrast score could not decide.
  const free = tracks
    .filter((t) => !Object.values(result).includes(t.id))
    .sort((a, b) => b.points.length - a.points.length)
    .slice(0, speakers.filter((s) => !result[s]).length)
    .sort((a, b) => a.cx - b.cx);
  for (const s of speakers) if (!result[s] && free.length) result[s] = free.shift()!.id;
  return result;
}

export interface CropPathOptions {
  stepMs: number;
  /** A new speaker must talk this long before the camera switches to them. */
  switchAfterMs: number;
  /** Minimum time on one subject before another switch. */
  minShotMs: number;
  /** Subject movement smaller than this (fraction of source width) does not move the camera. */
  deadZone: number;
  /** Per-step easing toward the subject (0–1). */
  follow: number;
  /** After this much silence the camera keeps its last subject. */
  holdMs: number;
}

const DEFAULT_PATH_OPTIONS: CropPathOptions = { stepMs: 100, switchAfterMs: 400, minShotMs: 1500, deadZone: 0.03, follow: 0.18, holdMs: 1500 };

export interface CropPathInput {
  durationMs: number;
  /** Source and output sizes; only the aspect ratios matter. */
  source: { width: number; height: number };
  target: { width: number; height: number };
  words: Word[];
  tracks: FaceTrack[];
  speakerTrack: Record<string, string | null>;
}

export function computeCropPath(input: CropPathInput, options: Partial<CropPathOptions> = {}): CropPath {
  const opts = { ...DEFAULT_PATH_OPTIONS, ...options };
  const { width, height } = cropSize(input.source, input.target);
  const half = width / 2;
  const clampX = (x: number) => Math.min(1 - half, Math.max(half, x));

  if (width >= 1 || !input.tracks.length) {
    return { width, height, keyframes: [{ tMs: 0, cx: 0.5 }] };
  }

  const byId = new Map(input.tracks.map((t) => [t.id, t]));
  // With exactly one face, follow it whoever is talking.
  const soloTrack = input.tracks.length === 1 ? input.tracks[0] : null;
  const subjectX = (trackId: string | null, t: number): number | null => {
    const track = trackId ? byId.get(trackId) : soloTrack;
    return track ? positionAt(track, t) : null;
  };

  let shotTrack: string | null = soloTrack?.id ?? mostPresent(input.tracks).id;
  let shotStart = 0;
  let pending: { track: string; since: number } | null = null;
  let cam = clampX(subjectX(shotTrack, 0) ?? 0.5);
  const keyframes: Keyframe[] = [{ tMs: 0, cx: cam }];

  for (let t = opts.stepMs; t <= input.durationMs; t += opts.stepMs) {
    const speaker = speakerAt(input.words, t, opts.holdMs);
    const wanted = speaker ? (input.speakerTrack[speaker] ?? null) : null;

    if (wanted && wanted !== shotTrack) {
      if (!pending || pending.track !== wanted) pending = { track: wanted, since: t };
      if (t - pending.since >= opts.switchAfterMs && t - shotStart >= opts.minShotMs) {
        shotTrack = wanted;
        shotStart = t;
        pending = null;
        const target = clampX(subjectX(shotTrack, t) ?? cam);
        // Far-apart subjects get a hard cut (like a multicam edit); close ones a quick pan.
        if (Math.abs(target - cam) > half * 0.6) {
          keyframes.push({ tMs: t - 1, cx: cam });
          cam = target;
          keyframes.push({ tMs: t, cx: cam });
          continue;
        }
      }
    } else {
      pending = null;
    }

    const target = subjectX(shotTrack, t);
    if (target !== null) {
      const goal = clampX(target);
      if (Math.abs(goal - cam) > opts.deadZone) cam = clampX(cam + (goal - cam) * opts.follow);
    }
    keyframes.push({ tMs: t, cx: cam });
  }

  return { width, height, keyframes: simplifyKeyframes(keyframes, 0.0015) };
}

/** Crop window that fills the target aspect, as fractions of the source frame. */
export function cropSize(source: { width: number; height: number }, target: { width: number; height: number }) {
  const srcAspect = source.width / source.height;
  const dstAspect = target.width / target.height;
  return dstAspect < srcAspect ? { width: dstAspect / srcAspect, height: 1 } : { width: 1, height: srcAspect / dstAspect };
}

/** Linear interpolation of the camera path at `t`. */
export function cropXAt(keyframes: Keyframe[], t: number): number {
  if (!keyframes.length) return 0.5;
  if (t <= keyframes[0].tMs) return keyframes[0].cx;
  for (let i = 1; i < keyframes.length; i++) {
    const b = keyframes[i];
    if (t <= b.tMs) {
      const a = keyframes[i - 1];
      return a.cx + ((t - a.tMs) / Math.max(1, b.tMs - a.tMs)) * (b.cx - a.cx);
    }
  }
  return keyframes[keyframes.length - 1].cx;
}

/** Ramer–Douglas–Peucker on (t, cx); keeps hard cuts because their endpoints are 1 ms apart. */
export function simplifyKeyframes(points: Keyframe[], epsilon: number): Keyframe[] {
  if (points.length <= 2) return points;
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [lo, hi] = stack.pop()!;
    let worst = -1;
    let worstD = epsilon;
    for (let i = lo + 1; i < hi; i++) {
      const expected = points[lo].cx + ((points[i].tMs - points[lo].tMs) / (points[hi].tMs - points[lo].tMs)) * (points[hi].cx - points[lo].cx);
      const d = Math.abs(points[i].cx - expected);
      if (d > worstD) {
        worst = i;
        worstD = d;
      }
    }
    if (worst > 0) {
      keep[worst] = true;
      stack.push([lo, worst], [worst, hi]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

/** Speaker of the most recent word at `t`, or null after `holdMs` of silence. */
export function speakerAt(words: Word[], t: number, holdMs = 0): string | null {
  const i = lastStartedIndex(words, t);
  if (i < 0) return null;
  return t - words[i].endMs <= holdMs ? words[i].speaker : null;
}

function positionAt(track: FaceTrack, t: number): number {
  const pts = track.points;
  let lo = 0;
  let hi = pts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pts[mid].tMs <= t) lo = mid;
    else hi = mid - 1;
  }
  const near = pts[lo];
  return Math.abs(near.tMs - t) <= 1000 ? near.cx : track.cx;
}

function mostPresent(tracks: FaceTrack[]): FaceTrack {
  return tracks.reduce((a, b) => (b.points.length > a.points.length ? b : a));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
