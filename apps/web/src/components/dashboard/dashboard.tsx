"use client";

import Link from "next/link";
import { Plus, Scissors } from "lucide-react";
import { Stagger, StaggerItem } from "@/components/motion";
import { NewProjectDialog } from "@/components/projects/new-project-dialog";
import { TemplateShape } from "@/components/projects/template-picker";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useMe } from "@/hooks/use-me";
import { minutes, shortDate } from "@/lib/billing-format";
import { PLANS } from "@creatorsync/core/plans";
import { TEMPLATES } from "@creatorsync/core/templates";

export function WelcomeBanner() {
  const me = useMe();
  const name = me?.user.name?.split(" ")[0];
  return (
    <section className="relative overflow-hidden rounded-3xl bg-primary p-7 text-primary-foreground sm:p-9">
      <div aria-hidden className="absolute -right-10 -bottom-8 hidden w-80 -rotate-6 space-y-2.5 sm:block">
        {[70, 100, 55].map((w, i) => (
          <span key={w} className="flex gap-2.5" style={{ marginLeft: `${i * 9}%` }}>
            <span className="h-9 rounded-lg bg-foreground/85" style={{ width: `${w / 2}%` }} />
            <span className="h-9 flex-1 rounded-lg bg-white/40" />
          </span>
        ))}
      </div>
      <div className="relative">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{name ? `Hello, ${name}` : "Hello"}</h1>
        <p className="mt-2 max-w-md">Upload a video and start editing. Captions and suggested clips will be waiting for you.</p>
        <div className="mt-7 flex flex-wrap gap-2.5">
          <NewProjectDialog>
            <Button className="h-11 bg-foreground px-5 text-base text-background hover:bg-foreground/85">
              <Plus /> Create new project
            </Button>
          </NewProjectDialog>
          <Button asChild className="h-11 bg-white/45 px-5 text-base text-foreground hover:bg-white/70">
            <Link href="/clipper">
              <Scissors /> Open Clipper
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

export function PlanSummary() {
  const me = useMe();
  if (!me) return <div className="min-h-40 animate-pulse rounded-3xl bg-muted" />;
  const { usage } = me;
  const included = usage.includedSeconds;
  const left = usage.availableSeconds;
  return (
    <section className="flex flex-col rounded-3xl border bg-card p-6" aria-label="Your plan">
      <p className="text-sm text-muted-foreground">Your plan</p>
      <p className="text-2xl font-bold tracking-tight">{usage.admin ? "Administrator" : PLANS[usage.plan].name}</p>
      {included === null ? (
        <p className="mt-3 text-sm">Unlimited minutes and every feature.</p>
      ) : (
        <>
          <p className="mt-4 text-sm tabular-nums">
            <strong>{minutes(left)}</strong> of {minutes(included)} minutes left
          </p>
          <Progress value={(left / Math.max(1, included)) * 100} className="mt-2 h-2" aria-label="Minutes left" />
          <p className="mt-2 text-xs text-muted-foreground">{usage.periodEnd && `Resets ${shortDate(usage.periodEnd)}`}</p>
        </>
      )}
      <Button asChild variant="outline" className="mt-auto h-9 max-lg:mt-5">
        <Link href={usage.admin ? "/admin" : "/billing"}>{usage.admin ? "Open admin" : usage.plan === "FREE" ? "See plans" : "Manage plan"}</Link>
      </Button>
    </section>
  );
}

export function Templates() {
  return (
    <section aria-labelledby="templates">
      <h2 id="templates" className="text-xl font-semibold tracking-tight">
        Start from a template
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">Each one sets the shape, framing and caption style. You can change all of it later.</p>
      <Stagger className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {TEMPLATES.map((t) => (
          <StaggerItem key={t.id} className="h-full">
            <NewProjectDialog template={t.id} label={`New project: ${t.name}`}>
              <button className="flex h-full w-full flex-col rounded-2xl border bg-card p-4 text-left transition duration-300 outline-none hover:-translate-y-1 hover:border-primary hover:shadow-lg hover:shadow-primary/15 focus-visible:ring-2 focus-visible:ring-ring">
                <span className="grid h-28 w-full place-items-center rounded-xl bg-muted">
                  <span className="scale-125">
                    <TemplateShape template={t} />
                  </span>
                </span>
                <span className="mt-4 font-medium">{t.name}</span>
                <span className="mt-0.5 text-xs text-muted-foreground">{t.description}</span>
              </button>
            </NewProjectDialog>
          </StaggerItem>
        ))}
      </Stagger>
    </section>
  );
}
