// Editor state. Everything that is saved, undone and exported lives in one immutable `doc`
// (core/timeline EditorDoc); the rest is what this browser tab is looking at. Times are timeline
// time unless a name says source.

import { createStore } from "zustand/vanilla";
import { libraryStyle } from "@creatorsync/core/captions/presets";
import { detectSilences, rangeForWords } from "@creatorsync/core/edl";
import { initialDoc } from "@creatorsync/core/templates";
import {
  compactTracks,
  duplicateSegments,
  freeTrack,
  isTrackOff,
  locate,
  moveSegments,
  overlaps,
  placeSegments,
  relinkItems,
  removeFromSource,
  restoreToSource,
  sourceToTimeline,
  splitItem,
  splitSegments,
  timelineDuration,
  timelineRangeOf,
  trimItem,
  trimSegment,
  wholeVideo,
  type EditorDoc,
  type ProjectAsset,
  type Segment,
  type TextItem,
  type TimelineItem,
  type TrackKind,
} from "@creatorsync/core/timeline";
import type { AspectRatio, CaptionStyle, ClipLayout, ProjectData, Range } from "@creatorsync/core/types";

export type LeftTab = "media" | "text" | "captions" | "clips" | "translate" | "enhance" | "brand";
export type RightTab = "edit" | "transcript" | "style" | "export";
export type SaveState = "saved" | "unsaved" | "saving" | "error" | "conflict";
export type AlignAction = "start-playhead" | "end-playhead" | "left" | "right" | "close-gaps";

/** A run of words selected in the transcript. */
export interface Selection {
  anchor: number;
  focus: number;
}

/** A caption block is selected by its first word; its edits are stored per word. */
export const captionId = (wordId: string) => `cap:${wordId}`;
/** Words repeated on the timeline (a duplicated clip) get "-1", "-2"…; edits belong to the original. */
export const baseWordId = (id: string) => id.replace(/-\d+$/, "");

export interface EditorState {
  project: ProjectData;
  assets: ProjectAsset[];
  doc: EditorDoc;
  revision: number;
  saveState: SaveState;

  currentTimeMs: number;
  isPlaying: boolean;
  /** Bumped by every deliberate jump, so the player can tell it from normal playback. */
  seekCount: number;
  /** When set, playback stops at `endMs` (clip / selection preview). */
  playRange: Range | null;
  /** Ids of selected segments, items and captions (captionId). */
  selected: string[];
  /** Words in the selected caption blocks, by caption id. */
  captionWords: Record<string, string[]>;
  selection: Selection | null;
  activeClipId: string | null;
  pictureKey: string | null;
  snapping: boolean;
  /** Text and overlays follow the video under them when it is cut or moved. */
  linked: boolean;

  leftTab: LeftTab;
  rightTab: RightTab;
  past: EditorDoc[];
  future: EditorDoc[];

  /**
   * The one way the document changes. Calls sharing a `gesture` (one drag, one slider pull) make a
   * single undo step.
   */
  apply: (change: (doc: EditorDoc) => EditorDoc, gesture?: string) => void;
  /** Removes lanes a drag has emptied, without adding an undo step. */
  tidyTracks: () => void;
  undo: () => void;
  redo: () => void;

  seek: (t: number) => void;
  seekSource: (sourceMs: number) => void;
  setTime: (t: number) => void;
  play: (range?: Range) => void;
  playSource: (range: Range) => void;
  pause: () => void;
  togglePlay: () => void;

  select: (ids: string[], mode?: "replace" | "toggle" | "add") => void;
  selectCaption: (wordIds: string[], mode?: "replace" | "toggle") => void;
  selectAll: () => void;
  splitAtPlayhead: () => boolean;
  trimToPlayhead: (edge: "start" | "end") => boolean;
  deleteSelected: () => void;
  duplicateSelected: () => void;
  align: (action: AlignAction) => void;
  moveSelectedBy: (ms: number) => void;
  updateSegments: (ids: string[], patch: Partial<Pick<Segment, "volume" | "frameX" | "look">>, gesture?: string) => void;
  updateItems: (ids: string[], patch: Partial<Omit<TextItem, "id" | "kind">> & { volume?: number; opacity?: number; w?: number; full?: boolean }, gesture?: string) => void;
  addText: (text: Partial<TextItem>) => void;
  addAsset: (asset: ProjectAsset, at?: number) => void;
  toggleTrack: (key: string) => void;
  setWordTexts: (texts: Record<string, string | null>, gesture?: string) => void;

  setSelection: (s: Selection | null) => void;
  deleteSelection: () => void;
  restoreWord: (index: number) => void;
  removeFillers: () => number;
  removeSilences: (minGapMs: number) => number;
  restoreAll: () => void;

  applyPreset: (id: string) => void;
  updateStyle: (patch: Partial<CaptionStyle>) => void;
  setAspectRatio: (r: AspectRatio) => void;
  setLayout: (l: ClipLayout) => void;
  setCaptions: (on: boolean) => void;
  setWatermark: (on: boolean) => void;
  setActiveClip: (id: string | null) => void;
  setLeftTab: (t: LeftTab) => void;
  setRightTab: (t: RightTab) => void;
  setSnapping: (on: boolean) => void;
  setLinked: (on: boolean) => void;
  /** Plays another copy of the source video (core/treatment). `key` says which one it is. */
  setPicture: (url: string, key: string) => void;
  setAssets: (change: (assets: ProjectAsset[]) => ProjectAsset[]) => void;
}

const HISTORY_LIMIT = 100;
/** Rapid edits of the same field within this time fold into one undo step. */
const FOLD_MS = 800;
const DEFAULT_TEXT_MS = 3000;
const DEFAULT_IMAGE_MS = 4000;

let idSeq = 0;
export const newId = () => `e${Date.now().toString(36)}${(idSeq++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** `doc` with a different main track, keeping linked text and overlays on their moment. */
export function withSegments(doc: EditorDoc, segments: Segment[], linked: boolean): EditorDoc {
  return { ...doc, segments, items: linked ? settle(relinkItems(doc.items, doc.segments, segments)) : doc.items };
}

/** Gives every item a lane where it covers nothing else; items already in place keep theirs. */
export function settle(items: TimelineItem[]): TimelineItem[] {
  const placed: TimelineItem[] = [];
  for (const item of items) {
    const track = freeTrack(placed, item.kind, item, item.track);
    placed.push(track === item.track ? item : { ...item, track });
  }
  return placed;
}

export const isCovered = (segments: Range[], sourceMs: number) => segments.some((s) => sourceMs >= s.startMs && sourceMs < s.endMs);

export function createEditorStore(project: ProjectData) {
  let lastGesture: { key: string; at: number } | null = null;

  return createStore<EditorState>()((set, get) => {
    const cutSource = (ranges: Range[]) => get().apply((doc) => withSegments(doc, removeFromSource(doc.segments, ranges, newId), get().linked));
    const pick = () => {
      const { doc, selected } = get();
      const ids = new Set(selected);
      return { ids, segments: doc.segments.filter((s) => ids.has(s.id)), items: doc.items.filter((i) => ids.has(i.id)) };
    };
    const place = (item: TimelineItem) => {
      get().apply((doc) => ({ ...doc, items: [...doc.items, { ...item, track: freeTrack(doc.items, item.kind, item) }] }));
      set({ selected: [item.id], rightTab: "edit" });
    };
    /** Where a new item of this length goes: at the playhead, or pulled back so it isn't past the end. */
    const slot = (lengthMs: number, at = get().currentTimeMs) => {
      const end = timelineDuration(get().doc.segments);
      // Rounded down, so a new item is already showing at the playhead that placed it.
      const startMs = Math.floor(Math.max(0, at >= end - 200 ? end - lengthMs : at));
      return { startMs, endMs: startMs + Math.round(lengthMs) };
    };

    return {
      project,
      assets: project.assets ?? [],
      doc: project.editor?.doc ?? initialDoc(project.durationMs),
      revision: project.editor?.revision ?? 0,
      saveState: "saved",

      currentTimeMs: 0,
      isPlaying: false,
      seekCount: 0,
      playRange: null,
      selected: [],
      captionWords: {},
      selection: null,
      activeClipId: null,
      pictureKey: null,
      snapping: true,
      linked: true,

      leftTab: "captions",
      rightTab: "transcript",
      past: [],
      future: [],

      apply: (change, gesture) => {
        const { doc, past, selected, currentTimeMs, saveState } = get();
        let next = change(doc);
        if (next === doc) return;
        // While something is being dragged its lane must not be renumbered under the pointer.
        if (!gesture && next.items !== doc.items) next = { ...next, ...compactTracks(next.items, next.offTracks) };
        const folds = !!gesture && lastGesture?.key === gesture && past.length > 0 && (!gesture.startsWith("fold:") || Date.now() - lastGesture.at < FOLD_MS);
        lastGesture = gesture ? { key: gesture, at: Date.now() } : null;
        const alive = new Set([...next.segments, ...next.items].map((x) => x.id));
        const kept = selected.filter((id) => id.startsWith("cap:") || alive.has(id));
        set({
          doc: next,
          past: folds ? past : [...past, doc].slice(-HISTORY_LIMIT),
          future: [],
          selected: kept.length === selected.length ? selected : kept,
          currentTimeMs: Math.min(currentTimeMs, timelineDuration(next.segments)),
          saveState: saveState === "conflict" ? saveState : "unsaved",
        });
      },
      tidyTracks: () => {
        lastGesture = null;
        set((s) => ({ doc: { ...s.doc, ...compactTracks(s.doc.items, s.doc.offTracks) } }));
      },
      undo: () => {
        const { past, future, doc, currentTimeMs, saveState } = get();
        const prev = past[past.length - 1];
        if (!prev) return;
        lastGesture = null;
        set({ doc: prev, past: past.slice(0, -1), future: [doc, ...future], selected: [], currentTimeMs: Math.min(currentTimeMs, timelineDuration(prev.segments)), saveState: saveState === "conflict" ? saveState : "unsaved" });
      },
      redo: () => {
        const { past, future, doc, currentTimeMs, saveState } = get();
        const next = future[0];
        if (!next) return;
        lastGesture = null;
        set({ doc: next, past: [...past, doc], future: future.slice(1), selected: [], currentTimeMs: Math.min(currentTimeMs, timelineDuration(next.segments)), saveState: saveState === "conflict" ? saveState : "unsaved" });
      },

      seek: (t) => set((s) => ({ currentTimeMs: clamp(Math.round(t), 0, timelineDuration(s.doc.segments)), playRange: null, seekCount: s.seekCount + 1 })),
      seekSource: (sourceMs) => {
        const t = sourceToTimeline(get().doc.segments, sourceMs);
        if (t !== null) get().seek(t);
      },
      setTime: (t) => set({ currentTimeMs: t }),
      play: (range) => {
        const { doc, currentTimeMs, seekCount } = get();
        const end = timelineDuration(doc.segments);
        if (!end) return;
        const start = range ? range.startMs : currentTimeMs >= end - 50 ? 0 : currentTimeMs;
        set({ isPlaying: true, playRange: range ?? null, currentTimeMs: start, seekCount: seekCount + 1 });
      },
      playSource: (range) => {
        const onTimeline = timelineRangeOf(get().doc.segments, range);
        if (onTimeline) get().play(onTimeline);
      },
      pause: () => set({ isPlaying: false, playRange: null }),
      togglePlay: () => (get().isPlaying ? get().pause() : get().play()),

      select: (ids, mode = "replace") => {
        const { selected } = get();
        const next =
          mode === "replace" ? ids : mode === "add" ? [...new Set([...selected, ...ids])] : ids.reduce((all, id) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]), selected);
        set({ selected: next, selection: null, ...(next.length ? { rightTab: "edit" as const } : {}) });
      },
      selectCaption: (wordIds, mode = "replace") => {
        const ids = wordIds.map(baseWordId);
        const id = captionId(ids[0]);
        set((s) => ({ captionWords: { ...s.captionWords, [id]: ids } }));
        get().select([id], mode);
      },
      selectAll: () => {
        const { doc } = get();
        get().select([...doc.segments, ...doc.items].map((x) => x.id));
      },

      // Splits what is selected under the playhead, or the video when nothing is.
      splitAtPlayhead: () => {
        const { doc, currentTimeMs: t, linked } = get();
        const { ids } = pick();
        const here = locate(doc.segments, t);
        const items = doc.items.filter((i) => ids.has(i.id) && t > i.startMs && t < i.endMs);
        const splitVideo = !!here && (ids.has(here.segment.id) || !items.length);
        const segments = splitVideo ? splitSegments(doc.segments, t, newId) : null;
        const halves = new Map(items.flatMap((i) => { const h = splitItem(i, t, newId); return h ? [[i.id, h] as const] : []; }));
        if (!segments && !halves.size) return false;
        get().apply((d) => ({ ...(segments ? withSegments(d, segments, linked) : d), items: d.items.flatMap((i) => halves.get(i.id) ?? [i]) }));
        const right = segments ? locate(segments, t + 1)?.segment.id : undefined;
        set({ selected: [...(right ? [right] : []), ...[...halves.values()].map((h) => h[1].id)] });
        return true;
      },
      trimToPlayhead: (edge) => {
        const { doc, currentTimeMs: t, linked, assets, project } = get();
        const { ids, items } = pick();
        const here = locate(doc.segments, t);
        const trimmable = items.filter((i) => t > i.startMs && t < i.endMs);
        const video = here && (ids.has(here.segment.id) || !trimmable.length) ? here : null;
        if (!video && !trimmable.length) return false;
        get().apply((d) => {
          const next = video ? withSegments(d, trimSegment(d.segments, video.segment.id, edge, video.sourceMs, project.durationMs), linked) : d;
          const targets = new Set(trimmable.map((i) => i.id));
          return { ...next, items: next.items.map((i) => (targets.has(i.id) ? trimItem(i, edge, t, assetDuration(assets, i)) : i)) };
        });
        // What was before the playhead is gone, so the same picture is now at the piece's start.
        if (video && edge === "start") get().seek(video.at);
        return true;
      },
      deleteSelected: () => {
        const { selected, captionWords, linked } = get();
        const ids = new Set(selected);
        const hidden = selected.flatMap((id) => (id.startsWith("cap:") ? (captionWords[id] ?? []) : []));
        if (!ids.size) return;
        get().apply((d) => {
          const segments = d.segments.filter((s) => !ids.has(s.id));
          const base = { ...d, items: d.items.filter((i) => !ids.has(i.id)) };
          const next = segments.length === d.segments.length ? base : withSegments(base, segments, linked);
          return hidden.length ? { ...next, wordEdits: { ...next.wordEdits, ...Object.fromEntries(hidden.map((id) => [id, ""])) } } : next;
        });
        set({ selected: [] });
      },
      duplicateSelected: () => {
        const { ids, segments, items } = pick();
        if (!segments.length && !items.length) return;
        const copies: string[] = [];
        get().apply((d) => {
          let next = d;
          if (segments.length) {
            const r = duplicateSegments(d.segments, ids, newId);
            copies.push(...r.copies);
            next = withSegments(d, r.segments, get().linked);
          }
          const all = [...next.items];
          for (const i of next.items.filter((i) => ids.has(i.id))) {
            const range = { startMs: i.endMs, endMs: 2 * i.endMs - i.startMs };
            const copy = { ...i, ...range, id: newId(), track: freeTrack(all, i.kind, range, i.track) };
            copies.push(copy.id);
            all.push(copy);
          }
          return { ...next, items: all };
        });
        set({ selected: copies });
      },
      align: (action) => {
        const { items } = pick();
        if (!items.length) return;
        const t = Math.round(get().currentTimeMs);
        const left = Math.min(...items.map((i) => i.startMs));
        const right = Math.max(...items.map((i) => i.endMs));
        const starts = new Map<string, number>();
        const ends = new Map<string, number>(); // last end per lane, for closing gaps
        for (const i of [...items].sort((a, b) => a.startMs - b.startMs)) {
          const length = i.endMs - i.startMs;
          const lane = `${i.kind}:${i.track}`;
          const start = action === "start-playhead" ? t : action === "end-playhead" ? t - length : action === "left" ? left : action === "right" ? right - length : (ends.get(lane) ?? i.startMs);
          starts.set(i.id, Math.max(0, start));
          ends.set(lane, Math.max(0, start) + length);
        }
        get().apply((d) => moveItems(d, starts));
      },
      moveSelectedBy: (ms) => {
        const { items } = pick();
        if (!items.length) return;
        const by = Math.max(ms, -Math.min(...items.map((i) => i.startMs)));
        get().apply((d) => moveItems(d, new Map(items.map((i) => [i.id, i.startMs + by]))), "fold:nudge");
      },
      updateSegments: (ids, patch, gesture) => get().apply((d) => ({ ...d, segments: d.segments.map((s) => (ids.includes(s.id) ? { ...s, ...patch } : s)) }), gesture),
      updateItems: (ids, patch, gesture) => get().apply((d) => ({ ...d, items: d.items.map((i) => (ids.includes(i.id) ? ({ ...i, ...patch } as TimelineItem) : i)) }), gesture),
      addText: (text) => {
        const font = get().doc.style.fontFamily;
        place({ kind: "TEXT", track: 0, text: "Your text", x: 0.5, y: 0.2, sizePx: 90, color: "#FFFFFF", background: null, fontFamily: font, ...slot(DEFAULT_TEXT_MS), ...text, id: newId() });
      },
      addAsset: (asset, at) => {
        const base = { id: newId(), track: 0, assetId: asset.id, trimMs: 0, volume: 1 };
        if (asset.type === "audio") place({ ...base, kind: "AUDIO", ...slot(asset.durationMs ?? 5000, at) });
        else place({ ...base, kind: "OVERLAY", media: asset.type, full: asset.type === "video", x: 0.5, y: 0.5, w: 0.5, opacity: 1, ...slot(asset.type === "image" ? DEFAULT_IMAGE_MS : (asset.durationMs ?? 5000), at) });
      },
      toggleTrack: (key) => get().apply((d) => ({ ...d, offTracks: d.offTracks.includes(key) ? d.offTracks.filter((k) => k !== key) : [...d.offTracks, key] })),
      setWordTexts: (texts, gesture) =>
        get().apply((d) => {
          const wordEdits = { ...d.wordEdits };
          for (const [id, text] of Object.entries(texts)) {
            const original = project.words.find((w) => w.id === id)?.text;
            if (text === null || text === original) delete wordEdits[id];
            else wordEdits[id] = text;
          }
          return { ...d, wordEdits };
        }, gesture),

      setSelection: (selection) => set({ selection, ...(selection ? { selected: [] } : {}) }),
      deleteSelection: () => {
        const sel = get().selection;
        if (!sel) return;
        const [a, b] = sel.anchor <= sel.focus ? [sel.anchor, sel.focus] : [sel.focus, sel.anchor];
        cutSource([rangeForWords(project.words, a, b, project.durationMs)]);
        set({ selection: null });
      },
      restoreWord: (index) => {
        const w = project.words[index];
        get().apply((d) => withSegments(d, restoreToSource(d.segments, (w.startMs + w.endMs) / 2, project.durationMs, newId), get().linked));
      },
      removeFillers: () => {
        const { segments } = get().doc;
        const fillers = project.words.filter((w) => w.isFiller && isCovered(segments, (w.startMs + w.endMs) / 2));
        if (fillers.length) cutSource(fillers.map((w) => rangeForWords(project.words, w.index, w.index, project.durationMs)));
        return fillers.length;
      },
      removeSilences: (minGapMs) => {
        const { segments } = get().doc;
        const silences = detectSilences(project.words, project.durationMs, { minGapMs, paddingMs: 120 }).filter((r) => segments.some((s) => overlaps(s, r)));
        if (silences.length) cutSource(silences);
        return silences.length;
      },
      restoreAll: () => get().apply((d) => withSegments(d, wholeVideo(project.durationMs, newId()), get().linked)),

      applyPreset: (id) => {
        const style = libraryStyle(id);
        if (style) get().apply((d) => ({ ...d, style }));
      },
      updateStyle: (patch) =>
        get().apply((d) => ({ ...d, style: { ...d.style, ...patch, preset: "CUSTOM", presetId: null, name: "Custom" } }), `fold:style:${Object.keys(patch).sort().join()}`),
      setAspectRatio: (aspectRatio) => get().apply((d) => (d.aspectRatio === aspectRatio ? d : { ...d, aspectRatio })),
      setLayout: (layout) => get().apply((d) => (d.layout === layout ? d : { ...d, layout })),
      setCaptions: (captions) => get().apply((d) => ({ ...d, captions })),
      setWatermark: (watermark) => get().apply((d) => ({ ...d, watermark })),
      // Selecting a clip applies the framing picked for it (split screen / grid, vertical or horizontal).
      setActiveClip: (activeClipId) => {
        set({ activeClipId });
        const clip = project.clips.find((c) => c.id === activeClipId);
        if (clip?.layout) {
          const { layout, aspectRatio } = clip;
          get().apply((d) => (d.layout === layout && (!aspectRatio || d.aspectRatio === aspectRatio) ? d : { ...d, layout, aspectRatio: aspectRatio ?? d.aspectRatio }));
        }
      },
      setLeftTab: (leftTab) => set({ leftTab }),
      setRightTab: (rightTab) => set({ rightTab }),
      setSnapping: (snapping) => set({ snapping }),
      setLinked: (linked) => set({ linked }),
      setPicture: (proxyUrl, key) =>
        set((s) =>
          // The page already loaded the right copy; only a later change swaps it.
          s.pictureKey === null || s.pictureKey === key || !s.project.media ? { pictureKey: key } : { pictureKey: key, isPlaying: false, project: { ...s.project, media: { ...s.project.media, proxyUrl } } },
        ),
      setAssets: (change) => set((s) => ({ assets: change(s.assets) })),
    };
  });
}

/** Moves items to new start times; one that would cover another goes to a free lane. */
export function moveItems(doc: EditorDoc, starts: Map<string, number>, lane?: { kind: TrackKind; track: number }): EditorDoc {
  const moved = doc.items.map((i) => {
    const startMs = starts.get(i.id);
    if (startMs === undefined) return i;
    return { ...i, startMs: Math.round(startMs), endMs: Math.round(startMs) + i.endMs - i.startMs, track: lane && lane.kind === i.kind ? lane.track : i.track };
  });
  // Items that stayed put keep their lanes; the moved ones make room.
  const settled = settle([...moved.filter((i) => !starts.has(i.id)), ...moved.filter((i) => starts.has(i.id))]);
  const byId = new Map(settled.map((i) => [i.id, i]));
  return { ...doc, items: doc.items.map((i) => byId.get(i.id)!) };
}

export const assetDuration = (assets: ProjectAsset[], item: TimelineItem): number | null => (item.kind === "TEXT" ? null : (assets.find((a) => a.id === item.assetId)?.durationMs ?? null));

/** Items showing or sounding at `t`, lowest lane first, without the lanes that are switched off. */
export const itemsAt = (doc: EditorDoc, t: number, leadMs = 0) => doc.items.filter((i) => t >= i.startMs - leadMs && t < i.endMs && !isTrackOff(doc.offTracks, i)).sort((a, b) => a.track - b.track);

export { moveSegments, placeSegments, timelineDuration };
export type EditorStore = ReturnType<typeof createEditorStore>;

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}
