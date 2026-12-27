// Platform administration: who uses CreatorSync, on which plan, and access control. Project contents
// stay private to their owners; administrators only see counts.

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { addMonth } from "@creatorsync/backend/accounts";
import { applyPlan, getUsage, startPeriod } from "@creatorsync/backend/credits";
import { PLANS } from "@creatorsync/core/plans";
import { prisma } from "@creatorsync/db";
import { authenticate, requireAdmin } from "../auth";
import { httpError } from "./uploads";

const PAGE = 50;

export async function adminRoutes(app: FastifyInstance) {
  app.addHook("preHandler", authenticate);
  app.addHook("preHandler", requireAdmin);

  app.get("/v1/admin/stats", async () => {
    const since = new Date(Date.now() - 30 * 24 * 3600_000);
    const [users, newUsers, projects, exports, failedJobs, plans, processed] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { createdAt: { gte: since } } }),
      prisma.project.count({ where: { deletedAt: null } }),
      prisma.export.count({ where: { createdAt: { gte: since }, status: "COMPLETED" } }),
      prisma.processingJob.count({ where: { queuedAt: { gte: since }, status: "FAILED" } }),
      prisma.subscription.groupBy({ by: ["plan"], _count: true, where: { workspace: { owner: { role: "USER" } } } }),
      prisma.creditTransaction.aggregate({ where: { reason: "USAGE", createdAt: { gte: since } }, _sum: { deltaSeconds: true } }),
    ]);
    return {
      users,
      newUsers,
      projects,
      exports,
      failedJobs,
      processedSeconds: -(processed._sum.deltaSeconds ?? 0),
      plans: Object.fromEntries(plans.map((p) => [p.plan, p._count])),
    };
  });

  app.get("/v1/admin/users", async (req) => {
    const { q, page } = z.object({ q: z.string().trim().max(120).default(""), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
    const where = q ? { OR: [{ email: { contains: q, mode: "insensitive" as const } }, { name: { contains: q, mode: "insensitive" as const } }] } : {};
    const [total, rows] = await Promise.all([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * PAGE,
        take: PAGE,
        include: { ownedWorkspaces: { include: { subscription: true, _count: { select: { projects: { where: { deletedAt: null } } } } }, take: 1, orderBy: { createdAt: "asc" } } },
      }),
    ]);
    const users = await Promise.all(
      rows.map(async (u) => {
        const ws = u.ownedWorkspaces[0];
        const usage = ws ? await getUsage(prisma, ws.id) : null;
        return {
          id: u.id,
          email: u.email,
          name: u.name,
          role: u.role,
          createdAt: u.createdAt.toISOString(),
          suspended: !!u.suspendedAt,
          projects: ws?._count.projects ?? 0,
          plan: usage?.plan ?? "FREE",
          usedSeconds: usage?.usedSeconds ?? 0,
          paidThroughStripe: !!ws?.subscription?.providerSubscriptionId,
        };
      }),
    );
    return { users, total, pageSize: PAGE };
  });

  app.patch<{ Params: { id: string } }>("/v1/admin/users/:id", async (req) => {
    const body = z.object({ plan: z.enum(["FREE", "PRO", "BUSINESS", "ENTERPRISE"]), suspended: z.boolean() }).partial().strict().parse(req.body);
    const user = await prisma.user.findUnique({ where: { id: req.params.id }, include: { ownedWorkspaces: { include: { subscription: true }, take: 1, orderBy: { createdAt: "asc" } } } });
    if (!user) throw httpError(404, "User not found");
    if (user.role === "ADMIN") throw httpError(409, "Administrators have unlimited access and can't be changed here");

    if (body.suspended !== undefined) {
      await prisma.user.update({ where: { id: user.id }, data: { suspendedAt: body.suspended ? new Date() : null } });
      if (body.suspended) await prisma.authSession.deleteMany({ where: { userId: user.id } });
    }
    if (body.plan) {
      const ws = user.ownedWorkspaces[0];
      if (!ws) throw httpError(409, "This person hasn't signed in yet");
      // Stripe owns a paid subscription: changing it here would be overwritten by its next event.
      if (ws.subscription?.providerSubscriptionId) throw httpError(409, "This plan is paid through Stripe. Change it in Stripe.");
      if (ws.subscription?.plan !== body.plan) {
        const now = new Date();
        await applyPlan(prisma, ws.id, body.plan, { status: "ACTIVE", billingProvider: "none", currentPeriodStart: now, currentPeriodEnd: addMonth(now), cancelAtPeriodEnd: false });
        await startPeriod(prisma, { workspaceId: ws.id, key: `admin:${ws.id}:${now.toISOString()}`, includedSeconds: PLANS[body.plan].includedSeconds, note: `${PLANS[body.plan].name} plan set by an administrator` });
      }
    }
    return { ok: true };
  });
}
