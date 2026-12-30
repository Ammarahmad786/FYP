"use client";

import { useMemo, useState, type ComponentType } from "react";
import {
  Captions,
  Check,
  Copy,
  Film,
  Languages,
  Palette,
  Play,
  Search,
  Sparkles,
  Type,
  Wand2,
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
import { CAPTION_CATEGORIES, CAPTION_LIBRARY, BUILT_IN_FONTS, fontCss, type CaptionCategory } from "@creatorsync/core/captions/presets";
import { estimateLineEm } from "@creatorsync/core/captions/fit";
import { DUB_LANGUAGES, dubLanguage } from "@creatorsync/core/dub";
import { useElementSize } from "@/hooks/use-element-size";
import { useMe } from "@/hooks/use-me";
import { ApiError, dubProject } from "@/lib/api";
import { useEditor } from "@/lib/editor/context";
import type { LeftTab } from "@/lib/editor/store";
import { formatClock, formatDuration } from "@/lib/format";
import { ASPECT_RATIOS, type Clip, type Word } from "@creatorsync/core/types";
import { ScoreRing } from "@/components/score-ring";
import { cn } from "@/lib/utils";
import { CaptionText } from "@creatorsync/core/captions/renderer";
import { EnhancePanel } from "./left/enhance-panel";
import { MediaPanel } from "./left/media-panel";
import { TextPanel } from "./left/text-panel";

const TABS: { id: LeftTab; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { id: "media", label: "Media", icon: Film },
  { id: "text", label: "Text", icon: Type },
  { id: "captions", label: "Captions", icon: Captions },
  { id: "clips", label: "AI Clips", icon: Sparkles },
  { id: "translate", label: "Translate", icon: Languages },
  { id: "enhance", label: "Enhance", icon: Wand2 },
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
            {tab === "text" && <TextPanel />}
            {tab === "captions" && <CaptionPresetsPanel />}
            {tab === "clips" && <ClipsPanel />}
            {tab === "translate" && <TranslatePanel />}
            {tab === "enhance" && <EnhancePanel />}
            {tab === "brand" && <BrandPanel />}
          </div>
        </ScrollArea>
      </div>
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
  const style = useEditor((s) => s.doc.style);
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
              <div className="grid h-20 place-items-center overflow-hidden bg-[linear-gradient(135deg,#2a2413,#0f0d08)] px-1">
                <CaptionText lines={[SAMPLE]} activeIndex={1} style={sample} fontFamily={fontCss(BUILT_IN_FONTS, sample.fontFamily)} scale={fitScale} />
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
  const play = useEditor((s) => s.playSource);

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
  const [language, setLanguage] = useState(project.language === "ur" ? "en" : "ur");
  const [busy, setBusy] = useState(false);
  const target = dubLanguage(language)!;

  const dubOf = project.dubOf;
  const dubLang = dubOf ? dubLanguage(dubOf.language) : null;
  const start = async () => {
    setBusy(true);
    try {
      const r = await dubProject(project.id, language);
      toast.success(r.original ? `Opening the original ${target.name} video` : r.existing ? `Opening the ${target.name} dub` : `Dubbing into ${target.name}…`, {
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
      {dubOf && (
        <div className="space-y-2 rounded-md border px-3 py-2.5 text-sm">
          <p>
            This is the <span className="font-medium">{dubLang?.name ?? dubOf.language}</span> dub of{" "}
            <Link href={`/studio/${dubOf.id}`} className="text-primary underline-offset-2 hover:underline">
              {dubOf.name}
            </Link>
            .
          </p>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Edit and export it like any other project. Dubbing it into another language starts again from the original video, so quality
            doesn&apos;t drop with each translation. Pick the original&apos;s language to go back to it.
          </p>
        </div>
      )}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-medium">{dubOf ? "Dub into another language" : <>Translate &amp; dub</>}</h3>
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
        OpenVoice (each speaker&apos;s own voice) and MuseTalk or Wav2Lip (lip sync). NLLB, MMS and Wav2Lip allow non-commercial use only.
      </p>
    </div>
  );
}

// ───────────────────────── Brand ─────────────────────────

function BrandPanel() {
  const kit = useEditor((s) => s.project.brandKit);
  const watermark = useEditor((s) => s.doc.watermark);
  const setWatermark = useEditor((s) => s.setWatermark);
  const updateStyle = useEditor((s) => s.updateStyle);
  const required = useMe()?.usage.watermarkRequired;

  return (
    <div className="space-y-5">
      <section className="rounded-xl border p-3">
        <div className="text-sm font-medium">Highlight colour</div>
        <p className="mt-0.5 text-[11px] text-muted-foreground">Click a colour to use it for the spoken word in captions.</p>
        <div className="mt-3 flex gap-2">
          {[kit.primaryColor, kit.secondaryColor, kit.accentColor].map((color) => (
            <button key={color} onClick={() => updateStyle({ activeWordColor: color })} aria-label={`Use ${color}`} className="h-9 flex-1 rounded-md ring-1 ring-white/10 transition hover:scale-105" style={{ background: color }} />
          ))}
        </div>
      </section>
      <section className="flex items-center justify-between gap-3 rounded-xl border p-3">
        <div>
          <Label htmlFor="watermark" className="text-sm">
            Watermark
          </Label>
          <p className="text-[11px] text-muted-foreground">
            {required ? (
              <>
                Free videos carry a small CreatorSync mark.{" "}
                <Link href="/billing" className="underline">
                  Upgrade
                </Link>{" "}
                to remove it.
              </>
            ) : (
              <>“{kit.watermarkText}” in the top right corner. Rename it in Settings.</>
            )}
          </p>
        </div>
        <Switch id="watermark" checked={required || watermark} disabled={required} onCheckedChange={setWatermark} />
      </section>
    </div>
  );
}
