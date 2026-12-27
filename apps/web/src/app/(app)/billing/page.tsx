import { Suspense } from "react";
import type { Metadata } from "next";
import { BillingView } from "@/components/billing/billing-view";

export const metadata: Metadata = { title: "Plan and usage" };

export default function BillingPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <h1 className="text-2xl font-semibold tracking-tight">Plan and usage</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Your minutes are used when you upload a video. Editing and exporting never use any.
      </p>
      {/* useSearchParams (Checkout return) needs a Suspense boundary under cacheComponents. */}
      <Suspense fallback={<div className="mt-8 h-40 animate-pulse rounded-xl border bg-muted/20" />}>
        <BillingView />
      </Suspense>
    </div>
  );
}
