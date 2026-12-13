"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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
import { useMe } from "@/hooks/use-me";
import { createExport, getExport, type ExportStatus } from "@/lib/api";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import { mergeRanges, outputDuration } from "@creatorsync/core/edl";
import { downloadText, formatClock } from "@/lib/format";
import { buildCues, toJSON, toSRT, toTXT, toVTT } from "@creatorsync/core/subtitles";
import { ASPECT_RATIOS, type Range } from "@creatorsync/core/types";

const FULL = "full";

interface RenderJob {
  id: string;
  label: string;
  /** Set for API projects: the export to poll. Sample projects simulate progress. */
  exportId?: string;
}

export function ExportPanel() {
  const project = useEditor((s) => s.project);
  const ranges = useEditor((s) => s.ranges);
  const activeClipId = useEditor((s) => s.activeClipId);
  const aspectRatio = useEditor((s) => s.aspectRatio);
  const store = useEditorStore();
  const live = !!project.status;
  // Plan limits for API projects (the API enforces them too).
  const usage = useMe()?.usage;
  const maxHeight = live ? (usage?.maxExportHeight ?? 1080) : 2160;

  const [scope, setScope] = useState<string>(activeClipId ?? FULL);
  const [height, setHeight] = useState("1080");
  const [fps, setFps] = useState("30");
  const [format, setFormat] = useState("MP4");
  const [burnCaptions, setBurnCaptions] = useState(true);
  const [jobs, setJobs] = useState<RenderJob[]>([]);

  // Follow the clip selected elsewhere in the editor, while still letting this dropdown override it.
  const [followedClip, setFollowedClip] = useState(activeClipId);
  if (followedClip !== activeClipId) {
    setFollowedClip(activeClipId);
    if (activeClipId) setScope(activeClipId);
  }

  // A clip export is the full edit plus two extra cuts: everything before and after the clip.
  const clip = project.clips.find((c) => c.id === scope);
  const scopedRanges = useMemo<Range[]>(
    () =>
      clip
        ? mergeRanges([...ranges, { startMs: 0, endMs: clip.startMs }, { startMs: clip.endMs, endMs: project.durationMs }])
        : ranges,
    [clip, ranges, project.durationMs],
  );
  const cues = useMemo(() => buildCues(project.words, scopedRanges), [project.words, scopedRanges]);
  const duration = outputDuration(scopedRanges, project.durationMs);
  const baseName = slug(clip ? clip.title : project.name);

  const subtitleExports = [
    { label: "SRT", icon: Subtitles, run: () => downloadText(`${baseName}.srt`, toSRT(cues), "application/x-subrip") },
    { label: "VTT", icon: Subtitles, run: () => downloadText(`${baseName}.vtt`, toVTT(cues), "text/vtt") },
    { label: "TXT", icon: FileText, run: () => downloadText(`${baseName}.txt`, toTXT(project.words, scopedRanges, project.speakers)) },
    {
      label: "JSON",
      icon: FileJson,
      run: () => downloadText(`${baseName}.json`, toJSON(project.words, scopedRanges, project.durationMs), "application/json"),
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
              <SelectItem value={FULL}>Full edit</SelectItem>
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
              <Select value={format} onValueChange={setFormat}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MP4">MP4 (H.264)</SelectItem>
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
              <ToggleGroupItem value="1080" className="flex-1">
                1080p
              </ToggleGroupItem>
              <ToggleGroupItem value="2160" className="flex-1" disabled={maxHeight < 2160} title={maxHeight < 2160 ? "4K needs the Pro plan" : undefined}>
                4K <Badge variant="secondary" className="ml-1 px-1 text-[9px]">Pro</Badge>
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          <label className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">Burn in animated captions</span>
            <Switch checked={burnCaptions} onCheckedChange={setBurnCaptions} />
          </label>
          <Button
            className="w-full"
            onClick={async () => {
              const label = `${clip ? clip.title : "Full edit"} · ${format === "MP4" ? `${height}p${fps} ` : ""}${format}`;
              if (!live) return setJobs((j) => [{ id: crypto.randomUUID(), label }, ...j]);
              // Snapshot the editor so the render matches what is on screen, even if editing continues.
              const s = store.getState();
              try {
                const { exportId } = await createExport({
                  projectId: project.id,
                  clipId: clip?.id ?? null,
                  format: format as "MP4" | "MP3" | "WAV",
                  resolution: Number(height) as 720 | 1080 | 2160,
                  fps: Number(fps) as 30 | 60,
                  aspectRatio: s.aspectRatio,
                  layout: s.layout,
                  burnCaptions,
                  style: s.style,
                  cuts: s.ranges,
                  watermark: s.watermark && project.brandKit.watermarkText ? project.brandKit.watermarkText : null,
                });
                setJobs((j) => [{ id: exportId, label, exportId }, ...j]);
              } catch (e) {
                toast.error("Could not start the render", { description: (e as Error).message });
              }
            }}
          >
            <Clapperboard /> Render {format === "MP4" ? "video" : "audio"}
          </Button>
          {!live && <p className="text-[11px] text-muted-foreground">Sample project: render progress is simulated. Upload a video to render for real.</p>}
          {live && usage?.watermarkRequired && (
            <p className="text-[11px] text-muted-foreground">
              Free plan renders include a small CreatorSync watermark. <a href="/billing" className="underline">Upgrade</a> to remove it.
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
  return job.exportId ? <LiveJobRow job={job} exportId={job.exportId} /> : <SimulatedJobRow job={job} />;
}

function LiveJobRow({ job, exportId }: { job: RenderJob; exportId: string }) {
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
    />
  );
}

function SimulatedJobRow({ job }: { job: RenderJob }) {
  const [progress, setProgress] = useState(0);
  const done = progress >= 100;
  const timer = useRef<number>(undefined);

  useEffect(() => {
    timer.current = window.setInterval(() => setProgress((p) => Math.min(100, p + 4 + Math.random() * 8)), 400);
    return () => window.clearInterval(timer.current);
  }, []);
  useEffect(() => {
    if (done) window.clearInterval(timer.current);
  }, [done]);

  return <JobRowView label={job.label} progress={progress} state={done ? "done" : "running"} error={null} downloadUrl={null} sizeBytes={null} />;
}

interface JobRowViewProps {
  label: string;
  progress: number;
  state: "running" | "done" | "failed";
  error: string | null;
  downloadUrl: string | null;
  sizeBytes: number | null;
}

function JobRowView({ label, progress, state, error, downloadUrl, sizeBytes }: JobRowViewProps) {
  return (
    <div className="rounded-lg border p-2.5 text-xs">
      <div className="flex items-center gap-2">
        {state === "done" ? (
          <Badge className="bg-emerald-500/20 text-emerald-300">Done</Badge>
        ) : state === "failed" ? (
          <Badge className="bg-red-500/20 text-red-300">Failed</Badge>
        ) : (
          <Loader2 className="size-3.5 animate-spin text-primary" />
        )}
        <span className="truncate">{label}</span>
        {state !== "failed" && <span className="ml-auto font-mono tabular-nums text-muted-foreground">{Math.floor(progress)}%</span>}
      </div>
      {state === "running" && <Progress value={progress} className="mt-2 h-1" />}
      {error && <p className="mt-1.5 break-words text-red-300/90">{error}</p>}
      {downloadUrl && (
        <Button asChild size="xs" variant="outline" className="mt-2 w-full">
          <a href={downloadUrl}>
            <Download /> Download{sizeBytes ? ` · ${(sizeBytes / 1e6).toFixed(1)} MB` : ""}
          </a>
        </Button>
      )}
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
