import { describe, expect, it } from "vitest";
import { captionFontFor, fitDubLines, isRtl, localizeStyle, mapDubTime, timeWords } from "../dub";
import { CAPTION_PRESETS } from "../captions/presets";

describe("fitDubLines", () => {
  it("keeps lines that fit at their original time and speed", () => {
    expect(fitDubLines([{ startMs: 1000, endMs: 3000, speechMs: 1500 }])).toEqual([{ startMs: 1000, endMs: 2500, tempo: 1 }]);
  });

  it("speeds a long line up just enough to end before the next one", () => {
    const [a] = fitDubLines([
      { startMs: 0, endMs: 2000, speechMs: 2400 },
      { startMs: 2080, endMs: 4000, speechMs: 1000 },
    ]);
    expect(a.tempo).toBeCloseTo(1.2, 2);
    expect(a.endMs).toBeLessThanOrEqual(2000);
  });

  it("caps the speed-up and pushes the next line back instead of overlapping", () => {
    const [a, b] = fitDubLines([
      { startMs: 0, endMs: 1000, speechMs: 3000 },
      { startMs: 1100, endMs: 2000, speechMs: 500 },
    ]);
    expect(a.tempo).toBe(1.35);
    expect(b.startMs).toBeGreaterThanOrEqual(a.endMs + 80);
  });

  it("uses the pause after a line before speeding up", () => {
    const [a] = fitDubLines([
      { startMs: 0, endMs: 1000, speechMs: 1800 },
      { startMs: 3000, endMs: 4000, speechMs: 500 },
    ]);
    expect(a.tempo).toBe(1);
  });
});

describe("timeWords", () => {
  it("spreads words over the span in order, by length", () => {
    const ts = timeWords("یہ ایک بہت اچھا دن ہے", { startMs: 1000, endMs: 3000 });
    expect(ts).toHaveLength(6);
    expect(ts[0].startMs).toBe(1000);
    expect(ts[ts.length - 1].endMs).toBeLessThanOrEqual(3000);
    for (let i = 1; i < ts.length; i++) expect(ts[i].startMs).toBeGreaterThanOrEqual(ts[i - 1].endMs);
    expect(timeWords("   ", { startMs: 0, endMs: 10 })).toEqual([]);
  });
});

describe("scripts", () => {
  it("switches Urdu captions to a Nastaliq font, right to left, without letter spacing", () => {
    expect(isRtl("ur")).toBe(true);
    expect(isRtl("en")).toBe(false);
    expect(captionFontFor("Montserrat", "ur")).toBe("Noto Nastaliq Urdu");
    expect(captionFontFor("Montserrat", "es")).toBe("Montserrat");
    const s = localizeStyle({ ...CAPTION_PRESETS.HORMOZI, letterSpacing: 0.05 }, "ur");
    expect(s).toMatchObject({ fontFamily: "Noto Nastaliq Urdu", letterSpacing: 0, uppercase: false });
    expect(s.lineHeight).toBeGreaterThanOrEqual(1.7);
    expect(localizeStyle(CAPTION_PRESETS.HORMOZI, "en")).toBe(CAPTION_PRESETS.HORMOZI);
  });
});

describe("mapDubTime", () => {
  const map = [
    { src: [1000, 3000] as [number, number], dub: [1000, 2600] as [number, number] },
    { src: [4000, 6000] as [number, number], dub: [4000, 6600] as [number, number] },
  ];
  it("maps inside a line proportionally and keeps offsets between lines", () => {
    expect(mapDubTime(map, 2000)).toBe(1800);
    expect(mapDubTime(map, 3500)).toBe(3100);
    expect(mapDubTime(map, 6000)).toBe(6600);
    expect(mapDubTime(map, 7000)).toBe(7600);
    expect(mapDubTime(map, 500)).toBe(500);
  });
});
