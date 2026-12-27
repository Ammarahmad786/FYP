"use client";

import { useEffect, useState } from "react";
import { Clapperboard, CloudOff } from "lucide-react";
import { listApiProjects, type ApiProjectSummary } from "@/lib/api";
import { Stagger, StaggerItem } from "@/components/motion";
import { Input } from "@/components/ui/input";
import { NewProjectDialog } from "./new-project-dialog";
import { ProjectCard } from "./project-card";

const POLL_MS = 4000;

/** Projects from the API. Polls while anything is processing; keeps trying if the API is down. */
export function LiveProjects({ base = "/studio", limit }: { base?: "/studio" | "/clipper"; limit?: number }) {
  const [projects, setProjects] = useState<ApiProjectSummary[] | null>(null);
  const [query, setQuery] = useState("");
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
        if (cancelled) return;
        setOffline(true);
        timer = window.setTimeout(load, POLL_MS);
      }
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);

  if (offline && !projects) {
    return (
      <p className="mt-6 flex items-center gap-2 rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
        <CloudOff className="size-4" /> CreatorSync&apos;s server can&apos;t be reached, so your videos can&apos;t be shown. Trying again…
      </p>
    );
  }
  if (!projects) {
    return (
      <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy aria-label="Loading projects">
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="aspect-[4/3] animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
    );
  }
  if (!projects.length) {
    return (
      <div className="mt-6 grid place-items-center gap-3 rounded-2xl border border-dashed px-6 py-14 text-center">
        <Clapperboard className="size-8 text-primary" />
        <p className="font-medium">No videos yet</p>
        <p className="max-w-sm text-sm text-muted-foreground">{base === "/clipper" ? "Upload one and its best moments will appear here." : "Upload your first video. It will be transcribed and ready to edit in a few minutes."}</p>
        <NewProjectDialog base={base} label={base === "/clipper" ? "Clip a video" : "Create your first project"} />
      </div>
    );
  }
  const found = projects.filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      {!limit && projects.length > 6 && <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your projects" aria-label="Search your projects" className="mt-6 h-10 max-w-sm bg-card" />}
      <Stagger className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {found.slice(0, limit).map((p) => (
          <StaggerItem key={p.id}>
            <ProjectCard project={p} base={base} onChange={(change) => setProjects((all) => (change === null ? all!.filter((x) => x.id !== p.id) : all!.map((x) => (x.id === p.id ? { ...x, ...change } : x))))} />
          </StaggerItem>
        ))}
      </Stagger>
      {!found.length && <p className="mt-6 text-sm text-muted-foreground">No project matches “{query}”.</p>}
    </>
  );
}
