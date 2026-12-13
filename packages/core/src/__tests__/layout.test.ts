import { describe, expect, it } from "vitest";
import { chooseClipLayout, panelCrop, panelRects, panelSpeakers, type FacePosition } from "../layout";
import type { Word } from "../types";
import { words } from "./helpers";

const SOURCE = { width: 1920, height: 1080 };
const RANGE = { startMs: 0, endMs: 60_000 };

/** A conversation where each speaker says `n` words in turn. */
function conversation(turns: [speaker: string, n: number][]): Word[] {
  const out: Word[] = [];
  let t = 0;
  for (const [speaker, n] of turns) {
    const ws = words(Array.from({ length: n }, (_, i) => `w${i}`).join(" "), { speaker, start: t });
    out.push(...ws);
    t = ws[ws.length - 1].endMs + 400;
  }
  return out.map((w, index) => ({ ...w, index, id: `w${index}` }));
}

const face = (cx: number, w = 0.08): FacePosition => ({ cx, cy: 0.4, w });

describe("chooseClipLayout", () => {
  it("follows a lone speaker vertically", () => {
    const r = chooseClipLayout({ words: conversation([["A", 30]]), range: RANGE, source: SOURCE, faces: { A: face(0.3) } });
    expect(r).toMatchObject({ layout: "SINGLE_SPEAKER", aspectRatio: "PORTRAIT_9_16" });
  });

  it("splits a two-person conversation when the faces are far apart", () => {
    const r = chooseClipLayout({ words: conversation([["A", 10], ["B", 10], ["A", 8]]), range: RANGE, source: SOURCE, faces: { A: face(0.75), B: face(0.25) } });
    expect(r.layout).toBe("SPLIT_SCREEN");
    expect(r.speakers).toEqual(["B", "A"]); // left to right as seated
  });

  it("keeps one shot when both people fit in a vertical crop", () => {
    const r = chooseClipLayout({ words: conversation([["A", 10], ["B", 10]]), range: RANGE, source: SOURCE, faces: { A: face(0.45, 0.05), B: face(0.55, 0.05) } });
    expect(r.layout).toBe("SINGLE_SPEAKER");
  });

  it("uses a grid for three or four people", () => {
    const three = chooseClipLayout({ words: conversation([["A", 8], ["B", 8], ["C", 8]]), range: RANGE, source: SOURCE, faces: { A: face(0.2), B: face(0.5), C: face(0.8) } });
    expect(three).toMatchObject({ layout: "GRID", speakers: ["A", "B", "C"] });
    const four = chooseClipLayout({
      words: conversation([["A", 6], ["B", 6], ["C", 6], ["D", 6]]),
      range: RANGE,
      source: SOURCE,
      faces: { A: face(0.1), B: face(0.35), C: face(0.6), D: face(0.85) },
    });
    expect(four.speakers).toHaveLength(4);
  });

  it("goes horizontal when several voices have no located faces", () => {
    const r = chooseClipLayout({ words: conversation([["A", 10], ["B", 10]]), range: RANGE, source: SOURCE, faces: {} });
    expect(r).toMatchObject({ layout: "SINGLE_SPEAKER", aspectRatio: "LANDSCAPE_16_9" });
  });

  it("ignores someone who barely speaks in the clip", () => {
    const r = chooseClipLayout({ words: conversation([["A", 40], ["B", 2]]), range: RANGE, source: SOURCE, faces: { A: face(0.2), B: face(0.8) } });
    expect(r.layout).toBe("SINGLE_SPEAKER");
  });
});

describe("panels", () => {
  it("tiles rows for 2–3 panels and a 2×2 grid for 4", () => {
    expect(panelRects(3).map((r) => r.y)).toEqual([0, 1 / 3, 2 / 3]);
    expect(panelRects(4)).toContainEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
  });

  it("crops around the face, inside the frame, at the panel's aspect", () => {
    for (const cx of [0, 0.5, 1]) {
      const c = panelCrop(SOURCE, { width: 1080, height: 640 }, { cx, cy: 0.1, w: 0.08 });
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.y).toBeGreaterThanOrEqual(0);
      expect(c.x + c.w).toBeLessThanOrEqual(1 + 1e-9);
      expect(c.y + c.h).toBeLessThanOrEqual(1 + 1e-9);
      expect((c.w * SOURCE.width) / (c.h * SOURCE.height)).toBeCloseTo(1080 / 640, 5);
    }
  });

  it("gives panels to the most talkative speakers, ordered by seat", () => {
    const ws = conversation([["A", 2], ["B", 10], ["C", 9]]);
    const speakers = ["A", "B", "C"].map((label) => ({ label, faceX: 0 }));
    expect(panelSpeakers(ws, speakers, { A: face(0.1), B: face(0.9), C: face(0.5) }, 2)).toEqual(["C", "B"]);
  });
});
