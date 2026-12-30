import type { FastifyInstance } from "fastify";
import { clipUpdateSchema, exportRequestSchema, isVideoFormat, type ExportSettings } from "@creatorsync/backend/exports";
import { getUsage } from "@creatorsync/backend/credits";
import { enqueueRender } from "@creatorsync/backend/queues";
import { treatedMedia } from "@creatorsync/backend/treatment";
import { WATERMARK_TEXT } from "@creatorsync/core/plans";
import { storage } from "@creatorsync/backend/storage";
import { prisma } from "@creatorsync/db";
import { authenticate, requireRole } from "../auth";
import { ownedProject } from "./projects";
import { httpError } from "./uploads";

const EXT: Record<string, string> = { MP4: "mp4", MOV: "mov", MKV: "mkv", WEBM: "webm", AVI: "avi", MP3: "mp3", WAV: "wav", SRT: "srt", VTT: "vtt", ASS: "ass", TXT: "txt", JSON: "json" };

export async function exportRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);

  app.post("/v1/exports", async (req, reply) => {
    requireRole(req, "EDITOR");
    const body = exportRequestSchema.parse(req.body);
    const project = await ownedProject(body.projectId, req.principal.workspaceId);
    if (project.status !== "READY" || !project.sourceMedia) throw httpError(409, "Project is still processing");
    if (body.clipId && !(await prisma.clip.findFirst({ where: { id: body.clipId, projectId: project.id } }))) throw httpError(404, "Clip not found");

    const assetIds = [...new Set(body.items.flatMap((i) => (i.kind === "TEXT" ? [] : [i.assetId])))];
    const found = await prisma.mediaFile.count({ where: { id: { in: assetIds }, projectId: project.id, deletedAt: null, status: "READY" } });
    if (found !== assetIds.length) throw httpError(409, "A picture, video or sound on the timeline has been deleted. Remove it and try again.");

    // Plan limits: resolution cap and the free-plan watermark are enforced here, not in the UI.
    const usage = await getUsage(prisma, req.principal.workspaceId);
    if (isVideoFormat(body.format) && body.resolution > usage.maxExportHeight) {
      throw httpError(402, `${body.resolution}p exports need a higher plan (yours allows up to ${usage.maxExportHeight}p)`);
    }
    const watermark = usage.watermarkRequired ? WATERMARK_TEXT : (body.watermark ?? null);
    const settings: ExportSettings = { aspectRatio: body.aspectRatio, layout: body.layout, style: body.style, cuts: body.cuts, intro: body.clipId ? body.intro : null, watermark, segments: body.segments, items: body.items, wordEdits: body.wordEdits, offTracks: body.offTracks, treatedMediaId: (await treatedMedia(project.editorSettings))?.source.id ?? null };
    const exp = await prisma.export.create({
      data: {
        projectId: project.id,
        clipId: body.clipId ?? null,
        requestedById: req.principal.userId,
        format: body.format,
        height: body.resolution,
        fps: body.fps,
        burnCaptions: body.burnCaptions,
        applyWatermark: !!watermark,
        settings: JSON.parse(JSON.stringify(settings)),
      },
    });
    if (body.clipId) await prisma.clip.update({ where: { id: body.clipId }, data: { status: "RENDERING" } });
    const jobId = await enqueueRender(prisma, {
      workspaceId: project.workspaceId,
      projectId: project.id,
      mediaFileId: project.sourceMedia.id,
      exportId: exp.id,
      clipId: body.clipId,
      requestedById: req.principal.userId,
    });
    return reply.code(202).send({ exportId: exp.id, jobId });
  });

  // The Clipper: trim, rename, change shape, or remove (and restore) a clip.
  app.patch<{ Params: { id: string } }>("/v1/clips/:id", async (req) => {
    requireRole(req, "EDITOR");
    const { removed, ...changes } = clipUpdateSchema.parse(req.body);
    const clip = await prisma.clip.findFirst({
      where: { id: req.params.id, project: { workspaceId: req.principal.workspaceId, deletedAt: null } },
      include: { sourceMedia: { select: { durationMs: true } } },
    });
    if (!clip) throw httpError(404, "Clip not found");
    if (changes.endMs !== undefined && clip.sourceMedia.durationMs && changes.endMs > clip.sourceMedia.durationMs) throw httpError(400, "The clip ends after the video does");
    // ACCEPTED keeps an edited clip when the project is processed again; suggestions are replaced.
    const status = removed ? "REJECTED" : removed === false || clip.status === "SUGGESTED" ? "ACCEPTED" : undefined;
    await prisma.clip.update({ where: { id: clip.id }, data: { ...changes, ...(status ? { status } : {}) } });
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/v1/exports/:id", async (req) => {
    const exp = await prisma.export.findFirst({
      where: { id: req.params.id, project: { workspaceId: req.principal.workspaceId } },
      include: { outputMedia: true, jobs: { orderBy: { queuedAt: "desc" }, take: 1 }, project: { select: { name: true } }, clip: { select: { title: true, rank: true } } },
    });
    if (!exp) throw httpError(404, "Export not found");
    const job = exp.jobs[0];
    // Download headers are ASCII only, so a clip titled in Urdu falls back to the project and its rank.
    const ascii = (s: string | null | undefined) => (s ?? "").replace(/[^\w\- ]+/g, "").replace(/\s+/g, " ").trim();
    const projectName = ascii(exp.project.name) || "export";
    const name = `${exp.clip ? ascii(exp.clip.title) || `${projectName} clip ${exp.clip.rank ?? ""}`.trim() : projectName}.${EXT[exp.format]}`;
    return {
      id: exp.id,
      status: exp.status,
      format: exp.format,
      progress: job?.progress ?? 0,
      error: exp.error ?? job?.error ?? null,
      sizeBytes: exp.outputMedia?.sizeBytes ? Number(exp.outputMedia.sizeBytes) : null,
      downloadUrl: exp.outputMedia ? await storage().signGet(exp.outputMedia.storageKey, { downloadName: name }) : null,
      previewUrl: exp.outputMedia ? await storage().signGet(exp.outputMedia.storageKey) : null,
    };
  });
}
