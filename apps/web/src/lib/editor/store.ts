import { createStore } from "zustand/vanilla";
import { BUILT_IN_FONTS, libraryStyle, type FontOption } from "@creatorsync/core/captions/presets";
import { activeRanges, detectSilences, findCutAt, rangeForWords, skipCuts } from "@creatorsync/core/edl";
import { STOCK_LIBRARY } from "../mock/stock";
import type {
  AspectRatio,
  CaptionStyle,
  ClipLayout,
  EditDecision,
  EditSource,
  Overlay,
  ProjectData,
  Range,
} from "@creatorsync/core/types";

export type LeftTab = "media" | "captions" | "clips" | "translate" | "broll" | "brand";
export type RightTab = "transcript" | "style" | "export";

interface Snapshot {
  cuts: EditDecision[];
  style: CaptionStyle;
  overlays: Overlay[];
}

export interface Selection {
  anchor: number;
  focus: number;
}

export interface EditorState {
  project: ProjectData;
  cuts: EditDecision[];
  /** Merged active cut ranges; kept in sync with `cuts` by every mutation. */
  ranges: Range[];
  overlays: Overlay[];
  style: CaptionStyle;
  fonts: FontOption[];
  aspectRatio: AspectRatio;
  layout: ClipLayout;
  watermark: boolean;

  currentTimeMs: number;
  isPlaying: boolean;
  /** When set, playback stops at `endMs` (clip / selection preview). */
  playRange: Range | null;
  selection: Selection | null;
  activeClipId: string | null;
  sourceUrl: string | null;
  sourceName: string;

  leftTab: LeftTab;
  rightTab: RightTab;
  past: Snapshot[];
  future: Snapshot[];

  seek: (t: number) => void;
  setTime: (t: number) => void;
  play: (range?: Range) => void;
  pause: () => void;
  togglePlay: () => void;

  setSelection: (s: Selection | null) => void;
  deleteSelection: () => void;
  cutWords: (i: number, j: number, source: EditSource) => void;
  addManualCut: (range: Range) => void;
  restoreWord: (index: number) => void;
  removeFillers: () => number;
  removeSilences: (minGapMs: number) => number;
  restoreAll: (source?: EditSource) => void;

  /** Applies a CAPTION_LIBRARY style by id. */
  applyPreset: (id: string) => void;
  updateStyle: (patch: Partial<CaptionStyle>) => void;
  addFont: (font: FontOption) => void;

  addOverlay: (overlay: Omit<Overlay, "id">) => void;
  removeOverlay: (id: string) => void;
  autoBroll: () => number;

  setAspectRatio: (r: AspectRatio) => void;
  setLayout: (l: ClipLayout) => void;
  setWatermark: (on: boolean) => void;
  setActiveClip: (id: string | null) => void;
  setSource: (url: string | null, name?: string) => void;
  setLeftTab: (t: LeftTab) => void;
  setRightTab: (t: RightTab) => void;

  undo: () => void;
  redo: () => void;
}

const HISTORY_LIMIT = 100;
let idSeq = 0;
const uid = (prefix: string) => `${prefix}_${Date.now().toString(36)}${(idSeq++).toString(36)}`;

export function createEditorStore(project: ProjectData) {
  let lastStyleEdit: { key: string; at: number } | null = null;

  return createStore<EditorState>()((set, get) => {
    /** Applies an undoable change and records the previous state. */
    const commit = (patch: Partial<Snapshot>) => {
      const { cuts, style, overlays, past } = get();
      const next: Partial<EditorState> = { ...patch, past: [...past, { cuts, style, overlays }].slice(-HISTORY_LIMIT), future: [] };
      if (patch.cuts) next.ranges = activeRanges(patch.cuts);
      set(next);
    };

    const pushCuts = (ranges: (Range & { source: EditSource; wordStartIndex?: number; wordEndIndex?: number })[]) => {
      if (!ranges.length) return;
      commit({ cuts: [...get().cuts, ...ranges.map((r) => ({ ...r, id: uid("cut"), isActive: true }))] });
    };

    return {
      project,
      cuts: [],
      ranges: [],
      overlays: [],
      style: libraryStyle("hormozi")!,
      fonts: BUILT_IN_FONTS,
      aspectRatio: project.aspectRatio,
      layout: "SINGLE_SPEAKER",
      watermark: true,

      currentTimeMs: 0,
      isPlaying: false,
      playRange: null,
      selection: null,
      activeClipId: null,
      sourceUrl: project.media?.proxyUrl ?? null,
      sourceName: project.sourceName,

      leftTab: "captions",
      rightTab: "transcript",
      past: [],
      future: [],

      seek: (t) => set({ currentTimeMs: clamp(t, 0, get().project.durationMs), playRange: null }),
      setTime: (t) => set({ currentTimeMs: t }),
      play: (range) => {
        const { ranges, project, currentTimeMs } = get();
        let start = range ? range.startMs : currentTimeMs;
        if (!range && start >= project.durationMs - 50) start = 0;
        set({ isPlaying: true, playRange: range ?? null, currentTimeMs: skipCuts(ranges, start) });
      },
      pause: () => set({ isPlaying: false, playRange: null }),
      togglePlay: () => (get().isPlaying ? get().pause() : get().play()),

      setSelection: (selection) => set({ selection }),
      deleteSelection: () => {
        const sel = get().selection;
        if (!sel) return;
        get().cutWords(sel.anchor, sel.focus, "TRANSCRIPT");
        set({ selection: null });
      },
      cutWords: (i, j, source) => {
        const { project } = get();
        const [a, b] = i <= j ? [i, j] : [j, i];
        pushCuts([{ ...rangeForWords(project.words, a, b, project.durationMs), source, wordStartIndex: a, wordEndIndex: b }]);
      },
      addManualCut: (range) => pushCuts([{ ...range, source: "MANUAL" }]),
      restoreWord: (index) => {
        const w = get().project.words[index];
        const mid = (w.startMs + w.endMs) / 2;
        const cuts = get().cuts.map((c) => (c.isActive && findCutAt([c], mid) ? { ...c, isActive: false } : c));
        commit({ cuts });
      },
      removeFillers: () => {
        const { project, ranges } = get();
        const fillers = project.words.filter((w) => w.isFiller && !findCutAt(ranges, (w.startMs + w.endMs) / 2));
        pushCuts(
          fillers.map((w) => ({
            ...rangeForWords(project.words, w.index, w.index, project.durationMs),
            source: "FILLER" as const,
            wordStartIndex: w.index,
            wordEndIndex: w.index,
          })),
        );
        return fillers.length;
      },
      removeSilences: (minGapMs) => {
        const { project, cuts } = get();
        // Replace any previous silence pass so re-running with a new threshold doesn't stack.
        const others = cuts.filter((c) => c.source !== "SILENCE");
        const silences = detectSilences(project.words, project.durationMs, { minGapMs, paddingMs: 120 });
        commit({ cuts: [...others, ...silences.map((r) => ({ ...r, id: uid("cut"), source: "SILENCE" as const, isActive: true }))] });
        return silences.length;
      },
      restoreAll: (source) => commit({ cuts: source ? get().cuts.filter((c) => c.source !== source) : [] }),

      applyPreset: (id) => {
        const style = libraryStyle(id);
        if (style) commit({ style });
      },
      updateStyle: (patch) => {
        const style: CaptionStyle = { ...get().style, ...patch, preset: "CUSTOM", presetId: null, name: "Custom" };
        // Slider drags fire many updates; fold rapid edits of the same field into one undo step.
        const key = Object.keys(patch).sort().join();
        const now = Date.now();
        if (lastStyleEdit && lastStyleEdit.key === key && now - lastStyleEdit.at < 800 && get().past.length) set({ style, future: [] });
        else commit({ style });
        lastStyleEdit = { key, at: now };
      },
      addFont: (font) => set({ fonts: [...get().fonts.filter((f) => f.id !== font.id), font] }),

      addOverlay: (overlay) => commit({ overlays: [...get().overlays, { ...overlay, id: uid("ov") }] }),
      removeOverlay: (id) => commit({ overlays: get().overlays.filter((o) => o.id !== id) }),
      autoBroll: () => {
        const { project, overlays } = get();
        const added: Overlay[] = [];
        let lastEnd = -Infinity;
        for (const w of project.words) {
          if (!w.keywordScore || w.keywordScore < 0.85 || w.startMs < lastEnd + 6000) continue;
          const key = w.text.toLowerCase().replace(/[^a-z']/g, "");
          const asset = STOCK_LIBRARY.find((s) => s.tags.includes(key));
          if (!asset) continue;
          const o: Overlay = {
            id: uid("ov"),
            type: "BROLL",
            origin: "AI",
            label: asset.label,
            gradient: asset.gradient,
            startMs: w.startMs,
            endMs: w.startMs + asset.durationMs,
          };
          added.push(o);
          lastEnd = o.endMs;
        }
        commit({ overlays: [...overlays.filter((o) => !(o.type === "BROLL" && o.origin === "AI")), ...added] });
        return added.length;
      },

      setAspectRatio: (aspectRatio) => set({ aspectRatio }),
      setLayout: (layout) => set({ layout }),
      setWatermark: (watermark) => set({ watermark }),
      // Selecting a clip applies the framing picked for it (split screen / grid, vertical or horizontal).
      setActiveClip: (activeClipId) => {
        const clip = get().project.clips.find((c) => c.id === activeClipId);
        set({ activeClipId, ...(clip?.layout ? { layout: clip.layout, aspectRatio: clip.aspectRatio ?? get().aspectRatio } : {}) });
      },
      setSource: (url, name) => {
        const prev = get().sourceUrl;
        if (prev) URL.revokeObjectURL(prev);
        set({ sourceUrl: url, sourceName: name ?? get().project.sourceName, isPlaying: false });
      },
      setLeftTab: (leftTab) => set({ leftTab }),
      setRightTab: (rightTab) => set({ rightTab }),

      undo: () => {
        const { past, future, cuts, style, overlays } = get();
        const prev = past[past.length - 1];
        if (!prev) return;
        set({ ...prev, ranges: activeRanges(prev.cuts), past: past.slice(0, -1), future: [{ cuts, style, overlays }, ...future] });
      },
      redo: () => {
        const { past, future, cuts, style, overlays } = get();
        const next = future[0];
        if (!next) return;
        set({ ...next, ranges: activeRanges(next.cuts), past: [...past, { cuts, style, overlays }], future: future.slice(1) });
      },
    };
  });
}

export type EditorStore = ReturnType<typeof createEditorStore>;

function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}
