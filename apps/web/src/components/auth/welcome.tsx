"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Loader2 } from "lucide-react";
import { PaymentsOff, PlanCard } from "@/components/billing/plan-card";
import { Stagger, StaggerItem } from "@/components/motion";
import { Button } from "@/components/ui/button";
import { refreshMe, useMe } from "@/hooks/use-me";
import { startCheckout, startFree } from "@/lib/api";
import { PLANS, PUBLIC_PLANS, type PlanTier } from "@creatorsync/core/plans";
import { FormError } from "./fields";

/** The step after signing up: start free, or buy a plan. */
export function Welcome() {
  const me = useMe();
  const router = useRouter();
  const wanted = useSearchParams().get("plan");
  const [busy, setBusy] = useState<PlanTier | null>(null);
  const [error, setError] = useState<string | null>(null);

  const done = !!me && (me.user.isAdmin || me.user.onboarded);
  useEffect(() => {
    if (done) router.replace("/dashboard");
  }, [done, router]);

  const choose = async (tier: PlanTier) => {
    setBusy(tier);
    setError(null);
    try {
      if (tier === "FREE") {
        await startFree();
        refreshMe();
        router.replace("/dashboard");
      } else window.location.assign((await startCheckout(tier)).url);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  if (!me || done) return <Loader2 className="mx-auto mt-32 size-6 animate-spin text-primary" aria-label="Loading" />;
  return (
    <>
      <div className="text-center">
        <h1 className="text-4xl font-bold tracking-tight">{me.user.name ? `Welcome, ${me.user.name.split(" ")[0]}` : "Welcome"}</h1>
        <p className="mt-2 text-muted-foreground">Start free, or choose a plan. You can change this at any time.</p>
      </div>
      <Stagger className="mt-12 grid gap-5 lg:grid-cols-3">
        {PUBLIC_PLANS.map((tier) => (
          <StaggerItem key={tier} className="h-full">
            <PlanCard tier={tier}>
              <Button className="h-11 w-full text-base" variant={tier === (wanted ?? "FREE") ? "default" : "outline"} disabled={!!busy || (tier !== "FREE" && !me.billingEnabled)} onClick={() => void choose(tier)}>
                {busy === tier ? <Loader2 className="animate-spin" /> : null}
                {tier === "FREE" ? "Start free" : `Buy ${PLANS[tier].name}`}
                {busy !== tier && <ArrowRight />}
              </Button>
            </PlanCard>
          </StaggerItem>
        ))}
      </Stagger>
      <div className="mx-auto mt-6 max-w-xl space-y-3 text-center">
        <FormError>{error}</FormError>
        {!me.billingEnabled && <PaymentsOff />}
      </div>
    </>
  );
}
