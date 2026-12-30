import { describe, expect, it } from "vitest";
import { assColor, assTime, toASS } from "../ass";
import { CAPTION_PRESETS } from "../captions/presets";
import { clipSegments, cutsFromKeep, keepSegments, outputDurationOf, outputSize, outputWords, remapKeyframes } from "../render";
import { words } from "./helpers";

describe("render planning", () => {
  it("turns cuts (and a clip scope) into kept segments", () => {
    const cuts = [{ startMs: 1000, endMs: 2000 }, { startMs: 1500, endMs: 2500 }, { startMs: 8000, endMs: 9000 }];
    expect(keepSegments(cuts, 10_000)).toEqual([{ startMs: 0, endMs: 1000 }, { startMs: 2500, endMs: 8000 }, { startMs: 9000, endMs: 10_000 }]);
    expect(keepSegments(cuts, 10_000, { startMs: 1800, endMs: 8500 })).toEqual([{ startMs: 2500, endMs: 8000 }]);
    expect(cutsFromKeep([{ startMs: 2500, endMs: 8000 }], 10_000)).toEqual([{ startMs: 0, endMs: 2500 }, { startMs: 8000, endMs: 10_000 }]);
    expect(outputDurationOf(keepSegments(cuts, 10_000))).toBe(7500);
  });

  it("re-times kept words and drops cut ones", () => {
    const ws = words("one two three four five six"); // 350 ms per word
    const keep = [{ startMs: 0, endMs: 700 }, { startMs: 1050, endMs: 2100 }];
    const out = outputWords(ws, keep);
    expect(out.map((w) => w.text)).toEqual(["one", "two", "four", "five", "six"]);
    expect(out[2].startMs).toBe(700); // "four" starts right where "two"'s segment ended
    expect(out.map((w) => w.index)).toEqual([0, 1, 2, 3, 4]);
  });

  it("plays a clip's opening line first, even when it is repeated later", () => {
    const ws = words("one two three four five six"); // 350 ms per word
    const keep = clipSegments([], 2100, { startMs: 350, endMs: 2100 }, { startMs: 1400, endMs: 2100 });
    expect(keep).toEqual([{ startMs: 1400, endMs: 2100 }, { startMs: 350, endMs: 2100 }]);
    const out = outputWords(ws, keep);
    expect(out.map((w) => w.text)).toEqual(["five", "six", "two", "three", "four", "five", "six"]);
    expect(out[0].startMs).toBe(0);
    expect(out[2].startMs).toBe(700);
    expect(new Set(out.map((w) => w.id)).size).toBe(7);
    // Everything in the clip was cut: no render of the opening line alone.
    expect(clipSegments([{ startMs: 350, endMs: 1400 }], 2100, { startMs: 350, endMs: 1400 }, { startMs: 1400, endMs: 2100 })).toEqual([]);
  });

  it("re-times the camera path with a hard cut at each edit", () => {
    const kf = [{ tMs: 0, cx: 0.2 }, { tMs: 10_000, cx: 0.8 }];
    const out = remapKeyframes(kf, [{ startMs: 0, endMs: 2000 }, { startMs: 8000, endMs: 10_000 }]);
    expect(out[0]).toEqual({ tMs: 0, cx: 0.2 });
    expect(out.find((k) => k.tMs === 1999)!.cx).toBeCloseTo(0.32);
    expect(out.find((k) => k.tMs === 2000)!.cx).toBeCloseTo(0.68);
  });

  it("sizes outputs by short edge", () => {
    expect(outputSize("PORTRAIT_9_16", 1080)).toEqual({ width: 1080, height: 1920 });
    expect(outputSize("LANDSCAPE_16_9", 2160)).toEqual({ width: 3840, height: 2160 });
    expect(outputSize("PORTRAIT_4_5", 1080)).toEqual({ width: 1080, height: 1350 });
    expect(outputSize("PORTRAIT_2_3", 1080)).toEqual({ width: 1080, height: 1620 });
  });
});

describe("ASS export", () => {
  it("converts CSS colours and times", () => {
    expect(assColor("#4ADE80")).toBe("&H0080DE4A");
    expect(assColor("rgba(255,255,255,0.55)")).toBe("&H73FFFFFF");
    expect(assColor("#fff")).toBe("&H00FFFFFF");
    expect(assTime(3_723_456)).toBe("1:02:03.46");
  });

  it("emits one event per active word with the highlight colour", () => {
    const ass = toASS(words("make it count."), CAPTION_PRESETS.HORMOZI, { width: 1080, height: 1920, fontName: "Montserrat" });
    expect(ass).toContain("PlayResY: 1920");
    expect(ass).toContain("Style: Caption,Montserrat,78,");
    const events = ass.split("\n").filter((l) => l.startsWith("Dialogue:"));
    expect(events).toHaveLength(3);
    expect(events[1]).toContain("MAKE {\\1c&H80DE4A&");
    expect(events[1]).toContain("}IT{\\r} COUNT.");
    expect(events[1]).toContain("\\t(0,70,\\fscx116");
  });

  it("shrinks pages whose widest line would overflow the frame", () => {
    const narrow = { ...CAPTION_PRESETS.HORMOZI, maxWordsPerLine: 3, maxLines: 1 };
    const short = toASS(words("make it count."), narrow, { width: 1080, height: 1920, fontName: "Montserrat" });
    expect(short).not.toMatch(/\\fs\d/);
    const long = toASS(words("estamarts application downloads"), narrow, { width: 1080, height: 1920, fontName: "Montserrat" });
    const events = long.split("\n").filter((l) => l.startsWith("Dialogue:"));
    const fs = Number(events[1].match(/\\pos\([^)]*\)\\fs(\d+)/)?.[1]);
    expect(fs).toBeGreaterThan(20);
    expect(fs).toBeLessThan(78);
    // Every reset after the active word keeps the shrunk size.
    expect(events[1]).toContain(`{\\r\\fs${fs}}`);
  });

  it("uses \\kf sweeps for karaoke", () => {
    const ass = toASS(words("sing along"), CAPTION_PRESETS.KARAOKE, { width: 1080, height: 1920, fontName: "Poppins" });
    expect(ass).toMatch(/\{\\kf30\}sing \{\\kf35\}along/);
  });
});
