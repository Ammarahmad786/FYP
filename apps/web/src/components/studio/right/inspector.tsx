"use client";

import { scriptFont } from "@creatorsync/core/dub";
import { useState } from "react";
import { AlignCenterHorizontal, AlignCenterVertical, Copy, EyeOff, MousePointerClick, RotateCcw, Scissors, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { BUILT_IN_FONTS, fontCss } from "@creatorsync/core/captions/presets";
import { LOOK_PRESETS, NEUTRAL_LOOK, isNeutral, lookToCss, sameLook, type Look } from "@creatorsync/core/look";
import { placeSegments, timelineDuration, trimItem, trimSegment, type AudioItem, type OverlayItem, type Segment, type TextItem, type TimelineItem } from "@creatorsync/core/timeline";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import { assetDuration, moveItems, withSegments } from "@/lib/editor/store";
import { formatClock } from "@/lib/format";

/** Properties of whatever is selected on the timeline or on the picture. */
export function Inspector() {
  const doc = useEditor((s) => s.doc);
  const selected = useEditor((s) => s.selected);
  const captionWords = useEditor((s) => s.captionWords);
  const segments = doc.segments.filter((s) => selected.includes(s.id));
  const items = doc.items.filter((i) => selected.includes(i.id));
  const captions = selected.filter((id) => id.startsWith("cap:"));
  const count = segments.length + items.length + captions.length;

  return (
    <ScrollArea className="size-full">
      <div className="space-y-4 p-3">
        {count === 0 && (
          <div className="grid place-items-center gap-2 rounded-xl border border-dashed px-4 py-10 text-center text-xs text-muted-foreground">
            <MousePointerClick className="size-5 text-primary" />
            <p className="text-sm font-medium text-foreground">Nothing selected</p>
            <p>Click a clip, caption, text, overlay or sound on the timeline to edit it. Shift-click or drag a box to select several.</p>
          </div>
        )}
        {count > 1 && <Many segments={segments} items={items} count={count} />}
        {count === 1 && segments[0] && <SegmentFields key={segments[0].id} segment={segments[0]} />}
        {count === 1 && items[0] && <ItemFields key={items[0].id} item={items[0]} />}
        {count === 1 && captions[0] && <CaptionFields key={captions[0]} wordIds={captionWords[captions[0]] ?? []} />}
        {count > 0 && <Actions copyable={segments.length + items.length > 0} captionsOnly={captions.length === count} />}
      </div>
    </ScrollArea>
  );
}

function Actions({ copyable, captionsOnly }: { copyable: boolean; captionsOnly: boolean }) {
  const store = useEditorStore();
  return (
    <div className="flex flex-wrap gap-1.5 border-t pt-3">
      {copyable && (
        <>
          <Button size="sm" variant="outline" onClick={() => !store.getState().splitAtPlayhead() && toast("Move the playhead further into the clip to split it")}>
            <Scissors /> Split
          </Button>
          <Button size="sm" variant="outline" onClick={() => store.getState().duplicateSelected()}>
            <Copy /> Duplicate
          </Button>
        </>
      )}
      <Button size="sm" variant="destructive" onClick={() => store.getState().deleteSelected()}>
        {captionsOnly ? <EyeOff /> : <Trash2 />} {captionsOnly ? "Hide caption" : "Delete"}
      </Button>
    </div>
  );
}

function Many({ segments, items, count }: { segments: Segment[]; items: TimelineItem[]; count: number }) {
  const store = useEditorStore();
  const audible = items.filter((i): i is AudioItem | OverlayItem => i.kind === "AUDIO" || (i.kind === "OVERLAY" && i.media === "video"));
  const volumes = [...segments, ...audible].map((x) => x.volume);
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium">{count} selected</h3>
      {volumes.length > 0 && (
        <SliderField
          label="Volume for all"
          value={Math.min(1, Math.max(...volumes))}
          onChange={(volume) => {
            // One gesture key for both, so a pull of the slider is one undo step.
            store.getState().updateSegments(segments.map((s) => s.id), { volume }, "fold:volume-many");
            store.getState().updateItems(audible.map((i) => i.id), { volume }, "fold:volume-many");
          }}
        />
      )}
      {segments.length > 0 && <LookFields segments={segments} />}
      <p className="text-[11px] text-muted-foreground">Drag any of them to move them all together. Align is in the toolbar.</p>
    </section>
  );
}

/** Colour filter for one clip, or for every selected clip at once. */
function LookFields({ segments }: { segments: Segment[] }) {
  const store = useEditorStore();
  const ids = segments.map((s) => s.id);
  const look = segments[0].look ?? NEUTRAL_LOOK;
  const mixed = segments.some((s) => !sameLook(s.look, look));
  const set = (next: Look, fold?: string) => store.getState().updateSegments(ids, { look: isNeutral(next) ? null : next }, fold && `fold:look-${fold}:${ids.join()}`);
  const percent = (key: "brightness" | "contrast" | "saturation", label: string) => <SliderField label={label} value={look[key]} max={2} onChange={(v) => set({ ...look, [key]: v }, key)} />;
  return (
    <div className="space-y-3 border-t pt-3">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-medium">Filter</h4>
        {(mixed || !isNeutral(look)) && (
          <Button size="xs" variant="ghost" onClick={() => set(NEUTRAL_LOOK)}>
            <RotateCcw /> Reset
          </Button>
        )}
      </div>
      <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Filter presets">
        {LOOK_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={!mixed && sameLook(p.look, look)}
            onClick={() => set(p.look)}
            className="rounded-md border p-1 text-[10px] transition hover:border-primary/60 aria-pressed:border-primary aria-pressed:bg-primary/10"
          >
            <span className="mb-1 block h-6 rounded bg-[linear-gradient(120deg,#e8a33d,#c65b4a,#3f7fb5,#4f9a5b)]" style={{ filter: lookToCss(p.look) }} />
            {p.label}
          </button>
        ))}
      </div>
      {percent("brightness", "Brightness")}
      {percent("contrast", "Contrast")}
      {percent("saturation", "Colour")}
      <SliderField label="Warmth" value={look.warmth} onChange={(warmth) => set({ ...look, warmth }, "warmth")} />
    </div>
  );
}

function SegmentFields({ segment: s }: { segment: Segment }) {
  const store = useEditorStore();
  const project = useEditor((st) => st.project);
  const placed = useEditor((st) => placeSegments(st.doc.segments).find((p) => p.id === s.id)?.at ?? 0);
  const index = useEditor((st) => st.doc.segments.findIndex((x) => x.id === s.id));
  const { updateSegments } = store.getState();
  const trim = (edge: "start" | "end", ms: number) => store.getState().apply((d) => withSegments(d, trimSegment(d.segments, s.id, edge, ms, project.durationMs), store.getState().linked));

  return (
    <section className="space-y-4">
      <Heading title={`Clip ${index + 1}`} detail={`Plays at ${formatClock(placed)}`} />
      <div className="grid grid-cols-3 gap-2">
        <TimeField label="From (source)" ms={s.startMs} onCommit={(ms) => trim("start", ms)} />
        <TimeField label="To (source)" ms={s.endMs} onCommit={(ms) => trim("end", ms)} />
        <TimeField label="Length" ms={s.endMs - s.startMs} onCommit={(ms) => trim("end", s.startMs + ms)} />
      </div>
      <SliderField label="Volume" value={Math.min(1, s.volume)} onChange={(volume) => updateSegments([s.id], { volume }, `fold:vol:${s.id}`)} />
      <div className="space-y-2">
        <Toggle label="Follow the speaker" hint="Turn off to choose which part of the picture is shown." checked={s.frameX === null} onChange={(on) => updateSegments([s.id], { frameX: on ? null : 0.5 })} />
        {s.frameX !== null && <SliderField label="Framing (left to right)" value={s.frameX} onChange={(frameX) => updateSegments([s.id], { frameX }, `fold:frame:${s.id}`)} />}
      </div>
      <LookFields segments={[s]} />
    </section>
  );
}

function ItemFields({ item }: { item: TimelineItem }) {
  const store = useEditorStore();
  const asset = useEditor((s) => (item.kind === "TEXT" ? null : (s.assets.find((a) => a.id === item.assetId) ?? null)));
  const total = useEditor((s) => timelineDuration(s.doc.segments));
  const edit = (patch: Parameters<ReturnType<typeof store.getState>["updateItems"]>[1], fold?: string) => store.getState().updateItems([item.id], patch, fold && `fold:${fold}:${item.id}`);
  const setLength = (ms: number) =>
    store.getState().apply((d) => {
      const next = trimItem(item, "end", item.startMs + ms, assetDuration(store.getState().assets, item));
      return moveItems({ ...d, items: d.items.map((i) => (i.id === item.id ? next : i)) }, new Map([[item.id, item.startMs]]));
    });

  return (
    <section className="space-y-4">
      <Heading title={item.kind === "TEXT" ? "Text" : item.kind === "AUDIO" ? "Audio" : item.media === "image" ? "Picture" : "Video overlay"} detail={asset?.name ?? (item.kind === "TEXT" ? undefined : "This file was deleted")} />
      {item.endMs > total && (
        <p className="rounded-md bg-primary/10 px-2.5 py-2 text-[11px]">
          {item.startMs >= total ? "This is after the end of the video, so it won't be exported." : "This runs past the end of the video. The extra part won't be exported."}
        </p>
      )}
      {item.kind === "TEXT" && <TextFields item={item} edit={edit} />}
      <div className="grid grid-cols-2 gap-2">
        <TimeField label="Starts at" ms={item.startMs} onCommit={(ms) => store.getState().apply((d) => moveItems(d, new Map([[item.id, ms]])))} />
        <TimeField label="Length" ms={item.endMs - item.startMs} onCommit={setLength} />
      </div>
      {item.kind === "OVERLAY" && (
        <>
          <Toggle label="Fill the frame" checked={item.full} onChange={(full) => edit({ full })} />
          {!item.full && (
            <>
              <SliderField label="Size" value={item.w} min={0.05} onChange={(w) => edit({ w }, "w")} />
              <Position item={item} edit={edit} />
            </>
          )}
          <SliderField label="Opacity" value={item.opacity} onChange={(opacity) => edit({ opacity }, "opacity")} />
        </>
      )}
      {(item.kind === "AUDIO" || (item.kind === "OVERLAY" && item.media === "video")) && <SliderField label="Volume" value={Math.min(1, item.volume)} onChange={(volume) => edit({ volume }, "volume")} />}
    </section>
  );
}

type Edit = (patch: Partial<TextItem>, fold?: string) => void;

function TextFields({ item, edit }: { item: TextItem; edit: Edit }) {
  const language = useEditor((s) => s.project.language);
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor="item-text" className="text-xs text-muted-foreground">
          Text
        </Label>
        <textarea
          id="item-text"
          dir="auto"
          rows={3}
          maxLength={500}
          value={item.text}
          onChange={(e) => {
            const text = e.target.value;
            // The first Urdu, Hindi or other non-Latin letter switches to a font that has it.
            const font = scriptFont(item.text) ? null : scriptFont(text, language);
            edit(font ? { text, fontFamily: font } : { text }, "text");
          }}
          className="w-full resize-y rounded-md border bg-transparent px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40"
        />
      </div>
      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">Font</Label>
        <Select value={item.fontFamily} onValueChange={(fontFamily) => edit({ fontFamily })}>
          <SelectTrigger className="w-full" aria-label="Font">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BUILT_IN_FONTS.map((f) => (
              <SelectItem key={f.id} value={f.id} style={{ fontFamily: fontCss(BUILT_IN_FONTS, f.id) }}>
                {f.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <SliderField label="Size" value={item.sizePx} min={24} max={300} step={2} format={(v) => String(Math.round(v))} onChange={(sizePx) => edit({ sizePx }, "size")} />
      <div className="grid grid-cols-2 gap-3">
        <ColorField label="Colour" value={item.color} onChange={(color) => edit({ color }, "color")} />
        <div className="space-y-1.5">
          <Toggle label="Box" checked={item.background !== null} onChange={(on) => edit({ background: on ? "#000000" : null })} />
          {item.background !== null && <ColorField label="Box colour" value={item.background} onChange={(background) => edit({ background }, "bg")} />}
        </div>
      </div>
      <Position item={item} edit={edit} />
    </>
  );
}

function Position({ item, edit }: { item: TextItem | OverlayItem; edit: Edit }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted-foreground">Position (or drag it on the picture)</span>
        <span className="flex gap-1">
          <Button size="icon-xs" variant="outline" onClick={() => edit({ x: 0.5 })} aria-label="Centre horizontally" title="Centre horizontally">
            <AlignCenterHorizontal />
          </Button>
          <Button size="icon-xs" variant="outline" onClick={() => edit({ y: 0.5 })} aria-label="Centre vertically" title="Centre vertically">
            <AlignCenterVertical />
          </Button>
        </span>
      </div>
      <SliderField label="Left to right" value={item.x} onChange={(x) => edit({ x }, "x")} />
      <SliderField label="Top to bottom" value={item.y} onChange={(y) => edit({ y }, "y")} />
    </div>
  );
}

/** Captions follow the speech, so their words can be corrected or hidden here but not re-timed. */
function CaptionFields({ wordIds }: { wordIds: string[] }) {
  const store = useEditorStore();
  const words = useEditor((s) => s.project.words);
  const edits = useEditor((s) => s.doc.wordEdits);
  const shown = wordIds.flatMap((id) => words.find((w) => w.id === id) ?? []);
  const changed = shown.some((w) => edits[w.id] !== undefined);
  return (
    <section className="space-y-3">
      <Heading title="Caption" detail="Correct a word here. Leave it empty to hide it." />
      <div className="grid gap-1.5">
        {shown.map((w) => (
          <Input key={w.id} dir="auto" value={edits[w.id] ?? w.text} aria-label={`Word “${w.text}”`} maxLength={120} className="h-8 text-sm" onChange={(e) => store.getState().setWordTexts({ [w.id]: e.target.value }, `fold:word:${w.id}`)} />
        ))}
      </div>
      {changed && (
        <Button size="sm" variant="ghost" onClick={() => store.getState().setWordTexts(Object.fromEntries(shown.map((w) => [w.id, null])))}>
          <RotateCcw /> Back to the original words
        </Button>
      )}
    </section>
  );
}

// ───────────────────────── Fields ─────────────────────────

function Heading({ title, detail }: { title: string; detail?: string }) {
  return (
    <div>
      <h3 className="text-sm font-medium">{title}</h3>
      {detail && <p className="truncate text-[11px] text-muted-foreground">{detail}</p>}
    </div>
  );
}

function SliderField({ label, value, min = 0, max = 1, step = 0.01, format = (v) => `${Math.round(v * 100)}%`, onChange }: { label: string; value: number; min?: number; max?: number; step?: number; format?: (v: number) => string; onChange: (v: number) => void }) {
  return (
    <div className="space-y-2">
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono tabular-nums">{format(value)}</span>
      </div>
      <Slider min={min} max={max} step={step} value={[value]} onValueChange={([v]) => onChange(v)} aria-label={label} />
    </div>
  );
}

/** Seconds, applied on Enter or when leaving the field. */
function TimeField({ label, ms, onCommit }: { label: string; ms: number; onCommit: (ms: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = (ms / 1000).toFixed(2);
  const commit = () => {
    const seconds = Number(draft);
    if (draft !== null && draft.trim() !== "" && Number.isFinite(seconds) && draft !== shown) onCommit(Math.max(0, Math.round(seconds * 1000)));
    setDraft(null);
  };
  return (
    <label className="block space-y-1 text-[11px] text-muted-foreground">
      {label}
      <span className="relative block">
        <Input inputMode="decimal" value={draft ?? shown} onFocus={(e) => e.target.select()} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} className="h-8 pr-5 font-mono text-xs text-foreground" />
        <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2">s</span>
      </span>
    </label>
  );
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
      {label}
      <input type="color" value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff"} onChange={(e) => onChange(e.target.value)} className="h-7 w-10 cursor-pointer rounded border bg-transparent p-0.5" />
    </label>
  );
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 text-xs">
      <span>
        {label}
        {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
      </span>
      <Switch checked={checked} onCheckedChange={onChange} aria-label={label} />
    </label>
  );
}
