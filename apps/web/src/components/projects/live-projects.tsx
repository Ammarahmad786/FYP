"use client";

import { useEffect, useState } from "react";
import { CloudOff } from "lucide-react";
import { listApiProjects, type ApiProjectSummary } from "@/lib/api";
import { ProjectCard } from "./project-card";

const POLL_MS = 4000;

/** Projects from the API. Polls while anything is processing; quietly hides if the API is down. */
export function LiveProjects({ base = "/studio" }: { base?: "/studio" | "/clipper" }) {
  const [projects, setProjects] = useState<ApiProjectSummary[] | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    let timer: number | undefined;
    let cancelled = false;
    const load = async () => {
      try {
        const list = await listApiProjects();
        if (cancelled) return;
        setProjects(list);
        setOffline(false);
        if (list.some((p) => p.status === "PROCESSING" || p.status === "UPLOADING")) timer = window.setTimeout(load, POLL_MS);
      } catch {
        if (!cancelled) setOffline(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  if (offline) {
    return (
      <p className="mt-8 flex items-center gap-2 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
        <CloudOff className="size-4" /> The CreatorSync API isn&apos;t reachable, so your own videos can&apos;t be shown. Start it with
        <code className="rounded bg-muted px-1">npm run dev:api</code>.
      </p>
    );
  }
  if (!projects) return null;
  if (!projects.length) {
    return base === "/clipper" ? <p className="mt-8 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">No videos yet. Upload one and its clips will appear here.</p> : null;
  }
  return (
    <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {projects.map((p) => (
        <ProjectCard key={p.id} project={p} base={base} />
      ))}
    </div>
  );
}
