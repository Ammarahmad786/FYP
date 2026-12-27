import { Suspense } from "react";
import type { Metadata } from "next";
import { Welcome } from "@/components/auth/welcome";
import { AccountButton } from "@/components/billing/account-button";
import { BrandMark } from "@/components/brand-mark";

export const metadata: Metadata = { title: "Choose how to start" };

export default function WelcomePage() {
  return (
    <div className="min-h-svh px-5 py-6 sm:px-10">
      <header className="flex items-center justify-between">
        <BrandMark />
        <AccountButton compact />
      </header>
      <main className="mx-auto max-w-5xl py-14">
        <Suspense>
          <Welcome />
        </Suspense>
      </main>
    </div>
  );
}
