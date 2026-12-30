// Export request contract, validated by the API and read back by the render worker. The editor's
// state (cuts, style, aspect, layout) is snapshotted into Export.settings so a render is
// reproducible even if the user keeps editing while it runs.

import { z } from "zod";

/** Video files the export can write. */
export const VIDEO_FORMATS = ["MP4", "MOV", "MKV", "WEBM", "AVI"] as const;
export const isVideoFormat = (f: string): f is (typeof VIDEO_FORMATS)[number] => (VIDEO_FORMATS as readonly string[]).includes(f);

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

const ms = z.number().int().nonnegative().max(24 * 3600_000);
const itemBase = { id: z.string().min(1).max(64), track: z.number().int().min(0).max(50), startMs: ms, endMs: ms };
const colour = z.string().max(64);
const volume = z.number().min(0).max(2);
const unit = z.number().min(0).max(1);

/** core/look Look. */
const lookSchema = z.object({ brightness: z.number().min(0).max(2), contrast: z.number().min(0).max(2), saturation: z.number().min(0).max(2), warmth: unit });

/** core/timeline Segment. */
export const segmentSchema = z.object({ id: z.string().min(1).max(64), startMs: ms, endMs: ms, volume, frameX: unit.nullable(), look: lookSchema.nullish() }).refine((s) => s.endMs > s.startMs, "A clip must end after it starts");

/** core/timeline TimelineItem. */
export const itemSchema = z
  .discriminatedUnion("kind", [
    z.object({ ...itemBase, kind: z.literal("TEXT"), text: z.string().max(500), x: unit, y: unit, sizePx: z.number().min(12).max(400), color: colour, background: colour.nullable(), fontFamily: z.string().max(80) }),
    z.object({ ...itemBase, kind: z.literal("OVERLAY"), assetId: z.string().max(64), media: z.enum(["video", "image"]), trimMs: ms, full: z.boolean(), x: unit, y: unit, w: z.number().min(0.05).max(1), opacity: unit, volume }),
    z.object({ ...itemBase, kind: z.literal("AUDIO"), assetId: z.string().max(64), trimMs: ms, volume }),
  ])
  .refine((i) => i.endMs > i.startMs, "An item must end after it starts");

const wordEdits = z.record(z.string().max(64), z.string().max(120));

export const exportRequestSchema = z.object({
  projectId: z.string(),
  clipId: z.string().nullish(),
  format: z.enum([...VIDEO_FORMATS, "MP3", "WAV", "SRT", "VTT", "ASS", "TXT", "JSON"]),
  resolution: z.union([z.literal(720), z.literal(1080), z.literal(1440), z.literal(2160)]).default(1080),
  fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(60)]).default(30),
  aspectRatio: z.enum(["PORTRAIT_9_16", "SQUARE_1_1", "PORTRAIT_4_5", "PORTRAIT_2_3", "LANDSCAPE_16_9"]).default("PORTRAIT_9_16"),
  layout: z.enum(["SINGLE_SPEAKER", "SPLIT_SCREEN", "GRID"]).default("SINGLE_SPEAKER"),
  burnCaptions: z.boolean().default(true),
  style: captionStyleSchema.optional(),
  /** The editor's timeline: pieces of the source in playing order, and what sits on top. */
  segments: z.array(segmentSchema).min(1, "The timeline is empty").max(5000).optional(),
  items: z.array(itemSchema).max(500).default([]),
  wordEdits: wordEdits.default({}),
  offTracks: z.array(z.string().max(24)).max(200).default([]),
  /** Parts to leave out, in source time (the Clipper, which has no timeline). Ignored with `segments`. */
  cuts: z.array(range).max(5000).default([]),
  /** A line played before the clip (its hook), in source time. */
  intro: range.nullish(),
  watermark: z.string().max(60).nullish(),
});

export type ExportRequest = z.infer<typeof exportRequestSchema>;

/** What the worker reads from Export.settings. */
export type ExportSettings = Pick<ExportRequest, "aspectRatio" | "layout" | "style" | "cuts" | "intro" | "watermark" | "segments"> &
  Partial<Pick<ExportRequest, "items" | "wordEdits" | "offTracks">> & {
    /** Copy of the source with another background or sound (treatment.ts), as it was at export time. */
    treatedMediaId?: string | null;
  };

/** What the editor saves (core/timeline EditorDoc). An empty main track is allowed: people do clear it. */
export const editorDocSchema = z.object({
  version: z.literal(1),
  segments: z.array(segmentSchema).max(5000),
  items: z.array(itemSchema).max(500),
  wordEdits,
  style: captionStyleSchema,
  captions: z.boolean(),
  aspectRatio: exportRequestSchema.shape.aspectRatio.unwrap(),
  layout: exportRequestSchema.shape.layout.unwrap(),
  watermark: z.boolean(),
  offTracks: z.array(z.string().max(24)).max(200),
});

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
