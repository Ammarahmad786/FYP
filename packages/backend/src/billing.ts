// Stripe subscriptions. Stripe is the source of truth for *which plan* a workspace is on; our
// ledger is the source of truth for *credits*. Webhooks keep the two in sync:
//
//   checkout.session.completed      link the Stripe customer to the workspace
//   customer.subscription.*         plan, status, period, cancel-at-period-end
//   invoice.paid                    start a period: expire leftovers, grant the plan's allowance
//
// Every event is applied idempotently and recorded in BillingEvent, so redeliveries are harmless.

import Stripe from "stripe";
import { PLANS, type PlanTier } from "@creatorsync/core/plans";
import type { PrismaClient, SubscriptionStatus } from "@creatorsync/db";
import { addMonth } from "./accounts";
import { applyPlan, startPeriod } from "./credits";

export interface BillingConfig {
  secretKey: string;
  webhookSecret: string;
  /** Stripe price id → plan. */
  prices: Partial<Record<PlanTier, string>>;
  appUrl: string;
}

let client: Stripe | null = null;
export function stripeClient(secretKey: string): Stripe {
  client ??= new Stripe(secretKey, { maxNetworkRetries: 2, appInfo: { name: "CreatorSync" } });
  return client;
}

export function billingConfigFromEnv(env: Record<string, string | undefined>): BillingConfig | null {
  if (!env.STRIPE_SECRET_KEY) return null;
  return {
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET ?? "",
    prices: { PRO: env.STRIPE_PRICE_PRO, BUSINESS: env.STRIPE_PRICE_BUSINESS, ENTERPRISE: env.STRIPE_PRICE_ENTERPRISE },
    appUrl: env.WEB_ORIGIN?.split(",")[0] ?? "http://localhost:3100",
  };
}

export function planForPrice(cfg: BillingConfig, priceId: string | undefined): PlanTier {
  const hit = (Object.entries(cfg.prices) as [PlanTier, string | undefined][]).find(([, id]) => id && id === priceId);
  return hit?.[0] ?? "FREE";
}

/** Hosted Checkout for a paid plan; the workspace id rides along in metadata. */
export async function createCheckout(
  stripe: Stripe,
  db: PrismaClient,
  cfg: BillingConfig,
  args: { workspaceId: string; tier: PlanTier; email: string },
): Promise<string> {
  const price = cfg.prices[args.tier];
  if (!price) throw Object.assign(new Error(`No Stripe price configured for ${args.tier}`), { statusCode: 400 });
  const sub = await db.subscription.findUnique({ where: { workspaceId: args.workspaceId } });
  if (sub?.providerSubscriptionId) {
    throw Object.assign(new Error("This workspace already has a subscription; change plans from the billing portal"), { statusCode: 409 });
  }
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price, quantity: 1 }],
    ...(sub?.providerCustomerId ? { customer: sub.providerCustomerId } : { customer_email: args.email }),
    client_reference_id: args.workspaceId,
    metadata: { workspaceId: args.workspaceId },
    subscription_data: { metadata: { workspaceId: args.workspaceId } },
    allow_promotion_codes: true,
    success_url: `${cfg.appUrl}/billing?checkout=success`,
    cancel_url: `${cfg.appUrl}/billing?checkout=canceled`,
  });
  return session.url!;
}

export async function createPortal(stripe: Stripe, db: PrismaClient, cfg: BillingConfig, workspaceId: string): Promise<string> {
  const sub = await db.subscription.findUnique({ where: { workspaceId } });
  if (!sub?.providerCustomerId) throw Object.assign(new Error("No billing account yet"), { statusCode: 409 });
  const session = await stripe.billingPortal.sessions.create({ customer: sub.providerCustomerId, return_url: `${cfg.appUrl}/billing` });
  return session.url;
}

const STATUS: Record<Stripe.Subscription.Status, SubscriptionStatus> = {
  active: "ACTIVE",
  trialing: "TRIALING",
  past_due: "PAST_DUE",
  unpaid: "PAST_DUE",
  paused: "PAUSED",
  canceled: "CANCELED",
  incomplete: "INCOMPLETE",
  incomplete_expired: "CANCELED",
};

async function workspaceFor(db: PrismaClient, sub: Stripe.Subscription): Promise<string | null> {
  if (sub.metadata?.workspaceId) return sub.metadata.workspaceId;
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const row = await db.subscription.findFirst({ where: { OR: [{ providerSubscriptionId: sub.id }, { providerCustomerId: customer }] } });
  return row?.workspaceId ?? null;
}

/** Mirrors a Stripe subscription onto the workspace. Ended subscriptions fall back to Free. */
export async function syncSubscription(db: PrismaClient, cfg: BillingConfig, sub: Stripe.Subscription): Promise<{ workspaceId: string; tier: PlanTier } | null> {
  const workspaceId = await workspaceFor(db, sub);
  if (!workspaceId) return null;
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const item = sub.items.data[0];
  const status = STATUS[sub.status];

  if (status === "CANCELED") {
    const now = new Date();
    await applyPlan(db, workspaceId, "FREE", {
      status: "ACTIVE",
      providerCustomerId: customer,
      providerSubscriptionId: null,
      cancelAtPeriodEnd: false,
      currentPeriodStart: now,
      currentPeriodEnd: addMonth(now),
    });
    await startPeriod(db, { workspaceId, key: `downgrade:${sub.id}`, includedSeconds: PLANS.FREE.includedSeconds, note: "subscription ended" });
    return { workspaceId, tier: "FREE" };
  }

  const tier = planForPrice(cfg, item?.price.id);
  await applyPlan(db, workspaceId, tier, {
    status,
    billingProvider: "stripe",
    providerCustomerId: customer,
    providerSubscriptionId: sub.id,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    currentPeriodStart: item ? new Date(item.current_period_start * 1000) : null,
    currentPeriodEnd: item ? new Date(item.current_period_end * 1000) : null,
  });
  return { workspaceId, tier };
}

export function verifyWebhook(stripe: Stripe, cfg: BillingConfig, rawBody: Buffer, signature: string | undefined): Stripe.Event {
  if (!signature || !cfg.webhookSecret) throw Object.assign(new Error("Missing Stripe signature"), { statusCode: 400 });
  try {
    return stripe.webhooks.constructEvent(rawBody, signature, cfg.webhookSecret);
  } catch {
    throw Object.assign(new Error("Invalid Stripe signature"), { statusCode: 400 });
  }
}

/** Applies one verified event. Returns false for duplicates and ignored types. */
export async function handleStripeEvent(stripe: Stripe, db: PrismaClient, cfg: BillingConfig, event: Stripe.Event): Promise<boolean> {
  if (await db.billingEvent.findUnique({ where: { id: event.id } })) return false;
  let handled = true;

  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      if (session.mode === "subscription" && session.subscription) {
        const subId = typeof session.subscription === "string" ? session.subscription : session.subscription.id;
        await syncSubscription(db, cfg, await stripe.subscriptions.retrieve(subId));
      }
      break;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
      await syncSubscription(db, cfg, event.data.object);
      break;
    case "invoice.paid": {
      const invoice = event.data.object;
      const ref = invoice.parent?.subscription_details?.subscription;
      if (!ref) break;
      const sub = typeof ref === "string" ? await stripe.subscriptions.retrieve(ref) : ref;
      const synced = await syncSubscription(db, cfg, sub);
      if (synced && synced.tier !== "FREE") {
        await startPeriod(db, { workspaceId: synced.workspaceId, key: `invoice:${invoice.id}`, includedSeconds: PLANS[synced.tier].includedSeconds, note: `${synced.tier} ${invoice.billing_reason ?? ""}`.trim() });
      }
      break;
    }
    default:
      handled = false;
  }

  await db.billingEvent.create({ data: { id: event.id, type: event.type, payload: JSON.parse(JSON.stringify(event.data.object)) } });
  return handled;
}
