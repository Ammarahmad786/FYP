import { createHash } from "node:crypto";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { Redis } from "ioredis";
import { ZodError } from "zod";
import { env } from "@creatorsync/backend/config";
import { S3Storage, storage } from "@creatorsync/backend/storage";
import { prisma } from "@creatorsync/db";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { billingRoutes } from "./routes/billing";
import { eventRoutes } from "./routes/events";
import { treatmentRoutes } from "./routes/treatment";
import { exportRoutes } from "./routes/exports";
import { projectRoutes } from "./routes/projects";
import { socialRoutes } from "./routes/social";
import { storageRoutes } from "./routes/storage";
import { uploadRoutes } from "./routes/uploads";

/** A stable, non-reversible id for the signed-in session, so people behind one IP don't share a limit. */
function sessionKey(cookie: string | undefined): string | null {
  const token = cookie?.match(/creatorsync\.session_token=([^;]+)/)?.[1];
  return token ? createHash("sha256").update(token).digest("base64url").slice(0, 24) : null;
}

export async function buildApp() {
  const e = env();
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info", redact: ["req.headers.authorization", "req.headers.cookie"] }, trustProxy: "loopback, linklocal, uniquelocal" });
  const redis = new Redis(e.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: true });

  const store = storage();
  if (e.S3_AUTO_CREATE_BUCKET && store instanceof S3Storage) await store.ensureBucket(e.WEB_ORIGIN.split(","));

  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: "cross-origin" } });
  await app.register(cors, {
    origin: e.WEB_ORIGIN.split(","),
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["content-type", "x-workspace-id", "range"],
    exposedHeaders: ["ETag", "Content-Range"],
  });
  // Per-user (or per-IP) limits, shared across API replicas through Redis. Storage part uploads
  // and webhooks are exempt: one large upload is hundreds of PUTs, and Stripe retries on 429.
  await app.register(rateLimit, {
    max: 300,
    timeWindow: "1 minute",
    redis,
    keyGenerator: (req) => (req.url.startsWith("/api/auth/") ? null : sessionKey(req.headers.cookie)) ?? req.ip,
    allowList: (req) => req.url.startsWith("/v1/storage/") || req.url.startsWith("/v1/webhooks/") || req.url.startsWith("/healthz"),
  });

  app.setErrorHandler((err: Error & { statusCode?: number; neededSeconds?: number; availableSeconds?: number }, req, reply) => {
    if (err instanceof ZodError) return reply.code(400).send({ error: "Invalid request", issues: err.issues });
    const status = err.statusCode ?? 500;
    // 503 is our own "not set up here" message; any other 5xx may hold internals.
    const hidden = status >= 500 && status !== 503;
    if (hidden) req.log.error(err);
    const body: Record<string, unknown> = { error: hidden ? "Internal server error" : err.message };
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

  await app.register(authRoutes);
  await app.register(adminRoutes);
  await app.register(storageRoutes);
  await app.register(uploadRoutes);
  await app.register(projectRoutes);
  await app.register(exportRoutes);
  await app.register(treatmentRoutes);
  await app.register(socialRoutes);
  await app.register(eventRoutes);
  await app.register(billingRoutes);

  app.addHook("onClose", async () => {
    redis.disconnect();
  });
  return app;
}
