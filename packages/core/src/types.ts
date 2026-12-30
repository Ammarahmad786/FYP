// Domain types shared by the editor, API, workers and renderer. Field names and enum values
// mirror packages/db/prisma/schema.prisma.

import type { EditorDoc, ProjectAsset } from "./timeline";

export type AspectRatio = "LANDSCAPE_16_9" | "PORTRAIT_9_16" | "SQUARE_1_1" | "PORTRAIT_4_5" | "PORTRAIT_2_3";
export type CaptionPreset = "HORMOZI" | "KARAOKE" | "MINIMALIST" | "CYBERPUNK" | "BOLD_POP" | "CUSTOM";
export type CaptionAnimation = "NONE" | "POP" | "BOUNCE" | "KARAOKE_FILL" | "TYPEWRITER" | "FADE";
export type TextAlign = "LEFT" | "CENTER" | "RIGHT";
export type EditSource = "MANUAL" | "TRANSCRIPT" | "SILENCE" | "FILLER" | "REPETITION";
export type ClipLayout = "SINGLE_SPEAKER" | "SPLIT_SCREEN" | "GRID";
export type ProjectStatus = "DRAFT" | "UPLOADING" | "PROCESSING" | "READY" | "FAILED" | "ARCHIVED";

export const ASPECT_RATIOS: Record<AspectRatio, { label: string; w: number; h: number }> = {
  PORTRAIT_9_16: { label: "9:16", w: 9, h: 16 },
  SQUARE_1_1: { label: "1:1", w: 1, h: 1 },
  PORTRAIT_4_5: { label: "4:5", w: 4, h: 5 },
  PORTRAIT_2_3: { label: "2:3", w: 2, h: 3 },
  LANDSCAPE_16_9: { label: "16:9", w: 16, h: 9 },
};

export interface Speaker {
  label: string; // SPEAKER_00
  displayName: string;
  color: string;
  /** Horizontal face centre in the 16:9 source (0–1), from face tracking. */
  faceX: number;
  /** Vertical face centre and face width (0–1); absent when the face was never located. */
  faceY?: number | null;
  faceW?: number | null;
}

export interface Word {
  id: string;
  index: number;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string;
  confidence: number;
  isFiller: boolean;
  keywordScore: number | null;
  emoji: string | null;
}

export interface Range {
  startMs: number;
  endMs: number;
}

export interface EditDecision extends Range {
  id: string;
  source: EditSource;
  wordStartIndex?: number;
  wordEndIndex?: number;
  isActive: boolean;
}

export interface CaptionStyle {
  name: string;
  preset: CaptionPreset;
  /** Id in CAPTION_LIBRARY when the style is an unedited library style; null once customised. */
  presetId?: string | null;
  fontFamily: string;
  fontSizePx: number; // relative to a 1080px short edge
  fontWeight: number;
  uppercase: boolean;
  lineHeight: number;
  letterSpacing: number; // em
  align: TextAlign;
  positionY: number; // 0 = top, 1 = bottom
  maxWordsPerLine: number;
  maxLines: number;
  textColor: string;
  activeWordColor: string;
  pastWordColor: string | null;
  highlightBoxColor: string | null;
  strokeColor: string | null;
  strokeWidthPx: number;
  shadow: string | null;
  animation: CaptionAnimation;
  autoEmoji: boolean;
}

export interface ScoreBreakdown {
  hook: number;
  emotion: number;
  density: number;
  pacing: number;
  standalone: number;
}

export interface Clip extends Range {
  id: string;
  title: string;
  hook: string;
  viralScore: number;
  scoreBreakdown: ScoreBreakdown;
  hashtags: string[];
  /** Framing picked for the clip from who talks in it (see core/layout). */
  layout?: ClipLayout;
  aspectRatio?: AspectRatio;
  layoutReason?: string;
}

export interface BrandKit {
  id: string;
  name: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  watermarkText: string;
}

export interface DerivedAsset {
  kind: "PROXY" | "AUDIO_EXTRACT" | "WAVEFORM" | "THUMBNAIL";
  label: string;
  detail: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  status: ProjectStatus;
  durationMs: number;
  updatedAt: string;
  progress?: number;
  clipCount: number;
  gradient: [string, string];
}

export interface ProjectData {
  id: string;
  name: string;
  sourceName: string;
  durationMs: number;
  aspectRatio: AspectRatio;
  language: string;
  speakers: Speaker[];
  words: Word[];
  clips: Clip[];
  derivedAssets: DerivedAsset[];
  brandKit: BrandKit;
  /** Present when the project comes from the API rather than the Phase 2 mock data. */
  status?: ProjectStatus;
  media?: ProjectMedia;
  jobs?: JobSummary[];
  /** The saved timeline; null until the project is first edited. */
  editor?: { doc: EditorDoc | null; revision: number };
  /** Pictures, videos and sounds uploaded to use in this project. */
  assets?: ProjectAsset[];
  /** Set on a dubbed copy: the project it was translated from. */
  dubOf?: { id: string; name: string; language: string } | null;
  /** Dubbed copies of this project. */
  dubs?: DubSummary[];
}

export interface DubSummary {
  projectId: string;
  language: string;
  status: ProjectStatus;
  createdAt: string;
}

/** Short-lived signed URLs for the project's media. */
export interface ProjectMedia {
  sourceUrl: string | null;
  proxyUrl: string | null;
  thumbnailUrl: string | null;
  waveformUrl: string | null;
}

export interface JobSummary {
  id: string;
  step: string | null;
  status: "QUEUED" | "ACTIVE" | "WAITING_CHILDREN" | "COMPLETED" | "FAILED" | "CANCELED";
  progress: number;
  error: string | null;
}
