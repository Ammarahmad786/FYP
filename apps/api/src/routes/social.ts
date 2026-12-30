import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "@creatorsync/backend/config";
import { enqueuePublish } from "@creatorsync/backend/queues";
import { encryptToken, isConfigured, PROVIDERS, PublishError, readState, redirectUri, signState, SOCIAL_PLATFORMS, type Platform } from "@creatorsync/backend/social";
import { prisma } from "@creatorsync/db";
import { authenticate, requireRole } from "../auth";
import { httpError } from "./uploads";

const NAMES: Record<Platform, string> = { YOUTUBE: "YouTube", INSTAGRAM: "Instagram", TIKTOK: "TikTok" };

const publishBody = z.object({
  exportId: z.string().max(64),
  accountIds: z.array(z.string().max(64)).min(1, "Choose at least one account").max(20),
  title: z.string().trim().min(1, "Add a title").max(100),
  caption: z.string().trim().max(2200),
  visibility: z.enum(["public", "private"]),
});

function platformOf(value: string): Platform {
  const p = value.toUpperCase();
  if (!(SOCIAL_PLATFORMS as readonly string[]).includes(p)) throw httpError(404, "Unknown platform");
  return p as Platform;
}

export async function socialRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);

  app.get("/v1/social", async (req) => {
    const accounts = await prisma.socialAccount.findMany({ where: { workspaceId: req.principal.workspaceId }, orderBy: { createdAt: "asc" }, select: { id: true, platform: true, displayName: true } });
    return { platforms: SOCIAL_PLATFORMS.map((platform) => ({ platform, name: NAMES[platform], configured: isConfigured(platform) })), accounts };
  });

  app.post<{ Params: { platform: string } }>("/v1/social/connect/:platform", async (req) => {
    requireRole(req, "EDITOR");
    const platform = platformOf(req.params.platform);
    if (!isConfigured(platform)) throw httpError(503, `${NAMES[platform]} isn't set up on this site yet`);
    const { userId, workspaceId } = req.principal;
    return { url: PROVIDERS[platform].authorizeUrl(signState({ platform, userId, workspaceId }), redirectUri(platform)) };
  });

  // The platform sends the person back here; they end up on Settings with a message either way.
  app.get<{ Params: { platform: string }; Querystring: { code?: string; state?: string; error?: string } }>("/v1/social/callback/:platform", async (req, reply) => {
    const platform = platformOf(req.params.platform);
    const back = (params: Record<string, string>) => reply.redirect(`${env().WEB_ORIGIN.split(",")[0]}/settings?${new URLSearchParams(params)}#social`);
    const state = readState(req.query.state ?? "");
    const { userId, workspaceId } = req.principal;
    if (!state || state.platform !== platform || state.userId !== userId || state.workspaceId !== workspaceId) return back({ social_error: "That link has expired. Try connecting again." });
    if (!req.query.code) return back({ social_error: `${NAMES[platform]} wasn't connected` });
    try {
      const a = await PROVIDERS[platform].exchange(req.query.code, redirectUri(platform));
      const row = { displayName: a.name, accessTokenEnc: encryptToken(a.accessToken), refreshTokenEnc: a.refreshToken ? encryptToken(a.refreshToken) : null, tokenExpiresAt: a.expiresAt, scopes: a.scopes, connectedById: userId };
      const id = { workspaceId, platform, externalAccountId: a.externalId };
      await prisma.socialAccount.upsert({ where: { workspaceId_platform_externalAccountId: id }, create: { ...id, ...row }, update: row });
      return back({ connected: NAMES[platform] });
    } catch (e) {
      req.log.warn({ platform, reason: e instanceof PublishError ? e.message : (e as Error).name }, "connecting an account failed");
      return back({ social_error: e instanceof PublishError ? e.message : `Couldn't reach ${NAMES[platform]}. Try again.` });
    }
  });

  app.delete<{ Params: { id: string } }>("/v1/social/accounts/:id", async (req, reply) => {
    requireRole(req, "EDITOR");
    const { count } = await prisma.socialAccount.deleteMany({ where: { id: req.params.id, workspaceId: req.principal.workspaceId } });
    if (!count) throw httpError(404, "Account not found");
    return reply.code(204).send();
  });

  // One action, any number of accounts: each gets its own post and job, so one refusal doesn't stop the rest.
  app.post("/v1/publish", async (req, reply) => {
    requireRole(req, "EDITOR");
    const body = publishBody.parse(req.body);
    const { workspaceId, userId } = req.principal;
    const exp = await prisma.export.findFirst({ where: { id: body.exportId, project: { workspaceId, deletedAt: null } }, include: { outputMedia: true, project: { select: { id: true } } } });
    if (!exp) throw httpError(404, "Export not found");
    if (exp.status !== "COMPLETED" || !exp.outputMedia) throw httpError(409, "Wait for the export to finish");
    if (exp.format !== "MP4") throw httpError(400, "Export the video as MP4 to publish it");
    const ids = [...new Set(body.accountIds)];
    const accounts = await prisma.socialAccount.findMany({ where: { id: { in: ids }, workspaceId } });
    if (accounts.length !== ids.length) throw httpError(404, "Account not found");
    if (body.visibility === "private" && accounts.some((a) => a.platform === "INSTAGRAM")) throw httpError(400, "Instagram posts are always public. Choose Everyone, or leave Instagram out.");
    const busy = await prisma.scheduledPost.count({ where: { exportId: exp.id, socialAccountId: { in: ids }, status: { in: ["SCHEDULED", "PUBLISHING"] } } });
    if (busy) throw httpError(409, "This video is already being published there");
    const posts = [];
    for (const account of accounts) {
      const post = await prisma.scheduledPost.create({ data: { workspaceId, socialAccountId: account.id, exportId: exp.id, clipId: exp.clipId, title: body.title, caption: body.caption, hashtags: body.caption.match(/#[\p{L}\p{M}\p{N}_]+/gu) ?? [], scheduledFor: new Date() } });
      await enqueuePublish(prisma, { workspaceId, projectId: exp.project.id, mediaFileId: exp.outputMedia.id, exportId: exp.id, postId: post.id, visibility: body.visibility, requestedById: userId });
      posts.push(post.id);
    }
    return reply.code(202).send({ posts });
  });

  app.get<{ Params: { id: string } }>("/v1/exports/:id/posts", async (req) => {
    const posts = await prisma.scheduledPost.findMany({ where: { exportId: req.params.id, workspaceId: req.principal.workspaceId }, orderBy: { createdAt: "desc" }, include: { socialAccount: { select: { platform: true, displayName: true } } } });
    return { posts: posts.map((p) => ({ id: p.id, accountId: p.socialAccountId, platform: p.socialAccount.platform, account: p.socialAccount.displayName, status: p.status, url: p.externalUrl, error: p.error })) };
  });
}
