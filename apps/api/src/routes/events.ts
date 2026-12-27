// Server-sent events for the editor: per-step progress of a project's jobs, pushed from BullMQ's
// QueueEvents stream (one Redis subscription per queue, shared by every connected client).

import type { FastifyInstance } from "fastify";
import { QueueEvents } from "bullmq";
import { env } from "@creatorsync/backend/config";
import { QUEUE_NAMES, redisConnection } from "@creatorsync/backend/queues";
import { prisma } from "@creatorsync/db";
import { authenticate } from "../auth";
import { ownedProject } from "./projects";

type Listener = (event: { jobId: string; type: string; progress?: number; error?: string }) => void;

const listeners = new Map<string, Set<Listener>>(); // projectId → listeners
const jobProject = new Map<string, string | null>(); // jobId → projectId cache

async function projectOf(jobId: string): Promise<string | null> {
  if (!jobProject.has(jobId)) {
    const job = await prisma.processingJob.findUnique({ where: { id: jobId }, select: { projectId: true } });
    jobProject.set(jobId, job?.projectId ?? null);
    if (jobProject.size > 10_000) jobProject.delete(jobProject.keys().next().value!);
  }
  return jobProject.get(jobId) ?? null;
}

let started = false;
function startQueueEvents() {
  if (started) return;
  started = true;
  for (const name of QUEUE_NAMES) {
    const events = new QueueEvents(name, { connection: redisConnection() });
    const emit = async (jobId: string, type: string, extra: { progress?: number; error?: string } = {}) => {
      const projectId = await projectOf(jobId);
      if (!projectId) return;
      for (const l of listeners.get(projectId) ?? []) l({ jobId, type, ...extra });
    };
    events.on("active", ({ jobId }) => void emit(jobId, "active"));
    events.on("progress", ({ jobId, data }) => void emit(jobId, "progress", { progress: typeof data === "number" ? data : undefined }));
    events.on("completed", ({ jobId }) => void emit(jobId, "completed"));
    events.on("failed", ({ jobId, failedReason }) => void emit(jobId, "failed", { error: failedReason }));
  }
}

export async function eventRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);

  app.get<{ Params: { id: string } }>("/v1/projects/:id/events", async (req, reply) => {
    const project = await ownedProject(req.params.id, req.principal.workspaceId);
    startQueueEvents();

    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Hijacked replies skip the CORS plugin. The cookie is only readable by our own web app.
      ...(req.headers.origin && env().WEB_ORIGIN.split(",").includes(req.headers.origin) ? { "Access-Control-Allow-Origin": req.headers.origin, "Access-Control-Allow-Credentials": "true" } : {}),
      "X-Accel-Buffering": "no",
    });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

    // Snapshot first, so a client that connects mid-flow sees every step's current state.
    const jobs = await prisma.processingJob.findMany({ where: { projectId: project.id }, orderBy: { queuedAt: "asc" }, select: { id: true, type: true, status: true, progress: true, input: true } });
    send("snapshot", { status: project.status, jobs });

    const listener: Listener = (e) => send("job", e);
    if (!listeners.has(project.id)) listeners.set(project.id, new Set());
    listeners.get(project.id)!.add(listener);
    const heartbeat = setInterval(() => res.write(": ping\n\n"), 15_000);

    req.raw.on("close", () => {
      clearInterval(heartbeat);
      listeners.get(project.id)?.delete(listener);
    });
  });
}
