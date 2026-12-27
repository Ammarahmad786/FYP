import { describe, expect, it } from "vitest";
import {
  compactTracks,
  duplicateSegments,
  freeTrack,
  joinSegments,
  locate,
  moveSegments,
  relinkItems,
  removeFromSource,
  restoreToSource,
  sliceItems,
  snap,
  sourceToTimeline,
  splitItem,
  splitSegments,
  timelineDuration,
  timelineParts,
  timelineRangeOf,
  trimItem,
  trimSegment,
  wholeVideo,
  type AudioItem,
  type Segment,
  type TextItem,
} from "../timeline";

let n = 0;
const id = () => `n${n++}`;
const seg = (id: string, startMs: number, endMs: number, extra: Partial<Segment> = {}): Segment => ({ id, startMs, endMs, volume: 1, frameX: null, ...extra });
const text = (id: string, startMs: number, endMs: number, track = 0): TextItem => ({ id, kind: "TEXT", track, startMs, endMs, text: id, x: 0.5, y: 0.5, sizePx: 80, color: "#fff", background: null, fontFamily: "Inter" });
const audio = (id: string, startMs: number, endMs: number, trimMs = 0): AudioItem => ({ id, kind: "AUDIO", track: 0, startMs, endMs, assetId: "a", trimMs, volume: 1 });
const five = [seg("a", 0, 1000), seg("b", 1000, 2000), seg("c", 2000, 3000), seg("d", 3000, 4000), seg("e", 4000, 5000)];

describe("main track", () => {
  it("splits one piece and leaves the rest identical", () => {
    const out = splitSegments(five, 2400, id)!;
    expect(out).toHaveLength(6);
    expect(out[2]).toEqual(seg("c", 2000, 2400));
    expect(out[3]).toMatchObject({ startMs: 2400, endMs: 3000 });
    expect([out[0], out[1], out[4], out[5]]).toEqual([five[0], five[1], five[3], five[4]]);
    expect(splitSegments(five, 2050, id)).toBeNull(); // would leave a sliver
  });

  it("edits one of five clips without changing the other four", () => {
    const trimmed = trimSegment(five, "c", "start", 2500, 5000);
    expect(trimmed.filter((s) => s.id !== "c")).toEqual(five.filter((s) => s.id !== "c"));
    expect(timelineDuration(trimmed)).toBe(4500);
    // Trimming outwards reveals source again, but never past the file or below the minimum length.
    expect(trimSegment(five, "e", "end", 9999, 5000)[4].endMs).toBe(5000);
    expect(trimSegment(five, "a", "end", -50, 5000)[0].endMs).toBe(100);
  });

  it("reorders, including several pieces at once, and maps both clocks", () => {
    const moved = moveSegments(five, new Set(["b", "d"]), 0);
    expect(moved.map((s) => s.id)).toEqual(["b", "d", "a", "c", "e"]);
    expect(locate(moved, 1500)).toMatchObject({ index: 1, sourceMs: 3500 });
    expect(sourceToTimeline(moved, 3500)).toBe(1500);
    expect(moveSegments(five, new Set(["a"]), 5).map((s) => s.id)).toEqual(["b", "c", "d", "e", "a"]);
    expect(moveSegments(five, new Set(["c"]), 3)).toEqual(five); // dropped where it was
  });

  it("duplicates next to the original", () => {
    const { segments, copies } = duplicateSegments(five, new Set(["b"]), id);
    expect(segments.map((s) => s.startMs)).toEqual([0, 1000, 1000, 2000, 3000, 4000]);
    expect(copies).toEqual([segments[2].id]);
  });

  it("cuts words out of the source and puts them back", () => {
    const cut = removeFromSource(wholeVideo(5000), [{ startMs: 1000, endMs: 1500 }, { startMs: 3000, endMs: 3500 }], id);
    expect(cut.map((s) => [s.startMs, s.endMs])).toEqual([[0, 1000], [1500, 3000], [3500, 5000]]);
    expect(sourceToTimeline(cut, 1200)).toBeNull();
    expect(restoreToSource(cut, 1200, 5000, id).map((s) => [s.startMs, s.endMs])).toEqual([[0, 3000], [3500, 5000]]);
    expect(removeFromSource(five, [{ startMs: 1000, endMs: 2000 }], id).map((s) => s.id)).toEqual(["a", "c", "d", "e"]);
    // Everything deleted, then one word restored.
    expect(restoreToSource([], 1200, 5000, id)).toMatchObject([{ startMs: 0, endMs: 5000 }]);
  });

  it("joins a split nobody changed, but not pieces with different sound", () => {
    expect(joinSegments(splitSegments(wholeVideo(5000), 2000, id)!)).toHaveLength(1);
    expect(joinSegments([seg("a", 0, 1000), seg("b", 1000, 2000, { volume: 0 })])).toHaveLength(2);
  });

  it("finds where an AI clip plays after cuts", () => {
    const cut = removeFromSource(wholeVideo(5000), [{ startMs: 0, endMs: 500 }], id);
    expect(timelineRangeOf(cut, { startMs: 1000, endMs: 2000 })).toEqual({ startMs: 500, endMs: 1500 });
    expect(timelineRangeOf(cut, { startMs: 0, endMs: 400 })).toBeNull();
  });
});

describe("items", () => {
  it("splits media so the second half carries on where the first stopped", () => {
    const [l, r] = splitItem(audio("m", 1000, 5000, 200), 3000, id)!;
    expect(l).toMatchObject({ startMs: 1000, endMs: 3000, trimMs: 200 });
    expect(r).toMatchObject({ startMs: 3000, endMs: 5000, trimMs: 2200 });
  });

  it("trims within what the file holds", () => {
    expect(trimItem(audio("m", 1000, 3000, 500), "start", 0, 10_000)).toMatchObject({ startMs: 500, trimMs: 0 });
    expect(trimItem(audio("m", 1000, 3000, 500), "end", 99_000, 4000)).toMatchObject({ endMs: 4500 });
    expect(trimItem(text("t", 1000, 3000), "end", 99_000, null)).toMatchObject({ endMs: 99_000 });
  });

  it("puts overlapping items on their own lanes and drops empty lanes", () => {
    const items = [text("a", 0, 1000), text("b", 500, 1500, 1)];
    expect(freeTrack(items, "TEXT", { startMs: 600, endMs: 900 })).toBe(2);
    expect(freeTrack(items, "TEXT", { startMs: 1600, endMs: 1900 })).toBe(0);
    expect(freeTrack(items, "TEXT", { startMs: 600, endMs: 900 }, 0, new Set(["a"]))).toBe(0);
    const packed = compactTracks([items[1]], ["TEXT:1", "TEXT:0", "VIDEO"]);
    expect(packed.items[0].track).toBe(0);
    expect(packed.offTracks).toEqual(["TEXT:0", "VIDEO"]);
  });

  it("keeps text on its moment when the video under it changes, and leaves music alone", () => {
    const items = [text("t", 2500, 3500), audio("m", 0, 5000)];
    const cut = removeFromSource(five, [{ startMs: 0, endMs: 1000 }], id);
    expect(relinkItems(items, five, cut)).toMatchObject([{ startMs: 1500, endMs: 2500 }, { startMs: 0, endMs: 5000 }]);
    const moved = moveSegments(five, new Set(["c"]), 0);
    expect(relinkItems(items, five, moved)[0]).toMatchObject({ startMs: 500 });
    // Its own piece deleted: it moves to what plays next instead of vanishing.
    expect(relinkItems(items, five, five.filter((s) => s.id !== "c"))[0]).toMatchObject({ startMs: 2000 });
  });

  it("re-times items for a clip export", () => {
    const parts = timelineParts(five, { startMs: 1000, endMs: 3000 });
    expect(parts).toEqual([{ startMs: 1000, endMs: 2000 }, { startMs: 2000, endMs: 3000 }]);
    expect(sliceItems([audio("m", 0, 5000), text("t", 1500, 2500), text("gone", 4000, 5000)], parts)).toMatchObject([
      { id: "m", startMs: 0, endMs: 2000, trimMs: 1000 },
      { id: "t", startMs: 500, endMs: 1500 },
    ]);
  });

  it("snaps to the nearest edge in reach", () => {
    expect(snap(1040, [0, 1000, 1100], 50)).toEqual({ t: 1000, point: 1000 });
    expect(snap(1300, [0, 1000], 50)).toEqual({ t: 1300, point: null });
  });
});
