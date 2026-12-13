import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { Redis } from "ioredis";
import { ZodError } from "zod";
import { env } from "@creatorsync/backend/config";
import { S3Storage, storage } from "@creatorsync/backend/storage";
import { prisma } from "@creatorsync/db";
import { billingRoutes } from "./routes/billing";
import { eventRoutes } from "./routes/events";
import { exportRoutes } from "./routes/exports";
import { projectRoutes } from "./routes/projects";
import { storageRoutes } from "./routes/storage";
import { uploadRoutes } from "./routes/uploads";

export async function buildApp() {
  const e = env();
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info", redact: ["req.headers.authorization"] }, trustProxy: true });
  const redis = new Redis(e.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: true });

  const store = storage();
  if (e.S3_AUTO_CREATE_BUCKET && store instanceof S3Storage) await store.ensureBucket(e.WEB_ORIGIN.split(","));

  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" } });
  await app.register(cors, {
    origin: e.WEB_ORIGIN.split(","),
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["content-type", "authorization", "x-workspace-id", "range"],
    exposedHeaders: ["ETag", "Content-Range"],
  });
  // Per-user (or per-IP) limits, shared across API replicas through Redis. Storage part uploads
  // and webhooks are exempt: one large upload is hundreds of PUTs, and Stripe retries on 429.
  await app.register(rateLimit, {
    max: 300,
    timeWindow: "1 minute",
    redis,
    keyGenerator: (req) => req.headers.authorization?.slice(-32) ?? req.ip,
    allowList: (req) => req.url.startsWith("/v1/storage/") || req.url.startsWith("/v1/webhooks/") || req.url.startsWith("/healthz"),
  });

  app.setErrorHandler((err: Error & { statusCode?: number; neededSeconds?: number; availableSeconds?: number }, req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: "Invalid request", issues: err.issues });
    const status = err.statusCode ?? 500;
    if (status >= 500) req.log.error(err);
    const body: Record<string, unknown> = { error: status >= 500 ? "Internal server error" : err.message };
    if (err.neededSeconds !== undefined) Object.assign(body, { neededSeconds: err.neededSeconds, availableSeconds: err.availableSeconds });
    return reply.code(status).send(body);
  });

  // Liveness: the process is up. Readiness: its dependencies answer (used by load balancers).
  app.get("/healthz", async () => ({ ok: true }));
  app.get("/readyz", async (_req, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      if (redis.status !== "ready") await redis.connect().catch(() => {});
      await redis.ping();
      return { ok: true };
    } catch (err) {
      return reply.code(503).send({ ok: false, error: (err as Error).message });
    }
  });

  await app.register(storageRoutes);
  await app.register(uploadRoutes);
  await app.register(projectRoutes);
  await app.register(exportRoutes);
  await app.register(eventRoutes);
  await app.register(billingRoutes);

  app.addHook("onClose", async () => {
    redis.disconnect();
  });
  return app;
}
