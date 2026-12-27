// Advanced SubStation Alpha (ASS) generator. Used for the .ass export and by the FFmpeg render
// engine, which burns it in with libass. It reproduces the caption presets as closely as ASS allows:
// one event per (page, active word) with override tags for the highlight colour, pop/bounce scale,
// karaoke fill (\kf) and typewriter reveal. Emoji are left to the Remotion engine.

import { estimateLineEm } from "./captions/fit";
import { buildPages, type CaptionPage } from "./captions/paging";
import type { TextItem } from "./timeline";
import type { CaptionStyle, Word } from "./types";
import { spaceBetween } from "./captions/spacing";

export interface AssOptions {
  width: number;
  height: number;
  /** Font family name as installed for libass (fontsdir). */
  fontName: string;
  watermark?: string | null;
  /** Titles placed on the timeline, in output time. `fontName` as installed for libass. */
  texts?: (TextItem & { fontName: string })[];
}

const HOLD_MS = 400;
/** Space between a title and the edge of its box, in em. Shared with the preview. */
export const TEXT_BOX_PADDING_EM = 0.18;

export function toASS(words: Word[], style: CaptionStyle, opts: AssOptions): string {
  const pages = buildPages(words, [], style);
  const scale = Math.min(opts.width, opts.height) / 1080;
  const size = Math.round(style.fontSizePx * scale);
  const stroke = style.strokeColor && style.strokeWidthPx > 0 ? style.strokeWidthPx * scale * 0.5 : 0;
  const shadow = parseShadow(style.shadow);
  const boxed = !!style.highlightBoxColor;
  const align = { LEFT: 4, CENTER: 5, RIGHT: 6 }[style.align];
  const x = style.align === "LEFT" ? opts.width * 0.06 : style.align === "RIGHT" ? opts.width * 0.94 : opts.width / 2;
  const y = style.positionY * opts.height;

  const primary = assColor(style.textColor);
  const outline = assColor(style.strokeColor ?? "#000000");
  const back = shadow ? assColor(shadow.color) : "&H80000000";

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${opts.width}`,
    `PlayResY: ${opts.height}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "YCbCr Matrix: TV.709",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    styleLine("Caption", opts.fontName, size, primary, assColor(style.activeWordColor), outline, back, style, stroke, (shadow?.distance ?? 0) * scale, align, scale),
    styleLine("Watermark", "Inter", Math.round(28 * scale), "&H59FFFFFF", "&H59FFFFFF", "&H80000000", "&H00000000", { ...style, fontWeight: 600, letterSpacing: 0 }, 1.5 * scale, 0, 9, scale),
    ...(opts.texts ?? []).map((t, i) => textStyle(t, i, scale)),
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const events: string[] = [];
  pages.forEach((page, pi) => {
    const next = pages[pi + 1];
    const pageEnd = Math.min(page.endMs + HOLD_MS, next ? next.startMs : Infinity);
    // WrapStyle 2 never wraps, so a page whose widest line won't fit the frame gets a smaller \fs.
    // \r resets to the style's size, so the override is re-applied after every reset.
    const fit = pageFit(page, style, opts.fontName, size, stroke, opts.width * 0.88, opts.height * 0.8);
    const fs = fit < 1 ? `\\fs${Math.floor(size * fit)}` : "";
    // Keep the whole block inside the frame however low or high the position slider is.
    const half = (page.lines.length * style.lineHeight * size * fit) / 2 + stroke;
    const margin = opts.height * 0.04;
    const py = Math.min(opts.height - margin - half, Math.max(margin + half, y));
    const pos = `{\\an${align}\\pos(${x.toFixed(0)},${py.toFixed(0)})${fs}}`;
    const withSize = (text: string) => (fs ? text.replaceAll("{\\r}", `{\\r${fs}}`) : text);

    if (style.animation === "KARAOKE_FILL") {
      events.push(dialogue(page.startMs, pageEnd, "Caption", pos + karaokeText(page, style)));
      return;
    }
    // Before the first word starts nothing is "active", so each word owns [its start, next start).
    page.words.forEach((w, wi) => {
      const start = w.startMs;
      const end = wi + 1 < page.words.length ? page.words[wi + 1].startMs : pageEnd;
      if (end <= start) return;
      events.push(dialogue(start, end, "Caption", pos + withSize(pageText(page, wi, style, boxed, scale))));
    });
  });

  opts.texts?.forEach((t, i) => {
    const lines = t.text.split("\n").map(escapeText).join("\\N");
    events.push(dialogue(t.startMs, t.endMs, `Text${i}`, `{\\an5\\pos(${(t.x * opts.width).toFixed(0)},${(t.y * opts.height).toFixed(0)})}${lines}`, 10 + t.track));
  });

  if (opts.watermark) {
    const last = pages[pages.length - 1];
    const end = Math.max(last ? last.endMs + HOLD_MS : 0, 1000);
    events.push(dialogue(0, end + 3_600_000, "Watermark", `{\\an9\\pos(${opts.width - 32 * scale},${32 * scale})}${escapeText(opts.watermark)}`));
  }

  return [...header, ...events].join("\n") + "\n";
}

const POP_HEADROOM = 0.9;

/**
 * Scale (≤ 1) that makes the page fit the frame: its widest line within `maxWidthPx` (with room
 * for the active word's pop) and all its lines within `maxHeightPx`.
 */
export function pageFit(page: CaptionPage, style: CaptionStyle, fontName: string, size: number, stroke: number, maxWidthPx: number, maxHeightPx = Infinity): number {
  const lineWidth = (line: Word[]) =>
    estimateLineEm(
      line.map((w) => w.text),
      { ...style, fontFamily: fontName },
    ) *
      size +
    stroke * 2 * line.length;
  const widest = Math.max(...page.lines.map(lineWidth));
  const tall = page.lines.length * style.lineHeight * size;
  return widest > 0 ? Math.min(1, (maxWidthPx * POP_HEADROOM) / widest, maxHeightPx / tall) : 1;
}

function pageText(page: CaptionPage, activeIndex: number, style: CaptionStyle, boxed: boolean, scale: number): string {
  const active = tagColor(1, style.activeWordColor);
  const past = style.pastWordColor ? tagColor(1, style.pastWordColor) : null;
  let i = -1;
  return page.lines
    .map((line) =>
      line
        .map((w) => {
          i++;
          const text = escapeText(style.uppercase ? w.text.toUpperCase() : w.text);
          if (i === activeIndex) {
            const tags = [active];
            if (boxed) tags.push(`${tagColor(3, style.highlightBoxColor!)}\\bord${(14 * scale).toFixed(1)}`);
            if (style.animation === "POP") tags.push("\\fscx100\\fscy100\\t(0,70,\\fscx116\\fscy116)\\t(70,140,\\fscx112\\fscy112)");
            if (style.animation === "BOUNCE") tags.push("\\fscx100\\fscy100\\t(0,140,\\fscx106\\fscy106)");
            return `{${tags.join("")}}${text}{\\r}`;
          }
          if (style.animation === "TYPEWRITER" && i > activeIndex) return `{\\alpha&HFF&}${text}{\\r}`;
          if (i < activeIndex && past) return `{${past}}${text}{\\r}`;
          return text;
        })
        .map((t, k) => (k > 0 && spaceBetween(line[k - 1].text, line[k].text) ? ` ${t}` : t))
        .join(""),
    )
    .join("\\N");
}

function karaokeText(page: CaptionPage, style: CaptionStyle): string {
  let cursor = page.startMs;
  return page.lines
    .map((line) =>
      line
        .map((w) => {
          // \kf durations are centiseconds and include the lead-in gap before each word.
          const cs = Math.max(1, Math.round((w.endMs - cursor) / 10));
          cursor = w.endMs;
          const text = escapeText(style.uppercase ? w.text.toUpperCase() : w.text);
          return `{\\kf${cs}}${text}`;
        })
        .map((t, k) => (k > 0 && spaceBetween(line[k - 1].text, line[k].text) ? ` ${t}` : t))
        .join(""),
    )
    .join("\\N");
}

function styleLine(
  name: string,
  font: string,
  size: number,
  primary: string,
  secondary: string,
  outline: string,
  back: string,
  style: Pick<CaptionStyle, "fontWeight" | "letterSpacing" | "highlightBoxColor" | "animation">,
  outlineWidth: number,
  shadow: number,
  align: number,
  scale: number,
): string {
  const bold = style.fontWeight >= 600 ? -1 : 0;
  const spacing = (style.letterSpacing * size).toFixed(1);
  // Karaoke: \kf sweeps from SecondaryColour to PrimaryColour, so the active colour goes first.
  const [p, s] = name === "Caption" && style.animation === "KARAOKE_FILL" ? [secondary, primary] : [primary, secondary];
  // Encoding -1: libass lays out each line with full Unicode bidi. With any other value it restarts
  // the direction at every override tag, so a highlighted Urdu/Arabic word jumps to the wrong side.
  return `Style: ${name},${font},${size},${p},${s},${outline},${back},${bold},0,0,0,100,100,${spacing},0,1,${outlineWidth.toFixed(1)},${shadow.toFixed(1)},${align},${Math.round(40 * scale)},${Math.round(40 * scale)},0,-1`;
}

/** One style per title. BorderStyle 3 draws an opaque box in the outline colour; its width is the padding. */
function textStyle(t: TextItem & { fontName: string }, i: number, scale: number): string {
  const c = assColor(t.color);
  const box = t.background ? assColor(t.background) : "&HFF000000";
  const pad = t.background ? TEXT_BOX_PADDING_EM * t.sizePx * scale : 0;
  return `Style: Text${i},${t.fontName},${Math.round(t.sizePx * scale)},${c},${c},${box},&HFF000000,-1,0,0,0,100,100,0,0,${t.background ? 3 : 1},${pad.toFixed(1)},0,5,0,0,0,-1`;
}

function dialogue(startMs: number, endMs: number, style: string, text: string, layer = 0): string {
  return `Dialogue: ${layer},${assTime(startMs)},${assTime(endMs)},${style},,0,0,0,,${text}`;
}

/** h:mm:ss.cc (centiseconds). */
export function assTime(ms: number): string {
  const cs = Math.max(0, Math.round(ms / 10));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${h}:${p(m)}:${p(s)}.${p(c)}`;
}

/** CSS colour (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba()) → ASS &HAABBGGRR (alpha 00 = opaque). */
export function assColor(css: string): string {
  let r = 255;
  let g = 255;
  let b = 255;
  let a = 1;
  const hex = css.trim().match(/^#([0-9a-f]{3,8})$/i);
  const fn = css.trim().match(/^rgba?\(([^)]+)\)$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = [...h].map((c) => c + c).join("");
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
  } else if (fn) {
    const parts = fn[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    [r, g, b] = parts;
    if (parts.length > 3) a = parts[3];
  }
  const x = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0").toUpperCase();
  return `&H${x(255 * (1 - a))}${x(b)}${x(g)}${x(r)}`;
}

/** Override-tag colour: `\\1c&HBBGGRR&` plus `\\1a&HAA&` when translucent (tags keep alpha separate). */
function tagColor(n: 1 | 3, css: string): string {
  const full = assColor(css); // &HAABBGGRR
  const alpha = full.slice(2, 4);
  return `\\${n}c&H${full.slice(4)}&${alpha === "00" ? "" : `\\${n}a&H${alpha}&`}`;
}

/** Reads "0 6px 0 rgba(...)" (CSS text-shadow); ASS only supports a solid offset shadow. */
function parseShadow(shadow: string | null): { distance: number; color: string } | null {
  if (!shadow) return null;
  const m = shadow.match(/^\s*(-?[\d.]+)(?:px)?\s+(-?[\d.]+)(?:px)?(?:\s+[\d.]+(?:px)?)?\s+(.+)$/);
  if (!m) return null;
  const distance = Math.hypot(Number(m[1]), Number(m[2]));
  return distance > 0 ? { distance: distance * 0.5, color: m[3] } : null;
}

function escapeText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\{/g, "(").replace(/\}/g, ")").replace(/\n/g, " ");
}
