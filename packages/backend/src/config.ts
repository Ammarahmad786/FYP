import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

/** Repo root, so relative paths in .env (e.g. `.data/storage`) mean the same thing to every process. */
export const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default("redis://localhost:6379"),

  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_LOCAL_DIR: z.string().default(".data/storage"),
  S3_BUCKET: z.string().default(""),
  S3_REGION: z.string().default("auto"),
  S3_ENDPOINT: z.string().default(""),
  /** Endpoint browsers use, when it differs from the one services use (MinIO in Docker Compose). */
  S3_PUBLIC_ENDPOINT: z.string().default(""),
  /** Create the bucket and its CORS rule at API start (Compose/RustFS); provision explicitly in production. */
  S3_AUTO_CREATE_BUCKET: z.stringbool().default(false),
  S3_ACCESS_KEY_ID: z.string().default(""),
  S3_SECRET_ACCESS_KEY: z.string().default(""),

  API_PORT: z.coerce.number().default(4000),
  API_PUBLIC_URL: z.string().default("http://localhost:4000"),
  WEB_ORIGIN: z.string().default("http://localhost:3100"),
  SIGNING_SECRET: z.string().min(16),

  ML_SERVICE_URL: z.string().default("http://localhost:8001"),
  ASR_PROVIDER: z.enum(["whisper", "deepgram"]).default("whisper"),
  // Dubs of non-English speech: "whisper" translates the speech to English first (better, slower);
  // "off" translates the transcript directly.
  DUB_PIVOT: z.enum(["whisper", "off"]).default("whisper"),
  DEEPGRAM_API_KEY: z.string().default(""),
  ANTHROPIC_API_KEY: z.string().default(""),
  ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),

  // "dev" signs every request in as the seeded dev user; "clerk" verifies Clerk session tokens.
  AUTH_MODE: z.enum(["dev", "clerk"]).default("dev"),
  CLERK_SECRET_KEY: z.string().default(""),
  CLERK_JWT_KEY: z.string().default(""),

  STRIPE_SECRET_KEY: z.string().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().default(""),
  STRIPE_PRICE_PRO: z.string().default(""),
  STRIPE_PRICE_BUSINESS: z.string().default(""),
  STRIPE_PRICE_ENTERPRISE: z.string().default(""),

  RENDER_ENGINE: z.enum(["ffmpeg", "remotion"]).default("ffmpeg"),
  WORKER_SCRATCH_DIR: z.string().default(".data/scratch"),
  WORKER_QUEUES: z.string().default("media,asr,vision,llm,render"),
});

export type Env = z.infer<typeof schema>;

/** Refuses to boot a production process with development shortcuts left on. */
function assertProductionSafe(e: Env) {
  if (e.NODE_ENV !== "production") return;
  const problems = [
    e.AUTH_MODE === "dev" && "AUTH_MODE=dev",
    e.STORAGE_DRIVER === "local" && "STORAGE_DRIVER=local",
    e.SIGNING_SECRET === "change-me" && "default SIGNING_SECRET",
    e.AUTH_MODE === "clerk" && !e.CLERK_SECRET_KEY && !e.CLERK_JWT_KEY && "missing CLERK_SECRET_KEY/CLERK_JWT_KEY",
  ].filter(Boolean);
  if (problems.length) throw new Error(`Unsafe production configuration: ${problems.join(", ")}`);
}

let cached: Env | null = null;

export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
      throw new Error(`Invalid environment:\n${issues}`);
    }
    cached = parsed.data;
    assertProductionSafe(cached);
  }
  return cached;
}

/** Resolves a path from .env against the repo root. */
export function repoPath(p: string): string {
  return path.isAbsolute(p) ? p : path.join(REPO_ROOT, p);
}
