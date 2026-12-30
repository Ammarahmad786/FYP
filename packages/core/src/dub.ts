// Dubbing: languages on offer, the script-aware caption font, and fitting synthesised lines into
// the original timing. Translated speech rarely lasts as long as the original line, so each line is
// sped up a little when it runs long, or slowed very slightly when it runs short (more sounds drunk),
// may borrow the pause after it, and pushes later lines back only when it must.

import { LANGUAGES, language, type Language } from "./languages";
import { SENTENCE_END } from "./text";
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

const SCRIPT_LANGUAGES: [RegExp, string][] = [
  [/\p{Script=Arabic}/u, "ur"],
  [/\p{Script=Devanagari}/u, "hi"],
  [/\p{Script=Bengali}/u, "bn"],
  [/\p{Script=Gurmukhi}/u, "pa"],
  [/\p{Script=Gujarati}/u, "gu"],
  [/\p{Script=Tamil}/u, "ta"],
  [/\p{Script=Telugu}/u, "te"],
  [/\p{Script=Hebrew}/u, "he"],
  [/\p{Script=Cyrillic}/u, "ru"],
  [/\p{Script=Greek}/u, "el"],
  [/\p{Script=Thai}/u, "th"],
  [/\p{Script=Hangul}/u, "ko"],
  [/[\p{Script=Hiragana}\p{Script=Katakana}]/u, "ja"],
  [/\p{Script=Han}/u, "zh"],
];

/** The font for text whose letters the Latin display fonts lack, or null if any font will do. */
export function scriptFont(text: string, language?: string | null): string | null {
  if (!/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(text)) return null;
  return dubLanguage(language)?.font ?? dubLanguage(SCRIPT_LANGUAGES.find(([letters]) => letters.test(text))?.[1])?.font ?? null;
}

export interface PhraseWord extends Range {
  text: string;
  speaker: string | null;
  isFiller?: boolean;
}

export interface DubPhrase extends Range {
  text: string;
  speaker: string | null;
}

export interface PhraseOptions {
  /** A silence this long ends a phrase once it has lasted minMs. */
  pauseMs: number;
  /** A silence this long always ends a phrase. */
  hardPauseMs: number;
  minMs: number;
  /** Longer phrases are cut at their longest inner pause. */
  maxMs: number;
}

export const DEFAULT_PHRASE: PhraseOptions = { pauseMs: 350, hardPauseMs: 900, minMs: 1200, maxMs: 7000 };

/**
 * For speech Whisper translated itself. Its text has sentences, but its word times are only guesses
 * (the translation's words don't line up with the spoken ones), so gaps between words aren't pauses:
 * cutting at them dubbed "choose your topic and make at least 3 videos" as four fragments.
 */
export const TRANSLATED_PHRASE: PhraseOptions = { pauseMs: Infinity, hardPauseMs: 2500, minMs: 1200, maxMs: 12000 };


/**
 * Cuts speech into the units that get dubbed. Each phrase is translated, spoken and placed on its
 * own, so the dubbed voice starts and stops with the speaker: if a whole minute of speech with no
 * punctuation were one line, the dub would drift away from the mouth across it. Phrases end at
 * sentence ends, speaker changes and the speaker's pauses, and never run past maxMs.
 */
export function dubPhrases(words: PhraseWord[], options: Partial<PhraseOptions> = {}): DubPhrase[] {
  const opts = { ...DEFAULT_PHRASE, ...options };
  const out: DubPhrase[] = [];
  const emit = (ws: PhraseWord[]) => {
    const spoken = ws.filter((w) => !w.isFiller);
    if (!spoken.length) return;
    out.push({ text: spoken.map((w) => w.text).join(" ").trim(), startMs: ws[0].startMs, endMs: ws[ws.length - 1].endMs, speaker: ws[0].speaker });
  };
  let cur: PhraseWord[] = [];
  for (const w of words) {
    const prev = cur[cur.length - 1];
    if (prev) {
      const gap = w.startMs - prev.endMs;
      const len = prev.endMs - cur[0].startMs;
      if (w.speaker !== prev.speaker || gap >= opts.hardPauseMs || SENTENCE_END.test(prev.text) || (gap >= opts.pauseMs && len >= opts.minMs)) {
        emit(cur);
        cur = [];
      } else if (w.endMs - cur[0].startMs > opts.maxMs) {
        // Too long: cut at the longest pause that leaves the first part at least minMs.
        let cut = -1;
        let best = -1;
        for (let k = 1; k < cur.length; k++) {
          const g = cur[k].startMs - cur[k - 1].endMs;
          if (cur[k - 1].endMs - cur[0].startMs >= opts.minMs && g > best) {
            best = g;
            cut = k;
          }
        }
        if (cut < 0) cut = cur.length;
        emit(cur.slice(0, cut));
        cur = cur.slice(cut);
      }
    }
    cur.push(w);
  }
  emit(cur);
  return out.filter((p) => p.text && !isLoop(p.text));
}

/**
 * Whisper sometimes "hears" a loop of one or two tokens over music or silence ("-h -ve -h -ve …").
 * Real speech repeats words too ("no, no, no"), but not dozens of times with almost nothing else.
 */
function isLoop(text: string): boolean {
  const tokens = text.toLowerCase().split(/\s+/).map((t) => t.replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean);
  return tokens.length >= 8 && new Set(tokens).size / tokens.length < 0.25;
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
  /** Slowest speed for a line shorter than its slot, so it doesn't leave the speaker silent for seconds. */
  minTempo: number;
  /** Silence kept between consecutive lines. */
  gapMs: number;
  /** How far a line may run into the next one's time when that one has time to spare. */
  borrowMs: number;
  /** Length of the video: no line may run past it, because the end would be cut off. */
  totalMs: number;
}

const DEFAULT_FIT: FitOptions = { maxTempo: 1.35, minTempo: 0.88, gapMs: 80, borrowMs: 600, totalMs: Infinity };
/** Fastest speech allowed when that is the only way to finish before the video does. */
const RUSHED_TEMPO = 1.8;

/**
 * Places each synthesised line (sorted by time) on the timeline. A line starts at its original
 * start (or right after the previous dubbed line if that ran over) and is sped up only as much as
 * needed to end before the next line has to begin, up to maxTempo. One shorter than its original is slowed
 * towards the original length, down to minTempo. If the last line would still be talking when the
 * video ends, the lines move earlier, into the pauses, and only then get faster.
 */
export function fitDubLines(lines: DubLine[], options: Partial<FitOptions> = {}): DubPlacement[] {
  const opts = { ...DEFAULT_FIT, ...options };
  for (;;) {
    const out = placeLines(lines, opts);
    let limit = opts.totalMs;
    for (let i = out.length - 1; i >= 0 && out[i].endMs > limit; i--) {
      out[i] = { ...out[i], startMs: out[i].startMs - (out[i].endMs - limit), endMs: limit };
      limit = out[i].startMs - opts.gapMs;
    }
    if (!out.length || out[0].startMs >= 0) return out;
    if (opts.maxTempo >= RUSHED_TEMPO) return placeLines(lines, opts);
    opts.maxTempo = Math.min(RUSHED_TEMPO, opts.maxTempo + 0.05);
    opts.minTempo = 1;
  }
}

function placeLines(lines: DubLine[], opts: FitOptions): DubPlacement[] {
  const out: DubPlacement[] = [];
  let cursor = 0;
  lines.forEach((line, i) => {
    const startMs = Math.max(line.startMs, cursor);
    const next = lines[i + 1];
    // A short line ("Hello friends.") squeezed before a long one is rushed until its words blur, so it
    // may push the next line back by whatever that line doesn't need for itself.
    const nextLimit = next ? (lines[i + 2] ? lines[i + 2].startMs - opts.gapMs : next.endMs) : 0;
    const spare = next ? Math.min(opts.borrowMs, Math.max(0, nextLimit - next.startMs - next.speechMs)) : 0;
    const room = Math.max(1, next ? next.startMs + spare - opts.gapMs - startMs : opts.totalMs - startMs);
    const slot = Math.min(room, line.endMs - startMs);
    const tempo = line.speechMs > room ? Math.min(opts.maxTempo, line.speechMs / room) : line.speechMs < slot ? Math.max(opts.minTempo, line.speechMs / slot) : 1;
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
