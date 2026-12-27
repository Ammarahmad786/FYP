// Export request contract, validated by the API and read back by the render worker. The editor's
// state (cuts, style, aspect, layout) is snapshotted into Export.settings so a render is
// reproducible even if the user keeps editing while it runs.

import { z } from "zod";

const range = z.object({ startMs: z.number().int().nonnegative(), endMs: z.number().int().positive() }).refine((r) => r.endMs > r.startMs);

export const captionStyleSchema = z.object({
  name: z.string(),
  preset: z.enum(["HORMOZI", "KARAOKE", "MINIMALIST", "CYBERPUNK", "BOLD_POP", "CUSTOM"]),
  presetId: z.string().max(80).nullish(),
  fontFamily: z.string().max(80),
  fontSizePx: z.number().min(8).max(300),
  fontWeight: z.number().int().min(100).max(1000),
  uppercase: z.boolean(),
  lineHeight: z.number().min(0.5).max(3),
  letterSpacing: z.number().min(-0.5).max(1),
  align: z.enum(["LEFT", "CENTER", "RIGHT"]),
  positionY: z.number().min(0).max(1),
  maxWordsPerLine: z.number().int().min(1).max(20),
  maxLines: z.number().int().min(1).max(4),
  textColor: z.string().max(64),
  activeWordColor: z.string().max(64),
  pastWordColor: z.string().max(64).nullable(),
  highlightBoxColor: z.string().max(64).nullable(),
  strokeColor: z.string().max(64).nullable(),
  strokeWidthPx: z.number().min(0).max(40),
  shadow: z.string().max(120).nullable(),
  animation: z.enum(["NONE", "POP", "BOUNCE", "KARAOKE_FILL", "TYPEWRITER", "FADE"]),
  autoEmoji: z.boolean(),
});

export const exportRequestSchema = z.object({
  projectId: z.string(),
  clipId: z.string().nullish(),
  format: z.enum(["MP4", "MP3", "WAV", "SRT", "VTT", "ASS", "TXT", "JSON"]),
  resolution: z.union([z.literal(720), z.literal(1080), z.literal(1440), z.literal(2160)]).default(1080),
  fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(60)]).default(30),
  aspectRatio: z.enum(["PORTRAIT_9_16", "SQUARE_1_1", "PORTRAIT_4_5", "LANDSCAPE_16_9"]).default("PORTRAIT_9_16"),
  layout: z.enum(["SINGLE_SPEAKER", "SPLIT_SCREEN", "GRID"]).default("SINGLE_SPEAKER"),
  burnCaptions: z.boolean().default(true),
  style: captionStyleSchema.optional(),
  /** Active cut ranges in source time (the editor's EDL). */
  cuts: z.array(range).max(5000).default([]),
  /** A line played before the clip (its hook), in source time. */
  intro: range.nullish(),
  watermark: z.string().max(60).nullish(),
});

export type ExportRequest = z.infer<typeof exportRequestSchema>;

/** What the worker reads from Export.settings. */
export type ExportSettings = Pick<ExportRequest, "aspectRatio" | "layout" | "style" | "cuts" | "intro" | "watermark">;

/** Changes to a clip made in the Clipper. */
export const MIN_CLIP_MS = 1000;
export const MAX_CLIP_MS = 180_000;

export const clipUpdateSchema = z
  .object({
    startMs: z.number().int().nonnegative(),
    endMs: z.number().int().positive(),
    title: z.string().trim().min(1).max(120),
    aspectRatio: exportRequestSchema.shape.aspectRatio.unwrap(),
    removed: z.boolean(),
  })
  .partial()
  .refine((c) => (c.startMs === undefined) === (c.endMs === undefined), "Send both ends of the clip")
  .refine((c) => c.startMs === undefined || (c.endMs! - c.startMs >= MIN_CLIP_MS && c.endMs! - c.startMs <= MAX_CLIP_MS), "Clips must be 1 second to 3 minutes long");

export type ClipUpdate = z.infer<typeof clipUpdateSchema>;
