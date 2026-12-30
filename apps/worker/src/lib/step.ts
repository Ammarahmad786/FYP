// Wraps every step so the ProcessingJob row mirrors BullMQ: status, attempts, progress, output,
// error. Steps only implement the work; they get a scratch directory that is always cleaned up.

import fs from "node:fs/promises";
import path from "node:path";
import { UnrecoverableError, type Job } from "bullmq";
import { env, repoPath } from "@creatorsync/backend/config";
import { releaseForMedia } from "@creatorsync/backend/credits";
import type { StepData, StepName } from "@creatorsync/backend/queues";
import { prisma, type Prisma } from "@creatorsync/db";

export interface StepContext {
  job: Job<StepData>;
  data: StepData;
  scratch: string;
  /** 0–1. Throttled: Redis on every call, Postgres at most once a second. */
  progress: (p: number) => void;
  log: (msg: string) => void;
}

export type StepHandler = (ctx: StepContext) => Promise<Prisma.InputJsonValue | void>;

/** Steps whose failure leaves the project unusable. Face tracking and the proxy are optional. */
const REQUIRED: StepName[] = ["prepare_audio", "transcribe", "analyze_virality", "finalize_ingest", "dub_audio", "lip_sync"];

export function makeProcessor(handlers: Partial<Record<StepName, StepHandler>>) {
  return async (job: Job<StepData>) => {
    const handler = handlers[job.data.step];
    if (!handler) throw new UnrecoverableError(`No handler for step ${job.data.step}`);
    const rowId = job.id!;

    const row = await prisma.processingJob.findUnique({ where: { id: rowId }, select: { status: true } });
    if (row?.status === "CANCELED") throw new UnrecoverableError("Job was canceled");

    await prisma.processingJob.update({
      where: { id: rowId },
      data: { status: "ACTIVE", startedAt: new Date(), attempts: job.attemptsMade + 1, workerId: `${process.pid}`, error: null },
    });

    const scratch = path.join(repoPath(env().WORKER_SCRATCH_DIR), rowId);
    await fs.mkdir(scratch, { recursive: true });

    let lastDb = 0;
    const progress = (p: number) => {
      const pct = Math.round(Math.min(1, Math.max(0, p)) * 100);
      void job.updateProgress(pct);
      const now = Date.now();
      if (now - lastDb > 1000) {
        lastDb = now;
        void prisma.processingJob.update({ where: { id: rowId }, data: { progress: pct } }).catch(() => {});
      }
    };
    const log = (msg: string) => {
      void job.log(msg);
      console.log(`[${job.data.step} ${rowId}] ${msg}`);
    };

    try {
      const started = Date.now();
      const output = await handler({ job, data: job.data, scratch, progress, log });
      await prisma.processingJob.update({
        where: { id: rowId },
        data: { status: "COMPLETED", progress: 100, finishedAt: new Date(), output: output ?? undefined },
      });
      log(`done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
      return output ?? null;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const final = err instanceof UnrecoverableError || job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      await prisma.processingJob.update({
        where: { id: rowId },
        data: { status: final ? "FAILED" : "QUEUED", error: message.slice(0, 4000), finishedAt: final ? new Date() : null },
      });
      if (final) await onFinalFailure(job.data, message);
      log(`${final ? "failed" : "will retry"}: ${message}`);
      throw err;
    } finally {
      await fs.rm(scratch, { recursive: true, force: true });
    }
  };
}

/**
 * Throws unless every required step under `finalizeId` completed. Face tracking is optional, so the
 * flow carries on when it fails, including when it only failed because a step beneath it did (a
 * dub's lip_sync). Without this check such a project is marked READY with its old video.
 */
export async function assertRequiredSteps(finalizeId: string) {
  let parents = [finalizeId];
  while (parents.length) {
    const rows = await prisma.processingJob.findMany({ where: { parentJobId: { in: parents } }, select: { id: true, status: true, input: true } });
    for (const r of rows) {
      const step = (r.input as { step?: StepName } | null)?.step;
      if (step && REQUIRED.includes(step) && r.status !== "COMPLETED") throw new UnrecoverableError(`${step} did not complete`);
    }
    parents = rows.map((r) => r.id);
  }
}

async function onFinalFailure(data: StepData, message: string) {
  if (data.step === "render_export" && data.exportId) {
    await prisma.export.update({ where: { id: data.exportId }, data: { status: "FAILED", error: message.slice(0, 2000) } });
  } else if (data.step === "publish_post" && data.postId) {
    await prisma.scheduledPost.updateMany({ where: { id: data.postId, status: { not: "PUBLISHED" } }, data: { status: "FAILED", error: message.slice(0, 2000) } });
  } else if (data.clipsOnly) {
    // The project was fine before the search and still is.
    await prisma.project.update({ where: { id: data.projectId }, data: { status: "READY" } });
  } else if (REQUIRED.includes(data.step)) {
    await prisma.project.update({ where: { id: data.projectId }, data: { status: "FAILED" } });
    // Return the upload's hold if it was never charged (no-op once usage is recorded).
    await releaseForMedia(prisma, { workspaceId: data.workspaceId, mediaId: data.mediaFileId, note: `${data.step} failed` });
  }
}
