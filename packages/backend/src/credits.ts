// Credit ledger. Every change is an append-only CreditTransaction plus an update of the cached
// totals on Workspace, made inside one transaction that holds the workspace row lock
// (SELECT … FOR UPDATE), so concurrent uploads can never overspend.
//
//   balance   = granted − used (Workspace.creditBalanceSeconds)
//   reserved  = held by uploads that are not yet probed (Workspace.creditReservedSeconds)
//   available = balance − reserved  ← what a new upload may use
//
// CreditTransaction.deltaSeconds is the change in *available*, and balanceAfterSeconds is
// available after the row, so summing deltas always reproduces the spendable balance.
// Idempotency keys make every operation safe to retry (BullMQ retries, Stripe redeliveries).

import { PLANS, type PlanTier } from "@creatorsync/core/plans";
import type { CreditReason, Prisma, PrismaClient } from "@creatorsync/db";

type Tx = Prisma.TransactionClient;

/** Statuses that keep a paid plan's features on (PAST_DUE is Stripe's retry window). */
const ENTITLED = new Set(["ACTIVE", "TRIALING", "PAST_DUE"]);

export class InsufficientCreditsError extends Error {
  readonly statusCode = 402;
  constructor(
    readonly neededSeconds: number,
    readonly availableSeconds: number,
  ) {
    super(
      `This video needs ${fmt(neededSeconds)} of upload credit but only ${fmt(availableSeconds)} is left this month. Upgrade your plan to continue.`,
    );
  }
}

interface Locked {
  balance: number;
  reserved: number;
  /** Enterprise and administrators: usage is recorded but never limited. */
  unlimited: boolean;
}

async function lock(tx: Tx, workspaceId: string): Promise<Locked> {
  const rows = await tx.$queryRaw<{ balance: number; reserved: number }[]>`
    SELECT "creditBalanceSeconds" AS balance, "creditReservedSeconds" AS reserved
    FROM "Workspace" WHERE id = ${workspaceId} FOR UPDATE`;
  if (!rows.length) throw new Error(`Workspace ${workspaceId} not found`);
  const { subscription: sub, owner } = await tx.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: { owner: { select: { role: true } }, subscription: { select: { includedSecondsPerPeriod: true, status: true } } },
  });
  const unlimited = owner.role === "ADMIN" || (!!sub && ENTITLED.has(sub.status) && sub.includedSecondsPerPeriod === null);
  return { balance: rows[0].balance, reserved: rows[0].reserved, unlimited };
}

async function exists(tx: Tx, key: string): Promise<boolean> {
  return !!(await tx.creditTransaction.findUnique({ where: { idempotencyKey: key }, select: { id: true } }));
}

async function append(
  tx: Tx,
  workspaceId: string,
  state: Locked,
  entry: { balance?: number; reserved?: number; reason: CreditReason; key: string; jobId?: string; note?: string },
): Promise<Locked> {
  const next = { ...state, balance: state.balance + (entry.balance ?? 0), reserved: state.reserved + (entry.reserved ?? 0) };
  await tx.creditTransaction.create({
    data: {
      workspaceId,
      deltaSeconds: (entry.balance ?? 0) - (entry.reserved ?? 0),
      balanceAfterSeconds: next.balance - next.reserved,
      reason: entry.reason,
      idempotencyKey: entry.key,
      jobId: entry.jobId,
      note: entry.note,
    },
  });
  await tx.workspace.update({ where: { id: workspaceId }, data: { creditBalanceSeconds: next.balance, creditReservedSeconds: next.reserved } });
  return next;
}

const keys = {
  reserve: (mediaId: string) => `media:${mediaId}:reserve`,
  release: (mediaId: string) => `media:${mediaId}:release`,
  usage: (mediaId: string) => `media:${mediaId}:usage`,
};

/** Holds credit for an upload before it starts (API, 402 when it doesn't fit). */
export async function reserveForMedia(db: PrismaClient, args: { workspaceId: string; mediaId: string; seconds: number }) {
  return db.$transaction(async (tx) => {
    const state = await lock(tx, args.workspaceId);
    if (await exists(tx, keys.reserve(args.mediaId))) return;
    if (state.unlimited) return;
    const available = state.balance - state.reserved;
    if (available < args.seconds) throw new InsufficientCreditsError(args.seconds, Math.max(0, available));
    await append(tx, args.workspaceId, state, { reserved: args.seconds, reason: "RESERVATION", key: keys.reserve(args.mediaId), note: "upload hold" });
  });
}

/**
 * Charges the probed duration once per media file (re-processing is free): releases the hold,
 * then records usage. Throws InsufficientCreditsError if the real file is longer than what's left.
 */
export async function chargeForMedia(db: PrismaClient, args: { workspaceId: string; mediaId: string; seconds: number; jobId?: string }) {
  return db.$transaction(async (tx) => {
    let state = await lock(tx, args.workspaceId);
    if (await exists(tx, keys.usage(args.mediaId))) return { charged: 0, alreadyCharged: true };
    state = await releaseHold(tx, args.workspaceId, args.mediaId, state, "settled at probe");
    const available = state.balance - state.reserved;
    if (!state.unlimited && available < args.seconds) throw new InsufficientCreditsError(args.seconds, Math.max(0, available));
    await append(tx, args.workspaceId, state, { balance: -args.seconds, reason: "USAGE", key: keys.usage(args.mediaId), jobId: args.jobId, note: "source media processed" });
    return { charged: args.seconds, alreadyCharged: false };
  });
}

/** Returns an upload's hold (abandoned upload, unreadable file). No-op if already settled. */
export async function releaseForMedia(db: PrismaClient, args: { workspaceId: string; mediaId: string; note: string }) {
  return db.$transaction(async (tx) => {
    const state = await lock(tx, args.workspaceId);
    await releaseHold(tx, args.workspaceId, args.mediaId, state, args.note);
  });
}

async function releaseHold(tx: Tx, workspaceId: string, mediaId: string, state: Locked, note: string): Promise<Locked> {
  const hold = await tx.creditTransaction.findUnique({ where: { idempotencyKey: keys.reserve(mediaId) } });
  if (!hold || (await exists(tx, keys.release(mediaId)))) return state;
  return append(tx, workspaceId, state, { reserved: hold.deltaSeconds, reason: "RESERVATION_RELEASE", key: keys.release(mediaId), note });
}

/**
 * Starts a billing period: unused allowance expires (no rollover) and the plan's allowance is
 * granted. `key` identifies the period (Stripe invoice id, or workspace + period start).
 */
export async function startPeriod(db: PrismaClient, args: { workspaceId: string; key: string; includedSeconds: number | null; note?: string }) {
  return db.$transaction(async (tx) => {
    let state = await lock(tx, args.workspaceId);
    if (await exists(tx, `period:${args.key}:grant`)) return false;
    if (state.balance !== 0) {
      state = await append(tx, args.workspaceId, state, { balance: -state.balance, reason: "EXPIRY", key: `period:${args.key}:expiry`, note: "previous period" });
    }
    await append(tx, args.workspaceId, state, { balance: args.includedSeconds ?? 0, reason: "PERIOD_GRANT", key: `period:${args.key}:grant`, note: args.note });
    return true;
  });
}

/** Writes the plan's limits onto the workspace subscription (created if missing). */
export async function applyPlan(
  db: PrismaClient | Tx,
  workspaceId: string,
  tier: PlanTier,
  extra: Partial<Prisma.SubscriptionUncheckedCreateInput> = {},
) {
  const plan = PLANS[tier];
  const fields = {
    plan: tier,
    includedSecondsPerPeriod: plan.includedSeconds,
    maxExportHeight: plan.maxExportHeight,
    watermarkRequired: plan.watermarkRequired,
    ...extra,
  };
  return db.subscription.upsert({ where: { workspaceId }, create: { workspaceId, ...fields }, update: fields });
}

export interface Usage {
  plan: PlanTier;
  status: string;
  unlimited: boolean;
  includedSeconds: number | null;
  balanceSeconds: number;
  reservedSeconds: number;
  availableSeconds: number;
  usedSeconds: number;
  periodStart: string | null;
  periodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  maxExportHeight: number;
  watermarkRequired: boolean;
  hasBillingAccount: boolean;
  /** Owned by a platform administrator: every limit is off and no subscription is needed. */
  admin: boolean;
}

/**
 * What a workspace may do right now. The one place plan rules are decided: the API, the worker and
 * the web app all read this. Administrators skip the plan entirely, whatever their subscription says.
 */
export async function getUsage(db: PrismaClient, workspaceId: string): Promise<Usage> {
  const [ws, sub] = await Promise.all([
    db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { creditBalanceSeconds: true, creditReservedSeconds: true, owner: { select: { role: true } } } }),
    db.subscription.findUnique({ where: { workspaceId } }),
  ]);
  const admin = ws.owner.role === "ADMIN";
  const entitled = !sub || ENTITLED.has(sub.status);
  const tier: PlanTier = admin ? "ENTERPRISE" : entitled ? (sub?.plan ?? "FREE") : "FREE";
  const plan = PLANS[tier];
  const limits = !admin && sub && entitled ? sub : null;
  const since = sub?.currentPeriodStart ?? new Date(0);
  const used = await db.creditTransaction.aggregate({ where: { workspaceId, reason: "USAGE", createdAt: { gte: since } }, _sum: { deltaSeconds: true } });
  const includedSeconds = limits ? limits.includedSecondsPerPeriod : plan.includedSeconds;
  return {
    plan: tier,
    status: admin ? "ACTIVE" : (sub?.status ?? "ACTIVE"),
    unlimited: includedSeconds === null,
    includedSeconds,
    balanceSeconds: ws.creditBalanceSeconds,
    reservedSeconds: ws.creditReservedSeconds,
    availableSeconds: Math.max(0, ws.creditBalanceSeconds - ws.creditReservedSeconds),
    usedSeconds: -(used._sum.deltaSeconds ?? 0),
    periodStart: sub?.currentPeriodStart?.toISOString() ?? null,
    periodEnd: admin ? null : (sub?.currentPeriodEnd?.toISOString() ?? null),
    cancelAtPeriodEnd: !admin && (sub?.cancelAtPeriodEnd ?? false),
    maxExportHeight: limits?.maxExportHeight ?? plan.maxExportHeight,
    watermarkRequired: limits?.watermarkRequired ?? plan.watermarkRequired,
    hasBillingAccount: !!sub?.providerCustomerId,
    admin,
  };
}

function fmt(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m} min${s ? ` ${s} s` : ""}` : `${s} s`;
}
