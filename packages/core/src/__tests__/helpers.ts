import type { Word } from "../types";

/** Builds words from "text@startMs" tokens or plain text with even timing. */
export function words(spec: string, opts: { speaker?: string; start?: number; wordMs?: number; gapMs?: number } = {}): Word[] {
  const { speaker = "SPEAKER_00", start = 0, wordMs = 300, gapMs = 50 } = opts;
  let t = start;
  return spec.split(/\s+/).filter(Boolean).map((text, index) => {
    const w: Word = { id: `w${index}`, index, startMs: t, endMs: t + wordMs, text, speaker, confidence: 0.95, isFiller: /^(um|uh)[,.]?$/i.test(text), keywordScore: null, emoji: null };
    t += wordMs + gapMs;
    return w;
  });
}
