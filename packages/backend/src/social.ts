// Publishing to YouTube, TikTok and Instagram: connecting an account (OAuth), keeping its tokens
// encrypted, and posting a video. Each platform needs its own developer app (keys in .env).

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { openAsBlob } from "node:fs";
import { env } from "./config";

export const SOCIAL_PLATFORMS = ["YOUTUBE", "INSTAGRAM", "TIKTOK"] as const;
export type Platform = (typeof SOCIAL_PLATFORMS)[number];
export type Visibility = "public" | "private";

export interface ConnectedAccount {
  externalId: string;
  name: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date | null;
  scopes: string[];
}

export interface PostInput {
  accessToken: string;
  externalId: string;
  file: string;
  size: number;
  /** Address the platform can download the video from (Instagram has no direct upload). */
  videoUrl: string;
  title: string;
  /** Text with its hashtags. */
  caption: string;
  visibility: Visibility;
}

export interface Posted {
  id: string;
  url: string | null;
}

/** A refusal that trying again won't change, in words for the person posting. */
export class PublishError extends Error {}

interface Provider {
  keys: () => { id: string; secret: string };
  authorizeUrl: (state: string, redirectUri: string) => string;
  exchange: (code: string, redirectUri: string) => Promise<ConnectedAccount>;
  refresh: (account: { accessToken: string; refreshToken: string | null }) => Promise<Pick<ConnectedAccount, "accessToken" | "refreshToken" | "expiresAt">>;
  publish: (post: PostInput) => Promise<Posted>;
}

// ── Tokens at rest, and the OAuth state ────────────────────────────────────────────────────────

const key = (purpose: string) => Buffer.from(hkdfSync("sha256", env().AUTH_SECRET || env().SIGNING_SECRET, "", `creatorsync:${purpose}`, 32));

export function encryptToken(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key("social-tokens"), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

export function decryptToken(sealed: string): string {
  try {
    const raw = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", key("social-tokens"), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    throw new PublishError("This account's saved sign-in can no longer be read. Disconnect it and connect it again.");
  }
}

interface State {
  platform: Platform;
  userId: string;
  workspaceId: string;
}

const STATE_MS = 10 * 60_000;
const sign = (body: string) => createHmac("sha256", key("social-state")).update(body).digest("base64url");

/** Ties the platform's answer to the person who asked, so nobody can attach their account to someone else's. */
export function signState(state: State): string {
  const body = Buffer.from(JSON.stringify({ ...state, exp: Date.now() + STATE_MS, nonce: randomBytes(8).toString("hex") })).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function readState(value: string): State | null {
  const [body, mac] = value.split(".");
  if (!body || !mac) return null;
  const good = Buffer.from(sign(body));
  const given = Buffer.from(mac);
  if (good.length !== given.length || !timingSafeEqual(good, given)) return null;
  const state = JSON.parse(Buffer.from(body, "base64url").toString()) as State & { exp: number };
  return state.exp > Date.now() ? { platform: state.platform, userId: state.userId, workspaceId: state.workspaceId } : null;
}

export const redirectUri = (platform: Platform) => `${env().API_PUBLIC_URL.replace(/\/$/, "")}/v1/social/callback/${platform.toLowerCase()}`;

// ── HTTP ───────────────────────────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;

/** Error text that is safe to show: the platform's own message, never the request (it holds tokens). */
function reason(body: unknown): string {
  const b = (body ?? {}) as { error?: { message?: string; code?: string } | string; error_description?: string; error_message?: string };
  if (typeof b.error === "object" && b.error) return b.error.message || b.error.code || "unknown error";
  return b.error_description || b.error_message || (typeof b.error === "string" ? b.error : "") || "unknown error";
}

async function call<T = Json>(name: string, url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(60_000) });
  const body = (await res.json().catch(() => null)) as T;
  if (!res.ok) throw new PublishError(`${name} refused: ${reason(body)} (${res.status})`);
  return body;
}

const form = (fields: Record<string, string>): RequestInit => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
const json = (token: string, body: unknown): RequestInit => ({ method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json; charset=UTF-8" }, body: JSON.stringify(body) });
const bearer = (token: string): RequestInit => ({ headers: { authorization: `Bearer ${token}` } });
const inSeconds = (s: unknown) => (typeof s === "number" ? new Date(Date.now() + s * 1000) : null);

/** Waits between status checks. Tests shorten it. */
export const polling = { intervalMs: 5000, tries: 60 };
const pause = () => new Promise((r) => setTimeout(r, polling.intervalMs));

/** Cuts text at `max` UTF-16 units without splitting a character. */
const cut = (s: string, max: number) => (s.length <= max ? s : [...s.slice(0, max)].join("").replace(/[\uD800-\uDBFF]$/, ""));

// ── YouTube ────────────────────────────────────────────────────────────────────────────────────

const youtube: Provider = {
  keys: () => ({ id: env().GOOGLE_CLIENT_ID, secret: env().GOOGLE_CLIENT_SECRET }),
  authorizeUrl: (state, redirect) =>
    `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: env().GOOGLE_CLIENT_ID, redirect_uri: redirect, response_type: "code", scope: "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly", access_type: "offline", prompt: "consent", state })}`,
  async exchange(code, redirect) {
    const { id, secret } = youtube.keys();
    const t = await call<{ access_token: string; refresh_token?: string; expires_in: number; scope: string }>("Google", "https://oauth2.googleapis.com/token", form({ client_id: id, client_secret: secret, code, grant_type: "authorization_code", redirect_uri: redirect }));
    if (!t.scope.includes("youtube.upload")) throw new PublishError("YouTube uploads weren't allowed. Connect again and tick every box.");
    const { items } = await call<{ items?: { id: string; snippet: { title: string } }[] }>("YouTube", "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true", bearer(t.access_token));
    if (!items?.[0]) throw new PublishError("This Google account has no YouTube channel yet");
    return { externalId: items[0].id, name: items[0].snippet.title, accessToken: t.access_token, refreshToken: t.refresh_token ?? null, expiresAt: inSeconds(t.expires_in), scopes: t.scope.split(" ") };
  },
  async refresh({ refreshToken }) {
    if (!refreshToken) throw new PublishError("YouTube needs you to connect the account again");
    const { id, secret } = youtube.keys();
    const t = await call<{ access_token: string; expires_in: number }>("Google", "https://oauth2.googleapis.com/token", form({ client_id: id, client_secret: secret, refresh_token: refreshToken, grant_type: "refresh_token" }));
    return { accessToken: t.access_token, refreshToken, expiresAt: inSeconds(t.expires_in) };
  },
  async publish(post) {
    // YouTube refuses angle brackets in titles and descriptions.
    const clean = (s: string) => s.replace(/[<>]/g, "");
    const start = await fetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
      ...json(post.accessToken, { snippet: { title: cut(clean(post.title), 100) || "Untitled", description: cut(clean(post.caption), 4500), categoryId: "22" }, status: { privacyStatus: post.visibility, selfDeclaredMadeForKids: false } }),
      headers: { authorization: `Bearer ${post.accessToken}`, "content-type": "application/json; charset=UTF-8", "x-upload-content-length": String(post.size), "x-upload-content-type": "video/mp4" },
      signal: AbortSignal.timeout(60_000),
    });
    const location = start.headers.get("location");
    if (!start.ok || !location) throw new PublishError(`YouTube refused: ${reason(await start.json().catch(() => null))} (${start.status})`);
    const res = await fetch(location, { method: "PUT", headers: { "content-type": "video/mp4" }, body: await openAsBlob(post.file), signal: AbortSignal.timeout(3600_000) });
    const video = (await res.json().catch(() => null)) as { id?: string } | null;
    if (!res.ok || !video?.id) throw new PublishError(`YouTube refused the video: ${reason(video)} (${res.status})`);
    return { id: video.id, url: `https://www.youtube.com/watch?v=${video.id}` };
  },
};

// ── Instagram (API with Instagram Login; professional accounts only) ───────────────────────────

const IG = "https://graph.instagram.com";
const IG_API = `${IG}/v27.0`;

const instagram: Provider = {
  keys: () => ({ id: env().INSTAGRAM_APP_ID, secret: env().INSTAGRAM_APP_SECRET }),
  authorizeUrl: (state, redirect) =>
    `https://www.instagram.com/oauth/authorize?${new URLSearchParams({ client_id: env().INSTAGRAM_APP_ID, redirect_uri: redirect, response_type: "code", scope: "instagram_business_basic,instagram_business_content_publish", state })}`,
  async exchange(code, redirect) {
    const { id, secret } = instagram.keys();
    const answer = await call<{ access_token?: string; data?: { access_token: string }[] }>("Instagram", "https://api.instagram.com/oauth/access_token", form({ client_id: id, client_secret: secret, grant_type: "authorization_code", redirect_uri: redirect, code: code.replace(/#_$/, "") }));
    const short = answer.access_token ?? answer.data?.[0]?.access_token;
    if (!short) throw new PublishError("Instagram sent no sign-in token");
    const t = await call<{ access_token: string; expires_in: number }>("Instagram", `${IG}/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: secret, access_token: short })}`, {});
    const me = await call<{ user_id: string | number; username: string }>("Instagram", `${IG_API}/me?fields=user_id,username`, bearer(t.access_token));
    return { externalId: String(me.user_id), name: `@${me.username}`, accessToken: t.access_token, refreshToken: null, expiresAt: inSeconds(t.expires_in), scopes: ["instagram_business_basic", "instagram_business_content_publish"] };
  },
  async refresh({ accessToken }) {
    const t = await call<{ access_token: string; expires_in: number }>("Instagram", `${IG}/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: accessToken })}`, {});
    return { accessToken: t.access_token, refreshToken: null, expiresAt: inSeconds(t.expires_in) };
  },
  async publish(post) {
    const host = new URL(post.videoUrl).hostname;
    if (host === "localhost" || host === "127.0.0.1") throw new PublishError("Instagram downloads the video from your site, so the site must be online. Start it with `npm run public`.");
    const { id: container } = await call<{ id: string }>("Instagram", `${IG_API}/${post.externalId}/media`, json(post.accessToken, { media_type: "REELS", video_url: post.videoUrl, caption: cut(post.caption, 2200) }));
    for (let i = 0; ; i++) {
      const { status_code: status } = await call<{ status_code: string }>("Instagram", `${IG_API}/${container}?fields=status_code`, bearer(post.accessToken));
      if (status === "FINISHED") break;
      if (status === "ERROR" || status === "EXPIRED") throw new PublishError("Instagram couldn't process this video");
      if (i >= polling.tries) throw new PublishError("Instagram took too long to process this video");
      await pause();
    }
    const { id } = await call<{ id: string }>("Instagram", `${IG_API}/${post.externalId}/media_publish`, json(post.accessToken, { creation_id: container }));
    // The post is live by now, so a missing link must not count as a failure.
    const link = await call<{ permalink?: string }>("Instagram", `${IG_API}/${id}?fields=permalink`, bearer(post.accessToken)).catch(() => null);
    return { id, url: link?.permalink ?? null };
  },
};

// ── TikTok (Content Posting API, direct post) ──────────────────────────────────────────────────

const TT = "https://open.tiktokapis.com/v2";
const TT_SINGLE = 64_000_000;
const TT_CHUNK = 32_000_000;

/** TikTok's rule: equal chunks, with the remainder added to the last one; small files go in one piece. */
export function tiktokChunks(size: number): { chunkSize: number; ranges: [start: number, end: number][] } {
  if (size <= TT_SINGLE) return { chunkSize: size, ranges: [[0, size]] };
  const count = Math.floor(size / TT_CHUNK);
  return { chunkSize: TT_CHUNK, ranges: Array.from({ length: count }, (_, i) => [i * TT_CHUNK, i === count - 1 ? size : (i + 1) * TT_CHUNK]) };
}

const tiktokToken = async (fields: Record<string, string>) => {
  const { id, secret } = tiktok.keys();
  const t = await call<{ access_token?: string; refresh_token: string; expires_in: number; scope: string }>("TikTok", `${TT}/oauth/token/`, form({ client_key: id, client_secret: secret, ...fields }));
  // TikTok reports some sign-in errors with a 200.
  if (!t.access_token) throw new PublishError(`TikTok refused: ${reason(t)}`);
  return { ...t, access_token: t.access_token };
};

const tiktok: Provider = {
  keys: () => ({ id: env().TIKTOK_CLIENT_KEY, secret: env().TIKTOK_CLIENT_SECRET }),
  authorizeUrl: (state, redirect) =>
    `https://www.tiktok.com/v2/auth/authorize/?${new URLSearchParams({ client_key: env().TIKTOK_CLIENT_KEY, redirect_uri: redirect, response_type: "code", scope: "user.info.basic,video.publish", state })}`,
  async exchange(code, redirect) {
    const t = await tiktokToken({ code, grant_type: "authorization_code", redirect_uri: redirect });
    if (!t.scope.includes("video.publish")) throw new PublishError("TikTok posting wasn't allowed. Connect again and allow it.");
    const { data } = await call<{ data: { user: { open_id: string; display_name?: string } } }>("TikTok", `${TT}/user/info/?fields=open_id,display_name`, bearer(t.access_token));
    return { externalId: data.user.open_id, name: data.user.display_name || "TikTok account", accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: inSeconds(t.expires_in), scopes: t.scope.split(",") };
  },
  async refresh({ refreshToken }) {
    if (!refreshToken) throw new PublishError("TikTok needs you to connect the account again");
    const t = await tiktokToken({ refresh_token: refreshToken, grant_type: "refresh_token" });
    return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: inSeconds(t.expires_in) };
  },
  async publish(post) {
    const { data: creator } = await call<{ data: { creator_username?: string; privacy_level_options: string[] } }>("TikTok", `${TT}/post/publish/creator_info/query/`, json(post.accessToken, {}));
    const privacy = post.visibility === "public" ? "PUBLIC_TO_EVERYONE" : "SELF_ONLY";
    if (!creator.privacy_level_options.includes(privacy)) throw new PublishError(`TikTok doesn't allow ${post.visibility} posts for this account`);
    const { chunkSize, ranges } = tiktokChunks(post.size);
    const { data } = await call<{ data: { publish_id: string; upload_url: string } }>(
      "TikTok",
      `${TT}/post/publish/video/init/`,
      json(post.accessToken, { post_info: { title: cut(post.caption, 2200), privacy_level: privacy, disable_duet: false, disable_comment: false, disable_stitch: false }, source_info: { source: "FILE_UPLOAD", video_size: post.size, chunk_size: chunkSize, total_chunk_count: ranges.length } }),
    );
    const file = await openAsBlob(post.file);
    for (const [start, end] of ranges) {
      const res = await fetch(data.upload_url, { method: "PUT", headers: { "content-type": "video/mp4", "content-range": `bytes ${start}-${end - 1}/${post.size}` }, body: file.slice(start, end), signal: AbortSignal.timeout(1800_000) });
      if (!res.ok) throw new PublishError(`TikTok refused the video (${res.status})`);
    }
    for (let i = 0; ; i++) {
      const { data: s } = await call<{ data: { status: string; fail_reason?: string; publicaly_available_post_id?: (string | number)[] } }>("TikTok", `${TT}/post/publish/status/fetch/`, json(post.accessToken, { publish_id: data.publish_id }));
      if (s.status === "PUBLISH_COMPLETE") {
        const id = s.publicaly_available_post_id?.[0];
        return { id: String(id ?? data.publish_id), url: id && creator.creator_username ? `https://www.tiktok.com/@${creator.creator_username}/video/${id}` : null };
      }
      if (s.status === "FAILED") throw new PublishError(`TikTok couldn't publish this video: ${s.fail_reason ?? "unknown reason"}`);
      if (i >= polling.tries) throw new PublishError("TikTok is still processing this video. Check your TikTok profile before posting it again.");
      await pause();
    }
  },
};

export const PROVIDERS: Record<Platform, Provider> = { YOUTUBE: youtube, INSTAGRAM: instagram, TIKTOK: tiktok };

export const isConfigured = (platform: Platform) => {
  const { id, secret } = PROVIDERS[platform].keys();
  return !!id && !!secret;
};

export const REFRESH_BEFORE_MS: Record<Platform, number> = { YOUTUBE: 10 * 60_000, TIKTOK: 60 * 60_000, INSTAGRAM: 7 * 24 * 3600_000 };
