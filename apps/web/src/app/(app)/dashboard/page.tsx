import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PlanSummary, Templates, WelcomeBanner } from "@/components/dashboard/dashboard";
import { LiveProjects } from "@/components/projects/live-projects";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <div className="mx-auto max-w-6xl space-y-12 px-4 py-8 md:px-8">
      <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
        <WelcomeBanner />
        <PlanSummary />
      </div>
      <section aria-labelledby="recent">
        <div className="flex items-end justify-between">
          <h2 id="recent" className="text-xl font-semibold tracking-tight">
            Recent projects
          </h2>
          <Link href="/projects" className="group flex items-center gap-1 text-sm font-medium underline-offset-4 hover:underline">
            All my projects <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>
        <LiveProjects limit={3} />
      </section>
      <Templates />
    </div>
  );
}
