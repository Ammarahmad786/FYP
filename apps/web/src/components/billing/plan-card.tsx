import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { PLANS, type PlanTier } from "@creatorsync/core/plans";
import { cn } from "@/lib/utils";

const FOR: Record<PlanTier, string> = { FREE: "The full editor for short videos", PRO: "For creators who post every week", BUSINESS: "For teams and busy channels", ENTERPRISE: "No limits" };

/** One plan, on the landing page, the welcome step and the plan page. `children` is its button. */
export function PlanCard({ tier, current, children }: { tier: PlanTier; current?: boolean; children?: ReactNode }) {
  const plan = PLANS[tier];
  const featured = tier === "PRO";
  return (
    <div className={cn("relative flex h-full flex-col rounded-2xl border bg-card p-6 transition-shadow hover:shadow-lg hover:shadow-primary/10", featured && "border-2 border-primary shadow-lg shadow-primary/15")}>
      {(current || featured) && <Badge className="absolute -top-2.5 left-6">{current ? "Your plan" : "Most useful"}</Badge>}
      <h3 className="text-lg font-semibold">{plan.name}</h3>
      <p className="text-sm text-muted-foreground">{FOR[tier]}</p>
      <p className="mt-4 text-4xl font-bold tracking-tight tabular-nums">
        {plan.priceUsd === null ? "Custom" : `$${plan.priceUsd}`}
        {!!plan.priceUsd && <span className="text-base font-normal text-muted-foreground"> a month</span>}
      </p>
      <ul className="mt-5 mb-6 flex-1 space-y-2.5 text-sm">
        {plan.features.map((f) => (
          <li key={f} className="flex gap-2.5">
            <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
              <Check className="size-2.5" strokeWidth={4} />
            </span>
            {f}
          </li>
        ))}
      </ul>
      {children}
    </div>
  );
}

export function PaymentsOff() {
  return <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Payments aren&apos;t set up on this server yet, so paid plans can&apos;t be bought here. An administrator can still give you a plan.</p>;
}
