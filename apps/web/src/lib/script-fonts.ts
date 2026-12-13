// Caption fonts for other scripts (core/dub SCRIPT_FONTS), bundled with the app and loaded the first
// time a caption uses them, so the editor needs no internet to show Urdu, Japanese, Tamil…
// Each package splits a font by unicode range, so the browser only downloads the glyphs it draws.

const LOADERS: Record<string, () => Promise<unknown>> = {
  "Noto Nastaliq Urdu": () => Promise.all([import("@fontsource/noto-nastaliq-urdu/400.css"), import("@fontsource/noto-nastaliq-urdu/700.css")]),
  "Noto Naskh Arabic": () => Promise.all([import("@fontsource/noto-naskh-arabic/400.css"), import("@fontsource/noto-naskh-arabic/700.css")]),
  "Noto Sans Devanagari": () => Promise.all([import("@fontsource/noto-sans-devanagari/400.css"), import("@fontsource/noto-sans-devanagari/700.css")]),
  "Noto Sans": () => Promise.all([import("@fontsource/noto-sans/400.css"), import("@fontsource/noto-sans/700.css")]),
  "Noto Sans Hebrew": () => Promise.all([import("@fontsource/noto-sans-hebrew/400.css"), import("@fontsource/noto-sans-hebrew/700.css")]),
  "Noto Sans Bengali": () => Promise.all([import("@fontsource/noto-sans-bengali/400.css"), import("@fontsource/noto-sans-bengali/700.css")]),
  "Noto Sans Gurmukhi": () => Promise.all([import("@fontsource/noto-sans-gurmukhi/400.css"), import("@fontsource/noto-sans-gurmukhi/700.css")]),
  "Noto Sans Gujarati": () => Promise.all([import("@fontsource/noto-sans-gujarati/400.css"), import("@fontsource/noto-sans-gujarati/700.css")]),
  "Noto Sans Tamil": () => Promise.all([import("@fontsource/noto-sans-tamil/400.css"), import("@fontsource/noto-sans-tamil/700.css")]),
  "Noto Sans Telugu": () => Promise.all([import("@fontsource/noto-sans-telugu/400.css"), import("@fontsource/noto-sans-telugu/700.css")]),
  "Noto Sans Kannada": () => Promise.all([import("@fontsource/noto-sans-kannada/400.css"), import("@fontsource/noto-sans-kannada/700.css")]),
  "Noto Sans Malayalam": () => Promise.all([import("@fontsource/noto-sans-malayalam/400.css"), import("@fontsource/noto-sans-malayalam/700.css")]),
  "Noto Sans Sinhala": () => Promise.all([import("@fontsource/noto-sans-sinhala/400.css"), import("@fontsource/noto-sans-sinhala/700.css")]),
  "Noto Sans Thai": () => Promise.all([import("@fontsource/noto-sans-thai/400.css"), import("@fontsource/noto-sans-thai/700.css")]),
  "Noto Sans Lao": () => Promise.all([import("@fontsource/noto-sans-lao/400.css"), import("@fontsource/noto-sans-lao/700.css")]),
  "Noto Sans Khmer": () => Promise.all([import("@fontsource/noto-sans-khmer/400.css"), import("@fontsource/noto-sans-khmer/700.css")]),
  "Noto Sans Myanmar": () => Promise.all([import("@fontsource/noto-sans-myanmar/400.css"), import("@fontsource/noto-sans-myanmar/700.css")]),
  "Noto Serif Tibetan": () => Promise.all([import("@fontsource/noto-serif-tibetan/400.css"), import("@fontsource/noto-serif-tibetan/700.css")]),
  "Noto Sans Georgian": () => Promise.all([import("@fontsource/noto-sans-georgian/400.css"), import("@fontsource/noto-sans-georgian/700.css")]),
  "Noto Sans Armenian": () => Promise.all([import("@fontsource/noto-sans-armenian/400.css"), import("@fontsource/noto-sans-armenian/700.css")]),
  "Noto Sans Ethiopic": () => Promise.all([import("@fontsource/noto-sans-ethiopic/400.css"), import("@fontsource/noto-sans-ethiopic/700.css")]),
  "Noto Sans KR": () => Promise.all([import("@fontsource/noto-sans-kr/400.css"), import("@fontsource/noto-sans-kr/700.css")]),
  "Noto Sans JP": () => Promise.all([import("@fontsource/noto-sans-jp/400.css"), import("@fontsource/noto-sans-jp/700.css")]),
  "Noto Sans SC": () => Promise.all([import("@fontsource/noto-sans-sc/400.css"), import("@fontsource/noto-sans-sc/700.css")]),
  "Noto Sans TC": () => Promise.all([import("@fontsource/noto-sans-tc/400.css"), import("@fontsource/noto-sans-tc/700.css")]),
};

const loaded = new Map<string, Promise<unknown>>();

/** Loads a bundled script font; false if `family` isn't one. */
export function loadScriptFont(family: string): boolean {
  const load = LOADERS[family];
  if (!load) return false;
  if (!loaded.has(family)) loaded.set(family, load().catch(() => loaded.delete(family)));
  return true;
}
