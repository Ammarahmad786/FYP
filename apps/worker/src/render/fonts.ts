// Caption fonts for the FFmpeg engine. libass resolves fonts by family name from `fontsdir`, so we
// copy exactly one file (the weight closest to the style's) per render. Files come from the
// OFL-licensed @fontsource packages, so renders never depend on fonts installed on the host.

import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

const PACKAGES: Record<string, string> = {
  Inter: "inter",
  Montserrat: "montserrat",
  Poppins: "poppins",
  "Bebas Neue": "bebas-neue",
  Orbitron: "orbitron",
  Anton: "anton",
  Oswald: "oswald",
  Bangers: "bangers",
  "Permanent Marker": "permanent-marker",
  "Archivo Black": "archivo-black",
  "Lilita One": "lilita-one",
  "Luckiest Guy": "luckiest-guy",
  Rubik: "rubik",
  Righteous: "righteous",
  "Space Grotesk": "space-grotesk",
  "Playfair Display": "playfair-display",
  Kanit: "kanit",
  "Barlow Condensed": "barlow-condensed",
  "Russo One": "russo-one",
  Fredoka: "fredoka",
  Pacifico: "pacifico",
  Caveat: "caveat",
  Bungee: "bungee",
  Teko: "teko",
  "Black Ops One": "black-ops-one",
  // Script fonts for captions in other languages (core/dub SCRIPT_FONTS).
  "Noto Nastaliq Urdu": "noto-nastaliq-urdu",
  "Noto Naskh Arabic": "noto-naskh-arabic",
  "Noto Sans Devanagari": "noto-sans-devanagari",
  "Noto Sans": "noto-sans",
  "Noto Sans Hebrew": "noto-sans-hebrew",
  "Noto Sans Bengali": "noto-sans-bengali",
  "Noto Sans Gurmukhi": "noto-sans-gurmukhi",
  "Noto Sans Gujarati": "noto-sans-gujarati",
  "Noto Sans Tamil": "noto-sans-tamil",
  "Noto Sans Telugu": "noto-sans-telugu",
  "Noto Sans Kannada": "noto-sans-kannada",
  "Noto Sans Malayalam": "noto-sans-malayalam",
  "Noto Sans Sinhala": "noto-sans-sinhala",
  "Noto Sans Thai": "noto-sans-thai",
  "Noto Sans Lao": "noto-sans-lao",
  "Noto Sans Khmer": "noto-sans-khmer",
  "Noto Sans Myanmar": "noto-sans-myanmar",
  "Noto Serif Tibetan": "noto-serif-tibetan",
  "Noto Sans Georgian": "noto-sans-georgian",
  "Noto Sans Armenian": "noto-sans-armenian",
  "Noto Sans Ethiopic": "noto-sans-ethiopic",
  "Noto Sans KR": "noto-sans-kr",
  "Noto Sans JP": "noto-sans-jp",
  "Noto Sans SC": "noto-sans-sc",
  "Noto Sans TC": "noto-sans-tc",
};

// fontsource splits each Noto script font into many files (125 for Japanese) that all carry one
// internal name, and libass loads only the first file with a given name: characters from the rest
// rendered as boxes, or shaped apart from their vowel signs. The worker image has the complete
// Noto fonts (fonts-noto-core, fonts-noto-cjk), so libass uses those for every Noto family.
const SYSTEM_NAMES: Record<string, string> = {
  "Noto Sans JP": "Noto Sans CJK JP",
  "Noto Sans SC": "Noto Sans CJK SC",
  "Noto Sans TC": "Noto Sans CJK TC",
  "Noto Sans KR": "Noto Sans CJK KR",
};

/** Copies the font for `family`/`weight` into `dir`. Returns the family libass should use. */
export async function prepareFont(family: string, weight: number, dir: string): Promise<string> {
  if (family.startsWith("Noto ") && PACKAGES[family]) {
    await fs.mkdir(dir, { recursive: true });
    const inter = path.join(path.dirname(require.resolve("@fontsource/inter/package.json")), "files", "inter-latin-600-normal.woff");
    await fs.copyFile(inter, path.join(dir, "inter-latin-600-normal.woff"));
    return SYSTEM_NAMES[family] ?? family;
  }
  const pkg = PACKAGES[family] ?? PACKAGES.Inter;
  const resolvedFamily = PACKAGES[family] ? family : "Inter";
  const filesDir = path.join(path.dirname(require.resolve(`@fontsource/${pkg}/package.json`)), "files");
  // One file per unicode subset (latin, latin-ext, arabic…, or numbered slices for CJK); libass
  // falls back across them per glyph. latin-ext carries the accents of Turkish, Polish, Vietnamese….
  const available = (await fs.readdir(filesDir))
    .map((f) => f.match(new RegExp(`^${pkg}-(.+)-(\\d+)-normal\\.woff$`)))
    .filter((m): m is RegExpMatchArray => !!m && m[1] !== "math" && m[1] !== "symbols")
    .map((m) => ({ file: m[0], weight: Number(m[2]) }));
  if (!available.length) throw new Error(`No font files for ${family}`);
  const bestWeight = available.reduce((a, b) => (Math.abs(b.weight - weight) < Math.abs(a.weight - weight) ? b : a)).weight;
  await fs.mkdir(dir, { recursive: true });
  for (const f of available.filter((a) => a.weight === bestWeight)) await fs.copyFile(path.join(filesDir, f.file), path.join(dir, f.file));
  // The watermark style uses Inter.
  if (resolvedFamily !== "Inter") {
    const inter = path.join(path.dirname(require.resolve("@fontsource/inter/package.json")), "files", "inter-latin-600-normal.woff");
    await fs.copyFile(inter, path.join(dir, "inter-latin-600-normal.woff"));
  }
  return resolvedFamily;
}
