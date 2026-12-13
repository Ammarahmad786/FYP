"use client";

import { useMemo, useState, type ComponentType } from "react";
import {
  Captions,
  Check,
  Copy,
  Film,
  ImageIcon,
  Languages,
  Palette,
  Play,
  Search,
  Sparkles,
  Type,
  Upload,
  WandSparkles,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { CAPTION_CATEGORIES, CAPTION_LIBRARY, fontCss, type CaptionCategory } from "@creatorsync/core/captions/presets";
import { estimateLineEm } from "@creatorsync/core/captions/fit";
import { DUB_LANGUAGES, dubLanguage } from "@creatorsync/core/dub";
import { useElementSize } from "@/hooks/use-element-size";
import { ApiError, dubProject } from "@/lib/api";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import type { LeftTab } from "@/lib/editor/store";
import { formatClock, formatDuration } from "@/lib/format";
import { STOCK_LIBRARY } from "@/lib/mock/stock";
import { ASPECT_RATIOS, type Clip, type Word } from "@creatorsync/core/types";
import { cn } from "@/lib/utils";
import { CaptionText } from "@creatorsync/core/captions/renderer";

const TABS: { id: LeftTab; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { id: "media", label: "Media", icon: Film },
  { id: "captions", label: "Captions", icon: Captions },
  { id: "clips", label: "AI Clips", icon: Sparkles },
  { id: "translate", label: "Translate", icon: Languages },
  { id: "broll", label: "B-roll", icon: ImageIcon },
  { id: "brand", label: "Brand", icon: Palette },
];

export function LeftPanel() {
  const tab = useEditor((s) => s.leftTab);
  const setTab = useEditor((s) => s.setLeftTab);
  const current = TABS.find((t) => t.id === tab)!;

  return (
    <div className="flex size-full">
      <nav className="flex w-16 shrink-0 flex-col items-center gap-1 border-r bg-sidebar py-2" aria-label="Editor panels">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            aria-current={tab === id}
            className={cn(
              "flex w-14 flex-col items-center gap-1 rounded-md py-2 text-[10px] transition",
              tab === id ? "bg-primary/15 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-4.5" />
            {label}
          </button>
        ))}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-10 shrink-0 items-center border-b px-3 text-sm font-medium">{current.label}</div>
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-3">
            {tab === "media" && <MediaPanel />}
            {tab === "captions" && <CaptionPresetsPanel />}
            {tab === "clips" && <ClipsPanel />}
            {tab === "translate" && <TranslatePanel />}
            {tab === "broll" && <BrollPanel />}
            {tab === "brand" && <BrandPanel />}
          </div>
        </ScrollArea>
      </div>
    </div>
  );
}

// ───────────────────────── Media ─────────────────────────

function MediaPanel() {
  const project = useEditor((s) => s.project);
  const sourceUrl = useEditor((s) => s.sourceUrl);
  const sourceName = useEditor((s) => s.sourceName);
  const setSource = useEditor((s) => s.setSource);

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-lg border">
        <div className="aspect-video bg-[linear-gradient(135deg,#312e81,#831843)]" />
        <div className="space-y-1 p-2.5">
          <div className="truncate text-sm font-medium">{sourceName}</div>
          <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
            <Badge variant="outline">{formatDuration(project.durationMs)}</Badge>
            <Badge variant="outline">{project.language.toUpperCase()}</Badge>
            <Badge variant="outline">{project.speakers.length} speakers</Badge>
            {sourceUrl && <Badge className="bg-emerald-500/20 text-emerald-300">Local preview</Badge>}
          </div>
        </div>
      </section>

      <section className="space-y-2">
        <Label asChild>
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed p-3 text-xs hover:border-primary/60 hover:bg-muted/40">
            <Upload className="size-4" /> Preview a local video
            <input
              type="file"
              accept="video/*"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setSource(URL.createObjectURL(f), f.name);
                e.target.value = "";
              }}
            />
          </label>
        </Label>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Plays in the browser only; nothing is uploaded. The sample transcript stays in place until the Phase 3 ingest pipeline is connected.
        </p>
        {sourceUrl && (
          <Button variant="ghost" size="xs" onClick={() => setSource(null)}>
            <X /> Back to placeholder footage
          </Button>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-xs font-medium text-muted-foreground">Processed assets</h3>
        <ul className="space-y-1.5">
          {project.derivedAssets.map((a) => (
            <li key={a.kind} className="flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs">
              <Check className="size-3.5 text-emerald-400" />
              <span className="font-medium">{a.label}</span>
              <span className="ml-auto truncate text-muted-foreground">{a.detail}</span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h3 className="mb-2 text-xs font-medium text-muted-foreground">Speakers (diarization)</h3>
        <ul className="space-y-1.5">
          {project.speakers.map((s) => (
            <li key={s.label} className="flex items-center gap-2 text-xs">
              <span className="size-2.5 rounded-full" style={{ background: s.color }} />
              {s.displayName}
              <span className="ml-auto font-mono text-muted-foreground">{s.label}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ───────────────────────── Caption presets ─────────────────────────

const SAMPLE: Word[] = ["This", "changes", "everything"].map((text, index) => ({
  id: `sample${index}`,
  index,
  text,
  startMs: index * 300,
  endMs: index * 300 + 280,
  speaker: "S",
  confidence: 1,
  isFiller: false,
  keywordScore: null,
  emoji: null,
}));
const SAMPLE_TEXT = SAMPLE.map((w) => w.text);

/** Largest thumbnail text scale; wide fonts shrink below it so the sample never clips. */
const THUMB_SCALE = 0.26;

function CaptionPresetsPanel() {
  const style = useEditor((s) => s.style);
  const fonts = useEditor((s) => s.fonts);
  const applyPreset = useEditor((s) => s.applyPreset);
  const updateStyle = useEditor((s) => s.updateStyle);
  const setRightTab = useEditor((s) => s.setRightTab);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CaptionCategory | "All">("All");
  const [gridRef, grid] = useElementSize<HTMLDivElement>();
  // Two columns with a 0.5rem gap; leave room for the card padding and the outline.
  const thumbWidth = Math.max(60, (grid.width - 8) / 2 - 20);

  const entries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CAPTION_LIBRARY.filter(
      (e) =>
        (category === "All" || e.category === category) &&
        (!q || `${e.name} ${e.category} ${e.style.fontFamily} ${e.style.animation.replace("_", " ")}`.toLowerCase().includes(q)),
    );
  }, [query, category]);
  const custom = style.presetId == null;

  return (
    <div className="space-y-3">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`Search ${CAPTION_LIBRARY.length} styles, fonts, motion…`}
          className="h-8 pl-8 text-xs"
          aria-label="Search caption styles"
        />
      </div>
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Style categories">
        {(["All", ...CAPTION_CATEGORIES] as const).map((c) => (
          <button
            key={c}
            role="tab"
            aria-selected={category === c}
            onClick={() => setCategory(c)}
            className={cn(
              "rounded-full border px-2 py-0.5 text-[11px] transition",
              category === c ? "border-primary bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {c}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between rounded-lg border p-2.5">
        <div>
          <Label htmlFor="auto-emoji" className="text-sm">
            Auto emoji
          </Label>
          <p className="text-[11px] text-muted-foreground">Adds an emoji above key words like “money” or “hook”.</p>
        </div>
        <Switch id="auto-emoji" checked={style.autoEmoji} onCheckedChange={(v) => updateStyle({ autoEmoji: v })} />
      </div>

      <div className="flex items-center justify-between text-[11px] text-muted-foreground">
        <span>
          {entries.length} style{entries.length === 1 ? "" : "s"}
        </span>
        <button onClick={() => setRightTab("style")} className={cn("flex items-center gap-1 hover:text-foreground", custom && "text-primary")}>
          <Type className="size-3" /> {custom ? "Custom (editing)" : "Customize…"}
        </button>
      </div>

      <div ref={gridRef} className="grid grid-cols-2 gap-2">
        {entries.map((entry) => {
          const selected = style.presetId === entry.id;
          const sample = { ...entry.style, maxWordsPerLine: 3 };
          const fitScale = Math.min(THUMB_SCALE, thumbWidth / ((estimateLineEm(SAMPLE_TEXT, sample) + 0.4) * sample.fontSizePx + sample.strokeWidthPx * 3));
          return (
            <button
              key={entry.id}
              onClick={() => applyPreset(entry.id)}
              aria-pressed={selected}
              // Off-screen cards skip layout and paint, so the full library scrolls smoothly.
              style={{ contentVisibility: "auto", containIntrinsicSize: "auto 110px" }}
              className={cn(
                "group overflow-hidden rounded-lg border text-left transition",
                selected ? "border-primary ring-1 ring-primary" : "hover:border-primary/50",
              )}
            >
              <div className="grid h-20 place-items-center overflow-hidden bg-[linear-gradient(135deg,#27272a,#09090b)] px-1">
                <CaptionText lines={[SAMPLE]} activeIndex={1} style={sample} fontFamily={fontCss(fonts, sample.fontFamily)} scale={fitScale} />
              </div>
              <div className="flex items-center justify-between gap-1 px-2 py-1.5 text-xs">
                <span className="truncate">{entry.name}</span>
                {selected ? <Check className="size-3.5 shrink-0 text-primary" /> : <span className="shrink-0 text-[10px] text-muted-foreground">{entry.category}</span>}
              </div>
            </button>
          );
        })}
      </div>
      {entries.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">No styles match “{query}”.</p>}
    </div>
  );
}

// ───────────────────────── AI clips ─────────────────────────

const BREAKDOWN_LABELS = { hook: "Hook", emotion: "Emotion", density: "Density", pacing: "Pacing", standalone: "Standalone" } as const;

function ClipsPanel() {
  const clips = useEditor((s) => s.project.clips);
  const activeClipId = useEditor((s) => s.activeClipId);
  const setActiveClip = useEditor((s) => s.setActiveClip);
  const play = useEditor((s) => s.play);

  return (
    <div className="space-y-3">
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Ranked by predicted virality from hook strength, emotion, information density, pacing and whether the clip makes sense on its own.
      </p>
      {clips.map((c) => {
        const active = c.id === activeClipId;
        return (
          <article
            key={c.id}
            className={cn("rounded-lg border p-3 transition", active ? "border-primary bg-primary/5" : "hover:border-primary/40")}
          >
            <div className="flex items-start gap-3">
              <ScoreRing score={c.viralScore} />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm leading-snug font-medium">{c.title}</h3>
                <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground italic">“{c.hook}”</p>
                <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                  {formatClock(c.startMs, false)}–{formatClock(c.endMs, false)} · {formatDuration(c.endMs - c.startMs)}
                </div>
                <ClipLayoutBadge clip={c} />
              </div>
            </div>
            <dl className="mt-3 grid grid-cols-5 gap-1.5">
              {(Object.keys(BREAKDOWN_LABELS) as (keyof typeof BREAKDOWN_LABELS)[]).map((k) => (
                <div key={k}>
                  <div className="h-1 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${c.scoreBreakdown[k]}%` }} />
                  </div>
                  <dt className="mt-1 truncate text-[9px] text-muted-foreground">{BREAKDOWN_LABELS[k]}</dt>
                </div>
              ))}
            </dl>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <Button
                size="xs"
                onClick={() => {
                  setActiveClip(c.id);
                  play(c);
                }}
              >
                <Play /> Preview
              </Button>
              <Button size="xs" variant="outline" onClick={() => setActiveClip(active ? null : c.id)}>
                {active ? "Unselect" : "Select"}
              </Button>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label="Copy post caption"
                    onClick={() => {
                      navigator.clipboard.writeText(`${c.hook}\n\n${c.hashtags.join(" ")}`);
                      toast.success("Post caption copied");
                    }}
                  >
                    <Copy />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Copy hook + hashtags</TooltipContent>
              </Tooltip>
            </div>
          </article>
        );
      })}
    </div>
  );
}

const LAYOUT_LABELS = { SINGLE_SPEAKER: "Follow speaker", SPLIT_SCREEN: "Split screen", GRID: "Grid" } as const;

/** The framing picked for the clip from who talks in it; selecting the clip applies it. */
function ClipLayoutBadge({ clip }: { clip: Clip }) {
  if (!clip.layout) return null;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1">
      <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">
        {clip.aspectRatio ? ASPECT_RATIOS[clip.aspectRatio].label : "9:16"} · {LAYOUT_LABELS[clip.layout]}
      </Badge>
      {clip.layoutReason && <span className="text-[10px] text-muted-foreground">{clip.layoutReason}</span>}
    </div>
  );
}

// ───────────────────────── Translate ─────────────────────────

const STATUS_LABEL: Record<string, string> = { READY: "Ready", PROCESSING: "Dubbing…", FAILED: "Failed", DRAFT: "Queued" };

/** Translate & dub (Pro): a copy of the project spoken in another language, lip-synced, with its own captions and clips. */
function TranslatePanel() {
  const project = useEditor((s) => s.project);
  const router = useRouter();
  const [language, setLanguage] = useState("ur");
  const [busy, setBusy] = useState(false);
  const target = dubLanguage(language)!;

  if (project.dubOf) {
    const lang = dubLanguage(project.dubOf.language);
    return (
      <div className="space-y-3 text-sm">
        <p>
          This is the <span className="font-medium">{lang?.name ?? project.dubOf.language}</span> dub of{" "}
          <Link href={`/studio/${project.dubOf.id}`} className="text-primary underline-offset-2 hover:underline">
            {project.dubOf.name}
          </Link>
          .
        </p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Its voice track, captions and clips are in {lang?.name ?? "the new language"}. Edit and export it like any other project.
        </p>
      </div>
    );
  }
  if (!project.status) {
    return <p className="text-xs text-muted-foreground">Upload a video to translate it. The bundled sample project can&apos;t be dubbed.</p>;
  }

  const start = async () => {
    setBusy(true);
    try {
      const r = await dubProject(project.id, language);
      toast.success(r.existing ? `Opening the ${target.name} dub` : `Dubbing into ${target.name}…`, {
        description: r.existing ? undefined : "This takes a few minutes per minute of video. You can keep editing here.",
      });
      router.push(`/studio/${r.projectId}`);
    } catch (e) {
      toast.error("Could not start dubbing", { description: e instanceof ApiError || e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium">Translate &amp; dub</h3>
          <Badge className="h-5 px-1.5 text-[10px]">Pro</Badge>
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Translates every line, speaks it in the new language in each speaker&apos;s own voice, re-syncs each speaker&apos;s lips, and makes a new project
          with captions and clips in that language.
        </p>
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs">Language</Label>
        <Select value={language} onValueChange={setLanguage}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DUB_LANGUAGES.filter((l) => l.code !== project.language).map((l) => (
              <SelectItem key={l.code} value={l.code}>
                {l.name} <span className="text-muted-foreground">· {l.native}</span>
                {l.voice?.approximate && <span className="text-muted-foreground"> · accented voice</span>}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <Button className="w-full" onClick={start} disabled={busy || project.words.length === 0}>
        <Languages /> {busy ? "Starting…" : `Dub into ${target.name}`}
      </Button>
      {project.words.length === 0 && <p className="text-[11px] text-muted-foreground">This video has no speech to translate.</p>}

      {!!project.dubs?.length && (
        <div className="space-y-1.5">
          <Label className="text-xs">Dubbed versions</Label>
          <ul className="space-y-1.5">
            {project.dubs.map((d) => (
              <li key={d.projectId} className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs">
                <span className="font-medium">{dubLanguage(d.language)?.name ?? d.language}</span>
                <span className={cn("text-muted-foreground", d.status === "FAILED" && "text-red-400")}>{STATUS_LABEL[d.status] ?? d.status}</span>
                <Button asChild size="xs" variant="ghost" className="ml-auto">
                  <Link href={`/studio/${d.projectId}`}>Open</Link>
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-[10px] leading-relaxed text-muted-foreground/80">
        Runs on open-source models on your own server: Whisper (transcription), NLLB-200 (translation), Piper and MMS-TTS (speech),
        OpenVoice (each speaker&apos;s own voice) and Wav2Lip (lip sync). NLLB, MMS and Wav2Lip allow non-commercial use only.
      </p>
    </div>
  );
}

function ScoreRing({ score }: { score: number }) {
  const color = score >= 85 ? "#4ade80" : score >= 75 ? "#facc15" : "#a1a1aa";
  const c = 2 * Math.PI * 16;
  return (
    <div className="relative size-11 shrink-0">
      <svg viewBox="0 0 40 40" className="size-full -rotate-90">
        <circle cx="20" cy="20" r="16" fill="none" stroke="currentColor" strokeWidth="4" className="text-muted" />
        <circle cx="20" cy="20" r="16" fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-xs font-semibold tabular-nums">{score}</span>
    </div>
  );
}

// ───────────────────────── B-roll ─────────────────────────

function BrollPanel() {
  const [query, setQuery] = useState("");
  const store = useEditorStore(); // playhead read on click, so this panel doesn't re-render every frame
  const overlays = useEditor((s) => s.overlays);
  const addOverlay = useEditor((s) => s.addOverlay);
  const removeOverlay = useEditor((s) => s.removeOverlay);
  const autoBroll = useEditor((s) => s.autoBroll);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? STOCK_LIBRARY.filter((s) => s.label.toLowerCase().includes(q) || s.tags.some((tag) => tag.includes(q))) : STOCK_LIBRARY;
  }, [query]);
  const placed = overlays.filter((o) => o.type === "BROLL");

  return (
    <div className="space-y-4">
      <Button
        className="w-full"
        onClick={() => {
          const n = autoBroll();
          toast.success(n ? `Placed ${n} B-roll shots on key moments` : "No matching key moments found");
        }}
      >
        <WandSparkles /> Auto B-roll from transcript
      </Button>

      <div className="relative">
        <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search stock footage" className="pl-8" />
      </div>

      <div className="grid grid-cols-2 gap-2">
        {results.map((s) => (
          <button
            key={s.id}
            onClick={() => {
              const t = store.getState().currentTimeMs;
              addOverlay({ type: "BROLL", origin: "MANUAL", label: s.label, gradient: s.gradient, startMs: t, endMs: t + s.durationMs });
              toast.success(`Added “${s.label}” at ${formatClock(t)}`);
            }}
            className="group relative aspect-video overflow-hidden rounded-md text-left"
            style={{ backgroundImage: `linear-gradient(135deg, ${s.gradient[0]}, ${s.gradient[1]})` }}
          >
            <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-1.5 text-[11px] text-white">{s.label}</span>
            <span className="absolute inset-0 grid place-items-center bg-black/40 text-[11px] font-medium text-white opacity-0 transition group-hover:opacity-100">
              Insert at playhead
            </span>
          </button>
        ))}
      </div>

      {placed.length > 0 && (
        <section>
          <h3 className="mb-2 text-xs font-medium text-muted-foreground">On timeline ({placed.length})</h3>
          <ul className="space-y-1">
            {placed.map((o) => (
              <li key={o.id} className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs">
                <span className="size-3 rounded-sm" style={{ backgroundImage: `linear-gradient(135deg, ${o.gradient?.[0]}, ${o.gradient?.[1]})` }} />
                {o.label}
                {o.origin === "AI" && <Badge variant="secondary" className="text-[9px]">AI</Badge>}
                <span className="ml-auto font-mono text-muted-foreground">{formatClock(o.startMs)}</span>
                <button onClick={() => removeOverlay(o.id)} aria-label={`Remove ${o.label}`} className="text-muted-foreground hover:text-foreground">
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// ───────────────────────── Brand kit ─────────────────────────

function BrandPanel() {
  const kit = useEditor((s) => s.project.brandKit);
  const watermark = useEditor((s) => s.watermark);
  const setWatermark = useEditor((s) => s.setWatermark);
  const updateStyle = useEditor((s) => s.updateStyle);
  const addFont = useEditor((s) => s.addFont);
  const customFonts = useEditor((s) => s.fonts.filter((f) => f.custom).length);

  const loadFont = async (file: File) => {
    const family = file.name.replace(/\.(ttf|otf|woff2?)$/i, "").replace(/[^\w -]/g, "");
    try {
      const face = new FontFace(family, await file.arrayBuffer());
      await face.load();
      document.fonts.add(face);
      addFont({ id: family, label: family, css: `"${family}", sans-serif`, custom: true });
      updateStyle({ fontFamily: family });
      toast.success(`Font “${family}” loaded and applied to captions`);
    } catch {
      toast.error("That file isn't a font the browser can read");
    }
  };

  const swatches = [
    { label: "Primary", color: kit.primaryColor },
    { label: "Secondary", color: kit.secondaryColor },
    { label: "Accent", color: kit.accentColor },
  ];

  return (
    <div className="space-y-5">
      <section className="rounded-lg border p-3">
        <div className="text-sm font-medium">{kit.name}</div>
        <p className="mt-0.5 text-[11px] text-muted-foreground">Click a colour to use it for the highlighted caption word.</p>
        <div className="mt-3 flex gap-2">
          {swatches.map((s) => (
            <button key={s.label} onClick={() => updateStyle({ activeWordColor: s.color })} className="flex-1 text-center text-[10px] text-muted-foreground">
              <span className="mb-1 block h-9 rounded-md ring-1 ring-white/10" style={{ background: s.color }} />
              {s.label}
            </button>
          ))}
        </div>
      </section>

      <section className="flex items-center justify-between rounded-lg border p-3">
        <div>
          <Label htmlFor="watermark" className="text-sm">
            Watermark
          </Label>
          <p className="text-[11px] text-muted-foreground">{kit.watermarkText} · bottom right</p>
        </div>
        <Switch id="watermark" checked={watermark} onCheckedChange={setWatermark} />
      </section>

      <section className="space-y-2">
        <h3 className="text-xs font-medium text-muted-foreground">Custom fonts</h3>
        <Label asChild>
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed p-3 text-xs hover:border-primary/60 hover:bg-muted/40">
            <Upload className="size-4" /> Upload .ttf, .otf or .woff2
            <input
              type="file"
              accept=".ttf,.otf,.woff,.woff2"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) loadFont(f);
                e.target.value = "";
              }}
            />
          </label>
        </Label>
        {customFonts > 0 && <p className="text-[11px] text-muted-foreground">{customFonts} custom font(s) available in Style → Font.</p>}
      </section>

      <section className="rounded-lg border border-dashed p-3 text-[11px] text-muted-foreground">
        Logo, intro and outro bumpers are saved to the brand kit once storage is connected (Phase 3).
      </section>
    </div>
  );
}
