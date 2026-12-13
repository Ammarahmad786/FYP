import { describe, expect, it } from "vitest";
import { extractClips, generateCandidates, overlapRatio, selectClips, totalScore } from "../clips";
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
