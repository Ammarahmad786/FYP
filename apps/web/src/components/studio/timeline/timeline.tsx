"use client";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Captions, Eye, EyeOff, Film, ImageIcon, Music, Type, Volume2, VolumeX, type LucideIcon } from "lucide-react";
import { buildPages, type CaptionPage } from "@creatorsync/core/captions/paging";
import { joinWords } from "@creatorsync/core/captions/spacing";
import { localizeStyle } from "@creatorsync/core/dub";
import { outputWords } from "@creatorsync/core/render";
import { applyWordEdits, moveSegments, placeSegments, snap, timelineDuration, trackKey, trimItem, trimSegment, VIDEO_TRACK, type EditorDoc, type PlacedSegment, type TimelineItem, type TrackKind } from "@creatorsync/core/timeline";
import { useElementSize } from "@/hooks/use-element-size";
import { useEditor, useEditorStore } from "@/lib/editor/context";
import { assetDuration, baseWordId, captionId, moveItems, newId, withSegments } from "@/lib/editor/store";
import { formatClock } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MAX_PPS, MIN_PPS, TimelineToolbar } from "./toolbar";
import { useFilmstrip, useWaveform, type Filmstrip } from "./use-media-previews";

const GUTTER = 92;
const TAIL_PX = 160; // room after the end to drop things
const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
const SNAP_PX = 8;
const DRAG_THRESHOLD_PX = 4;
const LANE_H = { TEXT: 28, OVERLAY: 40, CAPTIONS: 26, VIDEO: 60, AUDIO: 36 } as const;
const RULER_H = 24;

type LaneKind = TrackKind | "CAPTIONS" | "VIDEO";
interface Lane {
  key: string;
  kind: LaneKind;
  track: number;
  label: string;
  icon: LucideIcon;
  top: number;
  height: number;
}

/** Top to bottom as they are drawn: titles over overlays over captions over the video, then sound. */
function buildLanes(items: TimelineItem[]): Lane[] {
  const count = (kind: TrackKind) => items.reduce((n, i) => (i.kind === kind ? Math.max(n, i.track + 1) : n), 0);
  const many = (kind: TrackKind, name: string, icon: LucideIcon, reverse: boolean) => {
    const n = Math.max(1, count(kind)); // An empty lane still shows, as a place to drop things.
    const lanes = Array.from({ length: n }, (_, track) => ({ key: trackKey(kind, track), kind, track, label: n > 1 ? `${name} ${track + 1}` : name, icon, height: LANE_H[kind] }));
    return reverse ? lanes.reverse() : lanes;
  };
  let top = RULER_H;
  return [
    ...many("TEXT", "Text", Type, true),
    ...many("OVERLAY", "Overlay", ImageIcon, true),
    { key: "CAPTIONS", kind: "CAPTIONS" as const, track: 0, label: "Captions", icon: Captions, height: LANE_H.CAPTIONS },
    { key: VIDEO_TRACK, kind: "VIDEO" as const, track: 0, label: "Video", icon: Film, height: LANE_H.VIDEO },
    ...many("AUDIO", "Audio", Music, false),
  ].map((l) => {
    const lane = { ...l, top };
    top += l.height;
    return lane;
  });
}

interface DragState {
  kind: "segments" | "marquee";
  /** Pointer offset while dragging clips. */
  dx?: number;
  dropIndex?: number;
  box?: { x0: number; y0: number; x1: number; y1: number };
}

export function Timeline() {
  const store = useEditorStore();
  const project = useEditor((s) => s.project);
  const doc = useEditor((s) => s.doc);
  const isPlaying = useEditor((s) => s.isPlaying);
  const selected = useEditor((s) => s.selected);
  const activeClipId = useEditor((s) => s.activeClipId);
  const [viewRef, view] = useElementSize<HTMLDivElement>();
  const [pps, setPps] = useState(40); // pixels per second
  const [scrollLeft, setScrollLeft] = useState(0);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [guide, setGuide] = useState<number | null>(null);

  const total = timelineDuration(doc.segments);
  const placed = useMemo(() => placeSegments(doc.segments), [doc.segments]);
  const lanes = useMemo(() => buildLanes(doc.items), [doc.items]);
  const style = useMemo(() => localizeStyle(doc.style, project.language), [doc.style, project.language]);
  const pages = useMemo(() => buildPages(outputWords(applyWordEdits(project.words, doc.wordEdits), doc.segments), [], style), [project.words, doc.wordEdits, doc.segments, style]);
  const wave = useWaveform(project.media?.waveformUrl);
  const strip = useFilmstrip(project.media?.proxyUrl, project.durationMs);
  const selectedIds = useMemo(() => new Set(selected), [selected]);

  const px = useCallback((ms: number) => (ms / 1000) * pps, [pps]);
  const contentEnd = Math.max(total, ...doc.items.map((i) => i.endMs), 0);
  const width = Math.max(view.width - GUTTER, px(contentEnd) + TAIL_PX);
  const height = lanes[lanes.length - 1].top + lanes[lanes.length - 1].height;
  // Only what is on screen is drawn, so an hour of captions scrolls as smoothly as a minute.
  const from = ((scrollLeft - GUTTER - 300) / pps) * 1000;
  const to = ((scrollLeft + view.width + 300) / pps) * 1000;
  const onScreen = (a: number, b: number) => b >= from && a <= to;

  // ── Zoom ─────────────────────────────────────────────────────────────────────────────────────
  const zoom = useCallback(
    (next: number, anchorX?: number) => {
      const el = viewRef.current;
      const value = Math.min(MAX_PPS, Math.max(MIN_PPS, next));
      if (!el) return setPps(value);
      // Keep the playhead (or the pointer) where it is on screen.
      const x = anchorX ?? Math.min(el.clientWidth - 40, Math.max(GUTTER, (store.getState().currentTimeMs / 1000) * pps - el.scrollLeft + GUTTER));
      const seconds = (x - GUTTER + el.scrollLeft) / pps;
      setPps(value);
      requestAnimationFrame(() => (el.scrollLeft = seconds * value - x + GUTTER));
    },
    [pps, store, viewRef],
  );
  const fit = useCallback(() => {
    if (total && view.width) setPps(Math.min(MAX_PPS, Math.max(MIN_PPS, (view.width - GUTTER - 40) / (total / 1000))));
    viewRef.current?.scrollTo({ left: 0 });
  }, [total, view.width, viewRef]);
  // Start with the whole timeline in view.
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || !view.width || !total) return;
    fitted.current = true;
    fit();
  }, [fit, view.width, total]);

  useEffect(() => {
    const el = viewRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoom(pps * Math.exp(-e.deltaY * 0.005), e.clientX - el.getBoundingClientRect().left);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable=true]"))) return;
      if (e.key === "+" || e.key === "=") zoom(pps * 1.4);
      else if (e.key === "-") zoom(pps / 1.4);
      else if (e.key === "Z" && e.shiftKey) fit();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKey);
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
    };
  }, [zoom, fit, pps, viewRef]);

  // Follow the playhead while playing.
  useEffect(() => {
    if (!isPlaying) return;
    return store.subscribe((s) => {
      const el = viewRef.current;
      if (!el) return;
      const x = (s.currentTimeMs / 1000) * pps;
      if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth - GUTTER - 40) el.scrollLeft = x - 40;
    });
  }, [isPlaying, pps, store, viewRef]);

  // ── Pointer helpers ──────────────────────────────────────────────────────────────────────────
  const point = (e: { clientX: number; clientY: number }) => {
    const el = viewRef.current!;
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left + el.scrollLeft - GUTTER, y: e.clientY - r.top + el.scrollTop };
  };
  const timeAt = (e: { clientX: number; clientY: number }) => (point(e).x / pps) * 1000;

  /** Runs a drag: `onMove` gets the live position, and the view scrolls when the pointer nears an edge. */
  const track = (e: ReactPointerEvent, onMove: (p: { x: number; y: number }, ev: { shiftKey: boolean }) => void, onEnd: (moved: boolean) => void) => {
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    let latest = { clientX: e.clientX, clientY: e.clientY, shiftKey: e.shiftKey };
    let raf = 0;
    const edgeScroll = () => {
      raf = requestAnimationFrame(edgeScroll);
      const el = viewRef.current;
      if (!el || !moved) return;
      const r = el.getBoundingClientRect();
      const by = latest.clientX > r.right - 30 ? 12 : latest.clientX < r.left + GUTTER + 10 && el.scrollLeft > 0 ? -12 : 0;
      if (!by) return;
      el.scrollLeft += by;
      onMove(point(latest), latest);
    };
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_THRESHOLD_PX) return;
      moved = true;
      latest = { clientX: ev.clientX, clientY: ev.clientY, shiftKey: ev.shiftKey };
      onMove(point(ev), ev);
    };
    const up = () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      setGuide(null);
      onEnd(moved);
    };
    raf = requestAnimationFrame(edgeScroll);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  /** Edges to snap to, leaving out the things being moved. */
  const snapPoints = (base: EditorDoc, moving: Set<string>) => [
    0,
    store.getState().currentTimeMs,
    ...placeSegments(base.segments).flatMap((s) => [s.at, s.until]),
    ...base.items.filter((i) => !moving.has(i.id)).flatMap((i) => [i.startMs, i.endMs]),
  ];
  const snapTo = (t: number, points: number[]) => {
    const hit = store.getState().snapping ? snap(t, points, (SNAP_PX / pps) * 1000) : { t, point: null };
    setGuide(hit.point);
    return hit.t;
  };

  // ── Gestures ─────────────────────────────────────────────────────────────────────────────────
  const scrub = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const s = store.getState();
    s.seek(timeAt(e));
    track(e, (p) => store.getState().seek((p.x / pps) * 1000), () => {});
  };

  const pressEmpty = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    if (e.pointerType === "touch") {
      // A swipe scrolls; a tap moves the playhead.
      const at = timeAt(e);
      const from = { x: e.clientX, y: e.clientY };
      window.addEventListener("pointerup", (ev) => {
        if (Math.hypot(ev.clientX - from.x, ev.clientY - from.y) > 8) return;
        store.getState().select([]);
        store.getState().seek(at);
      }, { once: true });
      return;
    }
    const start = point(e);
    const keep = e.shiftKey ? store.getState().selected : [];
    track(
      e,
      (p) => {
        const box = { x0: Math.min(start.x, p.x), x1: Math.max(start.x, p.x), y0: Math.min(start.y, p.y), y1: Math.max(start.y, p.y) };
        setDrag({ kind: "marquee", box });
        const within = (a: number, b: number, laneKey: string) => {
          const lane = lanes.find((l) => l.key === laneKey);
          return !!lane && px(b) > box.x0 && px(a) < box.x1 && lane.top + lane.height > box.y0 && lane.top < box.y1;
        };
        const d = store.getState().doc;
        const ids = [...placeSegments(d.segments).filter((s) => within(s.at, s.until, VIDEO_TRACK)), ...d.items.filter((i) => within(i.startMs, i.endMs, trackKey(i.kind, i.track)))].map((x) => x.id);
        store.setState({ selected: [...new Set([...keep, ...ids])], selection: null });
      },
      (moved) => {
        setDrag(null);
        const s = store.getState();
        if (!moved) {
          if (!keep.length) s.select([]);
          s.seek((start.x / pps) * 1000);
        } else if (s.selected.length) s.setRightTab("edit");
      },
    );
  };

  /** Selection on press, so dragging an unselected clip moves just that clip. */
  const press = (e: ReactPointerEvent, id: string): { additive: boolean; was: boolean } => {
    e.stopPropagation();
    const s = store.getState();
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const was = s.selected.includes(id);
    if (additive) s.select([id], "toggle");
    else if (!was) s.select([id]);
    return { additive, was };
  };

  const dragSegment = (e: ReactPointerEvent, segment: PlacedSegment) => {
    if (e.button !== 0) return;
    const { additive, was } = press(e, segment.id);
    const start = point(e);
    const base = store.getState().doc;
    const ids = new Set(base.segments.filter((s) => store.getState().selected.includes(s.id)).map((s) => s.id));
    const all = placeSegments(base.segments);
    let dropIndex: number | null = null;
    track(
      e,
      (p) => {
        if (!ids.size) return;
        const t = (p.x / pps) * 1000;
        // Drop before the first clip whose middle is right of the pointer.
        const next = all.find((s) => t < (s.at + s.until) / 2);
        dropIndex = next ? next.index : all.length;
        setDrag({ kind: "segments", dx: p.x - start.x, dropIndex });
      },
      (moved) => {
        setDrag(null);
        const s = store.getState();
        if (!moved) {
          if (!additive && was) s.select([segment.id]);
          if (!additive) s.seek(Math.min(segment.until - 1, (start.x / pps) * 1000));
          return;
        }
        if (dropIndex === null) return;
        const segments = moveSegments(base.segments, ids, dropIndex);
        if (segments.some((x, i) => x.id !== base.segments[i].id)) s.apply((d) => withSegments(d, segments, s.linked));
      },
    );
  };

  const dragItem = (e: ReactPointerEvent, item: TimelineItem) => {
    if (e.button !== 0) return;
    const { additive, was } = press(e, item.id);
    const start = point(e);
    const base = store.getState().doc;
    const moving = base.items.filter((i) => store.getState().selected.includes(i.id));
    const ids = new Set(moving.map((i) => i.id));
    const points = snapPoints(base, ids);
    const first = Math.min(...moving.map((i) => i.startMs));
    const gesture = newId();
    track(
      e,
      (p) => {
        if (!moving.length) return;
        const raw = Math.max(-first, ((p.x - start.x) / pps) * 1000);
        // Whichever edge of the pressed item is closer to something decides the snap.
        const byStart = snapTo(item.startMs + raw, points) - item.startMs;
        const byEnd = snapTo(item.endMs + raw, points) - item.endMs;
        const by = Math.max(-first, byStart !== raw ? byStart : byEnd);
        if (byStart !== raw) setGuide(item.startMs + byStart);
        // One item can change lane; dragging past the outermost lane makes a new one.
        const same = lanes.filter((l) => l.kind === item.kind);
        const maxTrack = Math.max(...same.map((l) => l.track));
        const over = same.find((l) => p.y >= l.top && p.y < l.top + l.height);
        const outward = item.kind === "AUDIO" ? p.y >= same[same.length - 1].top + same[same.length - 1].height : p.y < same[0].top;
        const lane = moving.length === 1 ? { kind: item.kind, track: over ? over.track : outward ? maxTrack + 1 : item.track } : undefined;
        store.getState().apply(() => moveItems(base, new Map(moving.map((i) => [i.id, i.startMs + by])), lane), gesture);
      },
      (moved) => {
        const s = store.getState();
        if (moved) return s.tidyTracks();
        if (additive) return;
        if (was) s.select([item.id]);
        // Show what was picked, unless the playhead is already on it.
        const now = s.currentTimeMs;
        if (now < item.startMs || now >= item.endMs) s.seek(Math.min(item.endMs - 1, Math.max(item.startMs, (start.x / pps) * 1000)));
      },
    );
  };

  const dragEdge = (e: ReactPointerEvent, target: PlacedSegment | TimelineItem, edge: "start" | "end") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const s = store.getState();
    if (!s.selected.includes(target.id)) s.select([target.id]);
    const base = s.doc;
    const start = point(e);
    const points = snapPoints(base, new Set([target.id]));
    const gesture = newId();
    track(
      e,
      (p) => {
        const by = ((p.x - start.x) / pps) * 1000;
        const { apply, linked, assets } = store.getState();
        if ("kind" in target) {
          const t = snapTo((edge === "start" ? target.startMs : target.endMs) + by, points);
          apply(() => {
            const item = trimItem(target, edge, t, assetDuration(assets, target));
            return moveItems({ ...base, items: base.items.map((i) => (i.id === target.id ? item : i)) }, new Map([[target.id, item.startMs]]));
          }, gesture);
        } else {
          // The clip's other end stays where it is in the source; the clips after it close up.
          const t = edge === "end" ? snapTo(target.until + by, points.filter((x) => x <= target.until)) : target.at + by;
          const sourceEdge = edge === "end" ? target.endMs + (t - target.until) : target.startMs + (t - target.at);
          apply(() => withSegments(base, trimSegment(base.segments, target.id, edge, sourceEdge, project.durationMs), linked), gesture);
        }
      },
      () => store.getState().tidyTracks(),
    );
  };

  const selectLane = (lane: Lane, additive: boolean) => {
    const s = store.getState();
    const mode = additive ? "add" : "replace";
    if (lane.kind === "VIDEO") s.select(doc.segments.map((x) => x.id), mode);
    else if (lane.kind === "CAPTIONS") s.setRightTab("style");
    else s.select(doc.items.filter((i) => i.kind === lane.kind && i.track === lane.track).map((i) => i.id), mode);
  };

  const laneTop = (kind: LaneKind, track = 0) => lanes.find((l) => l.kind === kind && l.track === track)?.top ?? RULER_H;
  const tickStep = TICK_STEPS.find((s) => s * pps >= 64) ?? 600;
  const firstTick = Math.max(0, Math.floor(from / 1000 / tickStep));
  const lastTick = Math.min(Math.ceil(width / pps / tickStep), Math.ceil(to / 1000 / tickStep));
  const activeClip = project.clips.find((c) => c.id === activeClipId);
  const dropX = drag?.kind === "segments" && drag.dropIndex !== undefined ? px(placed[drag.dropIndex]?.at ?? total) : null;

  return (
    <div className="flex size-full flex-col bg-background">
      <TimelineToolbar pps={pps} onZoom={zoom} onFit={fit} />
      <div ref={viewRef} className="relative min-h-0 flex-1 overflow-auto select-none" onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)} data-testid="timeline">
        <div className="relative flex min-h-full" style={{ width: width + GUTTER, height }}>
          {/* Lane names: click to select everything in the lane, button to switch it off. */}
          <div className="sticky left-0 z-30 h-full shrink-0 border-r bg-background" style={{ width: GUTTER }}>
            <div className="sticky top-0 z-10 border-b bg-background" style={{ height: RULER_H }} />
            {lanes.map((lane) => (
              <LaneHeader key={lane.key} lane={lane} doc={doc} onSelect={selectLane} />
            ))}
          </div>

          <div className="relative min-h-full flex-1" onPointerDown={pressEmpty}>
            <div className="sticky top-0 z-20 cursor-pointer touch-none border-b bg-background" style={{ height: RULER_H }} onPointerDown={(e) => { e.stopPropagation(); scrub(e); }} data-testid="ruler">
              {Array.from({ length: Math.max(0, lastTick - firstTick + 1) }, (_, i) => (firstTick + i) * tickStep).map((s) => (
                <div key={s} className="pointer-events-none absolute top-0 h-full border-l border-border pl-1 font-mono text-[10px] leading-6 text-muted-foreground" style={{ left: s * pps }}>
                  {formatClock(s * 1000, tickStep < 1)}
                </div>
              ))}
            </div>

            {lanes.map((l, i) => (
              <div key={l.key} className={cn("pointer-events-none absolute inset-x-0 border-b border-border/40", i % 2 && "bg-muted/20")} style={{ top: l.top, height: l.height }} />
            ))}

            {/* Video */}
            {placed.map((s) =>
              onScreen(s.at, s.until) || (drag?.kind === "segments" && selectedIds.has(s.id)) ? (
                <Block
                  key={s.id}
                  id={s.id}
                  label={`Clip ${s.index + 1}`}
                  selected={selectedIds.has(s.id)}
                  left={px(s.at)}
                  width={px(s.until - s.at)}
                  top={laneTop("VIDEO")}
                  height={LANE_H.VIDEO}
                  dx={drag?.kind === "segments" && selectedIds.has(s.id) ? drag.dx : undefined}
                  dim={doc.offTracks.includes(VIDEO_TRACK) || s.volume === 0}
                  className="border-amber-300/50 bg-amber-950"
                  onPointerDown={(e) => dragSegment(e, s)}
                  onEdge={(e, edge) => dragEdge(e, s, edge)}
                >
                  <SegmentPicture segment={s} pps={pps} strip={strip} wave={wave} muted={s.volume === 0 || doc.offTracks.includes(VIDEO_TRACK)} viewFrom={from} viewTo={to} />
                </Block>
              ) : null,
            )}

            {/* Captions */}
            {pages.map((p, i) => (onScreen(p.startMs, p.endMs) ? <CaptionBlock key={`${p.words[0].id}-${i}`} page={p} left={px(p.startMs)} width={px(p.endMs - p.startMs)} top={laneTop("CAPTIONS")} selected={selectedIds.has(captionId(baseWordId(p.words[0].id)))} dim={!doc.captions} /> : null))}

            {/* Text, overlays, audio */}
            {doc.items.map((i) => (onScreen(i.startMs, i.endMs) ? <ItemBlock key={i.id} item={i} left={px(i.startMs)} width={px(i.endMs - i.startMs)} top={laneTop(i.kind, i.track)} selected={selectedIds.has(i.id)} dim={doc.offTracks.includes(trackKey(i.kind, i.track))} past={i.startMs >= total} onPointerDown={(e) => dragItem(e, i)} onEdge={(e, edge) => dragEdge(e, i, edge)} /> : null))}

            {/* The selected AI clip, where it plays now */}
            {activeClip &&
              placed
                .filter((s) => s.startMs < activeClip.endMs && s.endMs > activeClip.startMs)
                .map((s) => {
                  const a = s.at + Math.max(activeClip.startMs, s.startMs) - s.startMs;
                  const b = s.at + Math.min(activeClip.endMs, s.endMs) - s.startMs;
                  return <div key={s.id} className="pointer-events-none absolute h-1 rounded-full bg-primary" style={{ left: px(a), width: px(b - a), top: laneTop("VIDEO") - 2 }} />;
                })}

            {total > 0 && <div className="pointer-events-none absolute inset-y-0 border-l border-dashed border-muted-foreground/40" style={{ left: px(total), top: RULER_H }} />}
            {dropX !== null && <div className="pointer-events-none absolute z-20 w-1 -translate-x-1/2 rounded-full bg-primary shadow-[0_0_12px_var(--primary)]" style={{ left: dropX, top: laneTop("VIDEO") - 4, height: LANE_H.VIDEO + 8 }} />}
            {guide !== null && <div className="pointer-events-none absolute inset-y-0 z-20 w-px bg-sky-400" style={{ left: px(guide) }} />}
            {drag?.box && <div className="pointer-events-none absolute z-20 rounded-sm border border-primary bg-primary/15" style={{ left: drag.box.x0, top: drag.box.y0, width: drag.box.x1 - drag.box.x0, height: drag.box.y1 - drag.box.y0 }} />}
            <Playhead pps={pps} onPointerDown={scrub} />
          </div>
        </div>
      </div>
    </div>
  );
}

function LaneHeader({ lane, doc, onSelect }: { lane: Lane; doc: EditorDoc; onSelect: (lane: Lane, additive: boolean) => void }) {
  const store = useEditorStore();
  const captions = lane.kind === "CAPTIONS";
  const off = captions ? !doc.captions : doc.offTracks.includes(lane.key);
  const sound = lane.kind === "AUDIO" || lane.kind === "VIDEO";
  const Icon = lane.icon;
  const Toggle = sound ? (off ? VolumeX : Volume2) : off ? EyeOff : Eye;
  const action = sound ? (off ? "Unmute" : "Mute") : off ? "Show" : "Hide";
  return (
    <div className="flex items-center gap-1 border-b border-border/40 pr-1 pl-2 text-[11px]" style={{ height: lane.height }}>
      <button className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-muted-foreground hover:text-foreground" onClick={(e) => onSelect(lane, e.shiftKey)} title={captions ? "Caption style" : `Select everything on ${lane.label}`}>
        <Icon className="size-3.5 shrink-0" />
        <span className="truncate">{lane.label}</span>
      </button>
      <button
        aria-label={`${action} ${lane.label}`}
        aria-pressed={off}
        title={`${action} ${lane.label}`}
        className={cn("rounded p-0.5 hover:bg-muted", off ? "text-primary" : "text-muted-foreground")}
        onClick={() => (captions ? store.getState().setCaptions(off) : store.getState().toggleTrack(lane.key))}
      >
        <Toggle className="size-3.5" />
      </button>
    </div>
  );
}

interface BlockProps {
  id: string;
  label: string;
  selected: boolean;
  left: number;
  width: number;
  top: number;
  height: number;
  dx?: number;
  dim?: boolean;
  className?: string;
  title?: string;
  onPointerDown: (e: ReactPointerEvent) => void;
  onEdge?: (e: ReactPointerEvent, edge: "start" | "end") => void;
  children?: ReactNode;
}

/** Anything on the timeline: press to select, drag to move, drag an edge to trim. */
function Block({ id, label, selected, left, width, top, height, dx, dim, className, title, onPointerDown, onEdge, children }: BlockProps) {
  const store = useEditorStore();
  return (
    <div
      data-block={id}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selected}
      title={title}
      onPointerDown={onPointerDown}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault();
        store.getState().select([id], e.shiftKey ? "toggle" : "replace");
      }}
      className={cn(
        "group/block absolute cursor-grab touch-none overflow-hidden rounded-md border text-[10px] outline-none focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-dashed focus-visible:outline-foreground/80",
        className,
        selected && "z-10 border-primary ring-2 ring-primary",
        dim && "opacity-45",
        dx !== undefined && "z-30 cursor-grabbing opacity-80 shadow-xl",
      )}
      style={{ left, width: Math.max(3, width - 1), top: top + 2, height: height - 4, transform: dx !== undefined ? `translateX(${dx}px)` : undefined }}
    >
      {children}
      {onEdge &&
        width > 14 &&
        (["start", "end"] as const).map((edge) => (
          <span
            key={edge}
            data-edge={edge}
            onPointerDown={(e) => onEdge(e, edge)}
            className={cn("absolute inset-y-0 z-10 grid w-2 cursor-ew-resize touch-none place-items-center bg-primary opacity-0 transition-opacity group-hover/block:opacity-90 pointer-coarse:w-3.5", selected && "opacity-100", edge === "start" ? "left-0" : "right-0")}
          >
            <span className="h-3 w-0.5 rounded-full bg-primary-foreground/70" />
          </span>
        ))}
    </div>
  );
}

const SegmentPicture = memo(function SegmentPicture({ segment: s, pps, strip, wave, muted, viewFrom, viewTo }: { segment: PlacedSegment; pps: number; strip: Filmstrip | null; wave: { peaks: number[]; perSecond: number } | null; muted: boolean; viewFrom: number; viewTo: number }) {
  const width = ((s.until - s.at) / 1000) * pps;
  const picH = LANE_H.VIDEO - 4 - 18;
  const frameW = strip ? Math.max(12, picH * strip.aspect) : 0;
  const frames: ReactNode[] = [];
  if (strip) {
    const first = Math.max(0, Math.floor((((viewFrom - s.at) / 1000) * pps) / frameW));
    const last = Math.min(Math.ceil(width / frameW), Math.ceil((((viewTo - s.at) / 1000) * pps) / frameW));
    for (let i = first; i < last; i++) {
      const src = strip.frames[Math.min(strip.frames.length - 1, Math.floor((s.startMs + ((i + 0.5) * frameW * 1000) / pps) / strip.stepMs))];
      // eslint-disable-next-line @next/next/no-img-element -- in-memory frames
      if (src) frames.push(<img key={i} src={src} alt="" draggable={false} className="absolute top-0 h-full" style={{ left: i * frameW, width: frameW }} />);
    }
  }
  // About one bar every 3 px, from the visible part only.
  let path = "";
  if (wave) {
    const x0 = Math.max(0, ((viewFrom - s.at) / 1000) * pps);
    const x1 = Math.min(width, ((viewTo - s.at) / 1000) * pps);
    const perBar = Math.max(1, Math.round((3 / pps) * wave.perSecond));
    for (let x = Math.floor(x0 / 3) * 3; x < x1; x += 3) {
      const at = Math.floor(((s.startMs + (x / pps) * 1000) / 1000) * wave.perSecond);
      let peak = 0;
      for (let k = at; k < at + perBar; k++) peak = Math.max(peak, wave.peaks[k] ?? 0);
      const h = Math.max(0.5, (peak / 100) * 8);
      path += `M${x + 1.5} ${9 - h}V${9 + h}`;
    }
  }
  return (
    <div className="pointer-events-none absolute inset-0">
      <div className="absolute inset-x-0 top-0 overflow-hidden" style={{ height: picH }}>
        {frames}
      </div>
      <svg className={cn("absolute inset-x-0 bottom-0 h-[18px] w-full bg-amber-950", muted ? "text-white/25" : "text-amber-300")} aria-hidden>
        <path d={path} stroke="currentColor" strokeWidth={2} />
      </svg>
      <span className="absolute top-0.5 left-1 rounded bg-black/60 px-1 text-[9px] text-white">{s.index + 1}</span>
    </div>
  );
});

function CaptionBlock({ page, left, width, top, selected, dim }: { page: CaptionPage; left: number; width: number; top: number; selected: boolean; dim: boolean }) {
  const store = useEditorStore();
  const text = joinWords(page.words.map((w) => w.text));
  return (
    <Block
      id={captionId(page.words[0].id)}
      label={`Caption: ${text}`}
      title={text}
      selected={selected}
      left={left}
      width={width}
      top={top}
      height={LANE_H.CAPTIONS}
      dim={dim}
      className="cursor-pointer border-yellow-200/20 bg-yellow-200/15 text-foreground/90"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        const s = store.getState();
        s.selectCaption(page.words.map((w) => w.id), e.shiftKey || e.metaKey || e.ctrlKey ? "toggle" : "replace");
        s.seek(page.startMs + 1);
      }}
    >
      <span className="block truncate px-1 leading-5" dir="auto">
        {text}
      </span>
    </Block>
  );
}

const ITEM_LOOK: Record<TrackKind, string> = {
  TEXT: "border-orange-300/40 bg-orange-500/80 text-white",
  OVERLAY: "border-sky-300/40 bg-sky-700/90 text-white",
  AUDIO: "border-emerald-300/40 bg-emerald-800 text-white",
};

function ItemBlock({ item, past, ...block }: { item: TimelineItem; past: boolean; left: number; width: number; top: number; selected: boolean; dim: boolean; onPointerDown: (e: ReactPointerEvent) => void; onEdge: (e: ReactPointerEvent, edge: "start" | "end") => void }) {
  const asset = useEditor((s) => (item.kind === "TEXT" ? null : (s.assets.find((a) => a.id === item.assetId) ?? null)));
  const name = item.kind === "TEXT" ? item.text || "Empty text" : (asset?.name ?? "Deleted file");
  return (
    <Block {...block} id={item.id} label={`${item.kind === "TEXT" ? "Text" : item.kind === "AUDIO" ? "Audio" : "Overlay"}: ${name}`} title={past ? `${name} (after the end of the video, so it won't be exported)` : name} height={LANE_H[item.kind]} dim={block.dim || past} className={ITEM_LOOK[item.kind]}>
      <span className="pointer-events-none flex h-full items-center gap-1 px-2.5">
        {item.kind === "OVERLAY" && item.media === "image" && asset?.url && (
          // eslint-disable-next-line @next/next/no-img-element -- signed URL from the user's own storage
          <img src={asset.url} alt="" className="h-6 rounded-sm object-cover" />
        )}
        <span className="truncate" dir="auto">
          {name}
        </span>
      </span>
    </Block>
  );
}

function Playhead({ pps, onPointerDown }: { pps: number; onPointerDown: (e: ReactPointerEvent) => void }) {
  const t = useEditor((s) => s.currentTimeMs);
  return (
    <div className="pointer-events-none absolute inset-y-0 z-20 w-px bg-foreground" style={{ left: (t / 1000) * pps }} data-testid="playhead">
      <div className="pointer-events-auto sticky top-0 -ml-[7px] h-4 w-[15px] cursor-ew-resize touch-none rounded-b-md bg-foreground" onPointerDown={(e) => { e.stopPropagation(); onPointerDown(e); }} />
    </div>
  );
}
