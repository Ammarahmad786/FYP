// Multi-speaker layouts for podcasts. A layout is a set of panels, each showing one speaker's face
// cropped from the source: one panel follows whoever talks (SINGLE_SPEAKER), two stack vertically
// (SPLIT_SCREEN), three stack as rows or four tile 2×2 (GRID). The editor preview, the FFmpeg
// renderer and the clip analyser all use these functions, so a preview matches its export.

import { cropSize } from "./reframe";
import type { AspectRatio, ClipLayout, Range, Speaker, Word } from "./types";

/** A speaker's face in the source frame (normalised 0–1). */
export interface FacePosition {
  cx: number;
  cy: number;
  /** Face width as a fraction of the source width. */
  w: number;
}

/** A panel's rectangle in the output frame (normalised 0–1). */
export interface PanelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Source crop for a panel, normalised to the source frame. */
export interface PanelCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Face width × this = crop width, so a face fills about a quarter of its panel. */
const FACE_ZOOM = 4;
/** A speaker needs this share of the clip's speech to get a panel. */
const MIN_TALK_SHARE = 0.12;

export function panelCount(layout: ClipLayout, speakers: number): number {
  if (layout === "SPLIT_SCREEN") return speakers >= 2 ? 2 : 1;
  if (layout === "GRID") return speakers >= 4 ? 4 : speakers >= 3 ? 3 : speakers >= 2 ? 2 : 1;
  return 1;
}

/** Panel rectangles for n panels: rows for 2–3, a 2×2 grid for 4. */
export function panelRects(n: number): PanelRect[] {
  if (n >= 4) return [0, 1, 2, 3].map((i) => ({ x: (i % 2) / 2, y: Math.floor(i / 2) / 2, w: 0.5, h: 0.5 }));
  return Array.from({ length: Math.max(1, n) }, (_, i) => ({ x: 0, y: i / n, w: 1, h: 1 / n }));
}

/**
 * The source region shown in a panel of `panelSize` (any units, only its aspect matters): centred on
 * the face, zoomed so the face reads clearly, never larger than the frame allows.
 */
export function panelCrop(source: { width: number; height: number }, panelSize: { width: number; height: number }, face: FacePosition): PanelCrop {
  const max = cropSize(source, panelSize);
  const zoom = Math.min(1, (face.w * FACE_ZOOM) / max.width);
  const w = Math.max(0.05, max.width * (face.w > 0 ? zoom : 1));
  const h = Math.max(0.05, max.height * (face.w > 0 ? zoom : 1));
  // Faces sit a little above centre in a well-framed shot.
  const x = Math.min(1 - w, Math.max(0, face.cx - w / 2));
  const y = Math.min(1 - h, Math.max(0, face.cy - h * 0.42));
  return { x, y, w, h };
}

/** Milliseconds each speaker talks within the range (whole transcript when omitted). */
export function talkTime(words: Word[], range?: Range): Map<string, number> {
  const out = new Map<string, number>();
  for (const w of words) {
    if (range && (w.endMs <= range.startMs || w.startMs >= range.endMs)) continue;
    out.set(w.speaker, (out.get(w.speaker) ?? 0) + (w.endMs - w.startMs));
  }
  return out;
}

/**
 * Speakers to give panels to: the n who talk most in the range (and have a known face),
 * then ordered left to right as they sit in the source.
 */
export function panelSpeakers(words: Word[], speakers: Pick<Speaker, "label" | "faceX">[], faces: Record<string, FacePosition | null>, n: number, range?: Range): string[] {
  const time = talkTime(words, range);
  return speakers
    .filter((s) => faces[s.label])
    .sort((a, b) => (time.get(b.label) ?? 0) - (time.get(a.label) ?? 0))
    .slice(0, n)
    .sort((a, b) => faces[a.label]!.cx - faces[b.label]!.cx)
    .map((s) => s.label);
}

export interface LayoutChoice {
  layout: ClipLayout;
  aspectRatio: AspectRatio;
  /** Speakers shown, one per panel, left to right. Empty for a single speaker-following crop. */
  speakers: string[];
  reason: string;
}

/**
 * Picks how a clip should be framed from who talks in it and where they sit:
 * one voice → vertical, following the speaker; two people far apart → vertical split screen;
 * three or four → vertical grid; more, or several voices without face data → horizontal full frame.
 */
export function chooseClipLayout(input: {
  words: Word[];
  range: Range;
  source: { width: number; height: number };
  faces: Record<string, FacePosition | null>;
}): LayoutChoice {
  const time = talkTime(input.words, input.range);
  const total = [...time.values()].reduce((a, b) => a + b, 0);
  const active = [...time.entries()].filter(([, ms]) => total > 0 && ms / total >= MIN_TALK_SHARE).map(([label]) => label);
  const withFace = active.filter((s) => input.faces[s]);
  const landscape = input.source.width > input.source.height;

  if (active.length <= 1) return { layout: "SINGLE_SPEAKER", aspectRatio: "PORTRAIT_9_16", speakers: [], reason: "one voice" };
  if (withFace.length < 2) {
    return landscape
      ? { layout: "SINGLE_SPEAKER", aspectRatio: "LANDSCAPE_16_9", speakers: [], reason: `${active.length} voices, faces not located` }
      : { layout: "SINGLE_SPEAKER", aspectRatio: "PORTRAIT_9_16", speakers: [], reason: `${active.length} voices, faces not located` };
  }
  if (withFace.length > 4) return { layout: "SINGLE_SPEAKER", aspectRatio: "LANDSCAPE_16_9", speakers: [], reason: `${withFace.length} people talking` };

  const speakers = panelSpeakers(input.words, withFace.map((label) => ({ label, faceX: input.faces[label]!.cx })), input.faces, withFace.length, input.range);
  if (speakers.length === 2) {
    // Both faces inside one vertical crop already: a single shot looks better than a split.
    const [a, b] = speakers.map((s) => input.faces[s]!);
    const crop = cropSize(input.source, { width: 9, height: 16 });
    const span = Math.abs(a.cx - b.cx) + Math.max(a.w, b.w);
    if (span <= crop.width * 0.85) return { layout: "SINGLE_SPEAKER", aspectRatio: "PORTRAIT_9_16", speakers: [], reason: "two people, close together" };
    return { layout: "SPLIT_SCREEN", aspectRatio: "PORTRAIT_9_16", speakers, reason: "two-person conversation" };
  }
  return { layout: "GRID", aspectRatio: "PORTRAIT_9_16", speakers, reason: `${speakers.length}-person conversation` };
}
