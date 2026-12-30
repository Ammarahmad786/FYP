import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(process.env, { SIGNING_SECRET: "test-signing-secret-0123456789abcdef", GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsec", INSTAGRAM_APP_ID: "igid", INSTAGRAM_APP_SECRET: "igsec", TIKTOK_CLIENT_KEY: "ttkey", TIKTOK_CLIENT_SECRET: "ttsec" });
});

import { decryptToken, encryptToken, polling, PROVIDERS, readState, signState, tiktokChunks, type PostInput } from "../social";

interface Seen {
  method: string;
  url: string;
  headers: Headers;
  body: string;
  size: number;
}

/** Stands in for the platforms: answers in order and records what was sent. */
function platform(...answers: { status?: number; json?: unknown; headers?: Record<string, string> }[]) {
  const seen: Seen[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const blob = init.body instanceof Blob ? init.body : null;
    seen.push({ method: init.method ?? "GET", url, headers: new Headers(init.headers), body: blob ? "" : String(init.body ?? ""), size: blob?.size ?? 0 });
    const a = answers.shift();
    if (!a) throw new Error(`Unexpected request to ${url}`);
    return new Response(JSON.stringify(a.json ?? {}), { status: a.status ?? 200, headers: a.headers });
  });
  return seen;
}

let post: PostInput;
beforeAll(async () => {
  polling.intervalMs = 1;
  const file = path.join(await mkdtemp(path.join(tmpdir(), "social-")), "v.mp4");
  await writeFile(file, Buffer.alloc(1000, 1));
  post = { accessToken: "tok", externalId: "17", file, size: 1000, videoUrl: "https://site.example/v.mp4", title: "A <b> title", caption: "Hello #اردو", visibility: "private" };
});
afterEach(() => vi.unstubAllGlobals());

describe("saved sign-ins", () => {
  it("encrypts tokens, differently each time, and refuses changed ones", () => {
    const sealed = encryptToken("secret-token");
    expect(sealed).not.toContain("secret-token");
    expect(encryptToken("secret-token")).not.toBe(sealed);
    expect(decryptToken(sealed)).toBe("secret-token");
    const bytes = Buffer.from(sealed, "base64");
    bytes[bytes.length - 1] ^= 1;
    expect(() => decryptToken(bytes.toString("base64"))).toThrow(/connect it again/);
  });

  it("only accepts its own, recent state", () => {
    const who = { platform: "TIKTOK" as const, userId: "u1", workspaceId: "w1" };
    const state = signState(who);
    expect(readState(state)).toEqual(who);
    const forged = Buffer.from(JSON.stringify({ ...who, userId: "u2", exp: Date.now() + 1e6 })).toString("base64url");
    expect(readState(`${forged}.${state.split(".")[1]}`)).toBeNull();
    expect(readState("")).toBeNull();
    vi.useFakeTimers({ now: Date.now() + 11 * 60_000 });
    expect(readState(state)).toBeNull();
    vi.useRealTimers();
  });
});

describe("YouTube", () => {
  it("starts an upload, sends the file and returns the link", async () => {
    const seen = platform({ headers: { location: "https://up.example/1" } }, { json: { id: "vid1" } });
    expect(await PROVIDERS.YOUTUBE.publish(post)).toEqual({ id: "vid1", url: "https://www.youtube.com/watch?v=vid1" });
    expect(seen[0].headers.get("x-upload-content-length")).toBe("1000");
    expect(JSON.parse(seen[0].body)).toMatchObject({ snippet: { title: "A b title", description: "Hello #اردو" }, status: { privacyStatus: "private" } });
    expect(seen[1]).toMatchObject({ method: "PUT", url: "https://up.example/1", size: 1000 });
  });

  it("passes on YouTube's reason without the token", async () => {
    platform({ status: 403, json: { error: { message: "Daily limit reached" } } });
    await expect(PROVIDERS.YOUTUBE.publish(post)).rejects.toThrow("YouTube refused: Daily limit reached (403)");
  });
});

describe("Instagram", () => {
  it("waits until the reel is ready, then publishes it", async () => {
    const seen = platform({ json: { id: "c1" } }, { json: { status_code: "IN_PROGRESS" } }, { json: { status_code: "FINISHED" } }, { json: { id: "m1" } }, { json: { permalink: "https://ig.example/reel/1" } });
    expect(await PROVIDERS.INSTAGRAM.publish(post)).toEqual({ id: "m1", url: "https://ig.example/reel/1" });
    expect(JSON.parse(seen[0].body)).toEqual({ media_type: "REELS", video_url: post.videoUrl, caption: post.caption });
    expect(seen[3].url).toMatch(/\/17\/media_publish$/);
    expect(JSON.parse(seen[3].body)).toEqual({ creation_id: "c1" });
  });

  it("counts as published even if the link can't be read", async () => {
    platform({ json: { id: "c1" } }, { json: { status_code: "FINISHED" } }, { json: { id: "m1" } }, { status: 500 });
    expect(await PROVIDERS.INSTAGRAM.publish(post)).toEqual({ id: "m1", url: null });
  });

  it("explains that it can't reach a site that isn't online", async () => {
    const seen = platform();
    await expect(PROVIDERS.INSTAGRAM.publish({ ...post, videoUrl: "http://localhost:9000/v.mp4" })).rejects.toThrow(/must be online/);
    expect(seen).toHaveLength(0);
  });
});

describe("TikTok", () => {
  it("cuts large files so the pieces add up, with the rest in the last one", () => {
    expect(tiktokChunks(1000)).toEqual({ chunkSize: 1000, ranges: [[0, 1000]] });
    const { chunkSize, ranges } = tiktokChunks(100_000_000);
    expect(ranges).toEqual([[0, 32e6], [32e6, 64e6], [64e6, 100e6]]);
    expect(ranges).toHaveLength(Math.floor(100_000_000 / chunkSize));
  });

  it("uploads and waits until the post is complete", async () => {
    const seen = platform({ json: { data: { creator_username: "me", privacy_level_options: ["SELF_ONLY"] } } }, { json: { data: { publish_id: "p1", upload_url: "https://up.example/t" } } }, {}, { json: { data: { status: "PROCESSING_UPLOAD" } } }, { json: { data: { status: "PUBLISH_COMPLETE" } } });
    expect(await PROVIDERS.TIKTOK.publish(post)).toEqual({ id: "p1", url: null });
    expect(JSON.parse(seen[1].body)).toMatchObject({ post_info: { privacy_level: "SELF_ONLY" }, source_info: { source: "FILE_UPLOAD", video_size: 1000, chunk_size: 1000, total_chunk_count: 1 } });
    expect(seen[2].headers.get("content-range")).toBe("bytes 0-999/1000");
  });

  it("refuses a public post before uploading if the account can't make one", async () => {
    const seen = platform({ json: { data: { privacy_level_options: ["SELF_ONLY"] } } });
    await expect(PROVIDERS.TIKTOK.publish({ ...post, visibility: "public" })).rejects.toThrow(/doesn't allow public/);
    expect(seen).toHaveLength(1);
  });

  it("notices sign-in errors sent with a 200", async () => {
    platform({ json: { error: "invalid_grant", error_description: "Code expired" } });
    await expect(PROVIDERS.TIKTOK.exchange("c", "https://api.example/cb")).rejects.toThrow("Code expired");
  });
});
