import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getUsage } from "@creatorsync/backend/credits";
import { editorDocSchema } from "@creatorsync/backend/exports";
import { enqueueDub, enqueueFindClips, enqueueIngest, STEPS, type StepName } from "@creatorsync/backend/queues";
import { sourceKey, storage } from "@creatorsync/backend/storage";
import { DUB_SOURCE_LANGUAGES, dubLanguage } from "@creatorsync/core/dub";
import { PLAN_ORDER } from "@creatorsync/core/plans";
import { initialDoc } from "@creatorsync/core/templates";
import type { EditorDoc } from "@creatorsync/core/timeline";
import type { Clip, ClipLayout, DerivedAsset, ProjectData, ProjectSummary, ScoreBreakdown } from "@creatorsync/core/types";
import { prisma, type MediaFile, type MediaKind } from "@creatorsync/db";
import { treatedMedia } from "@creatorsync/backend/treatment";
import { authenticate, requireRole } from "../auth";
import { ASSET_KINDS, httpError, toAsset } from "./uploads";

const GRADIENTS: [string, string][] = [
  ["#7c3aed", "#db2777"],
  ["#0ea5e9", "#22c55e"],
  ["#f59e0b", "#ef4444"],
  ["#14b8a6", "#6366f1"],
];

export async function projectRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);

  app.get("/v1/projects", async (req): Promise<{ projects: (ProjectSummary & { thumbnailUrl: string | null })[] }> => {
    const projects = await prisma.project.findMany({
      where: { workspaceId: req.principal.workspaceId, deletedAt: null },
      orderBy: { updatedAt: "desc" },
      take: 100,
      include: {
        sourceMedia: { select: { durationMs: true, derivatives: { where: { kind: "THUMBNAIL", status: "READY" }, select: { storageKey: true }, take: 1 } } },
        _count: { select: { clips: true } },
        jobs: { where: { parentJobId: null, type: "REFRAME" }, orderBy: { queuedAt: "desc" }, take: 1, select: { id: true } },
      },
    });
    const store = storage();
    return {
      projects: await Promise.all(
        projects.map(async (p, i) => {
          const thumb = p.sourceMedia?.derivatives[0];
          return {
            id: p.id,
            name: p.name,
            status: p.status,
            durationMs: p.sourceMedia?.durationMs ?? 0,
            updatedAt: p.updatedAt.toISOString(),
            progress: p.status === "PROCESSING" && p.jobs[0] ? await flowProgress(p.jobs[0].id) : undefined,
            clipCount: p._count.clips,
            gradient: GRADIENTS[i % GRADIENTS.length],
            thumbnailUrl: thumb ? await store.signGet(thumb.storageKey) : null,
          };
        }),
      ),
    };
  });

  app.get<{ Params: { id: string } }>("/v1/projects/:id", async (req) => {
    const project = await ownedProject(req.params.id, req.principal.workspaceId);
    const source = project.sourceMedia;
    if (!source) throw httpError(409, "Project has no media yet");

    const transcript = await prisma.transcript.findFirst({ where: { mediaFileId: source.id, isPrimary: true }, orderBy: { version: "desc" } });
    const [workspace, words, speakers, clips, derived, jobs, dubOf, dubs, assets] = await Promise.all([
      prisma.workspace.findUniqueOrThrow({ where: { id: project.workspaceId }, select: { name: true } }),
      transcript
        ? prisma.transcriptWord.findMany({ where: { transcriptId: transcript.id }, orderBy: { index: "asc" }, include: { segment: { select: { speaker: { select: { label: true } } } } } })
        : [],
      transcript ? prisma.speaker.findMany({ where: { transcriptId: transcript.id }, orderBy: { label: "asc" } }) : [],
      prisma.clip.findMany({ where: { projectId: project.id, status: { not: "REJECTED" } }, orderBy: [{ rank: "asc" }, { viralScore: "desc" }], include: { socialCopies: true } }),
      prisma.mediaFile.findMany({ where: { parentId: source.id, status: "READY", kind: { not: "RENDER" } } }),
      prisma.processingJob.findMany({ where: { projectId: project.id, type: { notIn: ["RENDER", "TREAT", "PUBLISH"] } }, orderBy: { queuedAt: "desc" }, take: 12 }),
      project.dubOfId ? prisma.project.findUnique({ where: { id: project.dubOfId }, select: { id: true, name: true } }) : null,
      prisma.project.findMany({ where: { dubOfId: project.id, deletedAt: null }, orderBy: { createdAt: "desc" }, select: { id: true, dubLanguage: true, status: true, createdAt: true } }),
      prisma.mediaFile.findMany({ where: { projectId: project.id, kind: { in: ASSET_KINDS }, status: "READY", deletedAt: null }, orderBy: { createdAt: "desc" } }),
    ]);

    const store = storage();
    const treated = await treatedMedia(project.editorSettings);
    const derivedOf = (kind: MediaKind) => derived.find((d) => d.kind === kind);
    const url = async (m: MediaFile | undefined) => (m ? store.signGet(m.storageKey) : null);

    const data: ProjectData = {
      id: project.id,
      name: project.name,
      sourceName: source.originalName ?? "source",
      durationMs: source.durationMs ?? 0,
      aspectRatio: project.aspectRatio,
      language: transcript?.language ?? "en",
      speakers: speakers.map((s, i) => ({ label: s.label, displayName: s.displayName ?? `Speaker ${i + 1}`, color: s.color ?? "#a78bfa", faceX: s.faceX ?? 0.5, faceY: s.faceY, faceW: s.faceW })),
      words: words.map((w) => ({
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
      clips: clips.map(
        (c): Clip => ({
          id: c.id,
          startMs: c.startMs,
          endMs: c.endMs,
          title: c.title ?? "Untitled clip",
          hook: c.hook ?? "",
          viralScore: c.viralScore ?? 0,
          scoreBreakdown: pickBreakdown(c.scoreBreakdown),
          hashtags: c.socialCopies[0]?.hashtags ?? [],
          layout: c.layout === "PICTURE_IN_PICTURE" || c.layout === "FULL_FRAME_BLUR_FILL" ? "SINGLE_SPEAKER" : (c.layout as ClipLayout),
          aspectRatio: c.aspectRatio,
          layoutReason: (c.reframeTrack as { reason?: string } | null)?.reason,
        }),
      ),
      derivedAssets: describeAssets(source, derived),
      brandKit: { id: "default", name: workspace.name, primaryColor: "#F5B700", secondaryColor: "#FF7A1A", accentColor: "#22D3EE", watermarkText: workspace.name },
      status: project.status,
      media: {
        sourceUrl: await url(treated?.source ?? source),
        proxyUrl: await url(treated ? (treated.proxy ?? treated.source) : derivedOf("PROXY")),
        thumbnailUrl: await url(derivedOf("THUMBNAIL")),
        waveformUrl: await url(derivedOf("WAVEFORM")),
      },
      jobs: jobs.map((j) => ({ id: j.id, step: (j.input as { step?: StepName }).step ?? null, status: j.status, progress: j.progress, error: j.error })),
      dubOf: dubOf && project.dubLanguage ? { id: dubOf.id, name: dubOf.name, language: project.dubLanguage } : null,
      // A project that was never edited starts from its template (or the default look).
      editor: { doc: savedDoc(project.editorState) ?? (source.durationMs ? initialDoc(source.durationMs, (project.editorSettings as { template?: string }).template) : null), revision: project.editorRevision },
      assets: await Promise.all(assets.map(toAsset)),
      dubs: dubs.map((d) => ({ projectId: d.id, language: d.dubLanguage ?? "", status: d.status, createdAt: d.createdAt.toISOString() })),
    };
    return data;
  });

  // Autosave. The revision the editor started from must still be current, so an old tab can't
  // overwrite newer work.
  app.put<{ Params: { id: string } }>("/v1/projects/:id/editor", { bodyLimit: 4 * 1024 ** 2 }, async (req) => {
    requireRole(req, "EDITOR");
    const { doc, revision } = z.object({ doc: editorDocSchema, revision: z.number().int().nonnegative() }).parse(req.body);
    const project = await ownedProject(req.params.id, req.principal.workspaceId);
    const saved = await prisma.project.updateMany({ where: { id: project.id, editorRevision: revision }, data: { editorState: doc, editorRevision: { increment: 1 }, aspectRatio: doc.aspectRatio } });
    if (!saved.count) throw httpError(409, "This project was edited somewhere else. Reload to get the latest version.");
    return { revision: revision + 1 };
  });

  app.patch<{ Params: { id: string } }>("/v1/projects/:id", async (req) => {
    requireRole(req, "EDITOR");
    const { name } = z.object({ name: z.string().trim().min(1).max(120) }).parse(req.body);
    const project = await ownedProject(req.params.id, req.principal.workspaceId);
    await prisma.project.update({ where: { id: project.id }, data: { name } });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/v1/projects/:id", async (req, reply) => {
    requireRole(req, "EDITOR");
    const project = await ownedProject(req.params.id, req.principal.workspaceId);
    await prisma.project.update({ where: { id: project.id }, data: { deletedAt: new Date(), status: "ARCHIVED" } });
    return reply.code(204).send();
  });

  app.post<{ Params: { id: string } }>("/v1/projects/:id/process", async (req) => {
    requireRole(req, "EDITOR");
    const project = await ownedProject(req.params.id, req.principal.workspaceId);
    if (!project.sourceMedia) throw httpError(409, "Upload not finished");
    // A dub re-runs its own chain (its video is produced by the pipeline, not uploaded).
    if (project.dubOfId) {
      const jobId = await enqueueDub(prisma, { workspaceId: project.workspaceId, projectId: project.id, mediaFileId: project.sourceMedia.id, requestedById: req.principal.userId });
      return { jobId };
    }
    if (!["UPLOADED", "READY", "FAILED"].includes(project.sourceMedia.status)) throw httpError(409, "Upload not finished");
    const jobId = await enqueueIngest(prisma, { workspaceId: project.workspaceId, projectId: project.id, mediaFileId: project.sourceMedia.id, requestedById: req.principal.userId });
    return { jobId };
  });

  // Look for clips again without transcribing (or dubbing) again.
  app.post<{ Params: { id: string } }>("/v1/projects/:id/clips", async (req) => {
    requireRole(req, "EDITOR");
    const project = await ownedProject(req.params.id, req.principal.workspaceId);
    if (project.status !== "READY" || !project.sourceMedia) throw httpError(409, "The project has not finished processing");
    const { length } = z.object({ length: z.enum(["short", "minute"]).default("short") }).parse(req.body ?? {});
    const jobId = await enqueueFindClips(prisma, { workspaceId: project.workspaceId, projectId: project.id, mediaFileId: project.sourceMedia.id, requestedById: req.principal.userId, clipLength: length });
    return { jobId };
  });

  // Translate & dub (Pro): a new project in the target language, linked to this one.
  app.post<{ Params: { id: string } }>("/v1/projects/:id/dub", async (req, reply) => {
    requireRole(req, "EDITOR");
    const { language } = z.object({ language: z.string() }).parse(req.body);
    const target = dubLanguage(language);
    if (!target?.voice) throw httpError(400, `Dubbing into "${language}" is not supported`);

    const usage = await getUsage(prisma, req.principal.workspaceId);
    if (PLAN_ORDER.indexOf(usage.plan) < PLAN_ORDER.indexOf("PRO")) throw httpError(402, "AI dubbing is a Pro feature. Upgrade to translate videos.");

    // Dubbing a dub starts again from the original video, so quality doesn't drop with each hop.
    const asked = await ownedProject(req.params.id, req.principal.workspaceId);
    const project = asked.dubOfId ? await ownedProject(asked.dubOfId, req.principal.workspaceId) : asked;
    if (project.status !== "READY" || !project.sourceMedia) throw httpError(409, "The project has not finished processing");
    const transcript = await prisma.transcript.findFirst({ where: { mediaFileId: project.sourceMedia.id, isPrimary: true }, orderBy: { version: "desc" } });
    if (!transcript || !transcript.wordCount) throw httpError(409, "This video has no speech to translate");
    if (!DUB_SOURCE_LANGUAGES.includes(transcript.language)) throw httpError(409, `Dubbing from "${transcript.language}" is not supported yet`);
    if (transcript.language === target.code) {
      // Back to the original's language: that's the original project itself.
      if (asked.dubOfId) return reply.code(200).send({ projectId: project.id, existing: true, original: true });
      throw httpError(409, `The video is already in ${target.name}`);
    }

    // One live dub per language: asking again opens the existing one.
    const existing = await prisma.project.findFirst({ where: { dubOfId: project.id, dubLanguage: target.code, deletedAt: null, status: { not: "FAILED" } } });
    if (existing) return reply.code(200).send({ projectId: existing.id, existing: true });

    const store = storage();
    const { dub, media } = await prisma.$transaction(async (tx) => {
      const dub = await tx.project.create({
        data: {
          workspaceId: project.workspaceId,
          createdById: req.principal.userId,
          name: `${project.name} · ${target.name}`,
          aspectRatio: project.aspectRatio,
          dubOfId: project.id,
          dubLanguage: target.code,
          status: "PROCESSING",
        },
      });
      const placeholder = await tx.mediaFile.create({
        data: {
          workspaceId: project.workspaceId,
          projectId: dub.id,
          uploadedById: req.principal.userId,
          kind: "SOURCE_VIDEO",
          status: "PROCESSING",
          originalName: `${project.sourceMedia!.originalName ?? "video"} (${target.name})`,
          storageProvider: store.provider,
          bucket: store.bucket,
          storageKey: `pending/${randomUUID()}`,
          mimeType: "video/mp4",
        },
      });
      const media = await tx.mediaFile.update({ where: { id: placeholder.id }, data: { storageKey: sourceKey(project.workspaceId, dub.id, placeholder.id, "dubbed.mp4") } });
      await tx.project.update({ where: { id: dub.id }, data: { sourceMediaId: media.id } });
      return { dub, media };
    });
    const jobId = await enqueueDub(prisma, { workspaceId: project.workspaceId, projectId: dub.id, mediaFileId: media.id, requestedById: req.principal.userId });
    return reply.code(201).send({ projectId: dub.id, jobId });
  });

  app.get<{ Params: { id: string } }>("/v1/jobs/:id", async (req) => {
    const job = await prisma.processingJob.findFirst({ where: { id: req.params.id, workspaceId: req.principal.workspaceId } });
    if (!job) throw httpError(404, "Job not found");
    const step = (job.input as { step?: StepName }).step;
    return { ...job, step, label: step ? STEPS[step].label : null };
  });
}

export async function ownedProject(id: string, workspaceId: string) {
  const project = await prisma.project.findFirst({ where: { id, workspaceId, deletedAt: null }, include: { sourceMedia: true } });
  if (!project) throw httpError(404, "Project not found");
  return project;
}

/** The saved timeline, or null if there is none (or it is from a version this server can't read). */
function savedDoc(json: unknown): EditorDoc | null {
  const parsed = json ? editorDocSchema.safeParse(json) : null;
  return parsed?.success ? parsed.data : null;
}

/** Average progress of a flow's steps (the parent plus its descendants). */
async function flowProgress(rootId: string): Promise<number> {
  const jobs = await prisma.processingJob.findMany({ where: { OR: [{ id: rootId }, { parentJob: { id: rootId } }, { parentJob: { parentJob: { id: rootId } } }, { parentJob: { parentJob: { parentJob: { id: rootId } } } }] }, select: { progress: true } });
  return jobs.length ? Math.round(jobs.reduce((s, j) => s + j.progress, 0) / jobs.length) : 0;
}

function pickBreakdown(json: unknown): ScoreBreakdown {
  const b = (json ?? {}) as Partial<ScoreBreakdown>;
  return { hook: b.hook ?? 0, emotion: b.emotion ?? 0, density: b.density ?? 0, pacing: b.pacing ?? 0, standalone: b.standalone ?? 0 };
}

function describeAssets(source: MediaFile, derived: MediaFile[]): DerivedAsset[] {
  const out: DerivedAsset[] = [];
  for (const d of derived) {
    if (d.kind === "PROXY") out.push({ kind: "PROXY", label: "Editing proxy", detail: `${d.width}×${d.height} H.264 · 1 s keyframes` });
    if (d.kind === "AUDIO_EXTRACT") out.push({ kind: "AUDIO_EXTRACT", label: "Audio for transcription", detail: "16 kHz mono FLAC" });
    if (d.kind === "WAVEFORM") out.push({ kind: "WAVEFORM", label: "Waveform peaks", detail: "50 peaks / second" });
    if (d.kind === "THUMBNAIL") out.push({ kind: "THUMBNAIL", label: "Thumbnail", detail: "640 px JPEG" });
  }
  if (source.width) out.unshift({ kind: "PROXY", label: "Source", detail: `${source.width}×${source.height} · ${source.fps ?? "?"} fps · ${source.videoCodec ?? ""}` });
  return out;
}
