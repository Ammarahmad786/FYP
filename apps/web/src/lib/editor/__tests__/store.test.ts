import { beforeEach, describe, expect, it } from "vitest";
import type { ProjectData, Word } from "@creatorsync/core/types";
import { createEditorStore, type EditorStore } from "../store";

const words: Word[] = Array.from({ length: 10 }, (_, i) => ({ id: `w${i}`, index: i, startMs: i * 1000, endMs: i * 1000 + 900, text: `word${i}`, speaker: "S", confidence: 1, isFiller: i === 4, keywordScore: null, emoji: null }));
const project = { id: "p", name: "P", durationMs: 10_000, words, speakers: [], clips: [{ id: "c", startMs: 2000, endMs: 5000 }], assets: [{ id: "a", name: "music.mp3", type: "audio", url: null, durationMs: 4000, width: null, height: null }] } as unknown as ProjectData;

let store: EditorStore;
const s = () => store.getState();
const cuts = () => s().doc.segments.map((x) => [x.startMs, x.endMs]);
beforeEach(() => {
  store = createEditorStore(project);
  // Five equal clips.
  for (const t of [2000, 4000, 6000, 8000]) {
    s().seek(t);
    expect(s().splitAtPlayhead()).toBe(true);
  }
  s().select([]);
});

describe("timeline editing", () => {
  it("edits one of five clips and leaves four alone; undo and redo are exact", () => {
    const before = s().doc;
    const third = before.segments[2].id;
    s().select([third]);
    s().updateSegments([third], { volume: 0.2 });
    expect(s().doc.segments.map((x) => x.volume)).toEqual([1, 1, 0.2, 1, 1]);
    s().deleteSelected();
    expect(cuts()).toEqual([[0, 2000], [2000, 4000], [6000, 8000], [8000, 10_000]]);
    s().undo();
    s().undo();
    expect(s().doc).toBe(before);
    s().redo();
    s().redo();
    expect(s().doc.segments).toHaveLength(4);
  });

  it("selects several, duplicates and trims to the playhead", () => {
    const [a, , c] = s().doc.segments.map((x) => x.id);
    s().select([a]);
    s().select([c], "toggle");
    s().duplicateSelected();
    expect(cuts().map((x) => x[0])).toEqual([0, 0, 2000, 4000, 4000, 6000, 8000]);
    expect(s().selected).toHaveLength(2);
    s().undo();
    s().seek(500);
    s().trimToPlayhead("start");
    expect(cuts()[0]).toEqual([500, 2000]);
    expect(s().currentTimeMs).toBe(0);
  });

  it("splits only the selected item, not the video under it", () => {
    s().seek(1000);
    s().addText({ text: "Title" });
    s().seek(2500);
    s().splitAtPlayhead();
    expect(s().doc.segments).toHaveLength(5);
    expect(s().doc.items.map((i) => [i.startMs, i.endMs])).toEqual([[1000, 2500], [2500, 4000]]);
  });

  it("puts overlapping items on separate lanes and aligns them", () => {
    s().seek(1000);
    s().addText({});
    s().seek(2000);
    s().addText({});
    expect(s().doc.items.map((i) => i.track)).toEqual([0, 1]);
    s().select(s().doc.items.map((i) => i.id));
    s().align("left");
    expect(s().doc.items.map((i) => i.startMs)).toEqual([1000, 1000]);
    s().seek(5000);
    s().align("end-playhead");
    expect(s().doc.items.map((i) => i.endMs)).toEqual([5000, 5000]);
  });

  it("music stays put when the video changes, titles follow, and unlinking stops that", () => {
    s().seek(5000);
    s().addText({});
    s().seek(1000);
    s().addAsset(project.assets![0]);
    s().select([s().doc.segments[0].id]);
    s().deleteSelected();
    expect(s().doc.items.map((i) => i.startMs)).toEqual([3000, 1000]);
    s().setLinked(false);
    s().select([s().doc.segments[0].id]);
    s().deleteSelected();
    expect(s().doc.items.map((i) => i.startMs)).toEqual([3000, 1000]);
  });

  it("deletes and restores words through the same timeline", () => {
    s().setSelection({ anchor: 1, focus: 1 });
    s().deleteSelection();
    expect(s().doc.segments.some((x) => x.startMs <= 1450 && x.endMs > 1450)).toBe(false);
    s().restoreWord(1);
    expect(s().doc.segments.some((x) => x.startMs <= 1450 && x.endMs > 1450)).toBe(true);
    expect(s().removeFillers()).toBe(1);
    expect(s().removeFillers()).toBe(0);
  });

  it("hides and corrects captions without touching the video", () => {
    s().selectCaption(["w2", "w3-1"]);
    s().deleteSelected();
    expect(s().doc.wordEdits).toEqual({ w2: "", w3: "" });
    s().setWordTexts({ w2: "fixed", w3: null });
    expect(s().doc.wordEdits).toEqual({ w2: "fixed" });
    expect(s().doc.segments).toHaveLength(5);
  });

  it("folds one drag into one undo step", () => {
    const steps = s().past.length;
    for (let i = 0; i < 20; i++) s().apply((d) => ({ ...d, aspectRatio: i % 2 ? "SQUARE_1_1" : "LANDSCAPE_16_9" }), "drag-1");
    expect(s().past).toHaveLength(steps + 1);
  });

  it("places a new item where the playhead already shows it", () => {
    s().seek(3746.6);
    s().addText({ text: "Hi" });
    expect(s().doc.items[0].startMs).toBeLessThanOrEqual(s().currentTimeMs);
    store.setState({ currentTimeMs: 5123.7 });
    s().addText({ text: "Hi" });
    expect(s().doc.items[1].startMs).toBe(5123);
  });
});
