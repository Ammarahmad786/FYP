"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, Check, Circle, Loader2, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { BrandMark } from "@/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { projectEvents, reprocessProject } from "@/lib/api";
import type { JobSummary, ProjectData } from "@creatorsync/core/types";
import { cn } from "@/lib/utils";

/** Ingest steps in the order the user experiences them (mirrors the BullMQ flow). */
const INGEST_STEPS = [
  { step: "prepare_audio", label: "Extracting audio" },
  { step: "transcode_proxy", label: "Creating editing preview" },
  { step: "transcribe", label: "Transcribing with word timings" },
  { step: "track_faces", label: "Tracking faces for reframing" },
  { step: "analyze_virality", label: "Finding viral clips" },
  { step: "finalize_ingest", label: "Matching speakers to faces" },
] as const;

/** A dubbed copy: translation, voice and lip sync, then the ingest of the new video. */
const DUB_STEPS = [
  { step: "dub_audio", label: "Translating and voicing every line" },
  { step: "lip_sync", label: "Lip syncing the speakers" },
  { step: "prepare_audio", label: "Preparing the dubbed audio" },
  { step: "transcode_proxy", label: "Creating editing preview" },
  { step: "track_faces", label: "Tracking faces for reframing" },
  { step: "analyze_virality", label: "Carrying the clips over" },
  { step: "finalize_ingest", label: "Choosing clip layouts" },
] as const;

interface SnapshotJob {
  id: string;
  status: JobSummary["status"];
  progress: number;
  input: { step?: string };
}

/** Live progress while a project is being processed; swaps to the editor when it's ready. */
export function ProcessingView({ project }: { project: ProjectData }) {
  const router = useRouter();
  const STEPS = project.dubOf ? DUB_STEPS : INGEST_STEPS;
  const [jobs, setJobs] = useState<Record<string, JobSummary>>(() =>
    Object.fromEntries((project.jobs ?? []).filter((j) => j.step).map((j) => [j.step!, j])),
  );
  const [failed, setFailed] = useState(project.status === "FAILED");

  useEffect(() => {
    const idToStep = new Map<string, string>();

    const listen = (es: EventSource) => {
      es.addEventListener("snapshot", (e) => {
        const data = JSON.parse((e as MessageEvent).data) as { status: string; jobs: SnapshotJob[] };
        const next: Record<string, JobSummary> = {};
        // Rows come oldest first; later runs (re-processing) overwrite earlier ones.
        for (const j of data.jobs) {
          if (!j.input.step) continue;
          idToStep.set(j.id, j.input.step);
          next[j.input.step] = { id: j.id, step: j.input.step, status: j.status, progress: j.progress, error: null };
        }
        setJobs(next);
        if (data.status === "READY") router.refresh();
        setFailed(data.status === "FAILED");
      });
      es.addEventListener("job", (e) => {
        const ev = JSON.parse((e as MessageEvent).data) as { jobId: string; type: string; progress?: number; error?: string };
        const step = idToStep.get(ev.jobId);
        if (!step) return;
        setJobs((prev) => {
          const j = prev[step] ?? { id: ev.jobId, step, status: "QUEUED" as const, progress: 0, error: null };
          const status = ev.type === "completed" ? "COMPLETED" : ev.type === "failed" ? "FAILED" : "ACTIVE";
          return { ...prev, [step]: { ...j, status, progress: ev.type === "completed" ? 100 : (ev.progress ?? j.progress), error: ev.error ?? null } };
        });
        if (step === "finalize_ingest" && ev.type === "completed") router.refresh();
        if (ev.type === "failed" && step !== "track_faces" && step !== "transcode_proxy") setFailed(true);
      });
    };

    // Opening the stream needs the session token, which is async.
    let source: EventSource | null = null;
    let closed = false;
    void projectEvents(project.id).then((es) => {
      if (closed) return es.close();
      source = es;
      listen(es);
    });
    return () => {
      closed = true;
      source?.close();
    };
  }, [project.id, router]);

  const done = STEPS.filter((s) => jobs[s.step]?.status === "COMPLETED").length;
  const overall = STEPS.reduce((sum, s) => sum + (jobs[s.step]?.status === "COMPLETED" ? 100 : (jobs[s.step]?.progress ?? 0)), 0) / STEPS.length;

  const retry = async () => {
    try {
      await reprocessProject(project.id);
      setFailed(false);
      router.refresh();
    } catch (e) {
      toast.error("Could not restart processing", { description: (e as Error).message });
    }
  };

  return (
    <div className="flex min-h-svh flex-col bg-background">
      <header className="flex h-12 items-center gap-3 border-b px-3">
        <Button asChild variant="ghost" size="icon-sm" aria-label="Back to projects">
          <Link href="/projects">
            <ArrowLeft />
          </Link>
        </Button>
        <BrandMark />
        <span className="truncate text-sm font-medium">{project.name}</span>
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-16">
        <h1 className="text-xl font-semibold">{failed ? "Processing failed" : project.dubOf ? "Dubbing your video" : "Preparing your project"}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {failed
            ? "One of the required steps failed. The error is shown below."
            : "The editor opens automatically when transcription and clip detection finish."}
        </p>
        <Progress value={overall} className="mt-6 h-1.5" />
        <p className="mt-1.5 text-right font-mono text-xs text-muted-foreground tabular-nums">
          {done}/{STEPS.length} steps
        </p>
        <ol className="mt-4 space-y-2">
          {STEPS.map(({ step, label }) => {
            const j = jobs[step];
            const status = j?.status ?? "QUEUED";
            return (
              <li key={step} className="rounded-lg border p-3 text-sm">
                <div className="flex items-center gap-2.5">
                  {status === "COMPLETED" ? (
                    <Check className="size-4 text-emerald-400" />
                  ) : status === "FAILED" ? (
                    <AlertTriangle className="size-4 text-red-400" />
                  ) : status === "ACTIVE" ? (
                    <Loader2 className="size-4 animate-spin text-primary" />
                  ) : (
                    <Circle className="size-4 text-muted-foreground/50" />
                  )}
                  <span className={cn(status === "QUEUED" && "text-muted-foreground")}>{label}</span>
                  {status === "ACTIVE" && <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">{j?.progress ?? 0}%</span>}
                </div>
                {j?.error && <p className="mt-1.5 pl-6.5 text-xs break-words text-red-300/90">{j.error}</p>}
              </li>
            );
          })}
        </ol>
        {failed && (
          <Button className="mt-6 w-full" onClick={retry}>
            <RotateCcw /> Retry processing
          </Button>
        )}
      </main>
    </div>
  );
}
