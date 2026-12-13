import type { CaptionPreset, CaptionStyle } from "../types";

export interface FontOption {
  id: string;
  label: string;
  /** CSS font-family value. Built-in fonts resolve to next/font variables set in the root layout. */
  css: string;
  custom?: boolean;
}

/**
 * Every built-in font must exist in three places: next/font in the web root layout (the CSS
 * variable here), a @fontsource import in the Remotion composition, and the FFmpeg engine's
 * package map (apps/worker/src/render/fonts.ts).
 */
export const BUILT_IN_FONTS: FontOption[] = [
  { id: "Inter", label: "Inter", css: "var(--font-inter), system-ui, sans-serif" },
  { id: "Montserrat", label: "Montserrat", css: "var(--font-montserrat), sans-serif" },
  { id: "Poppins", label: "Poppins", css: "var(--font-poppins), sans-serif" },
  { id: "Bebas Neue", label: "Bebas Neue", css: "var(--font-bebas), Impact, sans-serif" },
  { id: "Orbitron", label: "Orbitron", css: "var(--font-orbitron), sans-serif" },
  { id: "Anton", label: "Anton", css: "var(--font-anton), Impact, sans-serif" },
  { id: "Oswald", label: "Oswald", css: "var(--font-oswald), sans-serif" },
  { id: "Bangers", label: "Bangers", css: "var(--font-bangers), cursive" },
  { id: "Permanent Marker", label: "Permanent Marker", css: "var(--font-permanent-marker), cursive" },
  { id: "Archivo Black", label: "Archivo Black", css: "var(--font-archivo-black), sans-serif" },
  { id: "Lilita One", label: "Lilita One", css: "var(--font-lilita), sans-serif" },
  { id: "Luckiest Guy", label: "Luckiest Guy", css: "var(--font-luckiest), cursive" },
  { id: "Rubik", label: "Rubik", css: "var(--font-rubik), sans-serif" },
  { id: "Righteous", label: "Righteous", css: "var(--font-righteous), sans-serif" },
  { id: "Space Grotesk", label: "Space Grotesk", css: "var(--font-space-grotesk), sans-serif" },
  { id: "Playfair Display", label: "Playfair Display", css: "var(--font-playfair), serif" },
  { id: "Kanit", label: "Kanit", css: "var(--font-kanit), sans-serif" },
  { id: "Barlow Condensed", label: "Barlow Condensed", css: "var(--font-barlow-condensed), sans-serif" },
  { id: "Russo One", label: "Russo One", css: "var(--font-russo), sans-serif" },
  { id: "Fredoka", label: "Fredoka", css: "var(--font-fredoka), sans-serif" },
  { id: "Pacifico", label: "Pacifico", css: "var(--font-pacifico), cursive" },
  { id: "Caveat", label: "Caveat", css: "var(--font-caveat), cursive" },
  { id: "Bungee", label: "Bungee", css: "var(--font-bungee), sans-serif" },
  { id: "Teko", label: "Teko", css: "var(--font-teko), sans-serif" },
  { id: "Black Ops One", label: "Black Ops One", css: "var(--font-black-ops), sans-serif" },
  // Script fonts, substituted automatically for dubbed captions (see core/dub captionFontFor).
  { id: "Noto Nastaliq Urdu", label: "Noto Nastaliq Urdu", css: "var(--font-nastaliq), serif" },
  { id: "Noto Naskh Arabic", label: "Noto Naskh Arabic", css: "var(--font-naskh), serif" },
  { id: "Noto Sans Devanagari", label: "Noto Sans Devanagari", css: "var(--font-devanagari), sans-serif" },
];

export function fontCss(fonts: FontOption[], id: string): string {
  return fonts.find((f) => f.id === id)?.css ?? `"${id}", sans-serif`;
}

type PresetKey = Exclude<CaptionPreset, "CUSTOM">;

export const CAPTION_PRESETS: Record<PresetKey, CaptionStyle> = {
  HORMOZI: {
    name: "Hormozi",
    preset: "HORMOZI",
    fontFamily: "Montserrat",
    fontSizePx: 78,
    fontWeight: 900,
    uppercase: true,
    lineHeight: 1.05,
    letterSpacing: -0.01,
    align: "CENTER",
    positionY: 0.7,
    maxWordsPerLine: 3,
    maxLines: 1,
    textColor: "#FFFFFF",
    activeWordColor: "#4ADE80",
    pastWordColor: null,
    highlightBoxColor: null,
    strokeColor: "#000000",
    strokeWidthPx: 10,
    shadow: "0 6px 0 rgba(0,0,0,0.85)",
    animation: "POP",
    autoEmoji: true,
  },
  KARAOKE: {
    name: "Karaoke",
    preset: "KARAOKE",
    fontFamily: "Poppins",
    fontSizePx: 60,
    fontWeight: 800,
    uppercase: false,
    lineHeight: 1.2,
    letterSpacing: 0,
    align: "CENTER",
    positionY: 0.76,
    maxWordsPerLine: 4,
    maxLines: 2,
    textColor: "rgba(255,255,255,0.55)",
    activeWordColor: "#22D3EE",
    pastWordColor: "#FFFFFF",
    highlightBoxColor: null,
    strokeColor: "#0B1120",
    strokeWidthPx: 6,
    shadow: null,
    animation: "KARAOKE_FILL",
    autoEmoji: false,
  },
  MINIMALIST: {
    name: "Minimalist",
    preset: "MINIMALIST",
    fontFamily: "Inter",
    fontSizePx: 46,
    fontWeight: 600,
    uppercase: false,
    lineHeight: 1.3,
    letterSpacing: 0,
    align: "CENTER",
    positionY: 0.84,
    maxWordsPerLine: 6,
    maxLines: 2,
    textColor: "#FFFFFF",
    activeWordColor: "#FFFFFF",
    pastWordColor: null,
    highlightBoxColor: null,
    strokeColor: null,
    strokeWidthPx: 0,
    shadow: "0 2px 12px rgba(0,0,0,0.7)",
    animation: "FADE",
    autoEmoji: false,
  },
  CYBERPUNK: {
    name: "Cyberpunk",
    preset: "CYBERPUNK",
    fontFamily: "Orbitron",
    fontSizePx: 58,
    fontWeight: 800,
    uppercase: true,
    lineHeight: 1.15,
    letterSpacing: 0.04,
    align: "CENTER",
    positionY: 0.66,
    maxWordsPerLine: 3,
    maxLines: 2,
    textColor: "#E0F2FE",
    activeWordColor: "#F0ABFC",
    pastWordColor: "#67E8F9",
    highlightBoxColor: null,
    strokeColor: "#1E1B4B",
    strokeWidthPx: 5,
    shadow: "0 0 18px rgba(240,171,252,0.9)",
    animation: "BOUNCE",
    autoEmoji: false,
  },
  BOLD_POP: {
    name: "Bold Pop",
    preset: "BOLD_POP",
    fontFamily: "Bebas Neue",
    fontSizePx: 96,
    fontWeight: 400,
    uppercase: true,
    lineHeight: 1,
    letterSpacing: 0.02,
    align: "CENTER",
    positionY: 0.62,
    maxWordsPerLine: 2,
    maxLines: 1,
    textColor: "#FFFFFF",
    activeWordColor: "#111111",
    pastWordColor: null,
    highlightBoxColor: "#FDE047",
    strokeColor: "#000000",
    strokeWidthPx: 6,
    shadow: null,
    animation: "POP",
    autoEmoji: true,
  },
};

export const PRESET_ORDER: PresetKey[] = ["HORMOZI", "KARAOKE", "MINIMALIST", "CYBERPUNK", "BOLD_POP"];

// ───────────────────────── Style library ─────────────────────────
//
// The picker's 300+ styles are generated, deterministically, from hand-tuned looks (font, size,
// outline, motion, how the highlight is drawn) crossed with colour palettes. A look decides where
// the palette's colours go, so every combination stays legible: boxed looks put the palette's ink
// colour on its accent, neon looks turn the accent into a glow, karaoke looks fill with it.

export interface CaptionLibraryEntry {
  id: string;
  name: string;
  category: CaptionCategory;
  style: CaptionStyle;
}

export const CAPTION_CATEGORIES = [
  "Featured",
  "Viral",
  "Bold",
  "Boxed",
  "Karaoke",
  "Neon",
  "Minimal",
  "Elegant",
  "Comic",
  "Handwritten",
  "Retro",
  "Gaming",
  "News",
  "Condensed",
] as const;
export type CaptionCategory = (typeof CAPTION_CATEGORIES)[number];

interface Palette {
  id: string;
  name: string;
  accent: string;
  /** Text colour drawn on top of the accent (highlight boxes). */
  ink: string;
  text?: string;
}

const PALETTES: Palette[] = [
  { id: "lime", name: "Lime", accent: "#4ADE80", ink: "#052E16" },
  { id: "yellow", name: "Yellow", accent: "#FDE047", ink: "#111111" },
  { id: "cyan", name: "Cyan", accent: "#22D3EE", ink: "#082F49" },
  { id: "pink", name: "Pink", accent: "#F472B6", ink: "#500724" },
  { id: "orange", name: "Orange", accent: "#FB923C", ink: "#431407" },
  { id: "red", name: "Red", accent: "#EF4444", ink: "#FFFFFF" },
  { id: "violet", name: "Violet", accent: "#A78BFA", ink: "#1E1B4B" },
  { id: "blue", name: "Blue", accent: "#3B82F6", ink: "#FFFFFF" },
  { id: "gold", name: "Gold", accent: "#FBBF24", ink: "#1C1917" },
  { id: "mint", name: "Mint", accent: "#5EEAD4", ink: "#042F2E" },
  { id: "coral", name: "Coral", accent: "#FF7A6B", ink: "#FFFFFF" },
  { id: "mono", name: "Mono", accent: "#FFFFFF", ink: "#111111", text: "rgba(255,255,255,0.62)" },
];

type Highlight = "colour" | "box" | "karaoke" | "glow";

interface Look {
  id: string;
  name: string;
  category: CaptionCategory;
  highlight: Highlight;
  base: Partial<CaptionStyle> & Pick<CaptionStyle, "fontFamily" | "fontSizePx" | "fontWeight">;
}

const HARD_SHADOW = "0 6px 0 rgba(0,0,0,0.85)";
const SOFT_SHADOW = "0 4px 14px rgba(0,0,0,0.75)";

const LOOKS: Look[] = [
  // Viral — thick outline, one punchy line, the spoken word pops in colour.
  { id: "punch", name: "Punch", category: "Viral", highlight: "colour", base: { fontFamily: "Montserrat", fontSizePx: 78, fontWeight: 900, letterSpacing: -0.01, strokeWidthPx: 10, shadow: HARD_SHADOW, animation: "POP", autoEmoji: true } },
  { id: "headline", name: "Headline", category: "Viral", highlight: "colour", base: { fontFamily: "Anton", fontSizePx: 92, fontWeight: 400, letterSpacing: 0.01, strokeWidthPx: 8, shadow: HARD_SHADOW, animation: "POP", autoEmoji: true } },
  { id: "hype", name: "Hype", category: "Viral", highlight: "colour", base: { fontFamily: "Rubik", fontSizePx: 74, fontWeight: 900, strokeWidthPx: 9, shadow: SOFT_SHADOW, animation: "BOUNCE", maxWordsPerLine: 2, autoEmoji: true } },
  // Bold — heavy sans with a lighter touch.
  { id: "block", name: "Block", category: "Bold", highlight: "colour", base: { fontFamily: "Archivo Black", fontSizePx: 68, fontWeight: 400, strokeWidthPx: 9, shadow: HARD_SHADOW, animation: "BOUNCE" } },
  { id: "statement", name: "Statement", category: "Bold", highlight: "colour", base: { fontFamily: "Poppins", fontSizePx: 66, fontWeight: 900, uppercase: false, strokeWidthPx: 8, shadow: SOFT_SHADOW, animation: "POP", maxWordsPerLine: 3, maxLines: 2 } },
  // Boxed — a coloured box sits behind the spoken word.
  { id: "sticker", name: "Sticker", category: "Boxed", highlight: "box", base: { fontFamily: "Bebas Neue", fontSizePx: 96, fontWeight: 400, letterSpacing: 0.02, lineHeight: 1, strokeWidthPx: 6, animation: "POP", maxWordsPerLine: 2, autoEmoji: true } },
  { id: "tag", name: "Tag", category: "Boxed", highlight: "box", base: { fontFamily: "Poppins", fontSizePx: 62, fontWeight: 800, uppercase: false, strokeWidthPx: 0, shadow: SOFT_SHADOW, animation: "BOUNCE", maxWordsPerLine: 3, maxLines: 2 } },
  { id: "label", name: "Label", category: "Boxed", highlight: "box", base: { fontFamily: "Kanit", fontSizePx: 64, fontWeight: 800, strokeWidthPx: 6, animation: "POP" } },
  // Karaoke — the accent sweeps through each word as it is spoken.
  { id: "singalong", name: "Sing-along", category: "Karaoke", highlight: "karaoke", base: { fontFamily: "Poppins", fontSizePx: 60, fontWeight: 800, uppercase: false, lineHeight: 1.2, strokeWidthPx: 6, maxWordsPerLine: 4, maxLines: 2, positionY: 0.76 } },
  { id: "bubble", name: "Bubble", category: "Karaoke", highlight: "karaoke", base: { fontFamily: "Fredoka", fontSizePx: 64, fontWeight: 700, uppercase: false, lineHeight: 1.2, strokeWidthPx: 7, maxWordsPerLine: 4, maxLines: 2, positionY: 0.76 } },
  { id: "chorus", name: "Chorus", category: "Karaoke", highlight: "karaoke", base: { fontFamily: "Montserrat", fontSizePx: 58, fontWeight: 800, lineHeight: 1.15, strokeWidthPx: 6, maxWordsPerLine: 3, maxLines: 2, positionY: 0.74 } },
  // Neon — light text with the accent as a glow.
  { id: "neon", name: "Neon", category: "Neon", highlight: "glow", base: { fontFamily: "Orbitron", fontSizePx: 56, fontWeight: 800, letterSpacing: 0.04, lineHeight: 1.15, strokeWidthPx: 4, animation: "BOUNCE", maxLines: 2, positionY: 0.66 } },
  { id: "arcade-glow", name: "Glow", category: "Neon", highlight: "glow", base: { fontFamily: "Righteous", fontSizePx: 64, fontWeight: 400, lineHeight: 1.15, strokeWidthPx: 4, animation: "POP", maxLines: 2 } },
  { id: "signage", name: "Signage", category: "Neon", highlight: "glow", base: { fontFamily: "Bungee", fontSizePx: 52, fontWeight: 400, lineHeight: 1.15, strokeWidthPx: 4, animation: "FADE", maxLines: 2 } },
  // Minimal — small, clean, low motion.
  { id: "clean", name: "Clean", category: "Minimal", highlight: "colour", base: { fontFamily: "Inter", fontSizePx: 46, fontWeight: 600, uppercase: false, lineHeight: 1.3, strokeWidthPx: 0, shadow: "0 2px 12px rgba(0,0,0,0.7)", animation: "FADE", maxWordsPerLine: 6, maxLines: 2, positionY: 0.84 } },
  { id: "studio", name: "Studio", category: "Minimal", highlight: "colour", base: { fontFamily: "Space Grotesk", fontSizePx: 50, fontWeight: 700, uppercase: false, lineHeight: 1.25, strokeWidthPx: 0, shadow: "0 2px 10px rgba(0,0,0,0.75)", animation: "NONE", maxWordsPerLine: 5, maxLines: 2, positionY: 0.82 } },
  { id: "typewriter", name: "Typewriter", category: "Minimal", highlight: "colour", base: { fontFamily: "Space Grotesk", fontSizePx: 54, fontWeight: 700, uppercase: false, lineHeight: 1.25, strokeWidthPx: 5, animation: "TYPEWRITER", maxWordsPerLine: 4, maxLines: 2 } },
  // Elegant — serif, soft motion.
  { id: "editorial", name: "Editorial", category: "Elegant", highlight: "colour", base: { fontFamily: "Playfair Display", fontSizePx: 62, fontWeight: 900, uppercase: false, lineHeight: 1.2, strokeWidthPx: 0, shadow: SOFT_SHADOW, animation: "FADE", maxWordsPerLine: 4, maxLines: 2 } },
  { id: "vogue", name: "Vogue", category: "Elegant", highlight: "colour", base: { fontFamily: "Playfair Display", fontSizePx: 52, fontWeight: 700, letterSpacing: 0.06, lineHeight: 1.2, strokeWidthPx: 0, shadow: SOFT_SHADOW, animation: "FADE", maxLines: 2 } },
  // Comic — cartoon lettering with chunky outlines.
  { id: "comic", name: "Comic", category: "Comic", highlight: "colour", base: { fontFamily: "Bangers", fontSizePx: 88, fontWeight: 400, letterSpacing: 0.03, strokeWidthPx: 10, shadow: "4px 6px 0 rgba(0,0,0,0.9)", animation: "POP", autoEmoji: true } },
  { id: "cartoon", name: "Cartoon", category: "Comic", highlight: "colour", base: { fontFamily: "Luckiest Guy", fontSizePx: 70, fontWeight: 400, strokeWidthPx: 9, shadow: HARD_SHADOW, animation: "BOUNCE", autoEmoji: true } },
  { id: "candy", name: "Candy", category: "Comic", highlight: "colour", base: { fontFamily: "Lilita One", fontSizePx: 76, fontWeight: 400, uppercase: false, strokeWidthPx: 8, shadow: HARD_SHADOW, animation: "POP" } },
  // Handwritten.
  { id: "marker", name: "Marker", category: "Handwritten", highlight: "colour", base: { fontFamily: "Permanent Marker", fontSizePx: 66, fontWeight: 400, uppercase: false, strokeWidthPx: 6, shadow: SOFT_SHADOW, animation: "POP", maxLines: 2 } },
  { id: "note", name: "Note", category: "Handwritten", highlight: "colour", base: { fontFamily: "Caveat", fontSizePx: 84, fontWeight: 700, uppercase: false, lineHeight: 1.05, strokeWidthPx: 5, shadow: SOFT_SHADOW, animation: "FADE", maxWordsPerLine: 4, maxLines: 2 } },
  // Retro.
  { id: "diner", name: "Diner", category: "Retro", highlight: "colour", base: { fontFamily: "Pacifico", fontSizePx: 62, fontWeight: 400, uppercase: false, lineHeight: 1.3, strokeWidthPx: 7, shadow: HARD_SHADOW, animation: "BOUNCE", maxLines: 2 } },
  // Gaming.
  { id: "esports", name: "Esports", category: "Gaming", highlight: "colour", base: { fontFamily: "Russo One", fontSizePx: 62, fontWeight: 400, strokeWidthPx: 8, shadow: HARD_SHADOW, animation: "POP" } },
  { id: "tactical", name: "Tactical", category: "Gaming", highlight: "colour", base: { fontFamily: "Black Ops One", fontSizePx: 64, fontWeight: 400, letterSpacing: 0.02, strokeWidthPx: 6, shadow: HARD_SHADOW, animation: "POP" } },
  // News — lower-third energy.
  { id: "bulletin", name: "Bulletin", category: "News", highlight: "box", base: { fontFamily: "Oswald", fontSizePx: 66, fontWeight: 700, lineHeight: 1.15, strokeWidthPx: 5, shadow: SOFT_SHADOW, animation: "NONE", maxLines: 2, positionY: 0.8 } },
  // Condensed — tall type that fits more words per line.
  { id: "tower", name: "Tower", category: "Condensed", highlight: "colour", base: { fontFamily: "Teko", fontSizePx: 104, fontWeight: 600, lineHeight: 0.95, strokeWidthPx: 8, shadow: HARD_SHADOW, animation: "POP", autoEmoji: true } },
  { id: "sport", name: "Sport", category: "Condensed", highlight: "colour", base: { fontFamily: "Barlow Condensed", fontSizePx: 82, fontWeight: 800, lineHeight: 1, strokeWidthPx: 7, shadow: HARD_SHADOW, animation: "BOUNCE", maxWordsPerLine: 4 } },
];

const DEFAULTS: Omit<CaptionStyle, "name" | "fontFamily" | "fontSizePx" | "fontWeight" | "textColor" | "activeWordColor"> = {
  preset: "CUSTOM",
  uppercase: true,
  lineHeight: 1.05,
  letterSpacing: 0,
  align: "CENTER",
  positionY: 0.7,
  maxWordsPerLine: 3,
  maxLines: 1,
  pastWordColor: null,
  highlightBoxColor: null,
  strokeColor: "#000000",
  strokeWidthPx: 0,
  shadow: null,
  animation: "POP",
  autoEmoji: false,
};

function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function paint(look: Look, p: Palette): Pick<CaptionStyle, "textColor" | "activeWordColor" | "pastWordColor" | "highlightBoxColor" | "strokeColor" | "shadow" | "animation"> {
  const text = p.text ?? "#FFFFFF";
  const shadow = look.base.shadow ?? null;
  const animation = look.base.animation ?? DEFAULTS.animation;
  switch (look.highlight) {
    case "box":
      return { textColor: text, activeWordColor: p.ink, pastWordColor: null, highlightBoxColor: p.accent, strokeColor: "#000000", shadow, animation };
    case "karaoke":
      return { textColor: "rgba(255,255,255,0.5)", activeWordColor: p.accent, pastWordColor: "#FFFFFF", highlightBoxColor: null, strokeColor: "#0B1120", shadow, animation: "KARAOKE_FILL" };
    case "glow":
      return { textColor: "#F8FAFC", activeWordColor: p.accent, pastWordColor: null, highlightBoxColor: null, strokeColor: "#0B0B1A", shadow: `0 0 18px ${withAlpha(p.accent, 0.9)}`, animation };
    default:
      return { textColor: text, activeWordColor: p.accent, pastWordColor: null, highlightBoxColor: null, strokeColor: "#000000", shadow, animation };
  }
}

const FEATURED: CaptionLibraryEntry[] = PRESET_ORDER.map((key) => {
  const id = key.toLowerCase().replace("_", "-");
  const style = CAPTION_PRESETS[key];
  return { id, name: style.name, category: "Featured", style: { ...style, presetId: id } };
});

/** Every style the picker offers: the five originals, then each look in each palette. */
export const CAPTION_LIBRARY: CaptionLibraryEntry[] = [
  ...FEATURED,
  ...LOOKS.flatMap((look) =>
    PALETTES.map((p) => {
      const id = `${look.id}-${p.id}`;
      const name = `${look.name} ${p.name}`;
      const style: CaptionStyle = { ...DEFAULTS, ...look.base, ...paint(look, p), name, presetId: id };
      return { id, name, category: look.category, style };
    }),
  ),
];

const BY_ID = new Map(CAPTION_LIBRARY.map((e) => [e.id, e]));

export function libraryStyle(id: string): CaptionStyle | null {
  return BY_ID.get(id)?.style ?? null;
}
