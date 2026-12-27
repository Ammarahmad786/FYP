"use client";

import { useEffect, useMemo, useState } from "react";
import { Copy, Pause, Play, RotateCcw, Scissors, Trash2 } from "lucide-react";
import { AnimatePresence, Reorder, motion, useReducedMotion } from "motion/react";
import { duplicateSegments, locate, placeSegments, splitSegments, timelineDuration, type Segment } from "@creatorsync/core/timeline";
import { cn } from "@/lib/utils";

// A small working copy of the editor: it uses the same timeline functions as the real one.

const SHOTS = [
  { ms: 2600, tone: "#f5b700", x: 50, scale: 1 },
  { ms: 2000, tone: "#e58a1f", x: 38, scale: 1.35 },
  { ms: 2400, tone: "#ffe08a", x: 60, scale: 1.15 },
  { ms: 1800, tone: "#c9772b", x: 50, scale: 1.6 },
];

const LANGUAGES = [
  { code: "EN", name: "English", rtl: false, lines: ["Start with one idea", "Say it plainly", "Cut what drags", "Then post it"] },
  { code: "UR", name: "Urdu", rtl: true, lines: ["ایک خیال سے شروع کریں", "اسے سادہ کہیں", "فالتو حصہ کاٹ دیں", "پھر پوسٹ کر دیں"] },
  { code: "HI", name: "Hindi", rtl: false, lines: ["एक विचार से शुरू करें", "इसे सीधे कहें", "फालतू हिस्सा काटें", "फिर पोस्ट करें"] },
  { code: "ES", name: "Spanish", rtl: false, lines: ["Empieza con una idea", "Dila sin rodeos", "Corta lo que sobra", "Y publícalo"] },
];

/** Shots laid end to end in the pretend source video. */
const STARTS = SHOTS.map((_, i) => SHOTS.slice(0, i).reduce((n, s) => n + s.ms, 0));
const ORIGINAL: Segment[] = SHOTS.map((s, i) => ({ id: `shot-${i}`, startMs: STARTS[i], endMs: STARTS[i] + s.ms, volume: 1, frameX: null }));
const shotOf = (sourceMs: number) => Math.max(0, STARTS.findLastIndex((t) => sourceMs >= t));

let copies = 0;
const newId = () => `copy-${++copies}`;

export function HeroEditor() {
  const still = useReducedMotion();
  const [segments, setSegments] = useState(ORIGINAL);
  const [selected, setSelected] = useState<string | null>("shot-1");
  const [language, setLanguage] = useState(LANGUAGES[0]);
  const [t, setT] = useState(700);
  const [wantsPlay, setWantsPlay] = useState(true);
  const playing = wantsPlay && !still;
  const total = timelineDuration(segments);
  const placed = useMemo(() => placeSegments(segments), [segments]);
  const here = locate(segments, Math.min(t, total - 1));
  const shot = here ? shotOf(here.sourceMs) : 0;

  useEffect(() => {
    if (!playing || !total) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      setT((t) => (t + dt) % total);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, total]);

  const split = () => {
    const next = splitSegments(segments, t, newId);
    if (next) setSegments(next);
  };
  const duplicate = () => {
    if (!selected) return;
    const { segments: next, copies } = duplicateSegments(segments, new Set([selected]), newId);
    setSegments(next);
    setSelected(copies[0]);
  };
  const remove = () => {
    if (segments.length < 2) return;
    setSegments(segments.filter((s) => s.id !== selected));
    setSelected(null);
    setT(0);
  };
  const reset = () => {
    setSegments(ORIGINAL);
    setSelected("shot-1");
    setT(0);
  };

  const words = language.lines[shot].split(" ");
  const progress = here ? (here.sourceMs - STARTS[shot]) / SHOTS[shot].ms : 0;
  const active = Math.min(words.length - 1, Math.floor(progress * words.length));
  const tools = [
    { label: "Split", icon: Scissors, run: split, off: false },
    { label: "Duplicate", icon: Copy, run: duplicate, off: !selected || segments.length > 9 },
    { label: "Delete", icon: Trash2, run: remove, off: !selected || segments.length < 2 },
    { label: "Reset", icon: RotateCcw, run: reset, off: segments === ORIGINAL },
  ];

  return (
    <div className="overflow-hidden rounded-3xl bg-[#1c1608] text-[#f8f1dd] shadow-2xl shadow-[#8a5a00]/25 ring-1 ring-black/10" role="group" aria-label="Try the editor">
      <div className="grid gap-4 p-4 sm:grid-cols-[auto_1fr] sm:p-6">
        <Frame shot={shot}>
          <p dir={language.rtl ? "rtl" : "ltr"} className={cn("absolute inset-x-3 bottom-[14%] flex flex-wrap justify-center gap-x-1.5 text-center text-lg leading-tight font-extrabold", language.rtl && "font-[family-name:var(--font-nastaliq)] text-base leading-[2]")}>
            {words.map((w, i) => (
              <span key={`${language.code}${shot}${i}`} className={cn("rounded-md px-1 text-white transition-colors duration-100 [text-shadow:0_2px_8px_rgb(0_0_0/.6)]", i === active && "bg-[#f5b700] text-[#1c1608] [text-shadow:none]")}>
                {w}
              </span>
            ))}
          </p>
        </Frame>

        <div className="flex min-w-0 flex-col justify-between gap-5">
          <fieldset>
            <legend className="mb-2 text-sm text-[#b3a686]">Caption language</legend>
            <div className="flex flex-wrap gap-1.5">
              {LANGUAGES.map((l) => (
                <button key={l.code} onClick={() => setLanguage(l)} aria-pressed={l === language} className={cn("relative rounded-full px-3.5 py-1.5 text-sm transition-colors", l === language ? "text-[#1c1608]" : "bg-white/8 hover:bg-white/15")}>
                  {l === language && <motion.span layoutId="hero-language" className="absolute inset-0 rounded-full bg-[#f5b700]" />}
                  <span className="relative">{l.name}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <div>
            <div className="mb-3 flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Editing tools">
              <button onClick={() => setWantsPlay(!wantsPlay)} aria-label={playing ? "Pause" : "Play"} className="grid size-9 place-items-center rounded-full bg-[#f5b700] text-[#1c1608] transition-transform hover:scale-105">
                {playing ? <Pause className="size-4 fill-current" /> : <Play className="ml-0.5 size-4 fill-current" />}
              </button>
              {tools.map(({ label, icon: Icon, run, off }) => (
                <button key={label} onClick={run} disabled={off} className="flex h-9 items-center gap-1.5 rounded-full bg-white/8 px-3 text-sm transition hover:bg-white/15 disabled:opacity-35">
                  <Icon className="size-3.5" /> <span className="max-sm:sr-only">{label}</span>
                </button>
              ))}
            </div>

            <div className="relative">
              <Reorder.Group axis="x" values={segments} onReorder={setSegments} className="flex h-16 gap-1" aria-label="Video track. Drag clips to reorder them.">
                <AnimatePresence initial={false} mode="popLayout">
                  {segments.map((s) => {
                    const { tone } = SHOTS[shotOf(s.startMs)];
                    return (
                      <Reorder.Item
                        key={s.id}
                        value={s}
                        initial={{ opacity: 0, scaleY: 0.6 }}
                        animate={{ opacity: 1, scaleY: 1 }}
                        exit={{ opacity: 0, scaleY: 0.4 }}
                        whileDrag={{ scale: 1.06, zIndex: 20 }}
                        onPointerDown={() => setSelected(s.id)}
                        className={cn("relative min-w-0 cursor-grab touch-none overflow-hidden rounded-lg ring-inset active:cursor-grabbing", selected === s.id ? "ring-3 ring-white" : "ring-0")}
                        style={{ flex: `${s.endMs - s.startMs} 1 0`, background: tone }}
                      >
                        <span className="absolute top-1.5 left-2 text-xs font-bold text-[#1c1608]">{shotOf(s.startMs) + 1}</span>
                        <Wave seed={s.startMs} />
                      </Reorder.Item>
                    );
                  })}
                </AnimatePresence>
              </Reorder.Group>
              <span aria-hidden className="pointer-events-none absolute -top-2 -bottom-2 z-10 w-0.5 rounded-full bg-white" style={{ left: `${(t / total) * 100}%` }}>
                <span className="absolute -top-1 -left-[5px] size-3 rounded-full bg-white" />
              </span>
            </div>
            {/* Captions sit under the clip they belong to, so they move with it. */}
            <div className="mt-1.5 flex h-7 gap-1" aria-hidden>
              {placed.map((s) => (
                <span key={s.id} dir="auto" className="min-w-0 truncate rounded-md bg-white/10 px-2 text-[11px] leading-7 text-[#e8dcb8]" style={{ flex: `${s.until - s.at} 1 0` }}>
                  {language.lines[shotOf(s.startMs)]}
                </span>
              ))}
            </div>
            <p className="mt-3 text-sm text-[#b3a686]">Try it: drag a clip to move it, or select one and split, copy or delete it.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A drawn speaker: each shot has its own background and framing. */
function Frame({ shot, children }: { shot: number; children: React.ReactNode }) {
  const s = SHOTS[shot];
  return (
    <div className="relative mx-auto aspect-[9/16] h-[340px] overflow-hidden rounded-2xl transition-colors duration-300" style={{ background: s.tone }}>
      <svg viewBox="0 0 90 160" className="absolute inset-0 size-full" aria-hidden style={{ transform: `translateX(${(s.x - 50) * 0.6}%) scale(${s.scale})`, transformOrigin: "50% 45%" }}>
        <circle cx="45" cy="62" r="34" fill="#fff" opacity=".28" />
        <path d="M8 160c0-34 16-50 37-50s37 16 37 50Z" fill="#1c1608" />
        <path d="M37 88h16v20c0 5-16 5-16 0Z" fill="#8f5a34" />
        <ellipse cx="45" cy="70" rx="17" ry="21" fill="#a86c42" />
        <path d="M27 68c-2-20 8-27 19-27 13 0 20 9 17 27-3-9-6-13-11-15-8 4-18 3-22 1-1 4-2 8-3 14Z" fill="#1c1608" />
        <path d="M39 81q6 4 12 0" stroke="#1c1608" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        <circle cx="38.500" cy="69" r="1.700" fill="#1c1608" />
        <circle cx="51.500" cy="69" r="1.700" fill="#1c1608" />
      </svg>
      {children}
    </div>
  );
}

function Wave({ seed }: { seed: number }) {
  return (
    <span className="absolute inset-x-2 bottom-1.5 flex h-5 items-center gap-[3px] overflow-hidden" aria-hidden>
      {Array.from({ length: 48 }, (_, i) => (
        <span key={i} className="w-[2px] shrink-0 rounded-full bg-[#1c1608]/70" style={{ height: `${Math.round(25 + Math.abs(Math.sin(i * 1.7 + seed) * Math.cos(i * 0.6)) * 75)}%` }} />
      ))}
    </span>
  );
}
