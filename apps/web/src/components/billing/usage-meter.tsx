"use client";

import Link from "next/link";
import { Progress } from "@/components/ui/progress";
import { useMe } from "@/hooks/use-me";
import { PLANS } from "@creatorsync/core/plans";
import { minutes, shortDate } from "@/lib/billing-format";

/** Sidebar card: plan, minutes used this period and when they reset. */
export function UsageMeter() {
  const me = useMe();
  if (!me) return <div className="mt-auto h-[84px] animate-pulse rounded-lg border bg-muted/20" />;
  const { usage } = me;
  if (usage.admin) {
    return (
      <div className="mt-auto rounded-xl border bg-card p-3 text-xs">
        <div className="font-medium">Unlimited access</div>
        <p className="mt-1 text-muted-foreground">{minutes(usage.usedSeconds)} min processed</p>
      </div>
    );
  }
  const included = usage.includedSeconds;
  const used = included === null ? usage.usedSeconds : included - usage.availableSeconds;
  return (
    <Link href="/billing" className="mt-auto block rounded-xl border bg-card p-3 text-xs transition hover:border-primary/50">
      <div className="flex items-center justify-between">
        <span className="font-medium">{PLANS[usage.plan].name} plan</span>
        <span className="text-muted-foreground tabular-nums">
          {included === null ? `${minutes(used)} min used` : `${minutes(Math.max(0, used))}/${minutes(included)} min`}
        </span>
      </div>
      {included !== null && <Progress value={Math.min(100, (Math.max(0, used) / Math.max(1, included)) * 100)} className="mt-2 h-1.5" />}
      <p className="mt-2 text-muted-foreground">
        {usage.periodEnd && `${usage.cancelAtPeriodEnd ? "Ends" : "Resets"} ${shortDate(usage.periodEnd)}`}
      </p>
    </Link>
  );
}
