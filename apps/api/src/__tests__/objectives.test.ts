// Changing a video's background and sound, and publishing: who may do it, and what is stored.
// Runs through the real HTTP app and a real database; the platforms' own servers are faked.

import type { FastifyInstance, InjectOptions } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const WEB = "https://app.creatorsync.test";
Object.assign(process.env, {
  DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://unused",
  SIGNING_SECRET: "test-secret-0123456789-0123456789-ab",
  AUTH_SECRET: "",
  AUTH_MODE: "accounts",
  NODE_ENV: "test",
  LOG_LEVEL: "silent",
  WEB_ORIGIN: WEB,
  API_PUBLIC_URL: "https://api.creatorsync.test",
  COOKIE_DOMAIN: "",
  SMTP_URL: "",
  STRIPE_SECRET_KEY: "",
  GOOGLE_CLIENT_ID: "",
  GOOGLE_CLIENT_SECRET: "",
  TIKTOK_CLIENT_KEY: "ttkey",
  TIKTOK_CLIENT_SECRET: "ttsecret",
});

const { prisma } = await import("@creatorsync/db");
const online = await prisma.$queryRaw`SELECT 1`.then(() => true, () => false);
const run = Math.random().toString(36).slice(2, 8);
let app: FastifyInstance;

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(cookie: string, method: InjectOptions["method"], url: string, body?: unknown) {
  const res = await app.inject({ method, url, headers: { origin: WEB, cookie, ...(body ? { "content-type": "application/json" } : {}) }, payload: body ? JSON.stringify(body) : undefined });
  let json: Json = {};
  try {
    json = res.json();
  } catch {}
  return { status: res.statusCode, json, location: res.headers.location ?? "" };
}

/** A signed-in person with one finished project. */
async function person(name: string) {
  const email = `${name}-${run}@test.local`;
  const res = await app.inject({ method: "POST", url: "/api/auth/sign-up/email", headers: { origin: WEB, "content-type": "application/json" }, payload: JSON.stringify({ name, email, password: `pw-${run}-${run}` }) });
  expect(res.statusCode).toBe(200);
  const cookie = [res.headers["set-cookie"] ?? []].flat().map((c) => c.split(";")[0]).join("; ");
  await call(cookie, "GET", "/v1/projects");
  const user = await prisma.user.findUniqueOrThrow({ where: { email }, include: { memberships: true } });
  const { workspaceId } = user.memberships[0];
  const project = await prisma.project.create({ data: { workspaceId, createdById: user.id, name: `${name}'s video`, status: "READY", editorSettings: { template: "keep-me" } } });
  const file = { workspaceId, projectId: project.id, status: "READY" as const, storageProvider: "LOCAL" as const, bucket: "test", mimeType: "video/mp4", sizeBytes: 10n, durationMs: 1000 };
  const media = await prisma.mediaFile.create({ data: { ...file, kind: "SOURCE_VIDEO", storageKey: `t/${run}/${name}/source.mp4`, width: 100, height: 200, audioCodec: "aac" } });
  await prisma.project.update({ where: { id: project.id }, data: { sourceMediaId: media.id } });
  return { cookie, user, workspaceId, project, media, file };
}
type Person = Awaited<ReturnType<typeof person>>;

describe.skipIf(!online)("background, sound and publishing", () => {
  let amna: Person;
  let bilal: Person;

  beforeAll(async () => {
    const { buildApp } = await import("../app");
    app = await buildApp();
    amna = await person("amna");
    bilal = await person("bilal");
  });
  afterEach(() => vi.unstubAllGlobals());
  afterAll(async () => {
    await app.close();
    const { closeQueues } = (await import("@creatorsync/backend/queues")) as { closeQueues?: () => Promise<void> };
    await closeQueues?.();
    await prisma.$disconnect();
  });

  it("starts one change at a time, and only on your own project", async () => {
    const url = `/v1/projects/${amna.project.id}/treatment`;
    const blur = { background: { kind: "blur" }, sound: "speech" };
    expect((await call(bilal.cookie, "POST", url, blur)).status).toBe(404);
    expect((await call(bilal.cookie, "GET", url)).status).toBe(404);
    expect((await call(amna.cookie, "POST", url, { background: { kind: "color", color: "red;drawtext" }, sound: "all" })).status).toBe(400);
    expect((await call(amna.cookie, "POST", url, { background: { kind: "image", assetId: "nope" }, sound: "all" })).status).toBe(404);
    expect((await call(amna.cookie, "POST", url, blur)).status).toBe(202);
    expect((await call(amna.cookie, "GET", url)).json.job.status).toBe("QUEUED");
    expect((await call(amna.cookie, "POST", url, blur)).status).toBe(409);
    await prisma.processingJob.updateMany({ where: { projectId: amna.project.id }, data: { status: "COMPLETED" } });
  });

  it("plays the treated copy, exports it, and restores the original", async () => {
    const { setTreatment } = await import("@creatorsync/backend/treatment");
    const treated = await prisma.mediaFile.create({ data: { ...amna.file, kind: "TREATED", parentId: amna.media.id, storageKey: `t/${run}/amna/treated.mp4` } });
    await setTreatment(amna.project.id, { background: { kind: "blur" }, sound: "all", mediaId: treated.id, proxyId: null });
    const url = `/v1/projects/${amna.project.id}`;
    expect((await call(amna.cookie, "GET", url)).json.media.proxyUrl).toContain("treated.mp4");
    expect((await call(amna.cookie, "GET", `${url}/treatment`)).json.active).toEqual({ background: { kind: "blur" }, sound: "all" });
    expect((await call(amna.cookie, "POST", `${url}/treatment`, { background: { kind: "none" }, sound: "all" })).status).toBe(200);
    expect((await call(amna.cookie, "GET", `${url}/treatment`)).json.active).toBeNull();
    // Other settings of the project are left alone.
    expect((await prisma.project.findUniqueOrThrow({ where: { id: amna.project.id } })).editorSettings).toEqual({ template: "keep-me" });
  });

  it("connects an account only for the person who asked", async () => {
    expect((await call(amna.cookie, "POST", "/v1/social/connect/instagram")).status).toBe(503);
    expect((await call(amna.cookie, "POST", "/v1/social/connect/myspace")).status).toBe(404);
    const { url } = (await call(amna.cookie, "POST", "/v1/social/connect/tiktok")).json;
    const state = new URL(url).searchParams.get("state")!;
    expect(new URL(url).searchParams.get("redirect_uri")).toBe("https://api.creatorsync.test/v1/social/callback/tiktok");

    const back = `/v1/social/callback/tiktok?code=abc&state=${encodeURIComponent(state)}`;
    expect((await call(bilal.cookie, "GET", back)).location).toContain("social_error");
    expect((await call(amna.cookie, "GET", "/v1/social/callback/tiktok?code=abc&state=fake.fake")).location).toContain("social_error");
    expect(await prisma.socialAccount.count({ where: { workspaceId: { in: [amna.workspaceId, bilal.workspaceId] } } })).toBe(0);

    const answers = [{ access_token: "tt-access", refresh_token: "tt-refresh", expires_in: 86400, scope: "user.info.basic,video.publish" }, { data: { user: { open_id: `open-${run}`, display_name: "Amna" } } }];
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(answers.shift())));
    expect((await call(amna.cookie, "GET", back)).location).toBe(`${WEB}/settings?connected=TikTok#social`);
    const saved = await prisma.socialAccount.findFirstOrThrow({ where: { workspaceId: amna.workspaceId } });
    expect(JSON.stringify(saved)).not.toMatch(/tt-access|tt-refresh/);
    const listed = await call(amna.cookie, "GET", "/v1/social");
    expect(listed.json.accounts).toEqual([{ id: saved.id, platform: "TIKTOK", displayName: "Amna" }]);
    expect((await call(bilal.cookie, "GET", "/v1/social")).json.accounts).toEqual([]);
  });

  it("publishes your own export to your own accounts, once", async () => {
    const account = await prisma.socialAccount.findFirstOrThrow({ where: { workspaceId: amna.workspaceId } });
    const second = await prisma.socialAccount.create({ data: { workspaceId: amna.workspaceId, platform: "YOUTUBE", externalAccountId: `yt-${run}`, displayName: "Channel", accessTokenEnc: "x", connectedById: amna.user.id } });
    const makeExport = async (p: Person, format: "MP4" | "WEBM") => {
      const output = await prisma.mediaFile.create({ data: { ...p.file, kind: "RENDER", storageKey: `t/${run}/${Math.random()}.mp4` } });
      return prisma.export.create({ data: { projectId: p.project.id, requestedById: p.user.id, format, status: "COMPLETED", outputMediaId: output.id } });
    };
    const mine = await makeExport(amna, "MP4");
    const theirs = await makeExport(bilal, "MP4");
    const body = { exportId: mine.id, accountIds: [account.id, second.id], title: "Title", caption: "Text #اردو #fyp", visibility: "private" };
    expect((await call(bilal.cookie, "POST", "/v1/publish", body)).status).toBe(404);
    expect((await call(bilal.cookie, "POST", "/v1/publish", { ...body, exportId: theirs.id })).status).toBe(404);
    expect((await call(amna.cookie, "POST", "/v1/publish", { ...body, exportId: (await makeExport(amna, "WEBM")).id })).status).toBe(400);
    // "Only me" must never reach Instagram, where every post is public.
    const insta = await prisma.socialAccount.create({ data: { workspaceId: amna.workspaceId, platform: "INSTAGRAM", externalAccountId: `ig-${run}`, displayName: "@a", accessTokenEnc: "x", connectedById: amna.user.id } });
    expect((await call(amna.cookie, "POST", "/v1/publish", { ...body, accountIds: [insta.id] })).status).toBe(400);
    expect((await call(amna.cookie, "POST", "/v1/publish", body)).json.posts).toHaveLength(2);
    expect((await call(amna.cookie, "POST", "/v1/publish", body)).status).toBe(409);
    const { posts } = (await call(amna.cookie, "GET", `/v1/exports/${mine.id}/posts`)).json;
    expect(posts.map((p: Json) => p.platform).sort()).toEqual(["TIKTOK", "YOUTUBE"]);
    expect((await call(bilal.cookie, "GET", `/v1/exports/${mine.id}/posts`)).json.posts).toEqual([]);
    expect((await prisma.scheduledPost.findFirstOrThrow({ where: { exportId: mine.id } })).hashtags).toEqual(["#اردو", "#fyp"]);
    expect((await call(bilal.cookie, "DELETE", `/v1/social/accounts/${account.id}`)).status).toBe(404);
    expect((await call(amna.cookie, "DELETE", `/v1/social/accounts/${second.id}`)).status).toBe(204);
  });
});
