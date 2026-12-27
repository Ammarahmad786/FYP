// Starting points for a new project: shape, framing and caption look. Applied to the editor the first
// time the project opens; everything stays editable afterwards.

import { libraryStyle } from "./captions/presets";
import { wholeVideo, type EditorDoc } from "./timeline";
import type { AspectRatio, ClipLayout } from "./types";

export interface Template {
  id: string;
  name: string;
  description: string;
  aspectRatio: AspectRatio;
  layout: ClipLayout;
  /** CAPTION_LIBRARY id. */
  captionStyle: string;
  captions: boolean;
}

export const TEMPLATES: Template[] = [
  { id: "reel", name: "Bold reel", description: "Vertical, follows the speaker, punchy word-by-word captions", aspectRatio: "PORTRAIT_9_16", layout: "SINGLE_SPEAKER", captionStyle: "hormozi", captions: true },
  { id: "podcast", name: "Podcast split", description: "Two speakers stacked in one vertical frame", aspectRatio: "PORTRAIT_9_16", layout: "SPLIT_SCREEN", captionStyle: "karaoke", captions: true },
  { id: "square", name: "Square feed post", description: "1:1 with clean, quiet captions", aspectRatio: "SQUARE_1_1", layout: "SINGLE_SPEAKER", captionStyle: "minimalist", captions: true },
  { id: "widescreen", name: "Widescreen", description: "16:9 for YouTube, no burned-in captions", aspectRatio: "LANDSCAPE_16_9", layout: "SINGLE_SPEAKER", captionStyle: "minimalist", captions: false },
];

export const DEFAULT_TEMPLATE = TEMPLATES[0];

/** The timeline a project starts with: the whole video, untouched. */
export function initialDoc(durationMs: number, templateId?: string | null): EditorDoc {
  const t = TEMPLATES.find((t) => t.id === templateId) ?? DEFAULT_TEMPLATE;
  return {
    version: 1,
    segments: wholeVideo(durationMs),
    items: [],
    wordEdits: {},
    style: libraryStyle(t.captionStyle) ?? libraryStyle("hormozi")!,
    captions: t.captions,
    aspectRatio: t.aspectRatio,
    layout: t.layout,
    watermark: false,
    offTracks: [],
  };
}
