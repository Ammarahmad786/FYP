import { describe, expect, it } from "vitest";
import { detectSilences, findCutAt, mergeRanges, outputDuration, rangeForWords, skipCuts, sourceToOutput } from "../edl";
import type { Word } from "../types";

const word = (index: number, startMs: number, endMs: number, text = `w${index}`): Word => ({
  id: `w${index}`,
  index,
  startMs,
  endMs,
  text,
  speaker: "S0",
  confidence: 1,
  isFiller: false,
  keywordScore: null,
  emoji: null,
});

describe("mergeRanges", () => {
  it("sorts, merges overlaps and touching ranges, drops empty ones", () => {
    expect(
      mergeRanges([
        { startMs: 500, endMs: 600 },
        { startMs: 100, endMs: 200 },
        { startMs: 200, endMs: 300 },
        { startMs: 550, endMs: 900 },
        { startMs: 50, endMs: 50 },
      ]),
    ).toEqual([
      { startMs: 100, endMs: 300 },
      { startMs: 500, endMs: 900 },
    ]);
  });
});

describe("cut lookup and time mapping", () => {
  const ranges = [
    { startMs: 1000, endMs: 2000 },
    { startMs: 5000, endMs: 5500 },
  ];

  it("finds the cut containing a time (start inclusive, end exclusive)", () => {
    expect(findCutAt(ranges, 999)).toBeUndefined();
    expect(findCutAt(ranges, 1000)).toEqual(ranges[0]);
    expect(findCutAt(ranges, 2000)).toBeUndefined();
    expect(skipCuts(ranges, 5100)).toBe(5500);
    expect(skipCuts(ranges, 3000)).toBe(3000);
  });

  it("maps source time to output time", () => {
    expect(sourceToOutput(ranges, 500)).toBe(500);
    expect(sourceToOutput(ranges, 1500)).toBe(1000); // inside a cut → cut start
    expect(sourceToOutput(ranges, 3000)).toBe(2000);
    expect(sourceToOutput(ranges, 6000)).toBe(4500);
    expect(outputDuration(ranges, 10_000)).toBe(8500);
  });
});

describe("rangeForWords", () => {
  const words = [word(0, 0, 400), word(1, 500, 900), word(2, 1500, 1800)];

  it("extends the cut to the next word so the trailing pause goes too", () => {
    expect(rangeForWords(words, 1, 1, 3000)).toEqual({ startMs: 500, endMs: 1500 });
  });

  it("accepts reversed selections and runs to the end for the last word", () => {
    expect(rangeForWords(words, 2, 1, 3000)).toEqual({ startMs: 500, endMs: 3000 });
  });
});

describe("detectSilences", () => {
  it("cuts gaps over the threshold, keeping padding between words", () => {
    const words = [word(0, 1000, 1400), word(1, 1500, 1900), word(2, 3000, 3300)];
    expect(detectSilences(words, 3500, { minGapMs: 400, paddingMs: 100 })).toEqual([
      { startMs: 0, endMs: 900 }, // leading silence: no padding at the media start
      { startMs: 2000, endMs: 2900 },
    ]);
  });
});
