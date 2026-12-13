"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Check, ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { refreshMe, useMe } from "@/hooks/use-me";
import { getTransactions, openPortal, startCheckout } from "@/lib/api";
import { minutes, shortDate } from "@/lib/billing-format";
import { PLAN_ORDER, PLANS, type PlanTier } from "@creatorsync/core/plans";
import { cn } from "@/lib/utils";

const REASON_LABEL: Record<string, string> = {
  PERIOD_GRANT: "Monthly allowance",
  EXPIRY: "Unused minutes expired",
  RESERVATION: "Held for upload",
  RESERVATION_RELEASE: "Hold released",
  USAGE: "Video processed",
  TOP_UP: "Top-up",
  REFUND: "Refund",
  ADJUSTMENT: "Adjustment",
};

type Tx = Awaited<ReturnType<typeof getTransactions>>[number];

export function BillingView() {
  const me = useMe();
  const params = useSearchParams();
  const [txs, setTxs] = useState<Tx[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    void getTransactions().then(setTxs, () => setTxs([]));
  }, []);

  // Back from Stripe Checkout: the webhook may land a moment after the redirect.
  const checkout = params.get("checkout");
  useEffect(() => {
    if (checkout === "success") {
      toast.success("Subscription active", { description: "Your new allowance is available now." });
      const t = window.setTimeout(refreshMe, 2500);
      return () => window.clearTimeout(t);
    }
    if (checkout === "canceled") toast("Checkout canceled");
  }, [checkout]);

  const go = async (key: string, fn: () => Promise<{ url: string }>) => {
    setBusy(key);
    try {
      window.location.href = (await fn()).url;
    } catch (e) {
      toast.error("Billing is unavailable", { description: (e as Error).message });
      setBusy(null);
    }
  };

  if (!me) return <div className="mt-8 h-40 animate-pulse rounded-xl border bg-muted/20" />;
  const { usage } = me;
  const admin = me.workspace.role === "ADMIN";
  const used = usage.includedSeconds === null ? usage.usedSeconds : Math.max(0, usage.includedSeconds - usage.availableSeconds);

  return (
    <div className="mt-8 space-y-10">
      <section className="grid gap-4 rounded-xl border bg-card p-5 md:grid-cols-[1fr_auto] md:items-center">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-lg font-semibold">{PLANS[usage.plan].name}</span>
            {usage.status !== "ACTIVE" && <Badge variant="destructive">{usage.status.replace("_", " ").toLowerCase()}</Badge>}
            {usage.cancelAtPeriodEnd && <Badge variant="outline">Cancels {shortDate(usage.periodEnd)}</Badge>}
          </div>
          {usage.includedSeconds === null ? (
            <p className="mt-1 text-sm text-muted-foreground">Unlimited minutes · {minutes(usage.usedSeconds)} min processed this period</p>
          ) : (
            <>
              <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                {minutes(used)} of {minutes(usage.includedSeconds)} minutes used · {minutes(usage.availableSeconds)} left
                {usage.reservedSeconds > 0 && ` (${minutes(usage.reservedSeconds)} held for uploads in progress)`}
              </p>
              <Progress value={(used / Math.max(1, usage.includedSeconds)) * 100} className="mt-3 h-2 max-w-md" />
            </>
          )}
          <p className="mt-2 text-xs text-muted-foreground">
            {usage.periodEnd ? `Current period ${shortDate(usage.periodStart)} – ${shortDate(usage.periodEnd)}. Unused minutes don't roll over.` : null}
          </p>
        </div>
        {usage.hasBillingAccount && admin && (
          <Button variant="outline" disabled={busy === "portal"} onClick={() => go("portal", openPortal)}>
            {busy === "portal" ? <Loader2 className="animate-spin" /> : <ExternalLink />} Manage subscription
          </Button>
        )}
      </section>

      {!me.billingEnabled && (
        <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
          Stripe isn&apos;t configured on this server (set <code>STRIPE_SECRET_KEY</code> and the price ids), so plans can&apos;t be purchased here.
        </p>
      )}

      <section>
        <h2 className="text-sm font-medium text-muted-foreground">Plans</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {PLAN_ORDER.map((tier) => (
            <PlanCard
              key={tier}
              tier={tier}
              current={usage.plan === tier}
              busy={busy === tier}
              disabled={!me.billingEnabled || !admin || usage.hasBillingAccount}
              onChoose={() =>
                tier === "ENTERPRISE"
                  ? (window.location.href = "mailto:sales@creatorsync.app?subject=CreatorSync%20Enterprise")
                  : go(tier, () => startCheckout(tier as Exclude<PlanTier, "FREE">))
              }
            />
          ))}
        </div>
        {usage.hasBillingAccount && <p className="mt-2 text-xs text-muted-foreground">To switch plans, use Manage subscription.</p>}
      </section>

      <section>
        <h2 className="text-sm font-medium text-muted-foreground">Credit history</h2>
        <div className="mt-3 overflow-hidden rounded-xl border">
          <table className="w-full text-sm">
            <thead className="bg-muted/30 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Event</th>
                <th className="px-3 py-2 text-right font-medium">Change</th>
                <th className="hidden px-3 py-2 text-right font-medium sm:table-cell">Available after</th>
              </tr>
            </thead>
            <tbody>
              {txs === null && (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                    Loading…
                  </td>
                </tr>
              )}
              {txs?.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-6 text-center text-muted-foreground">
                    No credit activity yet.
                  </td>
                </tr>
              )}
              {txs?.map((t) => (
                <tr key={t.id} className="border-t">
                  <td className="px-3 py-2 text-muted-foreground tabular-nums">{new Date(t.createdAt).toLocaleString("en", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                  <td className="px-3 py-2">
                    {REASON_LABEL[t.reason] ?? t.reason}
                    {t.note && <span className="text-muted-foreground"> · {t.note}</span>}
                  </td>
                  <td className={cn("px-3 py-2 text-right font-mono tabular-nums", t.deltaSeconds > 0 ? "text-emerald-400" : t.deltaSeconds < 0 ? "text-foreground" : "text-muted-foreground")}>
                    {t.deltaSeconds > 0 ? "+" : t.deltaSeconds < 0 ? "−" : ""}
                    {minutes(Math.abs(t.deltaSeconds))} min
                  </td>
                  <td className="hidden px-3 py-2 text-right font-mono text-muted-foreground tabular-nums sm:table-cell">{minutes(t.balanceAfterSeconds)} min</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function PlanCard({ tier, current, busy, disabled, onChoose }: { tier: PlanTier; current: boolean; busy: boolean; disabled: boolean; onChoose: () => void }) {
  const plan = PLANS[tier];
  return (
    <div className={cn("flex flex-col rounded-xl border bg-card p-4", current && "border-primary/60 ring-1 ring-primary/30")}>
      <div className="flex items-center justify-between">
        <span className="font-semibold">{plan.name}</span>
        {current && <Badge>Current</Badge>}
      </div>
      <div className="mt-2 text-2xl font-semibold tabular-nums">
        {plan.priceUsd === null ? "Custom" : `$${plan.priceUsd}`}
        {plan.priceUsd ? <span className="text-sm font-normal text-muted-foreground"> /month</span> : null}
      </div>
      <ul className="mt-4 flex-1 space-y-1.5 text-sm">
        {plan.features.map((f) => (
          <li key={f} className="flex gap-2">
            <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <span className="text-muted-foreground">{f}</span>
          </li>
        ))}
      </ul>
      {tier !== "FREE" && !current && (
        <Button className="mt-4 w-full" variant={tier === "PRO" ? "default" : "outline"} disabled={(disabled && tier !== "ENTERPRISE") || busy} onClick={onChoose}>
          {busy && <Loader2 className="animate-spin" />} {tier === "ENTERPRISE" ? "Contact sales" : `Upgrade to ${plan.name}`}
        </Button>
      )}
    </div>
  );
}
