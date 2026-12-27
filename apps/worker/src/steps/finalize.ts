import fs from "node:fs/promises";
import { storage } from "@creatorsync/backend/storage";
import { chooseClipLayout, type FacePosition } from "@creatorsync/core/layout";
import { assignSpeakers, computeCropPath, trackFaces, type FaceTrack } from "@creatorsync/core/reframe";
import { speakerLabels } from "@creatorsync/core/transcript";
import type { Word } from "@creatorsync/core/types";
import { prisma, type MediaFile } from "@creatorsync/db";
import { getDerived, getSource, loadTranscript, primaryTranscript } from "../lib/media";
import { assertRequiredSteps, type StepHandler } from "../lib/step";
import type { FaceTracksFile } from "./faces";

export interface FaceAnalysis {
  tracks: FaceTrack[];
  speakerTrack: Record<string, string | null>;
}

/** Face tracks and the speaker→face mapping for a source, or null when tracking didn't run. */
export async function loadFaceAnalysis(source: MediaFile, words: Word[], scratch: string): Promise<FaceAnalysis | null> {
  const file = await getDerived(source.id, "FACE_TRACKS");
  if (!file) return null;
  const local = await storage().toLocalFile(file.storageKey, scratch);
  const { samples } = JSON.parse(await fs.readFile(local, "utf8")) as FaceTracksFile;
  const tracks = trackFaces(samples);
  return { tracks, speakerTrack: assignSpeakers(tracks, words, speakerLabels(words)) };
}

/** Each speaker's face position (median over their face track), or null when not located. */
export function speakerFaces(faces: FaceAnalysis): Record<string, FacePosition | null> {
  const byId = new Map(faces.tracks.map((t) => [t.id, t]));
  return Object.fromEntries(
    Object.entries(faces.speakerTrack).map(([label, id]) => {
      const t = id ? byId.get(id) : undefined;
      return [label, t ? { cx: t.cx, cy: t.cy, w: t.w } : null];
    }),
  );
}

/**
 * Links diarised speakers to faces, picks each clip's layout (single / split / grid, vertical or
 * horizontal) from who talks in it, precomputes its 9:16 camera path, and marks the project READY.
 */
export const finalizeIngest: StepHandler = async ({ job, data, scratch, log }) => {
  await assertRequiredSteps(job.id!);
  const source = await getSource(data.mediaFileId);
  const transcript = await primaryTranscript(source.id);
  if (!transcript) throw new Error("No transcript");
  const { words } = await loadTranscript(transcript.id);
  const faces = await loadFaceAnalysis(source, words, scratch);

  let reframed = 0;
  if (faces && source.width && source.height) {
    const byId = new Map(faces.tracks.map((t) => [t.id, t]));
    for (const [label, trackId] of Object.entries(faces.speakerTrack)) {
      const t = trackId ? byId.get(trackId)! : null;
      await prisma.speaker.updateMany({
        where: { transcriptId: transcript.id, label },
        data: { faceTrackId: trackId, faceX: t?.cx ?? null, faceY: t?.cy ?? null, faceW: t?.w ?? null },
      });
    }
    const positions = speakerFaces(faces);
    log(`${faces.tracks.length} face tracks; speakers → ${JSON.stringify(faces.speakerTrack)}`);

    const clips = await prisma.clip.findMany({ where: { projectId: data.projectId, status: "SUGGESTED" } });
    for (const clip of clips) {
      const clipWords = words.filter((w) => w.startMs >= clip.startMs && w.endMs <= clip.endMs);
      const choice = chooseClipLayout({ words, range: clip, source: { width: source.width, height: source.height }, faces: positions });
      const path = computeCropPath({
        durationMs: clip.endMs,
        source: { width: source.width, height: source.height },
        target: { width: 9, height: 16 },
        words: clipWords,
        tracks: faces.tracks,
        speakerTrack: faces.speakerTrack,
      });
      // Stored in source time and trimmed to the clip, so any later edit can be remapped.
      const keyframes = path.keyframes.filter((k) => k.tMs >= clip.startMs - 200);
      await prisma.clip.update({
        where: { id: clip.id },
        data: {
          layout: choice.layout,
          aspectRatio: choice.aspectRatio,
          reframeTrack: { aspect: "PORTRAIT_9_16", width: path.width, height: path.height, keyframes: keyframes.map((k) => ({ tMs: k.tMs, cx: k.cx })), panels: choice.speakers, reason: choice.reason },
        },
      });
      reframed++;
    }
  } else {
    log("no face data; clips will use a centre crop");
    // Several voices with nowhere to point the camera: keep those clips horizontal.
    for (const clip of await prisma.clip.findMany({ where: { projectId: data.projectId, status: "SUGGESTED" } })) {
      const choice = chooseClipLayout({ words, range: clip, source: { width: source.width ?? 16, height: source.height ?? 9 }, faces: {} });
      await prisma.clip.update({ where: { id: clip.id }, data: { layout: choice.layout, aspectRatio: choice.aspectRatio, reframeTrack: { panels: [], reason: choice.reason } } });
    }
  }

  await prisma.project.update({ where: { id: data.projectId }, data: { status: "READY" } });
  return { faceTracks: faces?.tracks.length ?? 0, reframedClips: reframed };
};
