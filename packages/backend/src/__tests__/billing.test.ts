import Stripe from "stripe";
import { describe, expect, it } from "vitest";
import { prisma } from "@creatorsync/db";
import { handleStripeEvent, planForPrice, syncSubscription, verifyWebhook, type BillingConfig } from "../billing";
import { applyPlan, getUsage, startPeriod } from "../credits";
import { dbAvailable, makeWorkspace } from "./db";

const online = await dbAvailable();
const cfg: BillingConfig = { secretKey: "sk_test_x", webhookSecret: "whsec_test_secret", prices: { PRO: "price_pro", BUSINESS: "price_biz" }, appUrl: "http://localhost:3100" };
const stripe = new Stripe("sk_test_x");

function subscription(workspaceId: string, over: Partial<{ id: string; status: Stripe.Subscription.Status; price: string; cancel: boolean }> = {}): Stripe.Subscription {
  const now = Math.floor(Date.now() / 1000);
  return {
    id: over.id ?? `sub_${workspaceId}`,
    object: "subscription",
    customer: `cus_${workspaceId}`,
    status: over.status ?? "active",
    cancel_at_period_end: over.cancel ?? false,
    metadata: { workspaceId },
    items: { object: "list", data: [{ price: { id: over.price ?? "price_pro" }, current_period_start: now, current_period_end: now + 30 * 86400 }] },
  } as unknown as Stripe.Subscription;
}

function event(type: string, object: unknown): Stripe.Event {
  return { id: `evt_${Math.random().toString(36).slice(2)}`, object: "event", type, data: { object } } as unknown as Stripe.Event;
}

/** A Stripe client whose subscriptions.retrieve returns fixtures (no network). */
function fakeStripe(subs: Record<string, Stripe.Subscription>): Stripe {
  return { subscriptions: { retrieve: async (id: string) => subs[id] } } as unknown as Stripe;
}

describe("webhook verification", () => {
  it("accepts Stripe-signed payloads and rejects tampered ones", () => {
    const payload = JSON.stringify({ id: "evt_1", object: "event", type: "invoice.paid", data: { object: {} } });
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: cfg.webhookSecret });
    expect(verifyWebhook(stripe, cfg, Buffer.from(payload), header).id).toBe("evt_1");
    expect(() => verifyWebhook(stripe, cfg, Buffer.from(payload.replace("evt_1", "evt_2")), header)).toThrow(/Invalid Stripe signature/);
    expect(() => verifyWebhook(stripe, cfg, Buffer.from(payload), undefined)).toThrow(/Missing/);
  });

  it("maps prices to plans", () => {
    expect(planForPrice(cfg, "price_biz")).toBe("BUSINESS");
    expect(planForPrice(cfg, "price_unknown")).toBe("FREE");
  });
});

describe.skipIf(!online)("Stripe events", () => {
  it("upgrades on checkout, grants the allowance on invoice.paid, ignores redeliveries", async () => {
    const { workspaceId } = await makeWorkspace();
    await applyPlan(prisma, workspaceId, "FREE");
    await startPeriod(prisma, { workspaceId, key: `${workspaceId}:free`, includedSeconds: 600 });
    const sub = subscription(workspaceId);
    const fake = fakeStripe({ [sub.id]: sub });

    await handleStripeEvent(fake, prisma, cfg, event("checkout.session.completed", { mode: "subscription", subscription: sub.id }));
    let u = await getUsage(prisma, workspaceId);
    expect([u.plan, u.maxExportHeight, u.watermarkRequired, u.hasBillingAccount]).toEqual(["PRO", 2160, false, true]);

    const paid = event("invoice.paid", { id: `in_${workspaceId}`, billing_reason: "subscription_create", parent: { subscription_details: { subscription: sub.id } } });
    expect(await handleStripeEvent(fake, prisma, cfg, paid)).toBe(true);
    expect(await handleStripeEvent(fake, prisma, cfg, paid)).toBe(false); // redelivery
    u = await getUsage(prisma, workspaceId);
    expect([u.balanceSeconds, u.includedSeconds]).toEqual([3600, 3600]); // free leftovers expired, Pro granted once
  });

  it("tracks cancel-at-period-end and downgrades to Free when the subscription ends", async () => {
    const { workspaceId } = await makeWorkspace();
    await syncSubscription(prisma, cfg, subscription(workspaceId, { price: "price_biz", cancel: true }));
    expect((await getUsage(prisma, workspaceId)).cancelAtPeriodEnd).toBe(true);

    await handleStripeEvent(fakeStripe({}), prisma, cfg, event("customer.subscription.deleted", subscription(workspaceId, { status: "canceled" })));
    const u = await getUsage(prisma, workspaceId);
    expect([u.plan, u.availableSeconds, u.watermarkRequired]).toEqual(["FREE", 600, true]);
    const row = await prisma.subscription.findUniqueOrThrow({ where: { workspaceId } });
    expect(row.providerSubscriptionId).toBeNull();
  });
});
