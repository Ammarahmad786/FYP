// Thin client for apps/api.

import type { Usage } from "@creatorsync/backend/credits";
import type { ClipUpdate, ExportRequest } from "@creatorsync/backend/exports";
import type { Plan, PlanTier } from "@creatorsync/core/plans";
import type { ProjectData, ProjectSummary } from "@creatorsync/core/types";
import type { ClipLength } from "@creatorsync/core/clips";
import type { Treatment, TreatmentState } from "@creatorsync/core/treatment";
import type { EditorDoc, ProjectAsset } from "@creatorsync/core/timeline";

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

/** Pages that work without an account, so a 401 there isn't a reason to send someone to sign in. */
const PUBLIC_PAGE = /^\/($|sign-in|sign-up|forgot-password|reset-password)/;

/** Server components pass on the visitor's own cookies; browsers attach them because of `credentials`. */
async function visitorHeaders(): Promise<Record<string, string>> {
  if (typeof window !== "undefined") return {};
  const { headers } = await import("next/headers");
  const cookie = (await headers()).get("cookie");
  return cookie ? { cookie } : {};
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${baseUrl()}${path}`, {
    ...init,
    headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...(await visitorHeaders()), ...init.headers },
    credentials: "include",
    cache: "no-store",
  });
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined" && !PUBLIC_PAGE.test(window.location.pathname)) {
      window.location.assign(`/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    }
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`);
  }
  return (res.status === 204 ? undefined : res.json()) as Promise<T>;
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

export const createExport = (body: Omit<ExportRequest, "resolution" | "fps" | "burnCaptions" | "aspectRatio" | "layout" | "cuts" | "items" | "wordEdits" | "offTracks"> & Partial<ExportRequest>) =>
  request<{ exportId: string }>("/v1/exports", { method: "POST", body: JSON.stringify(body) });

/** Trims, renames, reshapes, removes or restores a clip. */
export const updateClip = (id: string, changes: ClipUpdate) => request<{ ok: true }>(`/v1/clips/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(changes) });

export type SocialPlatform = "YOUTUBE" | "INSTAGRAM" | "TIKTOK";
export interface SocialState {
  platforms: { platform: SocialPlatform; name: string; configured: boolean }[];
  accounts: { id: string; platform: SocialPlatform; displayName: string }[];
}
export interface PublishedPost {
  id: string;
  accountId: string;
  platform: SocialPlatform;
  account: string;
  status: "DRAFT" | "SCHEDULED" | "PUBLISHING" | "PUBLISHED" | "FAILED" | "CANCELED";
  url: string | null;
  error: string | null;
}
export const getSocial = () => request<SocialState>("/v1/social");
export const connectSocial = (platform: SocialPlatform) => request<{ url: string }>(`/v1/social/connect/${platform.toLowerCase()}`, { method: "POST" });
export const disconnectSocial = (id: string) => request<unknown>(`/v1/social/accounts/${encodeURIComponent(id)}`, { method: "DELETE" });
export const publishExport = (body: { exportId: string; accountIds: string[]; title: string; caption: string; visibility: "public" | "private" }) => request<{ posts: string[] }>("/v1/publish", { method: "POST", body: JSON.stringify(body) });
export const getPosts = (exportId: string) => request<{ posts: PublishedPost[] }>(`/v1/exports/${encodeURIComponent(exportId)}/posts`);

/** Another background or sound for the whole video (core/treatment). */
export const getTreatment = (id: string) => request<TreatmentState>(`/v1/projects/${encodeURIComponent(id)}/treatment`);
export const applyTreatment = (id: string, treatment: Treatment) => request<{ jobId: string | null }>(`/v1/projects/${encodeURIComponent(id)}/treatment`, { method: "POST", body: JSON.stringify(treatment) });

export const getExport = (id: string) => request<ExportStatus>(`/v1/exports/${id}`);

/** Project events (job progress) over server-sent events. */
export const projectEvents = (id: string) => new EventSource(`${API_URL}/v1/projects/${encodeURIComponent(id)}/events`, { withCredentials: true });

/** `closing` keeps the request alive while the page goes away (browsers allow that for small bodies only). */
export function saveEditor(id: string, doc: EditorDoc, revision: number, closing = false) {
  const body = JSON.stringify({ doc, revision });
  return request<{ revision: number }>(`/v1/projects/${encodeURIComponent(id)}/editor`, { method: "PUT", body, keepalive: closing && body.length < 60_000 });
}

export const renameProject = (id: string, name: string) => request<unknown>(`/v1/projects/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ name }) });
export const deleteProject = (id: string) => request<unknown>(`/v1/projects/${encodeURIComponent(id)}`, { method: "DELETE" });
export const deleteAsset = (id: string) => request<unknown>(`/v1/assets/${encodeURIComponent(id)}`, { method: "DELETE" });

/** Starts (or reopens) a dubbed copy of the project in `language`. */
export const dubProject = (id: string, language: string) =>
  request<{ projectId: string; jobId?: string; existing?: boolean; original?: boolean }>(`/v1/projects/${encodeURIComponent(id)}/dub`, { method: "POST", body: JSON.stringify({ language }) });

export const reprocessProject = (id: string) => request<{ jobId: string }>(`/v1/projects/${encodeURIComponent(id)}/process`, { method: "POST" });

/** Looks for clips again in a finished project. Edited and removed clips are left alone. */
export const findClips = (id: string, length: ClipLength) => request<{ jobId: string }>(`/v1/projects/${encodeURIComponent(id)}/clips`, { method: "POST", body: JSON.stringify({ length }) });

export interface Me {
  user: {
    id: string;
    email: string;
    name: string | null;
    avatarUrl: string | null;
    isAdmin: boolean;
    /** Has chosen Start Free or a plan. */
    onboarded: boolean;
    hasPassword: boolean;
    hasGoogle: boolean;
    createdAt: string;
  };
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

export interface AuthConfig {
  mode: "accounts" | "dev";
  google: boolean;
  /** "console": reset links are only written to the server's log. "off": email isn't set up. */
  email: "smtp" | "console" | "off";
}
export const getAuthConfig = () => request<AuthConfig>("/v1/auth/config");
export const updateProfile = (body: { name?: string; workspaceName?: string }) => request<unknown>("/v1/me", { method: "PATCH", body: JSON.stringify(body) });
export const startFree = () => request<unknown>("/v1/me/onboarding", { method: "POST" });

export interface AdminStats {
  users: number;
  newUsers: number;
  projects: number;
  exports: number;
  failedJobs: number;
  processedSeconds: number;
  plans: Partial<Record<PlanTier, number>>;
}
export interface AdminUser {
  id: string;
  email: string;
  name: string | null;
  role: "USER" | "ADMIN";
  createdAt: string;
  suspended: boolean;
  projects: number;
  plan: PlanTier;
  usedSeconds: number;
  paidThroughStripe: boolean;
}
export const getAdminStats = () => request<AdminStats>("/v1/admin/stats");
export const getAdminUsers = (q: string, page: number) => request<{ users: AdminUser[]; total: number; pageSize: number }>(`/v1/admin/users?${new URLSearchParams({ q, page: String(page) })}`);
export const updateUser = (id: string, body: { plan?: PlanTier; suspended?: boolean }) => request<unknown>(`/v1/admin/users/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) });

const PARALLEL_PARTS = 4;

interface UploadStart {
  projectId: string;
  mediaId: string;
  partSize: number;
  partCount: number;
}

/** Uploads a source video and starts processing it. Returns the new project's id. */
export async function uploadFile(file: File, onProgress: (fraction: number) => void, { signal, template, language, name }: { signal?: AbortSignal; template?: string; language?: string; name?: string } = {}): Promise<string> {
  const { durationMs } = await mediaInfo(file);
  const init = await request<UploadStart>("/v1/uploads", {
    method: "POST",
    body: JSON.stringify({ fileName: file.name, size: file.size, mimeType: file.type || "video/mp4", durationMs, template, language, projectName: name }),
    signal,
  });
  await sendParts(init, file, onProgress, signal);
  return init.projectId;
}

/** Adds a picture, video or sound to a project's media, ready for the timeline. */
export async function uploadAsset(projectId: string, file: File, onProgress: (fraction: number) => void): Promise<ProjectAsset> {
  const info = await mediaInfo(file);
  const init = await request<UploadStart>(`/v1/projects/${encodeURIComponent(projectId)}/assets`, {
    method: "POST",
    body: JSON.stringify({ fileName: file.name, size: file.size, mimeType: file.type, ...info }),
  });
  const { asset } = await sendParts<{ asset: ProjectAsset }>(init, file, onProgress);
  return asset;
}

/**
 * Chunked upload: presigned part URLs → parallel PUTs with per-part retry → complete.
 * Parts go straight to object storage; the API only signs URLs.
 */
async function sendParts<T>(init: UploadStart, file: File, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<T> {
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

  return request<T>(`/v1/uploads/${init.mediaId}/complete`, { method: "POST", body: JSON.stringify({ parts }), signal });
}

interface MediaInfo {
  durationMs?: number;
  width?: number;
  height?: number;
}

/** Reads length and size from the file itself, so credit is checked before any bytes are sent. */
async function mediaInfo(file: File): Promise<MediaInfo> {
  if (file.type.startsWith("image/")) {
    const bitmap = await createImageBitmap(file).catch(() => null);
    if (!bitmap) return {};
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  }
  return new Promise((resolve) => {
    const el = document.createElement(file.type.startsWith("audio/") ? "audio" : "video");
    const url = URL.createObjectURL(file);
    const done = (info: MediaInfo) => {
      URL.revokeObjectURL(url);
      resolve(info);
    };
    el.preload = "metadata";
    el.onloadedmetadata = () => {
      const ms = Math.round(el.duration * 1000);
      const video = el instanceof HTMLVideoElement && el.videoWidth ? { width: el.videoWidth, height: el.videoHeight } : {};
      done({ ...(Number.isFinite(ms) && ms > 0 ? { durationMs: ms } : {}), ...video });
    };
    el.onerror = () => done({});
    setTimeout(() => done({}), 5000);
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
