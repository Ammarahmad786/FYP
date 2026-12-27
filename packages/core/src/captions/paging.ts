// Groups words into on-screen caption "pages" (what is visible at once) and finds the page
// for a given time. Pure, so the Phase 3 Remotion composition can reuse it unchanged.

import { isWordCut } from "../edl";
import type { CaptionStyle, Range, Word } from "../types";

export interface CaptionPage {
  startMs: number;
  endMs: number;
  lines: Word[][];
  words: Word[];
}

const SENTENCE_END = /[.?!।॥۔؟。！？]["')\]]?$/;
const MAX_GAP_MS = 900;
/** How long a page lingers after its last word when nothing follows. */
const HOLD_MS = 400;

export function buildPages(
  words: Word[],
  ranges: Range[],
  style: Pick<CaptionStyle, "maxWordsPerLine" | "maxLines">,
): CaptionPage[] {
  const perPage = Math.max(1, style.maxWordsPerLine * style.maxLines);
  const pages: CaptionPage[] = [];
  let current: Word[] = [];

  const flush = () => {
    if (!current.length) return;
    const lines: Word[][] = [];
    for (let i = 0; i < current.length; i += style.maxWordsPerLine) {
      lines.push(current.slice(i, i + style.maxWordsPerLine));
    }
    pages.push({ startMs: current[0].startMs, endMs: current[current.length - 1].endMs, lines, words: current });
    current = [];
  };

  for (const w of words) {
    if (isWordCut(ranges, w)) continue;
    const prev = current[current.length - 1];
    if (
      prev &&
      (current.length >= perPage ||
        w.speaker !== prev.speaker ||
        w.startMs - prev.endMs > MAX_GAP_MS ||
        SENTENCE_END.test(prev.text))
    ) {
      flush();
    }
    current.push(w);
  }
  flush();
  return pages;
}

export function pageAt(pages: CaptionPage[], t: number): CaptionPage | null {
  let lo = 0;
  let hi = pages.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pages[mid].startMs <= t) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  if (idx < 0) return null;
  const page = pages[idx];
  const next = pages[idx + 1];
  const visibleUntil = Math.min(page.endMs + HOLD_MS, next ? next.startMs : Infinity);
  return t < visibleUntil ? page : null;
}

/** Index of the most recently started word at `t` (holds through pauses), or -1 before the first. */
export function lastStartedIndex(words: Word[], t: number): number {
  let lo = 0;
  let hi = words.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].startMs <= t) {
      idx = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return idx;
}

/** Index of the word being spoken at `t`, or -1. */
export function activeWordIndex(words: Word[], t: number): number {
  let lo = 0;
  let hi = words.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const w = words[mid];
    if (t < w.startMs) hi = mid - 1;
    else if (t >= w.endMs) lo = mid + 1;
    else return mid;
  }
  return -1;
}
