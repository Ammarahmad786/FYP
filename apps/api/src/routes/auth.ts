import type { FastifyInstance } from "fastify";
import { fromNodeHeaders } from "better-auth/node";
import { z } from "zod";
import { auth, AUTH_BASE_PATH, CLIENT_IP_HEADER, googleEnabled } from "@creatorsync/backend/auth";
import { env } from "@creatorsync/backend/config";
import { emailDelivery } from "@creatorsync/backend/mailer";
import { prisma } from "@creatorsync/db";
import { authenticate, requireRole } from "../auth";

export async function authRoutes(app: FastifyInstance) {
  /** Which sign-in methods this server offers, so the forms never show one that can't work. */
  app.get("/v1/auth/config", async () => ({ mode: env().AUTH_MODE, google: googleEnabled(), email: emailDelivery() }));

  // Sign-up, sign-in, Google, sessions and password reset, handled by Better Auth.
  app.route({
    method: ["GET", "POST"],
    url: `${AUTH_BASE_PATH}/*`,
    handler: async (req, reply) => {
      const headers = fromNodeHeaders(req.headers);
      headers.delete("content-length");
      headers.set(CLIENT_IP_HEADER, req.ip);
      const res = await auth().handler(
        new Request(new URL(req.url, env().WEB_ORIGIN.split(",")[0]), { method: req.method, headers, ...(req.body ? { body: JSON.stringify(req.body) } : {}) }),
      );
      reply.status(res.status);
      res.headers.forEach((value, key) => {
        if (key !== "set-cookie") reply.header(key, value);
      });
      const cookies = res.headers.getSetCookie();
      if (cookies.length) reply.header("set-cookie", cookies);
      return reply.send(res.body ? await res.text() : null);
    },
  });

  app.register(async (authed) => {
    authed.addHook("preHandler", authenticate);

    authed.patch("/v1/me", async (req) => {
      const body = z.object({ name: z.string().trim().min(1).max(80), workspaceName: z.string().trim().min(1).max(80) }).partial().parse(req.body);
      if (body.name) await prisma.user.update({ where: { id: req.principal.userId }, data: { name: body.name } });
      if (body.workspaceName) {
        requireRole(req, "ADMIN");
        await prisma.workspace.update({ where: { id: req.principal.workspaceId }, data: { name: body.workspaceName } });
      }
      return { ok: true };
    });

    /** "Start free": the choice made after signing up. Buying a plan marks it in the checkout route. */
    authed.post("/v1/me/onboarding", async (req) => {
      await prisma.user.updateMany({ where: { id: req.principal.userId, onboardedAt: null }, data: { onboardedAt: new Date() } });
      return { ok: true };
    });
  });
}
