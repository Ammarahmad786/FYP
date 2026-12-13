import type { FastifyInstance } from "fastify";
import { exportRequestSchema, type ExportSettings } from "@creatorsync/backend/exports";
import { getUsage } from "@creatorsync/backend/credits";
import { enqueueRender } from "@creatorsync/backend/queues";
import { WATERMARK_TEXT } from "@creatorsync/core/plans";
import { storage } from "@creatorsync/backend/storage";
import { prisma } from "@creatorsync/db";
import { authenticate, requireRole } from "../auth";
import { ownedProject } from "./projects";
import { httpError } from "./uploads";

const EXT: Record<string, string> = { MP4: "mp4", MP3: "mp3", WAV: "wav", SRT: "srt", VTT: "vtt", ASS: "ass", TXT: "txt", JSON: "json" };

export async function exportRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);

  app.post("/v1/exports", async (req, reply) => {
    requireRole(req, "EDITOR");
    const body = exportRequestSchema.parse(req.body);
    const project = await ownedProject(body.projectId, req.principal.workspaceId);
    if (project.status !== "READY" || !project.sourceMedia) throw httpError(409, "Project is still processing");
    if (body.clipId && !(await prisma.clip.findFirst({ where: { id: body.clipId, projectId: project.id } }))) throw httpError(404, "Clip not found");

    // Plan limits: resolution cap and the free-plan watermark are enforced here, not in the UI.
    const usage = await getUsage(prisma, req.principal.workspaceId);
    if (body.format === "MP4" && body.resolution > usage.maxExportHeight) {
      throw httpError(402, `${body.resolution}p exports need a higher plan (yours allows up to ${usage.maxExportHeight}p)`);
    }
    const watermark = usage.watermarkRequired ? WATERMARK_TEXT : (body.watermark ?? null);
    const settings: ExportSettings = { aspectRatio: body.aspectRatio, layout: body.layout, style: body.style, cuts: body.cuts, watermark };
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

  app.get<{ Params: { id: string } }>("/v1/exports/:id", async (req) => {
    const exp = await prisma.export.findFirst({
      where: { id: req.params.id, project: { workspaceId: req.principal.workspaceId } },
      include: { outputMedia: true, jobs: { orderBy: { queuedAt: "desc" }, take: 1 }, project: { select: { name: true } } },
    });
    if (!exp) throw httpError(404, "Export not found");
    const job = exp.jobs[0];
    const name = `${exp.project.name.replace(/[^\w\- ]+/g, "").trim() || "export"}.${EXT[exp.format]}`;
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
