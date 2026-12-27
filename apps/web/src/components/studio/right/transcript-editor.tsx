"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Eraser, Play, RotateCcw, Scissors, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Slider } from "@/components/ui/slider";
import { lastStartedIndex } from "@creatorsync/core/captions/paging";
import { spaceBetween } from "@creatorsync/core/captions/spacing";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import { locate } from "@creatorsync/core/timeline";
import { isCovered } from "@/lib/editor/store";
import { formatClock } from "@/lib/format";
import type { Speaker, Word } from "@creatorsync/core/types";
import { cn } from "@/lib/utils";

const report = (n: number, what: string) => (n ? toast.success(`Removed ${n} ${what}${n === 1 ? "" : "s"}`) : toast(`No ${what}s to remove`));

interface Turn {
  speaker: string;
  from: number;
  to: number;
}

export function TranscriptEditor() {
  const store = useEditorStore();
  const words = useEditor((s) => s.project.words);
  const speakers = useEditor((s) => s.project.speakers);
  const segments = useEditor((s) => s.doc.segments);
  const edits = useEditor((s) => s.doc.wordEdits);
  const durationMs = useEditor((s) => s.project.durationMs);
  const selection = useEditor((s) => s.selection);
  const isPlaying = useEditor((s) => s.isPlaying);
  const active = useEditor((s) => lastStartedIndex(s.project.words, locate(s.doc.segments, s.currentTimeMs)?.sourceMs ?? -1));
  const { setSelection, deleteSelection, removeFillers, removeSilences, restoreAll, playSource } = store.getState();

  const [silenceSec, setSilenceSec] = useState(0.4);
  const dragging = useRef(false);
  const container = useRef<HTMLDivElement>(null);

  const turns = useMemo(() => speakerTurns(words), [words]);
  const cutFlags = useMemo(() => words.map((w) => !isCovered(segments, (w.startMs + w.endMs) / 2)), [words, segments]);
  const fillersLeft = words.filter((w, i) => w.isFiller && !cutFlags[i]).length;
  const sel = selection ? { lo: Math.min(selection.anchor, selection.focus), hi: Math.max(selection.anchor, selection.focus) } : null;

  useEffect(() => {
    const up = () => (dragging.current = false);
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);

  // Keep the spoken word in view during playback.
  useEffect(() => {
    if (!isPlaying || active < 0) return;
    container.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [active, isPlaying]);

  const onWordDown = useCallback(
    (e: React.PointerEvent, i: number) => {
      e.preventDefault();
      const s = store.getState();
      if (e.shiftKey && s.selection) {
        s.setSelection({ anchor: s.selection.anchor, focus: i });
        return;
      }
      if (cutFlags[i]) {
        s.restoreWord(i);
        toast("Restored cut", { description: `“${words[i].text}” and what was cut with it are back on the timeline.` });
        return;
      }
      dragging.current = true;
      s.setSelection({ anchor: i, focus: i });
      s.seekSource(words[i].startMs);
    },
    [store, cutFlags, words],
  );

  const onWordEnter = useCallback(
    (i: number) => {
      const s = store.getState();
      if (dragging.current && s.selection) s.setSelection({ anchor: s.selection.anchor, focus: i });
    },
    [store],
  );

  return (
    <div className="relative flex size-full flex-col">
      <div className="space-y-2 border-b p-3">
        <div className="flex flex-wrap gap-1.5">
          <Button
            size="xs"
            variant="outline"
            disabled={!fillersLeft}
            onClick={() => report(removeFillers(), "filler word")}
          >
            <Eraser /> Remove fillers{fillersLeft ? ` (${fillersLeft})` : ""}
          </Button>
          <Button size="xs" variant="outline" onClick={() => report(removeSilences(silenceSec * 1000), "pause")}>
            <Scissors /> Cut pauses &gt; {silenceSec.toFixed(1)}s
          </Button>
          {!(segments.length === 1 && segments[0].startMs === 0 && segments[0].endMs === durationMs) && (
            <Button size="xs" variant="ghost" onClick={() => restoreAll()}>
              <RotateCcw /> Restore all
            </Button>
          )}
        </div>
        <div className="flex items-center gap-3">
          <span className="w-24 shrink-0 text-[11px] text-muted-foreground">Pause threshold</span>
          <Slider min={0.2} max={2} step={0.1} value={[silenceSec]} onValueChange={([v]) => setSilenceSec(v)} aria-label="Pause threshold in seconds" />
        </div>
      </div>

      {/* Floats over the text so selecting a word never shifts the transcript under the cursor. */}
      {sel && (
        <div className="absolute inset-x-3 bottom-10 z-10 flex items-center gap-1.5 rounded-lg border border-primary/40 bg-popover/95 px-3 py-1.5 text-xs shadow-xl backdrop-blur">

          <span className="mr-auto">
            {sel.hi - sel.lo + 1} word{sel.hi > sel.lo ? "s" : ""} selected
          </span>
          <Button size="xs" variant="ghost" onClick={() => playSource({ startMs: words[sel.lo].startMs, endMs: words[sel.hi].endMs })}>
            <Play /> Play
          </Button>
          <Button size="xs" variant="destructive" onClick={deleteSelection}>
            <Trash2 /> Delete <kbd className="ml-0.5 opacity-60">⌫</kbd>
          </Button>
          <Button size="icon-xs" variant="ghost" onClick={() => setSelection(null)} aria-label="Clear selection">
            <X />
          </Button>
        </div>
      )}

      <ScrollArea className="min-h-0 flex-1">
        <div ref={container} className="space-y-4 p-3 text-[13.5px] leading-7 select-none">
          {turns.map((turn) => (
            <Paragraph
              key={turn.from}
              turn={turn}
              words={words}
              speaker={speakers.find((s) => s.label === turn.speaker)}
              cutFlags={cutFlags}
              active={active >= turn.from && active <= turn.to ? active : -1}
              selLo={sel && sel.hi >= turn.from && sel.lo <= turn.to ? sel.lo : -1}
              selHi={sel && sel.hi >= turn.from && sel.lo <= turn.to ? sel.hi : -1}
              edits={edits}
              onWordDown={onWordDown}
              onWordEnter={onWordEnter}
            />
          ))}
        </div>
      </ScrollArea>
      <p className="border-t px-3 py-1.5 text-[10.5px] text-muted-foreground">
        Click a word to jump · drag or shift-click to select · ⌫ deletes · click struck-out words to restore
      </p>
    </div>
  );
}

interface ParagraphProps {
  turn: Turn;
  words: Word[];
  speaker: Speaker | undefined;
  cutFlags: boolean[];
  active: number;
  selLo: number;
  selHi: number;
  edits: Record<string, string>;
  onWordDown: (e: React.PointerEvent, i: number) => void;
  onWordEnter: (i: number) => void;
}

// Memoised per speaker turn: during playback only the paragraph holding the active word re-renders.
const Paragraph = memo(
  function Paragraph({ turn, words, speaker, cutFlags, edits, active, selLo, selHi, onWordDown, onWordEnter }: ParagraphProps) {
    const items = [];
    for (let i = turn.from; i <= turn.to; i++) {
      const w = words[i];
      const cut = cutFlags[i];
      const hidden = edits[w.id] === "";
      items.push(
        <span
          key={w.id}
          data-index={i}
          onPointerDown={(e) => onWordDown(e, i)}
          onPointerEnter={() => onWordEnter(i)}
          title={cut ? "Click to restore" : hidden ? "Hidden in captions" : w.isFiller ? "Filler word" : undefined}
          className={cn(
            "cursor-pointer rounded-[3px] px-[1px] transition-colors",
            cut && "text-muted-foreground/50 line-through decoration-red-400/70",
            !cut && w.isFiller && "underline decoration-amber-400/70 decoration-wavy underline-offset-4",
            !cut && w.confidence < 0.8 && !w.isFiller && "decoration-dotted",
            hidden && "opacity-50",
            i === active && !cut && "bg-primary/35 text-foreground",
            i >= selLo && i <= selHi && "bg-primary/30",
            !cut && "hover:bg-muted",
          )}
        >
          {edits[w.id] || w.text}
        </span>,
        // No space inside Japanese, Chinese, Thai… (still one span per word, for click-to-seek).
        i < turn.to && spaceBetween(w.text, words[i + 1].text) ? " " : null,
      );
    }
    return (
      <div>
        <div className="mb-0.5 flex items-center gap-2 text-[11px]">
          <span className="font-medium" style={{ color: speaker?.color }}>
            {speaker?.displayName ?? turn.speaker}
          </span>
          <span className="font-mono text-muted-foreground">{formatClock(words[turn.from].startMs, false)}</span>
        </div>
        <p>{items}</p>
      </div>
    );
  },
  (a, b) =>
    a.active === b.active &&
    a.selLo === b.selLo &&
    a.selHi === b.selHi &&
    a.cutFlags === b.cutFlags &&
    a.edits === b.edits &&
    a.words === b.words &&
    a.onWordDown === b.onWordDown,
);

function speakerTurns(words: Word[]): Turn[] {
  const turns: Turn[] = [];
  words.forEach((w, i) => {
    const last = turns[turns.length - 1];
    if (last && last.speaker === w.speaker) last.to = i;
    else turns.push({ speaker: w.speaker, from: i, to: i });
  });
  return turns;
}
