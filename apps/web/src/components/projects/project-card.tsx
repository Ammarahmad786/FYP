import Link from "next/link";
import { Clock, Loader2, Scissors } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { formatDuration } from "@/lib/format";
import type { ProjectSummary } from "@creatorsync/core/types";

export function ProjectCard({ project: p, base = "/studio" }: { project: ProjectSummary & { thumbnailUrl?: string | null }; base?: "/studio" | "/clipper" }) {
  const ready = p.status === "READY";
  const body = (
    <>
      <div
        className="relative aspect-video overflow-hidden rounded-t-xl"
        style={{ backgroundImage: `linear-gradient(135deg, ${p.gradient[0]}, ${p.gradient[1]})` }}
      >
        {p.thumbnailUrl && (
          // Signed, short-lived storage URL: next/image optimisation would cache it past expiry.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.thumbnailUrl} alt="" className="absolute inset-0 size-full object-cover" />
        )}
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.25),transparent_60%)]" />
        <Badge className="absolute bottom-2 right-2 bg-black/60 font-mono text-white" variant="secondary">
          {formatDuration(p.durationMs)}
        </Badge>
        {!ready && p.status !== "FAILED" && (
          <div className="absolute inset-0 grid place-items-center bg-black/40">
            <Loader2 className="size-6 animate-spin text-white/90" />
          </div>
        )}
      </div>
      <div className="space-y-2 p-3">
        <div className="line-clamp-1 font-medium">{p.name}</div>
        {ready ? (
          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Scissors className="size-3.5" /> {p.clipCount} AI clips
            </span>
            <span className="flex items-center gap-1">
              <Clock className="size-3.5" /> {new Date(p.updatedAt).toLocaleDateString("en", { month: "short", day: "numeric" })}
            </span>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{p.status === "UPLOADING" ? "Uploading" : p.status === "FAILED" ? "Processing failed" : "Transcribing & finding clips"}</span>
              <span>{p.progress ?? 0}%</span>
            </div>
            <Progress value={p.progress} className="h-1.5" />
          </div>
        )}
      </div>
    </>
  );

  const className = "group overflow-hidden rounded-xl border bg-card transition";
  // Processing projects open too: the studio shows live step progress until they're ready.
  const live = "thumbnailUrl" in p;
  return ready || (live && (p.status === "PROCESSING" || p.status === "FAILED")) ? (
    <Link href={`${base}/${p.id}`} className={`${className} hover:border-primary/60 hover:shadow-lg hover:shadow-primary/5`}>
      {body}
    </Link>
  ) : (
    <div className={`${className} opacity-90`} aria-disabled>
      {body}
    </div>
  );
}
