import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { billingConfigFromEnv, createCheckout, createPortal, handleStripeEvent, stripeClient, verifyWebhook } from "@creatorsync/backend/billing";
import { getUsage } from "@creatorsync/backend/credits";
import { PLANS } from "@creatorsync/core/plans";
import { prisma } from "@creatorsync/db";
import { authenticate, requireRole } from "../auth";
import { httpError } from "./uploads";

function billing() {
  const cfg = billingConfigFromEnv(process.env);
  if (!cfg) throw httpError(503, "Billing is not configured on this server");
  return { cfg, stripe: stripeClient(cfg.secretKey) };
}

export async function billingRoutes(app: FastifyInstance) {
  app.register(async (authed) => {
    authed.addHook("preHandler", authenticate);

    /** The signed-in user, their workspace and its plan usage (sidebar meter, billing page). */
    authed.get("/v1/me", async (req) => {
      const [user, workspace, usage] = await Promise.all([
        prisma.user.findUniqueOrThrow({ where: { id: req.principal.userId }, select: { id: true, email: true, name: true, avatarUrl: true, onboardedAt: true, createdAt: true, accounts: { select: { providerId: true } } } }),
        prisma.workspace.findUniqueOrThrow({ where: { id: req.principal.workspaceId }, select: { id: true, name: true, slug: true } }),
        getUsage(prisma, req.principal.workspaceId),
      ]);
      const { onboardedAt, accounts, ...profile } = user;
      return {
        user: { ...profile, isAdmin: req.principal.isAdmin, onboarded: req.principal.isAdmin || !!onboardedAt, hasPassword: accounts.some((a) => a.providerId === "credential"), hasGoogle: accounts.some((a) => a.providerId === "google") },
        workspace: { ...workspace, role: req.principal.role },
        usage,
        billingEnabled: !!billingConfigFromEnv(process.env),
      };
    });

    authed.get("/v1/billing/transactions", async (req) => {
      const rows = await prisma.creditTransaction.findMany({
        where: { workspaceId: req.principal.workspaceId },
        orderBy: { createdAt: "desc" },
        take: 50,
        select: { id: true, reason: true, deltaSeconds: true, balanceAfterSeconds: true, note: true, createdAt: true },
      });
      return { transactions: rows };
    });

    authed.post("/v1/billing/checkout", async (req) => {
      requireRole(req, "ADMIN");
      const { tier } = z.object({ tier: z.enum(["PRO", "BUSINESS", "ENTERPRISE"]) }).parse(req.body);
      if (req.principal.isAdmin) throw httpError(409, "Administrators already have unlimited access");
      const { cfg, stripe } = billing();
      // Whatever happens at checkout, this person has made their choice: cancelling leaves them on Free.
      await prisma.user.updateMany({ where: { id: req.principal.userId, onboardedAt: null }, data: { onboardedAt: new Date() } });
      return { url: await createCheckout(stripe, prisma, cfg, { workspaceId: req.principal.workspaceId, tier, email: req.principal.email }) };
    });

    authed.post("/v1/billing/portal", async (req) => {
      requireRole(req, "ADMIN");
      const { cfg, stripe } = billing();
      return { url: await createPortal(stripe, prisma, cfg, req.principal.workspaceId) };
    });
  });

  app.get("/v1/plans", async () => ({ plans: Object.values(PLANS) }));

  // Stripe needs the exact bytes it signed, so this route keeps the raw body.
  app.register(async (hooks) => {
    hooks.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    hooks.post("/v1/webhooks/stripe", async (req, reply) => {
      const { cfg, stripe } = billing();
      const event = verifyWebhook(stripe, cfg, req.body as Buffer, req.headers["stripe-signature"] as string | undefined);
      const handled = await handleStripeEvent(stripe, prisma, cfg, event);
      req.log.info({ type: event.type, id: event.id, handled }, "stripe event");
      return reply.send({ received: true });
    });
  });
}
