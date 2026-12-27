// Subtitle export built from the *edited* transcript: cut words are dropped and every
// timestamp is remapped onto the output timeline, so files line up with the rendered video.

import { isWordCut, sourceToOutput } from "./edl";
import type { Range, Speaker, Word } from "./types";

export interface Cue {
  index: number;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string;
}

export interface CueOptions {
  maxWords: number;
  maxChars: number;
  /** A pause longer than this (in the output timeline) starts a new cue. */
  maxGapMs: number;
}

const DEFAULT_CUE_OPTIONS: CueOptions = { maxWords: 8, maxChars: 42, maxGapMs: 700 };
const SENTENCE_END = /[.?!।॥۔؟。！？]["')\]]?$/;

export interface OutputWord extends Word {
  outStartMs: number;
  outEndMs: number;
}

/** Words that survive the edit, with output-timeline timestamps. */
export function keptWords(words: Word[], ranges: Range[]): OutputWord[] {
  return words
    .filter((w) => !isWordCut(ranges, w))
    .map((w) => ({ ...w, outStartMs: sourceToOutput(ranges, w.startMs), outEndMs: sourceToOutput(ranges, w.endMs) }));
}

export function buildCues(words: Word[], ranges: Range[], options: Partial<CueOptions> = {}): Cue[] {
  const opts = { ...DEFAULT_CUE_OPTIONS, ...options };
  const cues: Cue[] = [];
  let group: OutputWord[] = [];

  const flush = () => {
    if (!group.length) return;
    cues.push({
      index: cues.length + 1,
      startMs: group[0].outStartMs,
      endMs: group[group.length - 1].outEndMs,
      text: group.map((w) => w.text).join(" "),
      speaker: group[0].speaker,
    });
    group = [];
  };

  for (const w of keptWords(words, ranges)) {
    const prev = group[group.length - 1];
    if (prev) {
      const chars = group.reduce((n, g) => n + g.text.length + 1, 0) + w.text.length;
      if (
        group.length >= opts.maxWords ||
        chars > opts.maxChars ||
        w.outStartMs - prev.outEndMs > opts.maxGapMs ||
        w.speaker !== prev.speaker ||
        SENTENCE_END.test(prev.text)
      ) {
        flush();
      }
    }
    group.push(w);
  }
  flush();
  return cues;
}

export function formatTimestamp(ms: number, separator: "," | "."): string {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  const milli = total % 1000;
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}${separator}${pad(milli, 3)}`;
}

export function toSRT(cues: Cue[]): string {
  return cues
    .map((c) => `${c.index}\n${formatTimestamp(c.startMs, ",")} --> ${formatTimestamp(c.endMs, ",")}\n${c.text}\n`)
    .join("\n");
}

export function toVTT(cues: Cue[]): string {
  const body = cues
    .map((c) => `${c.index}\n${formatTimestamp(c.startMs, ".")} --> ${formatTimestamp(c.endMs, ".")}\n${c.text}\n`)
    .join("\n");
  return `WEBVTT\n\n${body}`;
}

/** Plain transcript, one paragraph per speaker turn. */
export function toTXT(words: Word[], ranges: Range[], speakers: Speaker[]): string {
  const names = new Map(speakers.map((s) => [s.label, s.displayName]));
  const turns: { speaker: string; words: string[] }[] = [];
  for (const w of keptWords(words, ranges)) {
    const last = turns[turns.length - 1];
    if (last && last.speaker === w.speaker) last.words.push(w.text);
    else turns.push({ speaker: w.speaker, words: [w.text] });
  }
  return turns.map((t) => `${names.get(t.speaker) ?? t.speaker}: ${t.words.join(" ")}`).join("\n\n") + "\n";
}

/** Word-level JSON, the format the Phase 3 render worker consumes. */
export function toJSON(words: Word[], ranges: Range[], durationMs: number): string {
  return JSON.stringify(
    {
      version: 1,
      durationMs: sourceToOutput(ranges, durationMs),
      words: keptWords(words, ranges).map((w) => ({
        text: w.text,
        startMs: w.outStartMs,
        endMs: w.outEndMs,
        speaker: w.speaker,
        confidence: w.confidence,
      })),
    },
    null,
    2,
  );
}
