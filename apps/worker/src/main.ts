// Worker entrypoint. One process can serve any subset of queues (WORKER_QUEUES), so production can
// scale CPU-heavy media/render pods separately from cheap I/O-bound llm pods.

import { Queue, Worker } from "bullmq";
import { runBillingMaintenance } from "@creatorsync/backend/accounts";
import { env } from "@creatorsync/backend/config";
import { QUEUE_NAMES, redisConnection, type QueueName, type StepData } from "@creatorsync/backend/queues";
import { prisma } from "@creatorsync/db";
import { makeProcessor } from "./lib/step";
import { analyzeVirality } from "./steps/clips";
import { dubAudio, lipSync } from "./steps/dub";
import { trackFaces } from "./steps/faces";
import { finalizeIngest } from "./steps/finalize";
import { prepareAudio, transcodeProxy } from "./steps/media";
import { publishPost } from "./steps/publish";
import { renderExport } from "./steps/render";
import { treatSource } from "./steps/treat";
import { transcribe } from "./steps/transcribe";

const processor = makeProcessor({
  prepare_audio: prepareAudio,
  transcode_proxy: transcodeProxy,
  transcribe,
  track_faces: trackFaces,
  analyze_virality: analyzeVirality,
  finalize_ingest: finalizeIngest,
  render_export: renderExport,
  dub_audio: dubAudio,
  lip_sync: lipSync,
  treat_source: treatSource,
  publish_post: publishPost,
});

const CONCURRENCY: Record<QueueName, number> = { media: 2, asr: 1, vision: 2, llm: 5, render: 1 };

const selected = env()
  .WORKER_QUEUES.split(",")
  .map((q) => q.trim())
  .filter((q): q is QueueName => (QUEUE_NAMES as readonly string[]).includes(q));

const workers: Worker[] = selected.map(
  (name) =>
    new Worker<StepData>(name, processor, {
      connection: redisConnection(),
      concurrency: CONCURRENCY[name],
      // Renders and long transcriptions hold a job for minutes; renew the lock well before it expires.
      lockDuration: 120_000,
      // A laptop that sleeps mid-job lets the lock expire. The default (1) then fails the job for
      // good; steps overwrite their own output, so running one again is safe.
      maxStalledCount: 5,
    }),
);

// Hourly billing housekeeping (free-plan renewals, abandoned upload holds). The scheduler is
// idempotent, so every media worker can upsert it; BullMQ runs each tick once.
if (selected.includes("media")) {
  const billing = new Queue("billing", { connection: redisConnection() });
  await billing.upsertJobScheduler("billing-maintenance", { every: 60 * 60 * 1000 }, { name: "maintenance", opts: { removeOnComplete: 50, removeOnFail: 50 } });
  workers.push(
    new Worker("billing", async () => runBillingMaintenance(prisma), { connection: redisConnection(), concurrency: 1 }),
  );
}

for (const w of workers) {
  w.on("failed", (job, err) => console.error(`[${w.name}] ${job?.name} ${job?.id} failed: ${err.message}`));
  w.on("error", (err) => console.error(`[${w.name}] worker error:`, err.message));
}
console.log(`CreatorSync worker listening on: ${selected.join(", ")}`);

async function shutdown() {
  console.log("Draining workers…");
  await Promise.all(workers.map((w) => w.close()));
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
