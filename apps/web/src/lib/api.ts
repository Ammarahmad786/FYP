// Thin client for apps/api. Projects whose id isn't one of the bundled samples come from here.

import type { Usage } from "@creatorsync/backend/credits";
import type { ClipUpdate, ExportRequest } from "@creatorsync/backend/exports";
import type { Plan, PlanTier } from "@creatorsync/core/plans";
import type { ProjectData, ProjectSummary } from "@creatorsync/core/types";
import { clerkEnabled } from "./auth-config";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/**
 * Server components may need a different address than browsers: inside Docker Compose the API is
 * `http://api:4000`, while browsers use the published port. Falls back to the public URL (Vercel).
 */
const baseUrl = () => (typeof window === "undefined" ? (process.env.API_INTERNAL_URL ?? API_URL) : API_URL);

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

interface ClerkWindow {
  Clerk?: { session?: { getToken(): Promise<string | null> } | null };
}

/** The Clerk session token: from the browser's Clerk instance, or the request on the server. */
async function sessionToken(): Promise<string | null> {
  if (!clerkEnabled) return null;
  if (typeof window !== "undefined") return (await (window as ClerkWindow).Clerk?.session?.getToken()) ?? null;
  const { auth } = await import("@clerk/nextjs/server");
  return (await auth()).getToken();
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = await sessionToken();
  const res = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
    cache: "no-store",
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

export type ApiProjectSummary = ProjectSummary & { thumbnailUrl: string | null };

export const listApiProjects = () => request<{ projects: ApiProjectSummary[] }>("/v1/projects").then((r) => r.projects);

/** Null only when the project doesn't exist (→ 404 page); an unreachable API surfaces as an error. */
export async function fetchProject(id: string): Promise<ProjectData | null> {
  try {
    return await request<ProjectData>(`/v1/projects/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

export interface ExportStatus {
  id: string;
  status: "QUEUED" | "ACTIVE" | "COMPLETED" | "FAILED" | "CANCELED" | "WAITING_CHILDREN";
  progress: number;
  error: string | null;
  sizeBytes: number | null;
  downloadUrl: string | null;
  previewUrl: string | null;
}

export const createExport = (body: Omit<ExportRequest, "resolution" | "fps" | "burnCaptions" | "aspectRatio" | "layout" | "cuts"> & Partial<ExportRequest>) =>
  request<{ exportId: string }>("/v1/exports", { method: "POST", body: JSON.stringify(body) });

/** Trims, renames, reshapes, removes or restores a clip. */
export const updateClip = (id: string, changes: ClipUpdate) => request<{ ok: true }>(`/v1/clips/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(changes) });

export const getExport = (id: string) => request<ExportStatus>(`/v1/exports/${id}`);

/** Project events (job progress) over server-sent events. EventSource can't send headers, so the token rides in the query. */
export async function projectEvents(id: string): Promise<EventSource> {
  const token = await sessionToken();
  return new EventSource(`${API_URL}/v1/projects/${encodeURIComponent(id)}/events${token ? `?token=${encodeURIComponent(token)}` : ""}`);
}

/** Starts (or reopens) a dubbed copy of the project in `language`. */
export const dubProject = (id: string, language: string) =>
  request<{ projectId: string; jobId?: string; existing?: boolean; original?: boolean }>(`/v1/projects/${encodeURIComponent(id)}/dub`, { method: "POST", body: JSON.stringify({ language }) });

export const reprocessProject = (id: string) => request<{ jobId: string }>(`/v1/projects/${encodeURIComponent(id)}/process`, { method: "POST" });

/** Looks for clips again in a finished project. Edited and removed clips are left alone. */
export const findClips = (id: string) => request<{ jobId: string }>(`/v1/projects/${encodeURIComponent(id)}/clips`, { method: "POST" });

export interface Me {
  user: { id: string; email: string; name: string | null; avatarUrl: string | null };
  workspace: { id: string; name: string; slug: string; role: "ADMIN" | "EDITOR" | "VIEWER" };
  usage: Usage;
  billingEnabled: boolean;
}

export const getMe = () => request<Me>("/v1/me");
export const getPlans = () => request<{ plans: Plan[] }>("/v1/plans").then((r) => r.plans);
export const getTransactions = () =>
  request<{ transactions: { id: string; reason: string; deltaSeconds: number; balanceAfterSeconds: number; note: string | null; createdAt: string }[] }>(
    "/v1/billing/transactions",
  ).then((r) => r.transactions);
export const startCheckout = (tier: Exclude<PlanTier, "FREE">) => request<{ url: string }>("/v1/billing/checkout", { method: "POST", body: JSON.stringify({ tier }) });
export const openPortal = () => request<{ url: string }>("/v1/billing/portal", { method: "POST" });

const PARALLEL_PARTS = 4;

/**
 * Chunked upload: init → presigned part URLs → parallel PUTs with per-part retry → complete.
 * Parts go straight to object storage; the API only signs URLs.
 */
export async function uploadFile(file: File, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<string> {
  const durationMs = await mediaDuration(file);
  const init = await request<{ projectId: string; mediaId: string; partSize: number; partCount: number }>("/v1/uploads", {
    method: "POST",
    body: JSON.stringify({ fileName: file.name, size: file.size, mimeType: file.type || "video/mp4", durationMs }),
    signal,
  });

  const sent = new Array<number>(init.partCount).fill(0);
  const report = () => onProgress(sent.reduce((a, b) => a + b, 0) / file.size);
  const parts: { partNumber: number; etag: string }[] = [];
  const pending = Array.from({ length: init.partCount }, (_, i) => i + 1);

  const worker = async () => {
    while (pending.length) {
      const batch = pending.splice(0, 5);
      const { urls } = await request<{ urls: { partNumber: number; url: string }[] }>(`/v1/uploads/${init.mediaId}/parts`, {
        method: "POST",
        body: JSON.stringify({ partNumbers: batch }),
        signal,
      });
      for (const { partNumber, url } of urls) {
        const blob = file.slice((partNumber - 1) * init.partSize, partNumber * init.partSize);
        const etag = await putWithRetry(url, blob, (loaded) => {
          sent[partNumber - 1] = loaded;
          report();
        }, signal);
        parts.push({ partNumber, etag });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL_PARTS, init.partCount) }, worker));

  await request(`/v1/uploads/${init.mediaId}/complete`, { method: "POST", body: JSON.stringify({ parts }), signal });
  return init.projectId;
}

/** Reads the duration from the file's metadata, so credit is checked before any bytes are sent. */
function mediaDuration(file: File): Promise<number | undefined> {
  return new Promise((resolve) => {
    const el = document.createElement(file.type.startsWith("audio/") ? "audio" : "video");
    const url = URL.createObjectURL(file);
    const done = (ms?: number) => {
      URL.revokeObjectURL(url);
      resolve(ms && Number.isFinite(ms) ? Math.round(ms) : undefined);
    };
    el.preload = "metadata";
    el.onloadedmetadata = () => done(el.duration * 1000);
    el.onerror = () => done();
    setTimeout(() => done(), 5000);
    el.src = url;
  });
}

/** XHR rather than fetch: fetch has no upload progress events. */
async function putWithRetry(url: string, blob: Blob, onLoaded: (bytes: number) => void, signal?: AbortSignal, attempts = 4): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await new Promise<string>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", url);
        xhr.upload.onprogress = (e) => onLoaded(e.loaded);
        xhr.onload = () => (xhr.status < 300 ? resolve(xhr.getResponseHeader("ETag") ?? "") : reject(new Error(`Part upload failed (${xhr.status})`)));
        xhr.onerror = () => reject(new Error("Network error"));
        signal?.addEventListener("abort", () => xhr.abort());
        xhr.send(blob);
      });
    } catch (e) {
      if (attempt >= attempts || signal?.aborted) throw e;
      onLoaded(0);
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
}
