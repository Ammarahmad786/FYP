// Dubbing: languages on offer, the script-aware caption font, and fitting synthesised lines into
// the original timing. Translated speech rarely lasts as long as the original line, so each line is
// sped up a little when it runs long (never slowed, which sounds drunk), may borrow the pause after
// it, and pushes later lines back only when it must.

import { LANGUAGES, language, type Language } from "./languages";
import type { CaptionStyle, Range } from "./types";

export interface DubLanguage extends Language {
  /** Caption font that covers the script; null = the style's own font works. */
  font: string | null;
}

/**
 * Caption font per script, for scripts the Latin presets can't draw. Urdu is written in Nastaliq;
 * other Arabic-script languages in Naskh. Cyrillic and Greek use Noto Sans because most display
 * presets (Bebas, Anton…) are Latin-only.
 */
const SCRIPT_FONTS: Record<string, string> = {
  Arab: "Noto Naskh Arabic",
  Cyrl: "Noto Sans",
  Grek: "Noto Sans",
  Hebr: "Noto Sans Hebrew",
  Deva: "Noto Sans Devanagari",
  Beng: "Noto Sans Bengali",
  Guru: "Noto Sans Gurmukhi",
  Gujr: "Noto Sans Gujarati",
  Taml: "Noto Sans Tamil",
  Telu: "Noto Sans Telugu",
  Knda: "Noto Sans Kannada",
  Mlym: "Noto Sans Malayalam",
  Sinh: "Noto Sans Sinhala",
  Thai: "Noto Sans Thai",
  Laoo: "Noto Sans Lao",
  Khmr: "Noto Sans Khmer",
  Mymr: "Noto Sans Myanmar",
  Tibt: "Noto Serif Tibetan",
  Geor: "Noto Sans Georgian",
  Armn: "Noto Sans Armenian",
  Ethi: "Noto Sans Ethiopic",
  Hang: "Noto Sans KR",
  Jpan: "Noto Sans JP",
  Hans: "Noto Sans SC",
  Hant: "Noto Sans TC",
};

/** Scripts written without spaces between words: captions split them with a word segmenter. */
export const UNSPACED_SCRIPTS = new Set(["Jpan", "Hans", "Hant", "Thai", "Laoo", "Khmr", "Mymr", "Tibt"]);

function withFont(l: Language): DubLanguage {
  return { ...l, font: l.code === "ur" ? "Noto Nastaliq Urdu" : (SCRIPT_FONTS[l.script] ?? null) };
}

/** Every language a video can be transcribed in, translated from, and captioned in. */
export const ALL_LANGUAGES: DubLanguage[] = LANGUAGES.map(withFont);

/** Languages a video can be dubbed into: those with a voice, most widely spoken first in the picker. */
export const DUB_LANGUAGES: DubLanguage[] = ALL_LANGUAGES.filter((l) => l.voice).sort((a, b) => a.name.localeCompare(b.name));

/** Languages a video can be dubbed from: anything Whisper transcribes that NLLB translates. */
export const DUB_SOURCE_LANGUAGES = ALL_LANGUAGES.map((l) => l.code);

export function dubLanguage(code: string | null | undefined): DubLanguage | null {
  const l = language(code);
  return l ? withFont(l) : null;
}

export function isRtl(language: string | null | undefined): boolean {
  return dubLanguage(language)?.rtl ?? false;
}

/** The font captions should use: the style's, unless it can't draw the transcript's script. */
export function captionFontFor(styleFont: string, language: string | null | undefined): string {
  return dubLanguage(language)?.font ?? styleFont;
}

/** Nastaliq's tall ascenders and descenders need more line spacing than Latin presets assume. */
export function lineHeightFor(lineHeight: number, language: string | null | undefined): number {
  const font = dubLanguage(language)?.font;
  return font === "Noto Nastaliq Urdu" ? Math.max(lineHeight, 1.7) : font ? Math.max(lineHeight, 1.3) : lineHeight;
}

/** A caption style adjusted for the transcript's script: font, line spacing, no letter spacing or case changes outside Latin. */
export function localizeStyle(style: CaptionStyle, language: string | null | undefined): CaptionStyle {
  const lang = dubLanguage(language);
  if (!lang?.font) return style;
  const joined = lang.script !== "Cyrl" && lang.script !== "Grek";
  return {
    ...style,
    fontFamily: lang.font,
    lineHeight: lineHeightFor(style.lineHeight, language),
    letterSpacing: joined ? 0 : style.letterSpacing,
    uppercase: joined ? false : style.uppercase,
  };
}

export interface DubLine extends Range {
  /** Length of the synthesised speech, at normal speed. */
  speechMs: number;
}

export interface DubPlacement {
  startMs: number;
  endMs: number;
  /** Playback speed applied to the speech (1 = unchanged). */
  tempo: number;
}

export interface FitOptions {
  maxTempo: number;
  /** Silence kept between consecutive lines. */
  gapMs: number;
}

const DEFAULT_FIT: FitOptions = { maxTempo: 1.35, gapMs: 80 };

/**
 * Places each synthesised line (sorted by time) on the timeline. A line starts at its original
 * start (or right after the previous dubbed line if that ran over) and is sped up only as much as
 * needed to end before the next line begins, up to maxTempo.
 */
export function fitDubLines(lines: DubLine[], options: Partial<FitOptions> = {}): DubPlacement[] {
  const opts = { ...DEFAULT_FIT, ...options };
  const out: DubPlacement[] = [];
  let cursor = 0;
  lines.forEach((line, i) => {
    const startMs = Math.max(line.startMs, cursor);
    const next = lines[i + 1]?.startMs ?? Infinity;
    const room = Math.max(1, next - opts.gapMs - startMs);
    const tempo = line.speechMs > room ? Math.min(opts.maxTempo, line.speechMs / room) : 1;
    const endMs = startMs + Math.round(line.speechMs / tempo);
    out.push({ startMs, endMs, tempo: Math.round(tempo * 1000) / 1000 });
    cursor = endMs + opts.gapMs;
  });
  return out;
}

export interface TimedToken extends Range {
  text: string;
}

/** Splits a translated line into words and spreads them over its spoken span by length. */
export function timeWords(text: string, span: Range, languageCode?: string): TimedToken[] {
  const tokens = tokenize(text, languageCode);
  if (!tokens.length) return [];
  // Word length (in code points) plus one for the gap that follows it.
  const weights = tokens.map((t) => [...t].length + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  const ms = span.endMs - span.startMs;
  let acc = 0;
  return tokens.map((t, i) => {
    const startMs = span.startMs + Math.round((acc / total) * ms);
    acc += weights[i];
    const endMs = span.startMs + Math.round(((acc - 1) / total) * ms);
    return { text: t, startMs, endMs: Math.max(startMs + 1, endMs) };
  });
}

/** Words of a line. Scripts without spaces (Japanese, Chinese, Thai…) go through a word segmenter. */
export function tokenize(text: string, languageCode?: string): string[] {
  const lang = dubLanguage(languageCode);
  if (!lang || !UNSPACED_SCRIPTS.has(lang.script) || typeof Intl.Segmenter !== "function") return text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (const seg of new Intl.Segmenter(lang.code === "jw" ? "jv" : lang.code, { granularity: "word" }).segment(text)) {
    const t = seg.segment.trim();
    if (!t) continue;
    // Punctuation stays on the word before it.
    if (!seg.isWordLike && out.length) out[out.length - 1] += t;
    else out.push(t);
  }
  return out;
}

/** Where each source line ended up in the dub; maps source times (clips, cuts) onto the dub. */
export interface DubMapEntry {
  src: [number, number];
  dub: [number, number];
}

/** A source time on the dub's timeline: proportional inside a line, shifted by the nearest line's offset between lines. */
export function mapDubTime(map: DubMapEntry[], t: number): number {
  if (!map.length) return t;
  for (const m of map) {
    const [s0, s1] = m.src;
    if (t >= s0 && t <= s1) return Math.round(m.dub[0] + ((t - s0) / Math.max(1, s1 - s0)) * (m.dub[1] - m.dub[0]));
  }
  // Between lines: keep the offset of the line that ended most recently (or the first line).
  const before = [...map].reverse().find((m) => m.src[1] < t);
  const ref = before ? { s: before.src[1], d: before.dub[1] } : { s: map[0].src[0], d: map[0].dub[0] };
  return Math.max(0, Math.round(t - ref.s + ref.d));
}
