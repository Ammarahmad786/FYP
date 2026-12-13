// Account lifecycle that isn't driven by Stripe: first sign-in onboarding and the monthly renewal
// of plans that have no Stripe subscription (Free, and manually provisioned Enterprise).

import { PLANS } from "@creatorsync/core/plans";
import type { PrismaClient } from "@creatorsync/db";
import { applyPlan, releaseForMedia, startPeriod } from "./credits";

export function addMonth(d: Date): Date {
  const next = new Date(d);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
}

/** Creates a personal workspace on the Free plan with its first allowance. Idempotent per user. */
export async function ensurePersonalWorkspace(db: PrismaClient, user: { id: string; name: string | null; email: string }) {
  const existing = await db.workspaceMember.findFirst({ where: { userId: user.id }, orderBy: { joinedAt: "asc" } });
  if (existing) return existing.workspaceId;

  const now = new Date();
  const base = (user.name ?? user.email.split("@")[0]).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "studio";
  const workspace = await db.workspace.create({
    data: {
      name: `${user.name ?? user.email.split("@")[0]}'s Studio`,
      slug: `${base}-${user.id.slice(-6)}`,
      ownerId: user.id,
      members: { create: { userId: user.id, role: "ADMIN" } },
    },
  });
  await applyPlan(db, workspace.id, "FREE", { status: "ACTIVE", billingProvider: "none", currentPeriodStart: now, currentPeriodEnd: addMonth(now) });
  await startPeriod(db, { workspaceId: workspace.id, key: `${workspace.id}:${now.toISOString()}`, includedSeconds: PLANS.FREE.includedSeconds, note: "welcome" });
  return workspace.id;
}

/**
 * Hourly maintenance (run by the worker's scheduler):
 *  - starts a new period for plans without a Stripe subscription whose period ended;
 *  - releases holds of uploads abandoned for more than a day.
 */
export async function runBillingMaintenance(db: PrismaClient, now = new Date()) {
  const due = await db.subscription.findMany({
    where: { providerSubscriptionId: null, currentPeriodEnd: { lte: now }, status: { in: ["ACTIVE", "TRIALING"] } },
  });
  let renewed = 0;
  for (const sub of due) {
    // Catch up whole periods so a long-idle workspace lands on the current one.
    let start = sub.currentPeriodEnd!;
    while (addMonth(start) <= now) start = addMonth(start);
    const end = addMonth(start);
    if (await startPeriod(db, { workspaceId: sub.workspaceId, key: `${sub.workspaceId}:${start.toISOString()}`, includedSeconds: sub.includedSecondsPerPeriod, note: `${sub.plan} renewal` })) renewed++;
    await db.subscription.update({ where: { id: sub.id }, data: { currentPeriodStart: start, currentPeriodEnd: end } });
  }

  const stale = await db.mediaFile.findMany({
    where: { status: "UPLOADING", createdAt: { lt: new Date(now.getTime() - 24 * 3600_000) } },
    select: { id: true, workspaceId: true },
  });
  for (const m of stale) {
    await releaseForMedia(db, { workspaceId: m.workspaceId, mediaId: m.id, note: "upload abandoned" });
    await db.mediaFile.update({ where: { id: m.id }, data: { status: "FAILED", error: "Upload abandoned" } });
  }
  return { renewed, releasedStaleUploads: stale.length };
}
