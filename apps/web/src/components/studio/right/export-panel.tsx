"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Clapperboard, Download, FileJson, FileText, Loader2, Subtitles } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PublishDialog } from "@/components/publish-dialog";
import { useMe } from "@/hooks/use-me";
import { createExport, getExport, type ExportStatus } from "@/lib/api";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import { outputWords } from "@creatorsync/core/render";
import { applyWordEdits, segmentsWithin, timelineDuration } from "@creatorsync/core/timeline";
import { downloadText, formatClock } from "@/lib/format";
import { buildCues, toJSON, toSRT, toTXT, toVTT } from "@creatorsync/core/subtitles";
import { ASPECT_RATIOS } from "@creatorsync/core/types";

const FULL = "full";

type Format = "MP4" | "MOV" | "MKV" | "WEBM" | "AVI" | "MP3" | "WAV";

interface RenderJob {
  id: string;
  label: string;
  /** Set for files that can be published. */
  post: { title: string; caption: string } | null;
}

export function ExportPanel() {
  const project = useEditor((s) => s.project);
  const segments = useEditor((s) => s.doc.segments);
  const wordEdits = useEditor((s) => s.doc.wordEdits);
  const captions = useEditor((s) => s.doc.captions);
  const setCaptions = useEditor((s) => s.setCaptions);
  const activeClipId = useEditor((s) => s.activeClipId);
  const aspectRatio = useEditor((s) => s.doc.aspectRatio);
  const store = useEditorStore();
  // Plan limits (the API enforces them too).
  const usage = useMe()?.usage;
  const maxHeight = usage?.maxExportHeight ?? 720;

  const [scope, setScope] = useState<string>(activeClipId ?? FULL);
  const [wantedHeight, setHeight] = useState("1080");
  const height = String(Math.min(Number(wantedHeight), maxHeight));
  const [fps, setFps] = useState("30");
  const [format, setFormat] = useState<Format>("MP4");
  const isVideo = format !== "MP3" && format !== "WAV";
  const [starting, setStarting] = useState(false);
  const [jobs, setJobs] = useState<RenderJob[]>([]);

  // Follow the clip selected elsewhere in the editor, while still letting this dropdown override it.
  const [followedClip, setFollowedClip] = useState(activeClipId);
  if (followedClip !== activeClipId) {
    setFollowedClip(activeClipId);
    if (activeClipId) setScope(activeClipId);
  }

  // A clip export is the part of the timeline that shows the clip.
  const clip = project.clips.find((c) => c.id === scope);
  const scoped = useMemo(() => (clip ? segmentsWithin(segments, clip) : segments), [clip, segments]);
  // Already in output time, so the subtitle writers have nothing left to cut.
  const words = useMemo(() => outputWords(applyWordEdits(project.words, wordEdits), scoped), [project.words, wordEdits, scoped]);
  const cues = useMemo(() => buildCues(words, []), [words]);
  const duration = timelineDuration(scoped);
  const baseName = slug(clip ? clip.title : project.name);

  const render = async () => {
    // Snapshot the editor so the render matches what is on screen, even if editing continues.
    const { doc } = store.getState();
    setStarting(true);
    try {
      const { exportId } = await createExport({
        projectId: project.id,
        clipId: clip?.id ?? null,
        format: format,
        resolution: Number(height) as 720 | 1080 | 2160,
        fps: Number(fps) as 30 | 60,
        aspectRatio: doc.aspectRatio,
        layout: doc.layout,
        burnCaptions: doc.captions,
        style: doc.style,
        segments: doc.segments,
        items: doc.items,
        wordEdits: doc.wordEdits,
        offTracks: doc.offTracks,
        watermark: doc.watermark && project.brandKit.watermarkText ? project.brandKit.watermarkText : null,
      });
      setJobs((j) => [{ id: exportId, label: `${clip ? clip.title : "Full video"} · ${isVideo ? `${height}p${fps} ` : ""}${format}`, post: format === "MP4" ? { title: clip ? clip.title : project.name, caption: clip ? [clip.hook, clip.hashtags.join(" ")].filter(Boolean).join("\n\n") : "" } : null }, ...j]);
    } catch (e) {
      toast.error("Could not start the export", { description: (e as Error).message });
    } finally {
      setStarting(false);
    }
  };

  const subtitleExports = [
    { label: "SRT", icon: Subtitles, run: () => downloadText(`${baseName}.srt`, toSRT(cues), "application/x-subrip") },
    { label: "VTT", icon: Subtitles, run: () => downloadText(`${baseName}.vtt`, toVTT(cues), "text/vtt") },
    { label: "TXT", icon: FileText, run: () => downloadText(`${baseName}.txt`, toTXT(words, [], project.speakers)) },
    {
      label: "JSON",
      icon: FileJson,
      run: () => downloadText(`${baseName}.json`, toJSON(words, [], duration), "application/json"),
    },
  ];

  return (
    <ScrollArea className="size-full">
      <div className="space-y-5 p-3">
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">What to export</Label>
          <Select value={scope} onValueChange={setScope}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={FULL}>Full video</SelectItem>
              {project.clips.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  Clip · {c.title} ({c.viralScore})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-[11px] text-muted-foreground">
            {formatClock(duration, false)} after edits · {cues.length} subtitle cues · {ASPECT_RATIOS[aspectRatio].label}
          </p>
        </div>

        <section className="space-y-3">
          <Separator />
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Subtitles & transcript</h3>
          <div className="grid grid-cols-4 gap-1.5">
            {subtitleExports.map(({ label, icon: Icon, run }) => (
              <Button
                key={label}
                variant="outline"
                size="sm"
                className="flex-col gap-0.5 py-6"
                onClick={() => {
                  run();
                  toast.success(`Downloaded ${baseName}.${label.toLowerCase()}`);
                }}
              >
                <Icon className="size-4" />
                <span className="text-[11px]">.{label.toLowerCase()}</span>
              </Button>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">Timestamps follow the edited timeline, so they line up with the rendered video.</p>
        </section>

        <section className="space-y-3">
          <Separator />
          <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Video</h3>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Format</Label>
              <Select value={format} onValueChange={(v) => setFormat(v as Format)}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MP4">MP4 (best for sharing)</SelectItem>
                  <SelectItem value="MOV">MOV (Apple, editing)</SelectItem>
                  <SelectItem value="MKV">MKV</SelectItem>
                  <SelectItem value="WEBM">WebM (websites)</SelectItem>
                  <SelectItem value="AVI">AVI (older software)</SelectItem>
                  <SelectItem value="MP3">MP3 (audio)</SelectItem>
                  <SelectItem value="WAV">WAV (audio)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs text-muted-foreground">Frame rate</Label>
              <ToggleGroup type="single" variant="outline" size="sm" value={fps} onValueChange={(v) => v && setFps(v)} className="w-full">
                <ToggleGroupItem value="30" className="flex-1">
                  30
                </ToggleGroupItem>
                <ToggleGroupItem value="60" className="flex-1">
                  60
                </ToggleGroupItem>
              </ToggleGroup>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">Resolution</Label>
            <ToggleGroup type="single" variant="outline" size="sm" value={height} onValueChange={(v) => v && setHeight(v)} className="w-full">
              <ToggleGroupItem value="720" className="flex-1">
                720p
              </ToggleGroupItem>
              <ToggleGroupItem value="1080" className="flex-1" disabled={maxHeight < 1080} title={maxHeight < 1080 ? "1080p needs the Pro plan" : undefined}>
                1080p
              </ToggleGroupItem>
              <ToggleGroupItem value="2160" className="flex-1" disabled={maxHeight < 2160} title={maxHeight < 2160 ? "4K needs the Pro plan" : undefined}>
                4K <Badge variant="secondary" className="ml-1 px-1 text-[9px]">Pro</Badge>
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          <label className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Show captions in the video</span>
            <Switch checked={captions} onCheckedChange={setCaptions} />
          </label>
          <Button className="w-full" disabled={starting || !duration} onClick={render}>
            {starting ? <Loader2 className="animate-spin" /> : <Clapperboard />} Export {isVideo ? "video" : "audio"}
          </Button>
          {!duration && <p className="text-[11px] text-muted-foreground">{clip ? "This clip has been cut from the timeline." : "The timeline is empty."}</p>}
          {usage?.watermarkRequired && (
            <p className="text-[11px] text-muted-foreground">
              Free plan videos include a small CreatorSync watermark. <Link href="/billing" className="underline">Upgrade</Link> to remove it.
            </p>
          )}
        </section>

        {jobs.length > 0 && (
          <section className="space-y-2">
            {jobs.map((job) => (
              <JobRow key={job.id} job={job} />
            ))}
          </section>
        )}
      </div>
    </ScrollArea>
  );
}

function JobRow({ job }: { job: RenderJob }) {
  const exportId = job.id;
  const [status, setStatus] = useState<ExportStatus | null>(null);
  const finished = status?.status === "COMPLETED" || status?.status === "FAILED";

  useEffect(() => {
    if (finished) return;
    const timer = window.setTimeout(async () => setStatus(await getExport(exportId).catch(() => status)), status ? 1500 : 300);
    return () => window.clearTimeout(timer);
  }, [exportId, status, finished]);

  return (
    <JobRowView
      label={job.label}
      progress={status?.progress ?? 0}
      state={status?.status === "COMPLETED" ? "done" : status?.status === "FAILED" ? "failed" : "running"}
      error={status?.error ?? null}
      downloadUrl={status?.downloadUrl ?? null}
      sizeBytes={status?.sizeBytes ?? null}
      publish={status?.status === "COMPLETED" && job.post ? <PublishDialog exportId={exportId} {...job.post} className="mt-1.5 w-full" /> : null}
    />
  );
}

interface JobRowViewProps {
  label: string;
  progress: number;
  state: "running" | "done" | "failed";
  error: string | null;
  downloadUrl: string | null;
  sizeBytes: number | null;
  publish: ReactNode;
}

function JobRowView({ label, progress, state, error, downloadUrl, sizeBytes, publish }: JobRowViewProps) {
  return (
    <div className="rounded-lg border p-2.5 text-xs">
      <div className="flex items-center gap-2">
        {state === "done" ? (
          <Badge className="bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">Done</Badge>
        ) : state === "failed" ? (
          <Badge className="bg-red-500/20 text-red-700 dark:text-red-300">Failed</Badge>
        ) : (
          <Loader2 className="size-3.5 animate-spin text-primary" />
        )}
        <span className="truncate">{label}</span>
        {state !== "failed" && <span className="ml-auto font-mono tabular-nums text-muted-foreground">{Math.floor(progress)}%</span>}
      </div>
      {state === "running" && <Progress value={progress} className="mt-2 h-1" />}
      {error && <p className="mt-1.5 break-words text-destructive">{error}</p>}
      {downloadUrl && (
        <Button asChild size="xs" variant="outline" className="mt-2 w-full">
          <a href={downloadUrl}>
            <Download /> Download{sizeBytes ? ` · ${(sizeBytes / 1e6).toFixed(1)} MB` : ""}
          </a>
        </Button>
      )}
      {publish}
    </div>
  );
}

function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
}
