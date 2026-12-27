"use client";

import { useRef, useState, type DragEvent } from "react";
import { ImageIcon, Loader2, Music, Plus, Trash2, Upload, Video } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { ProjectAsset } from "@creatorsync/core/timeline";
import { deleteAsset, uploadAsset } from "@/lib/api";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

const ACCEPT = "video/mp4,video/webm,video/quicktime,image/png,image/jpeg,image/webp,audio/*";
const ICONS = { video: Video, image: ImageIcon, audio: Music } as const;

/** The project's own video, plus pictures, videos and sounds to put on the timeline. */
export function MediaPanel() {
  const store = useEditorStore();
  const project = useEditor((s) => s.project);
  const assets = useEditor((s) => s.assets);
  const [uploads, setUploads] = useState<{ id: string; name: string; progress: number }[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const add = async (files: Iterable<File>) => {
    for (const file of files) {
      const id = crypto.randomUUID();
      setUploads((u) => [...u, { id, name: file.name, progress: 0 }]);
      try {
        const asset = await uploadAsset(project.id, file, (f) => setUploads((u) => u.map((x) => (x.id === id ? { ...x, progress: f * 100 } : x))));
        store.getState().setAssets((a) => [asset, ...a]);
      } catch (e) {
        toast.error(`Couldn't add ${file.name}`, { description: (e as Error).message });
      } finally {
        setUploads((u) => u.filter((x) => x.id !== id));
      }
    }
  };
  const remove = async (asset: ProjectAsset) => {
    if (store.getState().doc.items.some((i) => i.kind !== "TEXT" && i.assetId === asset.id)) {
      toast.error("This file is on the timeline", { description: "Delete it from the timeline first." });
      return;
    }
    try {
      await deleteAsset(asset.id);
      store.getState().setAssets((a) => a.filter((x) => x.id !== asset.id));
    } catch (e) {
      toast.error("Couldn't delete the file", { description: (e as Error).message });
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    void add(e.dataTransfer.files);
  };

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-xl border bg-card">
        {project.media?.thumbnailUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- signed URL from the user's own storage
          <img src={project.media.thumbnailUrl} alt="" className="aspect-video w-full object-cover" />
        )}
        <div className="space-y-1.5 p-2.5">
          <div className="truncate text-sm font-medium">{project.sourceName}</div>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="outline">{formatDuration(project.durationMs)}</Badge>
            <Badge variant="outline">{project.language.toUpperCase()}</Badge>
            <Badge variant="outline">
              {project.speakers.length} speaker{project.speakers.length === 1 ? "" : "s"}
            </Badge>
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <button
          onClick={() => input.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
          className={cn("flex w-full flex-col items-center gap-1 rounded-xl border border-dashed p-4 text-xs transition hover:border-primary hover:bg-primary/5", over && "border-primary bg-primary/10")}
        >
          <Upload className="size-4 text-primary" />
          <span className="font-medium">Add video, pictures or sound</span>
          <span className="text-[11px] text-muted-foreground">B-roll, logos, music. Up to 1 GB each.</span>
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          className="sr-only"
          aria-label="Add media files"
          onChange={(e) => {
            void add([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        {uploads.map((u) => (
          <div key={u.id} className="space-y-1.5 rounded-lg border p-2 text-xs">
            <div className="flex items-center gap-2">
              <Loader2 className="size-3.5 animate-spin text-primary" />
              <span className="truncate">{u.name}</span>
            </div>
            <Progress value={u.progress} className="h-1" />
          </div>
        ))}
        {assets.length > 0 && <p className="text-[11px] text-muted-foreground">Click a file to place it at the playhead.</p>}
        <ul className="grid grid-cols-2 gap-2">
          {assets.map((a) => {
            const Icon = ICONS[a.type];
            return (
              <li key={a.id} className="group relative">
                <button onClick={() => store.getState().addAsset(a)} className="block w-full overflow-hidden rounded-lg border text-left transition hover:border-primary" aria-label={`Add ${a.name} at the playhead`}>
                  <span className="relative grid aspect-video place-items-center overflow-hidden bg-muted">
                    {a.type === "image" && a.url ? (
                      // eslint-disable-next-line @next/next/no-img-element -- signed URL
                      <img src={a.url} alt="" className="size-full object-contain" />
                    ) : a.type === "video" && a.url ? (
                      <video src={`${a.url}#t=0.1`} preload="metadata" muted className="size-full object-cover" />
                    ) : (
                      <Icon className="size-5 text-muted-foreground" />
                    )}
                    <span className="absolute inset-0 grid place-items-center bg-black/50 text-white opacity-0 transition group-hover:opacity-100">
                      <Plus className="size-5" />
                    </span>
                    {a.durationMs && <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 font-mono text-[10px] text-white">{formatDuration(a.durationMs)}</span>}
                  </span>
                  <span className="block truncate px-1.5 py-1 text-[11px]">{a.name}</span>
                </button>
                <Button size="icon-xs" variant="secondary" className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100" onClick={() => void remove(a)} aria-label={`Delete ${a.name}`}>
                  <Trash2 />
                </Button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
