"use client";

import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Pause, Play, Scissors, SkipBack, X, ZoomIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { useEditor } from "@/lib/editor/context";
import { outputDuration } from "@creatorsync/core/edl";
import { formatClock } from "@/lib/format";
import type { Range, Word } from "@creatorsync/core/types";
import { cn } from "@/lib/utils";

const GUTTER = 72; // track label column
const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60];
const WAVE_BUCKET_MS = 100;

export function Timeline() {
  const project = useEditor((s) => s.project);
  const ranges = useEditor((s) => s.ranges);
  const overlays = useEditor((s) => s.overlays);
  const t = useEditor((s) => s.currentTimeMs);
  const isPlaying = useEditor((s) => s.isPlaying);
  const togglePlay = useEditor((s) => s.togglePlay);
  const seek = useEditor((s) => s.seek);
  const selection = useEditor((s) => s.selection);
  const activeClipId = useEditor((s) => s.activeClipId);
  const setActiveClip = useEditor((s) => s.setActiveClip);
  const addManualCut = useEditor((s) => s.addManualCut);
  const removeOverlay = useEditor((s) => s.removeOverlay);

  const [pps, setPps] = useState(40); // pixels per second
  const [marquee, setMarquee] = useState<Range | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const { durationMs, words, speakers, clips } = project;
  const px = (ms: number) => (ms / 1000) * pps;
  const totalWidth = px(durationMs) + GUTTER + 40;

  const turns = useMemo(() => speakerTurns(words, durationMs), [words, durationMs]);
  const wavePath = useMemo(() => waveform(words, durationMs), [words, durationMs]);
  const speakerColor = useMemo(() => new Map(speakers.map((s) => [s.label, s.color])), [speakers]);
  const tickStep = TICK_STEPS.find((s) => s * pps >= 64) ?? 60;

  const selectedRange =
    selection && words[Math.min(selection.anchor, selection.focus)]
      ? { startMs: words[Math.min(selection.anchor, selection.focus)].startMs, endMs: words[Math.max(selection.anchor, selection.focus)].endMs }
      : null;

  // Follow the playhead while playing.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !isPlaying) return;
    const x = px(t) + GUTTER;
    if (x < el.scrollLeft + GUTTER || x > el.scrollLeft + el.clientWidth - 40) el.scrollLeft = x - GUTTER - 40;
  });

  const timeAt = (clientX: number) => {
    const el = scrollRef.current!;
    const x = clientX - el.getBoundingClientRect().left + el.scrollLeft - GUTTER;
    return Math.min(durationMs, Math.max(0, (x / pps) * 1000));
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-no-scrub]")) return;
    const start = timeAt(e.clientX);
    const marking = e.shiftKey;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    if (marking) setMarquee({ startMs: start, endMs: start });
    else seek(start);

    const move = (ev: PointerEvent) => {
      const now = timeAt(ev.clientX);
      if (marking) setMarquee({ startMs: Math.min(start, now), endMs: Math.max(start, now) });
      else seek(now);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div className="flex size-full flex-col bg-background">
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b px-2">
        <Button variant="ghost" size="icon-sm" onClick={() => seek(0)} aria-label="Go to start">
          <SkipBack />
        </Button>
        <Button size="icon-sm" onClick={togglePlay} aria-label={isPlaying ? "Pause" : "Play"}>
          {isPlaying ? <Pause /> : <Play />}
        </Button>
        <span className="ml-1 font-mono text-xs tabular-nums">
          {formatClock(t)} <span className="text-muted-foreground">/ {formatClock(durationMs)}</span>
        </span>
        <span className="ml-2 hidden rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground sm:inline">
          Edited: {formatClock(outputDuration(ranges, durationMs), false)}
          {ranges.length > 0 && ` · ${ranges.length} cut${ranges.length === 1 ? "" : "s"}`}
        </span>
        {marquee && marquee.endMs - marquee.startMs > 50 ? (
          <div className="ml-2 flex items-center gap-1">
            <Button
              size="xs"
              variant="destructive"
              onClick={() => {
                addManualCut(marquee);
                setMarquee(null);
              }}
            >
              <Scissors /> Cut {((marquee.endMs - marquee.startMs) / 1000).toFixed(1)}s
            </Button>
            <Button size="icon-xs" variant="ghost" onClick={() => setMarquee(null)} aria-label="Clear range">
              <X />
            </Button>
          </div>
        ) : (
          <span className="ml-2 hidden text-[11px] text-muted-foreground lg:inline">Shift-drag to mark a range</span>
        )}
        <div className="ml-auto flex w-36 items-center gap-2">
          <ZoomIn className="size-3.5 shrink-0 text-muted-foreground" />
          <Slider min={10} max={220} step={5} value={[pps]} onValueChange={([v]) => setPps(v)} aria-label="Timeline zoom" />
        </div>
      </div>

      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-x-auto overflow-y-hidden select-none">
        <div className="relative h-full" style={{ width: totalWidth }} onPointerDown={onPointerDown}>
          {/* Sticky track labels */}
          <div className="sticky left-0 z-20 float-left h-full border-r bg-background" style={{ width: GUTTER }}>
            <div className="h-6 border-b" />
            {["Clips", "Video", "B-roll", "Captions", "Audio"].map((label, i) => (
              <div key={label} className={cn("flex items-center px-2 text-[11px] text-muted-foreground", TRACK_H[i])}>
                {label}
              </div>
            ))}
          </div>

          <div className="absolute inset-y-0 right-0" style={{ left: GUTTER }}>
            {/* Ruler */}
            <div className="relative h-6 cursor-pointer border-b">
              {Array.from({ length: Math.floor(durationMs / 1000 / tickStep) + 1 }, (_, i) => i * tickStep).map((s) => (
                <div key={s} className="absolute top-0 h-full border-l border-border/70 pl-1 font-mono text-[10px] leading-6 text-muted-foreground" style={{ left: px(s * 1000) }}>
                  {formatClock(s * 1000, false)}
                </div>
              ))}
            </div>

            {/* Clips */}
            <div className={cn("relative", TRACK_H[0])}>
              {clips.map((c) => (
                <button
                  key={c.id}
                  data-no-scrub
                  onClick={() => {
                    setActiveClip(c.id);
                    seek(c.startMs);
                  }}
                  className={cn(
                    "absolute top-1 bottom-1 truncate rounded border px-1.5 text-left text-[10px] font-medium transition",
                    activeClipId === c.id ? "border-primary bg-primary/30 text-white" : "border-primary/40 bg-primary/10 text-primary hover:bg-primary/20",
                  )}
                  style={{ left: px(c.startMs), width: px(c.endMs - c.startMs) }}
                  title={`${c.title} · score ${c.viralScore}`}
                >
                  {c.viralScore} · {c.title}
                </button>
              ))}
            </div>

            {/* Video: one block per speaker turn */}
            <div className={cn("relative", TRACK_H[1])}>
              {turns.map((turn, i) => (
                <div
                  key={i}
                  className="absolute top-1 bottom-1 overflow-hidden rounded-sm border border-black/30"
                  style={{
                    left: px(turn.startMs),
                    width: Math.max(1, px(turn.endMs - turn.startMs) - 1),
                    background: `linear-gradient(180deg, ${speakerColor.get(turn.speaker)}55, ${speakerColor.get(turn.speaker)}22)`,
                  }}
                >
                  <span className="px-1 text-[10px] text-white/70">{speakers.find((s) => s.label === turn.speaker)?.displayName}</span>
                </div>
              ))}
            </div>

            {/* B-roll */}
            <div className={cn("relative", TRACK_H[2])}>
              {overlays
                .filter((o) => o.type === "BROLL")
                .map((o) => (
                  <div
                    key={o.id}
                    data-no-scrub
                    className="group absolute top-0.5 bottom-0.5 flex items-center overflow-hidden rounded-sm px-1 text-[10px] text-white"
                    style={{
                      left: px(o.startMs),
                      width: px(o.endMs - o.startMs),
                      backgroundImage: o.gradient ? `linear-gradient(90deg, ${o.gradient[0]}, ${o.gradient[1]})` : undefined,
                    }}
                  >
                    <span className="truncate">{o.label}</span>
                    <button className="ml-auto hidden group-hover:block" onClick={() => removeOverlay(o.id)} aria-label={`Remove ${o.label}`}>
                      <X className="size-3" />
                    </button>
                  </div>
                ))}
            </div>

            {/* Captions: word chips */}
            <div className={cn("relative", TRACK_H[3])}>
              {words.map((w) => {
                const width = px(w.endMs - w.startMs);
                return (
                  <div
                    key={w.id}
                    className={cn(
                      "absolute top-1 bottom-1 overflow-hidden rounded-[3px] text-[10px] leading-5",
                      w.isFiller ? "bg-amber-500/25 text-amber-200" : "bg-muted text-foreground/80",
                    )}
                    style={{ left: px(w.startMs), width: Math.max(1, width - 1) }}
                  >
                    {width > 22 && <span className="px-0.5">{w.text}</span>}
                  </div>
                );
              })}
            </div>

            {/* Audio waveform */}
            <div className={cn("relative", TRACK_H[4])}>
              <svg
                className="absolute inset-0 h-full text-emerald-400/70"
                style={{ width: px(durationMs) }}
                viewBox={`0 0 ${Math.ceil(durationMs / WAVE_BUCKET_MS)} 40`}
                preserveAspectRatio="none"
                aria-hidden
              >
                <path d={wavePath} stroke="currentColor" strokeWidth={Math.max(1, pps / 20)} vectorEffect="non-scaling-stroke" />
              </svg>
            </div>

            {/* Cut regions span all tracks */}
            {ranges.map((r) => (
              <div
                key={`${r.startMs}-${r.endMs}`}
                className="pointer-events-none absolute top-6 bottom-0 border-x border-red-500/60 bg-[repeating-linear-gradient(135deg,rgba(239,68,68,0.28)_0_6px,rgba(239,68,68,0.12)_6px_12px)]"
                style={{ left: px(r.startMs), width: Math.max(2, px(r.endMs - r.startMs)) }}
              />
            ))}
            {selectedRange && <Band range={selectedRange} px={px} className="bg-sky-400/15 ring-1 ring-sky-400/60" />}
            {marquee && <Band range={marquee} px={px} className="bg-sky-400/20 ring-1 ring-sky-400" />}

            {/* Playhead */}
            <div className="pointer-events-none absolute inset-y-0 z-10 w-px bg-primary" style={{ left: px(t) }}>
              <div className="absolute -top-0 -left-[5px] h-3 w-[11px] rounded-b-sm bg-primary" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

const TRACK_H = ["h-7", "h-12", "h-6", "h-7", "h-11"];

function Band({ range, px, className }: { range: Range; px: (ms: number) => number; className: string }) {
  return <div className={cn("pointer-events-none absolute top-6 bottom-0", className)} style={{ left: px(range.startMs), width: px(range.endMs - range.startMs) }} />;
}

function speakerTurns(words: Word[], durationMs: number) {
  const turns: { speaker: string; startMs: number; endMs: number }[] = [];
  for (const w of words) {
    const last = turns[turns.length - 1];
    if (last && last.speaker === w.speaker) continue;
    if (last) last.endMs = w.startMs;
    turns.push({ speaker: w.speaker, startMs: turns.length ? w.startMs : 0, endMs: durationMs });
  }
  return turns;
}

/**
 * Integer hash → [0, 1). Integer maths is identical on server and client, unlike Math.sin, whose
 * last bits can differ between JS engines and cause hydration mismatches.
 */
function hashNoise(i: number): number {
  let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

/** Synthetic peaks (speech = loud, gaps = room tone) until real waveform JSON comes from the media worker. */
function waveform(words: Word[], durationMs: number): string {
  const buckets = Math.ceil(durationMs / WAVE_BUCKET_MS);
  let wi = 0;
  let d = "";
  for (let i = 0; i < buckets; i++) {
    const t = i * WAVE_BUCKET_MS;
    while (wi < words.length && words[wi].endMs < t) wi++;
    const speaking = wi < words.length && words[wi].startMs <= t + WAVE_BUCKET_MS;
    const noise = hashNoise(i);
    const amp = speaking ? 0.35 + noise * 0.6 : 0.03 + noise * 0.05;
    const half = Math.round(amp * 1800) / 100;
    d += `M${i + 0.5} ${20 - half}V${20 + half}`;
  }
  return d;
}
