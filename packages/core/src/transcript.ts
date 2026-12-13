// Turns raw ASR output (Whisper or Deepgram) into the editor's Word model: monotonic timings,
// filler tags, keyword scores for B-roll / emphasis, and auto-emoji anchors.

import { FILLERS, KEYWORD_EMOJI, SENTENCE_END, STOPWORDS, normalizeToken } from "./text";
import type { Word } from "./types";

/** Provider-neutral word as returned by the ML service or a cloud ASR API. */
export interface RawWord {
  text: string;
  startMs: number;
  endMs: number;
  confidence: number;
  speaker?: string | null;
}

export interface Sentence {
  /** Inclusive word indices. */
  from: number;
  to: number;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string;
}

const MIN_WORD_MS = 40;
const DEFAULT_SPEAKER = "SPEAKER_00";

/** Cleans timings and annotates words. Output indices are dense and `id`s are stable (`w{index}`). */
export function enrichWords(raw: RawWord[]): Word[] {
  const cleaned = raw
    .map((w) => ({ ...w, text: w.text.trim() }))
    .filter((w) => w.text.length > 0)
    .sort((a, b) => a.startMs - b.startMs);

  const scores = keywordScores(cleaned.map((w) => w.text));
  const words: Word[] = [];
  let prevEnd = 0;

  cleaned.forEach((w, i) => {
    // ASR timestamps can overlap or run backwards by a few ms; force a monotonic, non-empty timeline.
    const startMs = Math.max(Math.round(w.startMs), prevEnd);
    const endMs = Math.max(Math.round(w.endMs), startMs + MIN_WORD_MS);
    prevEnd = endMs;
    const key = normalizeToken(w.text);
    words.push({
      id: `w${i}`,
      index: i,
      startMs,
      endMs,
      text: w.text,
      speaker: w.speaker ?? DEFAULT_SPEAKER,
      confidence: Math.min(1, Math.max(0, w.confidence)),
      isFiller: FILLERS.has(key),
      keywordScore: scores[i],
      emoji: KEYWORD_EMOJI[key] ?? null,
    });
  });
  return words;
}

/**
 * Salience of each content word in 0–1: rarer words within the transcript score higher, longer
 * words and numbers get a boost, stopwords and fillers get null. A cheap stand-in for TF-IDF that
 * needs no corpus and works on a single video.
 */
export function keywordScores(texts: string[]): (number | null)[] {
  const keys = texts.map(normalizeToken);
  const freq = new Map<string, number>();
  for (const k of keys) if (k) freq.set(k, (freq.get(k) ?? 0) + 1);

  const raw = keys.map((k) => {
    if (!k || STOPWORDS.has(k) || FILLERS.has(k) || k.length < 3) return null;
    const rarity = 1 / Math.sqrt(freq.get(k)!);
    const length = Math.min(1, k.length / 9);
    const numeric = /\d/.test(k) ? 0.35 : 0;
    const emoji = KEYWORD_EMOJI[k] ? 0.25 : 0;
    return 0.45 * rarity + 0.3 * length + numeric + emoji;
  });

  const max = Math.max(0.0001, ...raw.map((r) => r ?? 0));
  return raw.map((r) => (r === null ? null : Math.round((r / max) * 100) / 100));
}

/** Splits on sentence punctuation, speaker changes and long pauses. */
export function segmentSentences(words: Word[], maxGapMs = 1500): Sentence[] {
  const out: Sentence[] = [];
  let from = 0;
  const push = (to: number) => {
    if (to < from) return;
    const slice = words.slice(from, to + 1);
    out.push({
      from,
      to,
      startMs: slice[0].startMs,
      endMs: slice[slice.length - 1].endMs,
      text: slice.map((w) => w.text).join(" "),
      speaker: slice[0].speaker,
    });
    from = to + 1;
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = words[i + 1];
    if (!next || SENTENCE_END.test(w.text) || next.speaker !== w.speaker || next.startMs - w.endMs > maxGapMs) push(i);
  }
  return out;
}

/** Deepgram pre-recorded response (`/v1/listen?model=nova-3&diarize=true&punctuate=true`). */
interface DeepgramResponse {
  results: {
    channels: {
      alternatives: {
        words: { word: string; punctuated_word?: string; start: number; end: number; confidence: number; speaker?: number }[];
      }[];
    }[];
  };
}

export function fromDeepgram(json: DeepgramResponse): RawWord[] {
  const words = json.results.channels[0]?.alternatives[0]?.words ?? [];
  return words.map((w) => ({
    text: w.punctuated_word ?? w.word,
    startMs: w.start * 1000,
    endMs: w.end * 1000,
    confidence: w.confidence,
    speaker: w.speaker === undefined ? null : `SPEAKER_${String(w.speaker).padStart(2, "0")}`,
  }));
}

/** Distinct speaker labels in order of first appearance. */
export function speakerLabels(words: Pick<Word, "speaker">[]): string[] {
  const seen: string[] = [];
  for (const w of words) if (!seen.includes(w.speaker)) seen.push(w.speaker);
  return seen;
}
