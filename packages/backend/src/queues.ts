// Queue topology and the ingest flow. Each step is one BullMQ job mirrored by a ProcessingJob row
// (BullMQ jobId = ProcessingJob.id, so enqueueing is idempotent and events map straight to rows).

import { FlowProducer, Queue, type FlowJob, type JobsOptions } from "bullmq";
import type { ClipLength } from "@creatorsync/core/clips";
import type { Treatment } from "@creatorsync/core/treatment";
import type { JobType, PrismaClient } from "@creatorsync/db";
import { env } from "./config";

export const QUEUE_NAMES = ["media", "asr", "vision", "llm", "render"] as const;
export type QueueName = (typeof QUEUE_NAMES)[number];

export type StepName =
  | "prepare_audio"
  | "transcode_proxy"
  | "transcribe"
  | "track_faces"
  | "analyze_virality"
  | "finalize_ingest"
  | "render_export"
  | "dub_audio"
  | "lip_sync"
  | "treat_source"
  | "publish_post";

export const STEPS: Record<StepName, { queue: QueueName; type: JobType; label: string }> = {
  prepare_audio: { queue: "media", type: "EXTRACT_AUDIO", label: "Extracting audio" },
  transcode_proxy: { queue: "media", type: "TRANSCODE_PROXY", label: "Creating preview" },
  transcribe: { queue: "asr", type: "TRANSCRIBE", label: "Transcribing" },
  track_faces: { queue: "vision", type: "TRACK_FACES", label: "Tracking faces" },
  analyze_virality: { queue: "llm", type: "ANALYZE_VIRALITY", label: "Finding viral clips" },
  finalize_ingest: { queue: "media", type: "REFRAME", label: "Matching speakers to faces" },
  render_export: { queue: "render", type: "RENDER", label: "Rendering" },
  dub_audio: { queue: "asr", type: "TRANSLATE", label: "Translating and voicing" },
  lip_sync: { queue: "vision", type: "DUB", label: "Lip syncing" },
  treat_source: { queue: "vision", type: "TREAT", label: "Changing background and sound" },
  publish_post: { queue: "media", type: "PUBLISH", label: "Publishing" },
};

export interface StepData {
  step: StepName;
  workspaceId: string;
  projectId: string;
  /** Source MediaFile. */
  mediaFileId: string;
  exportId?: string;
  treatment?: Treatment;
  postId?: string;
  visibility?: "public" | "private";
  /** Only looking for clips again: a failure must not mark a finished project as failed. */
  clipsOnly?: boolean;
  clipLength?: ClipLength;
}

export function redisConnection() {
  // BullMQ workers need maxRetriesPerRequest: null so blocking commands survive reconnects.
  return { url: env().REDIS_URL, maxRetriesPerRequest: null };
}

const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5_000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

let flowProducer: FlowProducer | null = null;
const queues = new Map<QueueName, Queue>();

export function getFlowProducer(): FlowProducer {
  flowProducer ??= new FlowProducer({ connection: redisConnection() });
  return flowProducer;
}

export function getQueue(name: QueueName): Queue {
  let q = queues.get(name);
  if (!q) {
    q = new Queue(name, { connection: redisConnection(), defaultJobOptions: DEFAULT_JOB_OPTIONS });
    queues.set(name, q);
  }
  return q;
}

/**
 * The ingest DAG as a BullMQ flow. Children run before parents, so the tree reads bottom-up:
 *
 *   finalize_ingest                 match diarised speakers to faces, reframe clips, mark READY
 *   ├─ analyze_virality             score + rank clips (heuristics → LLM)
 *   │  └─ transcribe                word timestamps, fillers, keywords
 *   │     └─ prepare_audio          probe, 16 kHz FLAC, waveform peaks
 *   └─ track_faces                  face boxes + mouth motion at 5 fps
 *      └─ transcode_proxy           720p H.264 proxy + thumbnail
 *
 * The editor opens once transcribe and transcode_proxy are done; the rest streams in.
 */
export async function enqueueIngest(
  db: PrismaClient,
  args: { workspaceId: string; projectId: string; mediaFileId: string; requestedById?: string },
): Promise<string> {
  const base = { workspaceId: args.workspaceId, projectId: args.projectId, mediaFileId: args.mediaFileId };

  const rows = await db.$transaction(async (tx) => {
    const make = (step: StepName, parentJobId?: string) =>
      tx.processingJob.create({
        data: {
          ...base,
          requestedById: args.requestedById,
          parentJobId,
          type: STEPS[step].type,
          queueName: STEPS[step].queue,
          input: { step },
        },
      });
    const finalize = await make("finalize_ingest");
    const analyze = await make("analyze_virality", finalize.id);
    const transcribe = await make("transcribe", analyze.id);
    const audio = await make("prepare_audio", transcribe.id);
    const faces = await make("track_faces", finalize.id);
    const proxy = await make("transcode_proxy", faces.id);
    await tx.project.update({ where: { id: args.projectId }, data: { status: "PROCESSING" } });
    return { finalize, analyze, transcribe, audio, faces, proxy };
  });

  const node = (step: StepName, id: string, children?: FlowJob[]): FlowJob => ({
    name: step,
    queueName: STEPS[step].queue,
    data: { step, ...base } satisfies StepData,
    // A failed required step fails the whole flow. Face tracking is optional: if it fails,
    // finalize still runs and clips fall back to a centre crop.
    opts: {
      ...DEFAULT_JOB_OPTIONS,
      jobId: id,
      ...(step === "track_faces" ? { ignoreDependencyOnFailure: true } : { failParentOnFailure: true }),
    },
    children,
  });

  await getFlowProducer().add(
    node("finalize_ingest", rows.finalize.id, [
      node("analyze_virality", rows.analyze.id, [node("transcribe", rows.transcribe.id, [node("prepare_audio", rows.audio.id)])]),
      node("track_faces", rows.faces.id, [node("transcode_proxy", rows.proxy.id)]),
    ]),
  );

  for (const r of Object.values(rows)) {
    await db.processingJob.update({ where: { id: r.id }, data: { bullJobId: r.id } });
  }
  return rows.finalize.id;
}

/** Looks for clips again in a finished project: finalize_ingest ← analyze_virality. */
export async function enqueueFindClips(
  db: PrismaClient,
  args: { workspaceId: string; projectId: string; mediaFileId: string; requestedById?: string; clipLength?: ClipLength },
): Promise<string> {
  const base = { workspaceId: args.workspaceId, projectId: args.projectId, mediaFileId: args.mediaFileId };
  const { finalize, analyze } = await db.$transaction(async (tx) => {
    const make = (step: StepName, parentJobId?: string) =>
      tx.processingJob.create({ data: { ...base, requestedById: args.requestedById, parentJobId, type: STEPS[step].type, queueName: STEPS[step].queue, input: { step } } });
    const finalize = await make("finalize_ingest");
    const analyze = await make("analyze_virality", finalize.id);
    await tx.project.update({ where: { id: args.projectId }, data: { status: "PROCESSING" } });
    return { finalize, analyze };
  });
  const node = (step: StepName, id: string, children?: FlowJob[]): FlowJob => ({
    name: step,
    queueName: STEPS[step].queue,
    data: { step, ...base, clipsOnly: true, clipLength: args.clipLength } satisfies StepData,
    opts: { ...DEFAULT_JOB_OPTIONS, jobId: id, failParentOnFailure: true },
    children,
  });
  await getFlowProducer().add(node("finalize_ingest", finalize.id, [node("analyze_virality", analyze.id)]));
  for (const id of [finalize.id, analyze.id]) await db.processingJob.update({ where: { id }, data: { bullJobId: id } });
  return finalize.id;
}

/**
 * A dubbed copy runs as one chain (each step needs the previous one's output), then joins the
 * normal ingest for its new source video:
 *
 *   finalize_ingest ← analyze_virality ← track_faces ← transcode_proxy ← prepare_audio ← lip_sync ← dub_audio
 */
export async function enqueueDub(
  db: PrismaClient,
  args: { workspaceId: string; projectId: string; mediaFileId: string; requestedById?: string },
): Promise<string> {
  const base = { workspaceId: args.workspaceId, projectId: args.projectId, mediaFileId: args.mediaFileId };
  const chain: StepName[] = ["finalize_ingest", "analyze_virality", "track_faces", "transcode_proxy", "prepare_audio", "lip_sync", "dub_audio"];

  const rows = await db.$transaction(async (tx) => {
    const out: { step: StepName; id: string }[] = [];
    for (const step of chain) {
      const row = await tx.processingJob.create({
        data: { ...base, requestedById: args.requestedById, parentJobId: out[out.length - 1]?.id, type: STEPS[step].type, queueName: STEPS[step].queue, input: { step } },
      });
      out.push({ step, id: row.id });
    }
    await tx.project.update({ where: { id: args.projectId }, data: { status: "PROCESSING" } });
    return out;
  });

  // Built from the leaf up: each node's only child is the step before it.
  let child: FlowJob | undefined;
  for (const { step, id } of [...rows].reverse()) {
    child = {
      name: step,
      queueName: STEPS[step].queue,
      data: { step, ...base } satisfies StepData,
      opts: { ...DEFAULT_JOB_OPTIONS, jobId: id, ...(step === "track_faces" ? { ignoreDependencyOnFailure: true } : { failParentOnFailure: true }) },
      children: child ? [child] : undefined,
    };
  }
  await getFlowProducer().add(child!);
  for (const r of rows) await db.processingJob.update({ where: { id: r.id }, data: { bullJobId: r.id } });
  return rows[0].id;
}

export async function enqueueTreatment(
  db: PrismaClient,
  args: { workspaceId: string; projectId: string; mediaFileId: string; treatment: Treatment; requestedById?: string },
): Promise<string> {
  const { treatment, requestedById, ...base } = args;
  const job = await db.processingJob.create({
    data: { ...base, requestedById, type: "TREAT", queueName: "vision", input: { step: "treat_source", treatment: JSON.parse(JSON.stringify(treatment)) } },
  });
  await getQueue("vision").add("treat_source", { step: "treat_source", ...base, treatment } satisfies StepData, { jobId: job.id, attempts: 2 });
  await db.processingJob.update({ where: { id: job.id }, data: { bullJobId: job.id } });
  return job.id;
}

/** One attempt only: posting again after a half-finished try could publish a video twice. */
export async function enqueuePublish(
  db: PrismaClient,
  args: { workspaceId: string; projectId: string; mediaFileId: string; exportId: string; postId: string; visibility: "public" | "private"; requestedById?: string },
): Promise<string> {
  const { requestedById, postId, visibility, ...base } = args;
  const job = await db.processingJob.create({ data: { ...base, requestedById, type: "PUBLISH", queueName: "media", input: { step: "publish_post", postId, visibility } } });
  await getQueue("media").add("publish_post", { step: "publish_post", ...base, postId, visibility } satisfies StepData, { jobId: job.id, attempts: 1 });
  await db.processingJob.update({ where: { id: job.id }, data: { bullJobId: job.id } });
  return job.id;
}

export async function enqueueRender(
  db: PrismaClient,
  args: { workspaceId: string; projectId: string; mediaFileId: string; exportId: string; clipId?: string | null; requestedById?: string },
): Promise<string> {
  const job = await db.processingJob.create({
    data: {
      workspaceId: args.workspaceId,
      projectId: args.projectId,
      mediaFileId: args.mediaFileId,
      exportId: args.exportId,
      clipId: args.clipId ?? undefined,
      requestedById: args.requestedById,
      type: "RENDER",
      queueName: "render",
      input: { step: "render_export" },
    },
  });
  const data: StepData = { step: "render_export", workspaceId: args.workspaceId, projectId: args.projectId, mediaFileId: args.mediaFileId, exportId: args.exportId };
  await getQueue("render").add("render_export", data, { jobId: job.id, attempts: 2 });
  await db.processingJob.update({ where: { id: job.id }, data: { bullJobId: job.id } });
  return job.id;
}
