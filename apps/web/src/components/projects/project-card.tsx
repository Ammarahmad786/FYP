"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Clock, Film, Loader2, MoreVertical, Pencil, Scissors, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { deleteProject, renameProject, type ApiProjectSummary } from "@/lib/api";
import { formatDuration } from "@/lib/format";

interface ProjectCardProps {
  project: ApiProjectSummary;
  base?: "/studio" | "/clipper";
  /** Called after a rename (the new values) or a delete (null). */
  onChange: (change: { name: string } | null) => void;
}

export function ProjectCard({ project: p, base = "/studio", onChange }: ProjectCardProps) {
  const [dialog, setDialog] = useState<"rename" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = p.status === "READY";
  // Processing projects open too: the page shows each step until they're ready.
  const opens = ready || p.status === "PROCESSING" || p.status === "FAILED";

  const run = async (action: () => Promise<unknown>, change: { name: string } | null, failed: string) => {
    setBusy(true);
    try {
      await action();
      setDialog(null);
      onChange(change);
    } catch (e) {
      toast.error(failed, { description: (e as Error).message });
    }
    setBusy(false);
  };
  const rename = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name")).trim();
    if (name) void run(() => renameProject(p.id, name), { name }, "Couldn't rename the project");
  };

  return (
    <article className="group relative h-full overflow-hidden rounded-xl border bg-card transition duration-300 focus-within:border-primary hover:-translate-y-1 hover:border-primary hover:shadow-xl hover:shadow-primary/15">
      <div className="relative aspect-video overflow-hidden bg-secondary">
        {p.thumbnailUrl ? (
          // Signed, short-lived storage URL: next/image optimisation would cache it past expiry.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.thumbnailUrl} alt="" className="absolute inset-0 size-full object-cover object-[50%_25%] transition duration-500 group-hover:scale-105" />
        ) : (
          <Film className="absolute inset-0 m-auto size-8 text-primary/60" />
        )}
        {!!p.durationMs && <span className="absolute right-2 bottom-2 rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-xs text-white">{formatDuration(p.durationMs)}</span>}
        {!ready && p.status !== "FAILED" && (
          <span className="absolute inset-0 grid place-items-center bg-black/40">
            <Loader2 className="size-6 animate-spin text-white" />
          </span>
        )}
      </div>
      <div className="space-y-2 p-3.5 pr-11">
        <h3 className="line-clamp-1 font-medium" dir="auto">
          {opens ? (
            // The link's box covers the card, so the whole card is clickable.
            <Link href={`${base}/${p.id}`} className="outline-none after:absolute after:inset-0">
              {p.name}
            </Link>
          ) : (
            p.name
          )}
        </h3>
        {ready ? (
          <p className="flex items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Scissors className="size-3.5" /> {p.clipCount} clip{p.clipCount === 1 ? "" : "s"}
            </span>
            <span className="flex items-center gap-1">
              <Clock className="size-3.5" /> {new Date(p.updatedAt).toLocaleDateString("en", { month: "short", day: "numeric" })}
            </span>
          </p>
        ) : (
          <div className="space-y-1.5">
            <p className="flex justify-between text-xs text-muted-foreground">
              <span>{p.status === "UPLOADING" ? "Uploading" : p.status === "FAILED" ? "Processing failed. Open to retry." : "Preparing your video"}</span>
              {p.status !== "FAILED" && <span>{p.progress ?? 0}%</span>}
            </p>
            {p.status !== "FAILED" && <Progress value={p.progress} className="h-1.5" />}
          </div>
        )}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="absolute right-2 bottom-7" aria-label={`Options for ${p.name}`}>
            <MoreVertical />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setDialog("rename")}>
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}>
            <Trash2 /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent>
          {dialog === "rename" ? (
            <form onSubmit={rename} className="grid gap-4">
              <DialogHeader>
                <DialogTitle>Rename project</DialogTitle>
                <DialogDescription className="sr-only">Type a new name</DialogDescription>
              </DialogHeader>
              <Input name="name" defaultValue={p.name} maxLength={120} required autoFocus aria-label="Project name" className="h-10" />
              <DialogFooter>
                <Button type="submit" disabled={busy}>
                  {busy && <Loader2 className="animate-spin" />} Save name
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Delete this project?</DialogTitle>
                <DialogDescription>“{p.name}”, its edits and its exports will no longer be available. You can&apos;t undo this.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDialog(null)}>
                  Keep it
                </Button>
                <Button variant="destructive" disabled={busy} onClick={() => void run(() => deleteProject(p.id), null, "Couldn't delete the project")}>
                  {busy && <Loader2 className="animate-spin" />} Delete project
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </article>
  );
}
