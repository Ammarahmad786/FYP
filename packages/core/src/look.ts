// Colour filters for a piece of video. The preview draws them with CSS filters and the export with
// FFmpeg, so both sides are written here from the same maths (the W3C Filter Effects formulas).

export interface Look {
  /** 0–2; 1 = unchanged. */
  brightness: number;
  contrast: number;
  saturation: number;
  /** 0–1 sepia; 0 = unchanged. */
  warmth: number;
}

export const NEUTRAL_LOOK: Look = { brightness: 1, contrast: 1, saturation: 1, warmth: 0 };

export const LOOK_PRESETS: { id: string; label: string; look: Look }[] = [
  { id: "none", label: "Original", look: NEUTRAL_LOOK },
  { id: "vivid", label: "Vivid", look: { brightness: 1.05, contrast: 1.12, saturation: 1.4, warmth: 0 } },
  { id: "warm", label: "Warm", look: { brightness: 1.05, contrast: 1, saturation: 1.15, warmth: 0.3 } },
  { id: "soft", label: "Soft", look: { brightness: 1.1, contrast: 0.88, saturation: 0.9, warmth: 0.08 } },
  { id: "drama", label: "Drama", look: { brightness: 0.92, contrast: 1.35, saturation: 0.8, warmth: 0 } },
  { id: "vintage", label: "Vintage", look: { brightness: 1.05, contrast: 0.92, saturation: 0.75, warmth: 0.5 } },
  { id: "mono", label: "B&W", look: { brightness: 1, contrast: 1.1, saturation: 0, warmth: 0 } },
];

export const sameLook = (a?: Look | null, b?: Look | null) => {
  const x = a ?? NEUTRAL_LOOK;
  const y = b ?? NEUTRAL_LOOK;
  return x.brightness === y.brightness && x.contrast === y.contrast && x.saturation === y.saturation && x.warmth === y.warmth;
};

export const isNeutral = (l?: Look | null) => sameLook(l, null);

export function lookToCss(l?: Look | null): string | undefined {
  if (!l || isNeutral(l)) return undefined;
  return `brightness(${l.brightness}) contrast(${l.contrast}) saturate(${l.saturation}) sepia(${l.warmth})`;
}

/** The same steps, in the same order, as an FFmpeg filter chain ("" when nothing changes). */
export function lookToFfmpeg(l?: Look | null): string {
  if (!l || isNeutral(l)) return "";
  const n = (v: number) => v.toFixed(4);
  const steps = ["format=gbrp"];
  if (l.brightness !== 1 || l.contrast !== 1) {
    const e = `clip((clip(val*${n(l.brightness)},0,255)-127.5)*${n(l.contrast)}+127.5,0,255)`;
    steps.push(`lutrgb=r='${e}':g='${e}':b='${e}'`);
  }
  if (l.saturation !== 1) steps.push(mixer(saturate(l.saturation)));
  if (l.warmth !== 0) steps.push(mixer(sepia(l.warmth)));
  return steps.join(",");
}

type Matrix = number[];

const saturate = (s: number): Matrix => [
  0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
  0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
  0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s,
];

const sepia = (amount: number): Matrix => {
  const k = 1 - amount;
  return [
    0.393 + 0.607 * k, 0.769 - 0.769 * k, 0.189 - 0.189 * k,
    0.349 - 0.349 * k, 0.686 + 0.314 * k, 0.168 - 0.168 * k,
    0.272 - 0.272 * k, 0.534 - 0.534 * k, 0.131 + 0.869 * k,
  ];
};

function mixer(m: Matrix): string {
  const keys = ["rr", "rg", "rb", "gr", "gg", "gb", "br", "bg", "bb"];
  return `colorchannelmixer=${keys.map((k, i) => `${k}=${m[i].toFixed(4)}`).join(":")}`;
}
