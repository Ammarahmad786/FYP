import { describe, expect, it } from "vitest";
import { clipWindow, extractClips, generateCandidates, hookOptions, overlapRatio, snapToWords, selectClips, totalScore } from "../clips";
import { enrichWords } from "../transcript";
import type { Word } from "../types";

function talk(sentences: string[], gapAfterMs: number[] = []): Word[] {
  let t = 0;
  const raw = sentences.flatMap((s, si) => {
    const out = s.split(" ").map((text) => {
      const w = { text, startMs: t, endMs: t + 280, confidence: 0.95 };
      t += 330;
      return w;
    });
    t += gapAfterMs[si] ?? 150;
    return out;
  });
  return enrichWords(raw);
}

const STRONG = "Here's the biggest mistake most people make with their first million dollars.";
const FLAT = "and so um we kind of just went to the place and then it was fine i guess.";

describe("clip extraction", () => {
  it("only produces sentence-aligned windows within the length limits", () => {
    const words = talk(Array.from({ length: 20 }, () => FLAT));
    const c = generateCandidates(words, { minMs: 10_000, maxMs: 20_000 });
    expect(c.length).toBeGreaterThan(0);
    for (const x of c) {
      expect(x.endMs - x.startMs).toBeGreaterThanOrEqual(10_000);
      expect(x.endMs - x.startMs).toBeLessThanOrEqual(20_000);
      expect(words[x.wordTo].text).toMatch(/[.?!]$/);
    }
  });

  it("ranks a hooky, emotional opening above rambling", () => {
    const sentences = [
      ...Array.from({ length: 6 }, () => FLAT),
      STRONG,
      "I was terrified, I failed twice and lost everything I had.",
      "Nobody tells you that the secret is boring consistency, not talent.",
      "You need systems, not motivation!",
      ...Array.from({ length: 6 }, () => FLAT),
    ];
    const words = talk(sentences, sentences.map((_, i) => (i === 5 ? 1200 : 150)));
    const [best] = extractClips(words, { minMs: 8_000, maxMs: 20_000, targetMs: 14_000, maxClips: 3 });
    expect(best.hook).toContain("biggest mistake");
    expect(best.breakdown.hook).toBeGreaterThan(70);
    expect(best.score).toBe(totalScore(best.breakdown));
    expect(best.hashtags.length).toBeGreaterThan(0);
  });

  it("drops near-duplicate windows", () => {
    const a = { startMs: 0, endMs: 30_000 };
    const b = { startMs: 5_000, endMs: 32_000 };
    expect(overlapRatio(a, b)).toBeGreaterThan(0.8);
    const picked = selectClips(
      [
        { ...a, score: 90 },
        { ...b, score: 85 },
        { startMs: 40_000, endMs: 60_000, score: 70 },
      ] as never,
      { maxOverlap: 0.25 },
    );
    expect(picked.map((p) => p.score)).toEqual([90, 70]);
  });
});

describe("clip openings and trims", () => {
  const ws = talk([STRONG, FLAT, "Why does nobody ever talk about this secret?", FLAT, FLAT]);
  const at = (text: string) => ws.find((w) => w.text === text)!;

  it("offers the clip's own start, its best line, and the best line outside it", () => {
    const clip = { startMs: at("and").startMs, endMs: ws[ws.length - 1].endMs };
    const options = hookOptions(ws, clip);
    expect(options.map((o) => o.kind)).toEqual(["NATURAL", "INSIDE", "ELSEWHERE"]);
    expect(options[0].range).toBeNull();
    expect(options[1].text).toBe("Why does nobody ever talk about this secret?");
    expect(options[2].text).toBe(STRONG);
  });

  it("offers only the natural opening when nothing else fits", () => {
    const one = talk([STRONG]);
    expect(hookOptions(one, { startMs: 0, endMs: one[one.length - 1].endMs }).map((o) => o.kind)).toEqual(["NATURAL"]);
  });

  it("snaps a trim to whole words", () => {
    const before = { startMs: 0, endMs: 1600 };
    expect(snapToWords(ws, { startMs: 340, endMs: 1000 }, before)).toEqual({ startMs: 330, endMs: 940 });
    // A tiny nudge still moves one word, and only the edge that was moved.
    expect(snapToWords(ws, { startMs: 100, endMs: 1600 }, before)).toEqual({ startMs: 330, endMs: 1600 });
    expect(snapToWords(ws, { startMs: 0, endMs: 1500 }, before)).toEqual({ startMs: 0, endMs: 1270 });
  });
});

describe("clipWindow", () => {
  it("aims at a minute when asked and the video is long enough", () => {
    expect(clipWindow(600_000, "minute").targetMs).toBe(60_000);
    expect(clipWindow(40_000, "minute")).toEqual(clipWindow(40_000));
    expect(clipWindow(600_000)).toEqual({ minMs: 15_000, maxMs: 60_000, targetMs: 35_000 });
  });

  it("finds clips of about a minute in a long talk", () => {
    // 100 sentences of 6 s each.
    const talk = Array.from({ length: 1000 }, (_, i) => ({ id: `w${i}`, index: i, text: i % 10 === 9 ? "end." : `word${i % 7}`, startMs: i * 600, endMs: i * 600 + 500, speaker: "S", confidence: 1, isFiller: false, keywordScore: null, emoji: null }));
    const clips = extractClips(talk, clipWindow(600_000, "minute"));
    expect(clips.length).toBeGreaterThan(2);
    for (const c of clips) expect(Math.abs(c.endMs - c.startMs - 60_000)).toBeLessThan(10_000);
  });
});
