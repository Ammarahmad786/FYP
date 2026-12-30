// The publishing step against a real database, with the platform's servers faked.

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type { StepContext } from "../lib/step";

const dir = mkdtempSync(path.join(tmpdir(), "publish-"));
Object.assign(process.env, {
  DATABASE_URL: process.env.DATABASE_URL ?? "postgresql://unused",
  SIGNING_SECRET: "test-secret-0123456789-0123456789-ab",
  AUTH_SECRET: "",
  STORAGE_DRIVER: "local",
  STORAGE_LOCAL_DIR: path.join(dir, "storage"),
  GOOGLE_CLIENT_ID: "gid",
  GOOGLE_CLIENT_SECRET: "gsecret",
});

const { prisma } = await import("@creatorsync/db");
const { storage } = await import("@creatorsync/backend/storage");
const { decryptToken, encryptToken } = await import("@creatorsync/backend/social");
const { publishPost } = await import("../steps/publish");
const online = await prisma.$queryRaw`SELECT 1`.then(() => true, () => false);

async function makePost(expiresAt: Date) {
  const id = Math.random().toString(36).slice(2, 10);
  const user = await prisma.user.create({ data: { authId: `pub-${id}`, email: `pub-${id}@test.local` } });
  const { id: workspaceId } = await prisma.workspace.create({ data: { name: "T", slug: `pub-${id}`, ownerId: user.id } });
  const project = await prisma.project.create({ data: { workspaceId, createdById: user.id, name: "P" } });
  const file = path.join(dir, `${id}.mp4`);
  writeFileSync(file, "video");
  const storageKey = `t/${id}.mp4`;
  await storage().putFile(storageKey, file, "video/mp4");
  const media = await prisma.mediaFile.create({ data: { workspaceId, projectId: project.id, kind: "RENDER", status: "READY", storageProvider: "LOCAL", bucket: "t", storageKey, mimeType: "video/mp4" } });
  const exp = await prisma.export.create({ data: { projectId: project.id, requestedById: user.id, format: "MP4", status: "COMPLETED", outputMediaId: media.id } });
  const account = await prisma.socialAccount.create({ data: { workspaceId, platform: "YOUTUBE", externalAccountId: id, displayName: "C", accessTokenEnc: encryptToken("old"), refreshTokenEnc: encryptToken("refresh"), tokenExpiresAt: expiresAt, connectedById: user.id } });
  const post = await prisma.scheduledPost.create({ data: { workspaceId, socialAccountId: account.id, exportId: exp.id, title: "T", caption: "C", scheduledFor: new Date() } });
  const ctx = { data: { step: "publish_post", workspaceId, projectId: project.id, mediaFileId: media.id, postId: post.id, visibility: "private" }, scratch: dir, progress: () => {}, log: () => {} } as unknown as StepContext;
  return { ctx, post, account };
}

describe.skipIf(!online)("publish_post", () => {
  afterEach(() => vi.unstubAllGlobals());
  afterAll(() => prisma.$disconnect());

  it("renews an old sign-in, publishes, and never posts the same video twice", async () => {
    const { ctx, post, account } = await makePost(new Date(Date.now() - 1000));
    const sent: { url: string; auth: string | null }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      sent.push({ url, auth: new Headers(init.headers).get("authorization") });
      if (url.includes("oauth2")) return Response.json({ access_token: "new", expires_in: 3600 });
      if (url.includes("uploadType")) return new Response("{}", { headers: { location: "https://up.example" } });
      return Response.json({ id: "v1" });
    });
    await publishPost(ctx);
    expect(sent[1].auth).toBe("Bearer new");
    expect(await prisma.scheduledPost.findUnique({ where: { id: post.id } })).toMatchObject({ status: "PUBLISHED", externalUrl: "https://www.youtube.com/watch?v=v1" });
    const saved = await prisma.socialAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect([decryptToken(saved.accessTokenEnc), decryptToken(saved.refreshTokenEnc!)]).toEqual(["new", "refresh"]);

    await expect(publishPost(ctx)).rejects.toThrow(/Check the account/);
    expect(sent).toHaveLength(3);
  });

  it("explains a refusal and a lost connection", async () => {
    const refused = await makePost(new Date(Date.now() + 1e7));
    vi.stubGlobal("fetch", async () => Response.json({ error: { message: "Quota exceeded" } }, { status: 403 }));
    await expect(publishPost(refused.ctx)).rejects.toThrow("Quota exceeded");
    const lost = await makePost(new Date(Date.now() + 1e7));
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("fetch failed");
    });
    await expect(publishPost(lost.ctx)).rejects.toThrow(/connection was lost/);
  });
});
