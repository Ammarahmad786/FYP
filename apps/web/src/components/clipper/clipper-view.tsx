"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Clapperboard, Copy, Download, Loader2, PenLine, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { hookOptions, snapToWords, type ClipLength, type HookKind } from "@creatorsync/core/clips";
import { CAPTION_LIBRARY, libraryStyle } from "@creatorsync/core/captions/presets";
import { localizeStyle } from "@creatorsync/core/dub";
import { cleanupCuts } from "@creatorsync/core/edl";
import { clipSegments, outputDurationOf } from "@creatorsync/core/render";
import { ASPECT_RATIOS, type AspectRatio, type CaptionStyle, type Clip, type ProjectData, type Range } from "@creatorsync/core/types";
import { ScoreRing } from "@/components/score-ring";
import { PublishDialog } from "@/components/publish-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMe } from "@/hooks/use-me";
import { createExport, findClips, getExport, updateClip, type ExportStatus } from "@/lib/api";
import { formatClock, formatDuration } from "@/lib/format";
import { loadScriptFont } from "@/lib/script-fonts";
import { ClipPreview } from "./clip-preview";

const CLIP_RATIOS: AspectRatio[] = ["PORTRAIT_9_16", "SQUARE_1_1", "LANDSCAPE_16_9"];
const STYLES = CAPTION_LIBRARY.filter((s) => s.category === "Featured");
const NO_CUTS: Range[] = [];
const HOOK_LABELS: Record<HookKind, { name: string; detail: string }> = {
  NATURAL: { name: "Natural", detail: "Starts where the clip starts" },
  INSIDE: { name: "Best line first", detail: "Opens with the strongest line in this clip" },
  ELSEWHERE: { name: "From the video", detail: "Opens with a strong line from elsewhere" },
};
/** How far either end can be dragged past the suggested clip. */
const TRIM_ROOM_MS = 30_000;
const MIN_CLIP_MS = 1000;
const MAX_CLIP_MS = 180_000;
const POLL_MS = 1500;

/** Every clip found in one video, ready to trim, reshape and download. */
export function ClipperView({ project }: { project: ProjectData }) {
  const [clips, setClips] = useState(project.clips);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [styleId, setStyleId] = useState(STYLES[0].id);
  const [captions, setCaptions] = useState(true);
  const [tidy, setTidy] = useState(false);
  const [length, setLength] = useState<ClipLength>("short");
  const [searching, setSearching] = useState(false);
  const router = useRouter();

  const style = useMemo(() => localizeStyle(libraryStyle(styleId)!, project.language), [styleId, project.language]);
  useEffect(() => {
    loadScriptFont(style.fontFamily);
  }, [style.fontFamily]);
  const cuts = useMemo(() => (tidy ? cleanupCuts(project.words, project.durationMs) : NO_CUTS), [tidy, project.words, project.durationMs]);

  /** Shows the change at once and puts the old clip back if saving fails. */
  const change = async (clip: Clip, patch: Partial<Pick<Clip, "startMs" | "endMs" | "title" | "aspectRatio">>) => {
    const apply = (p: Partial<Clip>) => setClips((all) => all.map((c) => (c.id === clip.id ? { ...c, ...p } : c)));
    apply(patch);
    try {
      await updateClip(clip.id, patch);
    } catch (e) {
      apply(Object.fromEntries(Object.keys(patch).map((k) => [k, clip[k as keyof Clip]])));
      toast.error("Could not save the clip", { description: (e as Error).message });
    }
  };

  // The page shows live progress while the search runs, then comes back with the new clips.
  const search = async () => {
    setSearching(true);
    try {
      await findClips(project.id, length);
      router.refresh();
    } catch (e) {
      setSearching(false);
      toast.error("Could not look for clips", { description: (e as Error).message });
    }
  };

  const remove = async (clip: Clip) => {
    try {
      await updateClip(clip.id, { removed: true });
    } catch (e) {
      return void toast.error("Could not remove the clip", { description: (e as Error).message });
    }
    setClips((all) => all.filter((c) => c.id !== clip.id));
    toast("Clip removed", {
      action: {
        label: "Undo",
        onClick: () =>
          updateClip(clip.id, { removed: false })
            .then(() => setClips((all) => [...all, clip].sort((a, b) => b.viralScore - a.viralScore)))
            .catch((e: Error) => toast.error("Could not restore the clip", { description: e.message })),
      },
    });
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 md:px-8">
      <Link href="/clipper" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> All videos
      </Link>
      <h1 className="mt-3 text-2xl font-semibold tracking-tight break-words">{project.name}</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {clips.length} {clips.length === 1 ? "clip" : "clips"} from {formatDuration(project.durationMs)} of video, best first
      </p>

      <section aria-label="Settings for every clip" className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border bg-card p-3 text-sm">
        <label className="flex items-center gap-2">
          <Switch checked={captions} onCheckedChange={setCaptions} /> Captions
        </label>
        <div className="flex items-center gap-2">
          <Label htmlFor="caption-style" className="text-muted-foreground">
            Style
          </Label>
          <Select value={styleId} onValueChange={setStyleId} disabled={!captions}>
            <SelectTrigger id="caption-style" className="w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STYLES.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <label className="flex items-center gap-2">
          <Switch checked={tidy} onCheckedChange={setTidy} /> Remove pauses and filler words
        </label>
        <div className="ml-auto flex items-center gap-2">
          <Select value={length} onValueChange={(v) => setLength(v as ClipLength)} disabled={searching}>
            <SelectTrigger aria-label="Clip length" className="w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="short">15–60 seconds</SelectItem>
              <SelectItem value="minute" disabled={project.durationMs < 75_000}>
                About 1 minute
              </SelectItem>
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" disabled={searching} onClick={search}>
          {searching ? <Loader2 className="animate-spin" /> : <Sparkles />} {clips.length ? "Find more clips" : "Find clips"}
          </Button>
        </div>
      </section>

      {clips.length ? (
        <div className="mt-6 space-y-4">
          {clips.map((clip) => (
            <ClipCard
              key={clip.id}
              project={project}
              clip={clip}
              cuts={cuts}
              style={style}
              captions={captions}
              playing={playingId === clip.id}
              onPlayingChange={(on) => setPlayingId((id) => (on ? clip.id : id === clip.id ? null : id))}
              onChange={(patch) => change(clip, patch)}
              onRemove={() => remove(clip)}
            />
          ))}
        </div>
      ) : (
        <p className="mt-6 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          No clips here. Clips are chosen from speech, so a video needs at least a few spoken sentences.
        </p>
      )}
    </div>
  );
}

interface ClipCardProps {
  project: ProjectData;
  clip: Clip;
  cuts: Range[];
  style: CaptionStyle;
  captions: boolean;
  playing: boolean;
  onPlayingChange: (playing: boolean) => void;
  onChange: (patch: Partial<Pick<Clip, "startMs" | "endMs" | "title" | "aspectRatio">>) => void;
  onRemove: () => void;
}

function ClipCard({ project, clip, cuts, style, captions, playing, onPlayingChange, onChange, onRemove }: ClipCardProps) {
  const { startMs, endMs } = clip;
  const [hook, setHook] = useState<HookKind>("NATURAL");
  // The slider's ends stay put while the clip is trimmed.
  const [room] = useState(() => ({ min: Math.max(0, startMs - TRIM_ROOM_MS), max: Math.min(project.durationMs, endMs + TRIM_ROOM_MS) }));
  const [drag, setDrag] = useState<Range | null>(null);
  const shown = drag ?? clip;

  const hooks = useMemo(() => hookOptions(project.words, { startMs, endMs }), [project.words, startMs, endMs]);
  const chosen = hooks.find((h) => h.kind === hook) ?? hooks[0];
  const segments = useMemo(() => clipSegments(cuts, project.durationMs, { startMs, endMs }, chosen.range), [cuts, project.durationMs, startMs, endMs, chosen]);
  const aspectRatio = clip.aspectRatio ?? "PORTRAIT_9_16";
  const layout = aspectRatio === "LANDSCAPE_16_9" ? "SINGLE_SPEAKER" : (clip.layout ?? "SINGLE_SPEAKER");

  const commitTrim = ([from, to]: number[]) => {
    // For key presses the slider calls this before onValueChange, which would set the drag again.
    queueMicrotask(() => setDrag(null));
    const next = snapToWords(project.words, { startMs: from, endMs: to }, clip);
    if (next.startMs === startMs && next.endMs === endMs) return;
    const length = next.endMs - next.startMs;
    if (length < MIN_CLIP_MS || length > MAX_CLIP_MS) return void toast.error("Clips must be 1 second to 3 minutes long");
    onPlayingChange(false);
    onChange(next);
  };

  return (
    <article aria-label={clip.title} className="flex flex-col gap-5 rounded-xl border bg-card p-4 sm:flex-row">
      <div className="flex justify-center sm:shrink-0">
        <ClipPreview project={project} segments={segments} aspectRatio={aspectRatio} captionStyle={captions ? style : null} playing={playing} onPlayingChange={onPlayingChange} />
      </div>

      <div className="min-w-0 flex-1 space-y-4">
        <div className="flex items-start gap-3">
          <ScoreRing score={clip.viralScore} />
          <div className="min-w-0 flex-1">
            <Input
              key={clip.title}
              defaultValue={clip.title}
              aria-label="Clip title"
              dir="auto"
              maxLength={120}
              className="font-medium"
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              onBlur={(e) => {
                const title = e.target.value.trim();
                if (!title) e.target.value = clip.title;
                else if (title !== clip.title) onChange({ title });
              }}
            />
            <p className="mt-1.5 font-mono text-xs text-muted-foreground tabular-nums">
              {formatClock(shown.startMs)} to {formatClock(shown.endMs)} · plays for {formatDuration(outputDurationOf(segments))}
            </p>
          </div>
        </div>

        <div className="space-y-2">
          <Label className="text-xs text-muted-foreground">Trim: drag either end</Label>
          <Slider
            aria-label="Clip start and end"
            min={room.min}
            max={room.max}
            step={100}
            minStepsBetweenThumbs={10}
            value={[shown.startMs, shown.endMs]}
            onValueChange={([from, to]) => setDrag({ startMs: from, endMs: to })}
            onValueCommit={commitTrim}
          />
        </div>

        <fieldset className="space-y-2">
          <legend className="text-xs text-muted-foreground">Opening line</legend>
          <div className="grid gap-2 xl:grid-cols-3">
            {hooks.map((h, i) => (
              <button
                key={h.kind}
                type="button"
                aria-pressed={h.kind === chosen.kind}
                onClick={() => {
                  onPlayingChange(false);
                  setHook(h.kind);
                }}
                className="flex flex-col rounded-lg border p-2.5 text-left transition hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden aria-pressed:border-primary aria-pressed:bg-primary/5"
              >
                <span className="text-xs font-medium">
                  {"ABC"[i]}. {HOOK_LABELS[h.kind].name}
                </span>
                <span className="text-[11px] text-muted-foreground">{HOOK_LABELS[h.kind].detail}</span>
                <span dir="auto" className="mt-1.5 line-clamp-2 text-xs">
                  {h.text}
                </span>
              </button>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup type="single" size="sm" variant="outline" value={aspectRatio} onValueChange={(v) => v && onChange({ aspectRatio: v as AspectRatio })} aria-label="Shape">
            {CLIP_RATIOS.map((r) => (
              <ToggleGroupItem key={r} value={r} className="px-2.5 font-mono text-xs">
                {ASPECT_RATIOS[r].label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          {layout !== "SINGLE_SPEAKER" && <span className="text-xs text-muted-foreground">Speakers are shown side by side in the finished video</span>}
          <div className="ml-auto flex gap-1">
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                navigator.clipboard
                  .writeText([clip.hook, clip.hashtags.join(" ")].filter(Boolean).join("\n\n"))
                  .then(() => toast.success("Post text copied"))
                  .catch(() => toast.error("Could not copy the post text"))
              }
            >
              <Copy /> Post text
            </Button>
            <Button asChild size="sm" variant="ghost">
              <Link href={`/studio/${project.id}?clip=${clip.id}`}>
                <PenLine /> Edit
              </Link>
            </Button>
            <Button size="icon-sm" variant="ghost" aria-label="Remove clip" onClick={onRemove}>
              <Trash2 />
            </Button>
          </div>
        </div>

        <ClipDownload
          request={{ projectId: project.id, clipId: clip.id, format: "MP4", aspectRatio, layout, burnCaptions: captions, style, cuts, intro: chosen.range }}
          version={JSON.stringify([startMs, endMs, clip.title, aspectRatio, chosen.range, captions, style.name, cuts.length])}
          post={{ title: clip.title, caption: [clip.hook, clip.hashtags.join(" ")].filter(Boolean).join("\n\n") }}
        />
      </div>
    </article>
  );
}

/** Renders the clip, then offers the file. Any later change to the clip asks for a new render. */
function ClipDownload({ request, version, post }: { request: Parameters<typeof createExport>[0]; version: string; post: { title: string; caption: string } }) {
  // The API refuses more than the plan allows (720p on Free).
  const resolution = (useMe()?.usage.maxExportHeight ?? 720) >= 1080 ? 1080 : 720;
  const [job, setJob] = useState<{ version: string; exportId: string | null; status: ExportStatus | null } | null>(null);
  const current = job?.version === version ? job : null;
  const exportId = current?.exportId;
  const status = current?.status ?? null;
  const finished = status?.status === "COMPLETED" || status?.status === "FAILED";

  useEffect(() => {
    if (!exportId || finished) return;
    let cancelled = false;
    let timer = 0;
    const poll = async () => {
      const next = await getExport(exportId).catch(() => null);
      if (cancelled) return;
      if (next) setJob((j) => (j?.exportId === exportId ? { ...j, status: next } : j));
      timer = window.setTimeout(poll, POLL_MS);
    };
    timer = window.setTimeout(poll, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [exportId, finished]);

  const start = async () => {
    setJob({ version, exportId: null, status: null });
    try {
      const { exportId } = await createExport({ ...request, resolution });
      setJob({ version, exportId, status: null });
    } catch (e) {
      setJob(null);
      toast.error("Could not make the clip", { description: (e as Error).message });
    }
  };

  if (status?.status === "COMPLETED" && status.downloadUrl) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button asChild className="w-full sm:w-auto">
          <a href={status.downloadUrl}>
            <Download /> Download{status.sizeBytes ? ` · ${(status.sizeBytes / 1e6).toFixed(1)} MB` : ""}
          </a>
        </Button>
        <PublishDialog exportId={status.id} {...post} className="h-9 w-full px-4 text-sm sm:w-auto" />
      </div>
    );
  }
  if (current && !finished) {
    return (
      <div role="status" className="max-w-sm space-y-1.5 text-xs text-muted-foreground">
        <span className="flex items-center gap-2">
          <Loader2 className="size-3.5 animate-spin" /> Making the clip… {Math.floor(status?.progress ?? 0)}%
        </span>
        <Progress value={status?.progress ?? 0} className="h-1" />
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      {status?.status === "FAILED" && <p className="text-xs break-words text-destructive">The clip could not be made{status.error ? `: ${status.error}` : ""}</p>}
      <Button onClick={start} className="w-full sm:w-auto">
        <Clapperboard /> {status ? "Try again" : "Make this clip"}
      </Button>
    </div>
  );
}
