// Caption width estimates for places that can't measure laid-out text: the FFmpeg engine's ASS
// subtitles (libass can't report text extents) and the style picker's thumbnails. The browser
// renderer measures real widths instead; these numbers err slightly wide so estimates fit too.

import type { CaptionStyle } from "../types";
import { joinWords, spaceBetween } from "./spacing";

/** Average advance width (em) of a character at the weights the presets use, as [uppercase, lowercase]. */
const CHAR_EM: Record<string, [number, number]> = {
  Inter: [0.72, 0.56],
  Montserrat: [0.8, 0.62],
  Poppins: [0.76, 0.6],
  "Bebas Neue": [0.44, 0.44],
  Orbitron: [0.92, 0.8],
  Anton: [0.52, 0.48],
  Oswald: [0.56, 0.48],
  Bangers: [0.58, 0.58],
  "Permanent Marker": [0.76, 0.64],
  "Archivo Black": [0.84, 0.68],
  "Lilita One": [0.62, 0.54],
  "Luckiest Guy": [0.8, 0.8],
  Rubik: [0.76, 0.62],
  Righteous: [0.74, 0.6],
  "Space Grotesk": [0.72, 0.6],
  "Playfair Display": [0.76, 0.58],
  Kanit: [0.72, 0.58],
  "Barlow Condensed": [0.52, 0.44],
  "Russo One": [0.8, 0.66],
  Fredoka: [0.7, 0.58],
  Pacifico: [0.82, 0.64],
  Caveat: [0.52, 0.42],
  Bungee: [0.88, 0.88],
  Teko: [0.46, 0.4],
  "Black Ops One": [0.82, 0.72],
  // Arabic-script and Devanagari text is caseless, so only the second value applies.
  "Noto Nastaliq Urdu": [0.72, 0.5],
  "Noto Naskh Arabic": [0.72, 0.5],
  "Noto Sans Devanagari": [0.72, 0.62],
};
const FALLBACK_EM: [number, number] = [0.8, 0.64];
export const ESTIMATED_FONTS = Object.keys(CHAR_EM);
const SPACE_EM = 0.3;
/** Each word's side margins in the renderer (0.2em per side). */
const WORD_MARGIN_EM = 0.4;

/** Estimated width of one caption line in em of the caption font, including word gaps. */
export function estimateLineEm(words: string[], style: Pick<CaptionStyle, "fontFamily" | "uppercase" | "letterSpacing">): number {
  const [upper, lower] = CHAR_EM[style.fontFamily] ?? FALLBACK_EM;
  const chars = [...joinWords(words)].map((c) => (style.uppercase ? c.toUpperCase() : c));
  const glyphs = chars.reduce((sum, c) => sum + (c === " " ? SPACE_EM : c !== c.toLowerCase() ? upper : lower), 0);
  const gaps = words.slice(1).filter((w, i) => spaceBetween(words[i], w)).length;
  return glyphs + style.letterSpacing * chars.length + gaps * (WORD_MARGIN_EM - SPACE_EM);
}
