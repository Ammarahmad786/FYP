import { describe, expect, it } from "vitest";
import { assignSpeakers, computeCropPath, cropSize, cropXAt, simplifyKeyframes, trackFaces, type FaceSample } from "../reframe";
import type { Word } from "../types";

/** Two people at x≈0.3 and x≈0.7; A talks 0–5 s, B talks 5–10 s, mouths move accordingly. */
function podcast(): { samples: FaceSample[]; words: Word[] } {
  const samples: FaceSample[] = [];
  for (let t = 0; t <= 10_000; t += 200) {
    const aTalking = t < 5000;
    samples.push({
      tMs: t,
      faces: [
        { x: 0.25, y: 0.3, w: 0.1, h: 0.18, score: 0.9, mouth: aTalking ? 0.6 : 0.05 },
        { x: 0.65 + (t % 400 ? 0.004 : 0), y: 0.32, w: 0.1, h: 0.18, score: 0.9, mouth: aTalking ? 0.05 : 0.55 },
      ],
    });
  }
  const words: Word[] = [];
  for (let t = 0; t < 10_000; t += 400) {
    words.push({ id: `w${words.length}`, index: words.length, startMs: t, endMs: t + 350, text: "word", speaker: t < 5000 ? "B_FIRST" : "A_SECOND", confidence: 1, isFiller: false, keywordScore: null, emoji: null });
  }
  return { samples, words };
}

describe("reframing", () => {
  it("tracks faces left to right and drops flickers", () => {
    const { samples } = podcast();
    samples[3].faces.push({ x: 0.9, y: 0.9, w: 0.05, h: 0.05, score: 0.5 }); // one-off false positive
    const tracks = trackFaces(samples);
    expect(tracks.map((t) => t.id)).toEqual(["face_0", "face_1"]);
    expect(tracks[0].cx).toBeCloseTo(0.3, 2);
    expect(tracks[1].cx).toBeCloseTo(0.7, 1);
  });

  it("matches speakers to faces by mouth motion, not by order", () => {
    const { samples, words } = podcast();
    // Diarization labels are arbitrary: the person on the left speaks first but is labelled second.
    const map = assignSpeakers(trackFaces(samples), words, ["A_SECOND", "B_FIRST"]);
    expect(map).toEqual({ B_FIRST: "face_0", A_SECOND: "face_1" });
  });

  it("cuts to the active speaker and keeps the window inside the frame", () => {
    const { samples, words } = podcast();
    const tracks = trackFaces(samples);
    const path = computeCropPath({
      durationMs: 10_000,
      source: { width: 1920, height: 1080 },
      target: { width: 1080, height: 1920 },
      words,
      tracks,
      speakerTrack: assignSpeakers(tracks, words, ["B_FIRST", "A_SECOND"]),
    });
    expect(path.width).toBeCloseTo((9 / 16) / (16 / 9), 4);
    expect(cropXAt(path.keyframes, 2000)).toBeCloseTo(0.3, 1);
    expect(cropXAt(path.keyframes, 8000)).toBeCloseTo(0.7, 1);
    // The switch is a hard cut (two keyframes 1 ms apart), shortly after B starts at 5 s.
    const cut = path.keyframes.findIndex((k, i) => i > 0 && k.tMs - path.keyframes[i - 1].tMs === 1);
    expect(path.keyframes[cut].tMs).toBeGreaterThanOrEqual(5000);
    expect(path.keyframes[cut].tMs).toBeLessThan(6000);
    for (const k of path.keyframes) {
      expect(k.cx).toBeGreaterThanOrEqual(path.width / 2 - 1e-9);
      expect(k.cx).toBeLessThanOrEqual(1 - path.width / 2 + 1e-9);
    }
  });

  it("falls back to a centre crop without faces", () => {
    const path = computeCropPath({ durationMs: 5000, source: { width: 1920, height: 1080 }, target: { width: 9, height: 16 }, words: [], tracks: [], speakerTrack: {} });
    expect(path.keyframes).toEqual([{ tMs: 0, cx: 0.5 }]);
  });

  it("crops height when the target is wider than the source", () => {
    expect(cropSize({ width: 1080, height: 1920 }, { width: 16, height: 9 })).toEqual({ width: 1, height: (1080 / 1920) / (16 / 9) });
  });

  it("simplifies straight lines to their endpoints", () => {
    const line = Array.from({ length: 50 }, (_, i) => ({ tMs: i * 100, cx: 0.3 + i * 0.001 }));
    expect(simplifyKeyframes(line, 0.001)).toHaveLength(2);
  });
});
