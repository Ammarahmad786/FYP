import fs from "node:fs/promises";
import { derivedKey, storage } from "@creatorsync/backend/storage";
import type { Speaker as CoreSpeaker, Word } from "@creatorsync/core/types";
import { prisma, type MediaFile, type MediaKind, type Prisma } from "@creatorsync/db";
import type { ProbeResult } from "./ffmpeg";

export async function getSource(mediaFileId: string): Promise<MediaFile> {
  return prisma.mediaFile.findUniqueOrThrow({ where: { id: mediaFileId } });
}

export async function getDerived(sourceId: string, kind: MediaKind): Promise<MediaFile | null> {
  return prisma.mediaFile.findFirst({ where: { parentId: sourceId, kind, status: "READY" }, orderBy: { createdAt: "desc" } });
}

/** Uploads a derived file next to its source and upserts its MediaFile row (idempotent on retries). */
export async function saveDerived(
  source: MediaFile,
  kind: MediaKind,
  name: string,
  body: { file: string } | { data: Buffer | string },
  contentType: string,
  fields: Partial<Prisma.MediaFileUncheckedCreateInput> = {},
): Promise<MediaFile> {
  const store = storage();
  const key = derivedKey(source.storageKey, name);
  if ("file" in body) await store.putFile(key, body.file, contentType);
  else await store.put(key, body.data, contentType);
  const sizeBytes = "file" in body ? (await fs.stat(body.file)).size : Buffer.byteLength(body.data);

  const data = {
    workspaceId: source.workspaceId,
    projectId: source.projectId,
    parentId: source.id,
    kind,
    status: "READY" as const,
    storageProvider: store.provider,
    bucket: store.bucket,
    storageKey: key,
    mimeType: contentType,
    sizeBytes: BigInt(sizeBytes),
    ...fields,
  };
  return prisma.mediaFile.upsert({ where: { storageKey: key }, create: data, update: data });
}

export function probeFields(p: ProbeResult) {
  return {
    durationMs: p.durationMs,
    width: p.video?.width ?? null,
    height: p.video?.height ?? null,
    fps: p.video?.fps ?? null,
    videoCodec: p.video?.codec ?? null,
    audioCodec: p.audio?.codec ?? null,
    sampleRate: p.audio?.sampleRate ?? null,
    audioChannels: p.audio?.channels ?? null,
  };
}

export async function primaryTranscript(mediaFileId: string) {
  return prisma.transcript.findFirst({ where: { mediaFileId, isPrimary: true }, orderBy: { version: "desc" } });
}

/** Transcript rows → the editor's Word/Speaker model shared through @creatorsync/core. */
export async function loadTranscript(transcriptId: string): Promise<{ words: Word[]; speakers: CoreSpeaker[] }> {
  const [rows, speakers] = await Promise.all([
    prisma.transcriptWord.findMany({
      where: { transcriptId },
      orderBy: { index: "asc" },
      select: { id: true, index: true, startMs: true, endMs: true, text: true, confidence: true, isFiller: true, keywordScore: true, emoji: true, segment: { select: { speaker: { select: { label: true } } } } },
    }),
    prisma.speaker.findMany({ where: { transcriptId }, orderBy: { label: "asc" } }),
  ]);
  return {
    words: rows.map((w) => ({
      id: w.id,
      index: w.index,
      startMs: w.startMs,
      endMs: w.endMs,
      text: w.text,
      speaker: w.segment.speaker?.label ?? "SPEAKER_00",
      confidence: w.confidence ?? 1,
      isFiller: w.isFiller,
      keywordScore: w.keywordScore,
      emoji: w.emoji,
    })),
    speakers: speakers.map((s, i) => ({
      label: s.label,
      displayName: s.displayName ?? `Speaker ${i + 1}`,
      color: s.color ?? "#a78bfa",
      faceX: s.faceX ?? 0.5,
    })),
  };
}
