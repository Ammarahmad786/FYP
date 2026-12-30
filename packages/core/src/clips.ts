// Viral clip extraction, stage 1: enumerate sentence-aligned windows and score them with transparent
// heuristics. The LLM worker re-ranks the best candidates (stage 2), and blends its judgement with
// these scores, so clips still work offline and every score can be explained in the UI.

import { DANGLING_STARTS, HOOK_PHRASES, INTENSITY_WORDS, SENTENCE_END, STOPWORDS, normalizeToken } from "./text";
import { clipLines, type Sentence } from "./transcript";
import type { Range, ScoreBreakdown, Word } from "./types";

export interface ClipOptions {
  minMs: number;
  maxMs: number;
  /** Length the "standalone" score prefers; short-form sweet spot. */
  targetMs: number;
  maxClips: number;
  /** Two clips overlapping more than this (intersection / shorter clip) are duplicates. */
  maxOverlap: number;
}

export const DEFAULT_CLIP_OPTIONS: ClipOptions = { minMs: 15_000, maxMs: 60_000, targetMs: 35_000, maxClips: 8, maxOverlap: 0.25 };

export const SCORE_WEIGHTS: ScoreBreakdown = { hook: 0.3, emotion: 0.15, density: 0.2, pacing: 0.15, standalone: 0.2 };

export interface ClipCandidate {
  startMs: number;
  endMs: number;
  /** Inclusive word indices, always on sentence boundaries. */
  wordFrom: number;
  wordTo: number;
  text: string;
  breakdown: ScoreBreakdown;
  score: number;
  title: string;
  hook: string;
  hashtags: string[];
}

export type ClipLength = "short" | "minute";

/** Search window for a video. Short videos get proportionally shorter clips; a 40 s upload can still yield a 15 s highlight. */
export function clipWindow(durationMs: number, length: ClipLength = "short"): Pick<ClipOptions, "minMs" | "maxMs" | "targetMs"> {
  // "minute" makes highlights of about 60 s, once the video is long enough to choose from.
  if (length === "minute" && durationMs >= 75_000) return { minMs: 45_000, maxMs: 65_000, targetMs: 60_000 };
  const maxMs = Math.min(60_000, Math.max(12_000, durationMs * 0.6));
  return { minMs: Math.min(15_000, maxMs * 0.5), maxMs, targetMs: Math.min(35_000, maxMs * 0.7) };
}

/** Weighted 0–100 total of a breakdown. */
export function totalScore(b: ScoreBreakdown): number {
  const sum = (Object.keys(SCORE_WEIGHTS) as (keyof ScoreBreakdown)[]).reduce((s, k) => s + b[k] * SCORE_WEIGHTS[k], 0);
  return Math.round(sum);
}

export function generateCandidates(words: Word[], options: Partial<ClipOptions> = {}): ClipCandidate[] {
  const opts = { ...DEFAULT_CLIP_OPTIONS, ...options };
  const sentences = clipLines(words);
  const candidates: ClipCandidate[] = [];

  for (let i = 0; i < sentences.length; i++) {
    for (let j = i; j < sentences.length; j++) {
      const duration = sentences[j].endMs - sentences[i].startMs;
      if (duration > opts.maxMs) break;
      if (duration < opts.minMs) continue;
      candidates.push(scoreWindow(words, sentences.slice(i, j + 1), opts));
    }
  }
  return candidates;
}

/** Highest-scoring non-overlapping candidates, best first. */
export function selectClips(candidates: ClipCandidate[], options: Partial<ClipOptions> = {}): ClipCandidate[] {
  const opts = { ...DEFAULT_CLIP_OPTIONS, ...options };
  const picked: ClipCandidate[] = [];
  for (const c of [...candidates].sort((a, b) => b.score - a.score)) {
    if (picked.length >= opts.maxClips) break;
    if (picked.every((p) => overlapRatio(p, c) <= opts.maxOverlap)) picked.push(c);
  }
  return picked;
}

export function extractClips(words: Word[], options: Partial<ClipOptions> = {}): ClipCandidate[] {
  return selectClips(generateCandidates(words, options), options);
}

export function overlapRatio(a: { startMs: number; endMs: number }, b: { startMs: number; endMs: number }): number {
  const inter = Math.max(0, Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs));
  const shorter = Math.min(a.endMs - a.startMs, b.endMs - b.startMs);
  return shorter > 0 ? inter / shorter : 0;
}

export type HookKind = "NATURAL" | "INSIDE" | "ELSEWHERE";

/** One way to open a clip. `range` is the line played first; null plays the clip as it is. */
export interface HookOption {
  kind: HookKind;
  range: Range | null;
  text: string;
}

const HOOK_MIN_MS = 1200;
const HOOK_MAX_MS = 8000;

/**
 * Up to three openings for a clip: its own first line, the strongest line from later in the clip,
 * and the strongest line from the rest of the video. An option is left out when nothing fits.
 */
export function hookOptions(words: Word[], clip: Range): HookOption[] {
  const lines = clipLines(words, 600);
  const own = lines.find((l) => l.endMs > clip.startMs);
  const scored = lines
    .filter((l) => l.to - l.from >= 2 && l.endMs - l.startMs >= HOOK_MIN_MS && l.endMs - l.startMs <= HOOK_MAX_MS)
    .map((l) => {
      const spoken = words.slice(l.from, l.to + 1).filter((w) => !w.isFiller);
      return { line: l, score: hookScore(l, words) + 0.5 * emotionScore(spoken, spoken.map((w) => normalizeToken(w.text))) };
    })
    .sort((a, b) => b.score - a.score);
  const inside = scored.find(({ line }) => line !== own && line.startMs > clip.startMs && line.endMs <= clip.endMs)?.line;
  const elsewhere = scored.find(({ line }) => line.endMs <= clip.startMs || line.startMs >= clip.endMs)?.line;

  const option = (kind: HookKind, l: Sentence): HookOption => ({ kind, range: { startMs: l.startMs, endMs: l.endMs }, text: l.text });
  return [
    { kind: "NATURAL", range: null, text: own?.text ?? "" },
    ...(inside ? [option("INSIDE", inside)] : []),
    ...(elsewhere ? [option("ELSEWHERE", elsewhere)] : []),
  ];
}

/**
 * Moves a trimmed clip's edges to whole words, so no word is cut in half. An edge that was moved
 * always lands on a different word than before, however small the move (one press of an arrow key).
 */
export function snapToWords(words: Word[], range: Range, before: Range): Range {
  const snap = (t: number, old: number, edges: number[]) => {
    if (t === old) return old;
    const ahead = edges.filter((e) => (t > old ? e > old : e < old));
    return ahead.length ? ahead.reduce((best, e) => (Math.abs(e - t) < Math.abs(best - t) ? e : best)) : old;
  };
  const startMs = snap(range.startMs, before.startMs, words.map((w) => w.startMs));
  const endMs = snap(range.endMs, before.endMs, words.map((w) => w.endMs));
  return endMs > startMs ? { startMs, endMs } : before;
}

function scoreWindow(words: Word[], sentences: Sentence[], opts: ClipOptions): ClipCandidate {
  const first = sentences[0];
  const last = sentences[sentences.length - 1];
  const span = words.slice(first.from, last.to + 1);
  const spoken = span.filter((w) => !w.isFiller);
  const keys = spoken.map((w) => normalizeToken(w.text));
  const durationS = (last.endMs - first.startMs) / 1000;

  const breakdown: ScoreBreakdown = {
    hook: hookScore(first, words),
    emotion: emotionScore(spoken, keys),
    density: densityScore(span, spoken, keys),
    pacing: pacingScore(span, durationS),
    standalone: standaloneScore(first, last, words, last.endMs - first.startMs, opts),
  };
  const text = sentences.map((s) => s.text).join(" ");

  return {
    startMs: first.startMs,
    endMs: last.endMs,
    wordFrom: first.from,
    wordTo: last.to,
    text,
    breakdown,
    score: totalScore(breakdown),
    hook: truncate(first.text, 90),
    title: titleFrom(spoken) ?? truncate(first.text, 60),
    hashtags: hashtagsFrom(spoken),
  };
}

function hookScore(first: Sentence, words: Word[]): number {
  const opening = words.slice(first.from, Math.min(first.to + 1, first.from + 14));
  const text = opening.map((w) => w.text.toLowerCase()).join(" ");
  const firstKey = normalizeToken(opening[0]?.text ?? "");
  let s = 35;
  if (HOOK_PHRASES.some((p) => text.includes(p))) s += 25;
  if (/[?؟]/.test(first.text)) s += 15;
  if (/\d|million|billion|thousand|hundred|percent|\$/.test(text)) s += 15;
  if (/\byou\b|\byour\b/.test(text)) s += 10;
  const len = first.to - first.from + 1;
  if (len >= 4 && len <= 14) s += 10;
  if (DANGLING_STARTS.has(firstKey) || opening[0]?.isFiller) s -= 30;
  return clamp(s);
}

function emotionScore(spoken: Word[], keys: string[]): number {
  if (!spoken.length) return 0;
  const hits = keys.filter((k) => INTENSITY_WORDS.has(k)).length;
  const exclaim = spoken.filter((w) => /!$/.test(w.text)).length;
  const per100 = ((hits + exclaim * 1.5) / spoken.length) * 100;
  // ~6 loaded words per 100 already reads as a passionate take.
  return clamp(20 + per100 * 13);
}

function densityScore(span: Word[], spoken: Word[], keys: string[]): number {
  if (!span.length) return 0;
  const content = keys.filter((k) => k && !STOPWORDS.has(k)).length / Math.max(1, keys.length);
  const salience = mean(spoken.map((w) => w.keywordScore ?? 0));
  const fillerRatio = (span.length - spoken.length) / span.length;
  return clamp(content * 90 + salience * 60 - fillerRatio * 150);
}

function pacingScore(span: Word[], durationS: number): number {
  if (durationS <= 0) return 0;
  const wps = span.length / durationS;
  // Energetic short-form talk sits around 2.6–3.6 words/s.
  const rate = wps < 2.6 ? 100 - (2.6 - wps) * 45 : wps > 3.8 ? 100 - (wps - 3.8) * 35 : 100;
  let dead = 0;
  for (let i = 1; i < span.length; i++) dead += Math.max(0, span[i].startMs - span[i - 1].endMs - 700);
  const deadRatio = dead / (durationS * 1000);
  return clamp(rate - deadRatio * 250);
}

function standaloneScore(first: Sentence, last: Sentence, words: Word[], durationMs: number, opts: ClipOptions): number {
  let s = 60;
  const firstWord = words.slice(first.from, first.to + 1).find((w) => !w.isFiller);
  if (firstWord && DANGLING_STARTS.has(normalizeToken(firstWord.text))) s -= 30;
  if (SENTENCE_END.test(words[last.to].text)) s += 20;
  // Pauses before and after suggest topic boundaries.
  const before = first.from > 0 ? first.startMs - words[first.from - 1].endMs : 2000;
  const after = last.to + 1 < words.length ? words[last.to + 1].startMs - last.endMs : 2000;
  if (before > 600) s += 8;
  if (after > 600) s += 8;
  const off = Math.abs(durationMs - opts.targetMs) / opts.targetMs;
  s -= off * 30;
  return clamp(s);
}

function titleFrom(spoken: Word[]): string | null {
  const top = topKeywords(spoken, 3);
  if (!top.length) return null;
  return top.map((k) => k[0].toUpperCase() + k.slice(1)).join(" · ");
}

function hashtagsFrom(spoken: Word[]): string[] {
  return topKeywords(spoken, 4).map((k) => `#${k.replace(/'/g, "")}`);
}

function topKeywords(spoken: Word[], n: number): string[] {
  const best = new Map<string, number>();
  for (const w of spoken) {
    const k = normalizeToken(w.text);
    if (!k || !w.keywordScore) continue;
    best.set(k, Math.max(best.get(k) ?? 0, w.keywordScore));
  }
  return [...best.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k);
}

const clamp = (x: number) => Math.round(Math.min(100, Math.max(0, x)));
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
