import type { FastifyInstance } from "fastify";
import { enqueueTreatment } from "@creatorsync/backend/queues";
import { derivedKey, storage } from "@creatorsync/backend/storage";
import { activeTreatment, setTreatment, treatedMedia, treatmentSchema } from "@creatorsync/backend/treatment";
import { isUntreated, type TreatmentState } from "@creatorsync/core/treatment";
import { prisma } from "@creatorsync/db";
import { authenticate, requireRole } from "../auth";
import { ownedProject } from "./projects";
import { httpError } from "./uploads";

const RUNNING = ["QUEUED", "ACTIVE"] as const;

/** Background removal and speech separation for a whole project. */
export async function treatmentRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);

  app.get<{ Params: { id: string } }>("/v1/projects/:id/treatment", async (req) => {
    const project = await ownedProject(req.params.id, req.principal.workspaceId);
    const source = project.sourceMedia;
    if (!source) throw httpError(409, "Project has no media yet");
    const store = storage();
    const [job, treated, original, stems] = await Promise.all([
      prisma.processingJob.findFirst({ where: { projectId: project.id, type: "TREAT" }, orderBy: { queuedAt: "desc" } }),
      treatedMedia(project.editorSettings),
      prisma.mediaFile.findFirst({ where: { parentId: source.id, kind: "PROXY", status: "READY" }, orderBy: { createdAt: "desc" } }),
      prisma.mediaFile.findMany({ where: { parentId: source.id, kind: "STEM", status: "READY" } }),
    ]);
    const stem = (name: "speech" | "music") => {
      const file = stems.find((s) => s.storageKey === derivedKey(source.storageKey, `${name}.flac`));
      return file ? store.signGet(file.storageKey, { downloadName: `${name}.flac` }) : null;
    };
    const active = activeTreatment(project.editorSettings);
    const proxy = treated ? (treated.proxy ?? treated.source) : original;
    const state: TreatmentState = {
      active: active && treated ? { background: active.background, sound: active.sound } : null,
      job: job ? { status: job.status, progress: job.progress, error: job.error } : null,
      proxyUrl: proxy ? await store.signGet(proxy.storageKey) : null,
      speechUrl: await stem("speech"),
      musicUrl: await stem("music"),
    };
    return state;
  });

  app.post<{ Params: { id: string } }>("/v1/projects/:id/treatment", async (req, reply) => {
    requireRole(req, "EDITOR");
    const treatment = treatmentSchema.parse(req.body);
    const project = await ownedProject(req.params.id, req.principal.workspaceId);
    const source = project.sourceMedia;
    if (project.status !== "READY" || !source) throw httpError(409, "Project is still processing");
    if (await prisma.processingJob.count({ where: { projectId: project.id, type: "TREAT", status: { in: [...RUNNING] } } })) throw httpError(409, "The last change is still being made. Wait for it to finish.");
    if (isUntreated(treatment)) {
      await setTreatment(project.id, null);
      return reply.code(200).send({ jobId: null });
    }
    const { background } = treatment;
    if (background.kind !== "none" && !source.width) throw httpError(400, "This project has no picture");
    if (treatment.sound !== "all" && !source.audioCodec) throw httpError(400, "This project has no sound");
    if (background.kind === "image" && !(await prisma.mediaFile.count({ where: { id: background.assetId, projectId: project.id, kind: "IMAGE", status: "READY", deletedAt: null } }))) throw httpError(404, "Picture not found");
    const jobId = await enqueueTreatment(prisma, { workspaceId: project.workspaceId, projectId: project.id, mediaFileId: source.id, treatment, requestedById: req.principal.userId });
    return reply.code(202).send({ jobId });
  });
}
