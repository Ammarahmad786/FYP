// Chunked, resumable uploads straight to object storage (presigned multipart). The API only signs
// URLs and records progress; upload bytes never pass through it (except with the local driver,
// where the API stands in for the bucket).

import { randomUUID } from "node:crypto";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { releaseForMedia, reserveForMedia } from "@creatorsync/backend/credits";
import { enqueueIngest } from "@creatorsync/backend/queues";
import { billableSeconds } from "@creatorsync/core/plans";
import { sourceKey, storage } from "@creatorsync/backend/storage";
import { prisma } from "@creatorsync/db";
import { authenticate, requireRole } from "../auth";

const MAX_BYTES = 20 * 1024 ** 3;
const MIN_PART = 10 * 1024 ** 2;
const MAX_PARTS = 9000;

const initBody = z.object({
  fileName: z.string().min(1).max(255),
  size: z.number().int().positive().max(MAX_BYTES),
  mimeType: z.string().regex(/^(video|audio)\//, "Only video and audio files are supported"),
  projectName: z.string().min(1).max(120).optional(),
  /** Measured in the browser from the file's metadata; used to hold credit before the upload. */
  durationMs: z.number().int().positive().max(4 * 3600_000).optional(),
});

const partsBody = z.object({ partNumbers: z.array(z.number().int().min(1).max(10_000)).min(1).max(50) });
const completeBody = z.object({ parts: z.array(z.object({ partNumber: z.number().int().min(1), etag: z.string().min(1) })).min(1) });

export async function uploadRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);

  app.post("/v1/uploads", async (req, reply) => {
    requireRole(req, "EDITOR");
    const body = initBody.parse(req.body);
    const { workspaceId, userId } = req.principal;
    const store = storage();
    const partSize = Math.max(MIN_PART, Math.ceil(body.size / MAX_PARTS));
    const mediaId = `m${randomUUID().replace(/-/g, "")}`;

    const project = await prisma.project.create({
      data: { workspaceId, createdById: userId, name: body.projectName ?? stripExt(body.fileName), status: "UPLOADING" },
    });
    const key = sourceKey(workspaceId, project.id, mediaId, body.fileName);
    const uploadId = await store.createMultipart(key, body.mimeType);
    await prisma.mediaFile.create({
      data: {
        id: mediaId,
        workspaceId,
        projectId: project.id,
        uploadedById: userId,
        kind: body.mimeType.startsWith("audio/") ? "SOURCE_AUDIO" : "SOURCE_VIDEO",
        status: "UPLOADING",
        originalName: body.fileName,
        storageProvider: store.provider,
        bucket: store.bucket,
        storageKey: key,
        multipartUploadId: uploadId,
        partSizeBytes: partSize,
        mimeType: body.mimeType,
        sizeBytes: BigInt(body.size),
      },
    });
    await prisma.project.update({ where: { id: project.id }, data: { sourceMediaId: mediaId } });

    // Hold credit now so a user can't start uploads they can't afford; the worker settles the
    // hold against the probed duration. Uploads without a duration are checked at probe time.
    if (body.durationMs) {
      try {
        await reserveForMedia(prisma, { workspaceId, mediaId, seconds: billableSeconds(body.durationMs) });
      } catch (e) {
        await store.abortMultipart(key, uploadId).catch(() => {});
        await prisma.project.update({ where: { id: project.id }, data: { status: "ARCHIVED", deletedAt: new Date() } });
        await prisma.mediaFile.update({ where: { id: mediaId }, data: { status: "DELETED", deletedAt: new Date() } });
        throw e;
      }
    }

    return reply.code(201).send({ projectId: project.id, mediaId, partSize, partCount: Math.ceil(body.size / partSize) });
  });

  app.post<{ Params: { id: string } }>("/v1/uploads/:id/parts", async (req) => {
    const media = await ownedUpload(req.params.id, req.principal.workspaceId);
    const { partNumbers } = partsBody.parse(req.body);
    const store = storage();
    const urls = await Promise.all(partNumbers.map(async (n) => ({ partNumber: n, url: await store.signPart(media.storageKey, media.multipartUploadId!, n) })));
    return { urls };
  });

  app.post<{ Params: { id: string } }>("/v1/uploads/:id/complete", async (req) => {
    const media = await ownedUpload(req.params.id, req.principal.workspaceId);
    const { parts } = completeBody.parse(req.body);
    const expected = Math.ceil(Number(media.sizeBytes) / (media.partSizeBytes ?? MIN_PART));
    if (parts.length !== expected) throw httpError(400, `Expected ${expected} parts, got ${parts.length}`);

    const store = storage();
    await store.completeMultipart(media.storageKey, media.multipartUploadId!, parts);
    const head = await store.head(media.storageKey);
    if (!head || head.size !== Number(media.sizeBytes)) throw httpError(400, "Uploaded size does not match the declared size");

    await prisma.mediaFile.update({ where: { id: media.id }, data: { status: "UPLOADED", multipartUploadId: null, partsCompleted: parts.length } });
    const jobId = await enqueueIngest(prisma, { workspaceId: media.workspaceId, projectId: media.projectId!, mediaFileId: media.id, requestedById: req.principal.userId });
    return { projectId: media.projectId, jobId };
  });

  app.delete<{ Params: { id: string } }>("/v1/uploads/:id", async (req, reply) => {
    const media = await ownedUpload(req.params.id, req.principal.workspaceId);
    await storage().abortMultipart(media.storageKey, media.multipartUploadId!);
    await releaseForMedia(prisma, { workspaceId: media.workspaceId, mediaId: media.id, note: "upload canceled" });
    await prisma.mediaFile.update({ where: { id: media.id }, data: { status: "DELETED", deletedAt: new Date() } });
    await prisma.project.update({ where: { id: media.projectId! }, data: { status: "ARCHIVED", deletedAt: new Date() } });
    return reply.code(204).send();
  });
}

async function ownedUpload(id: string, workspaceId: string) {
  const media = await prisma.mediaFile.findFirst({ where: { id, workspaceId } });
  if (!media) throw httpError(404, "Upload not found");
  if (media.status !== "UPLOADING" || !media.multipartUploadId) throw httpError(409, "Upload is not in progress");
  return media;
}

export function httpError(statusCode: number, message: string) {
  return Object.assign(new Error(message), { statusCode });
}

const stripExt = (name: string) => path.basename(name, path.extname(name)).slice(0, 120) || "Untitled";
