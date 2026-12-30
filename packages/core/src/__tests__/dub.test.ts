import { describe, expect, it } from "vitest";
import { TRANSLATED_PHRASE, captionFontFor, dubPhrases, fitDubLines, isRtl, localizeStyle, mapDubTime, timeWords } from "../dub";
import { CAPTION_PRESETS } from "../captions/presets";

describe("fitDubLines", () => {
  it("keeps lines that fit at their original time and speed", () => {
    expect(fitDubLines([{ startMs: 1000, endMs: 2500, speechMs: 1500 }])).toEqual([{ startMs: 1000, endMs: 2500, tempo: 1 }]);
  });

  it("slows a short line towards its original length, but only slightly", () => {
    expect(fitDubLines([{ startMs: 0, endMs: 2000, speechMs: 1900 }])[0]).toEqual({ startMs: 0, endMs: 2000, tempo: 0.95 });
    expect(fitDubLines([{ startMs: 0, endMs: 6800, speechMs: 4000 }])[0].tempo).toBe(0.88);
  });

  it("speeds a long line up just enough to end before the next one", () => {
    const [a] = fitDubLines([
      { startMs: 0, endMs: 2000, speechMs: 2400 },
      { startMs: 2080, endMs: 4000, speechMs: 1920 },
    ]);
    expect(a.tempo).toBeCloseTo(1.2, 2);
    expect(a.endMs).toBeLessThanOrEqual(2000);
  });

  it("starts the next line later, if it has time to spare, rather than rush a short one", () => {
    const [hello, today, first] = fitDubLines([
      { startMs: 1200, endMs: 2440, speechMs: 1540 },
      { startMs: 2420, endMs: 5800, speechMs: 2900 },
      { startMs: 7340, endMs: 13200, speechMs: 4700 },
    ]);
    expect(hello).toEqual({ startMs: 1200, endMs: 2740, tempo: 1 });
    expect(today.startMs).toBe(2820);
    expect(today.tempo).toBeLessThanOrEqual(1);
    expect(first.startMs).toBe(7340);
  });

  it("caps the speed-up and pushes the next line back instead of overlapping", () => {
    const [a, b] = fitDubLines([
      { startMs: 0, endMs: 1000, speechMs: 3000 },
      { startMs: 1100, endMs: 2000, speechMs: 500 },
    ]);
    expect(a.tempo).toBe(1.35);
    expect(b.startMs).toBeGreaterThanOrEqual(a.endMs + 80);
  });

  it("never talks past the end of the video", () => {
    const lines = [
      { startMs: 1000, endMs: 3000, speechMs: 2000 },
      { startMs: 6000, endMs: 9000, speechMs: 5400 },
    ];
    // Sped up to 4000 ms, the last line still needs 1000 ms of the pause before it.
    const [a, b] = fitDubLines(lines, { totalMs: 9000 });
    expect(a).toEqual({ startMs: 1000, endMs: 3000, tempo: 1 });
    expect(b).toEqual({ startMs: 5000, endMs: 9000, tempo: 1.35 });
  });

  it("speaks faster everywhere when the pauses are not enough", () => {
    const lines = [
      { startMs: 0, endMs: 2000, speechMs: 3000 },
      { startMs: 2000, endMs: 4000, speechMs: 3000 },
    ];
    const placed = fitDubLines(lines, { totalMs: 4000 });
    expect(placed[0].startMs).toBeGreaterThanOrEqual(0);
    expect(placed[1].endMs).toBeLessThanOrEqual(4000);
    expect(placed[1].startMs).toBeGreaterThanOrEqual(placed[0].endMs + 80);
    expect(placed[1].tempo).toBeGreaterThan(1.35);
    expect(placed[1].tempo).toBeLessThan(1.7);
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

describe("dubPhrases", () => {
  // Words of ~300 ms with 50 ms gaps, unless a gap is given.
  const say = (texts: string[], gaps: Record<number, number> = {}, speaker: string | null = "A") => {
    let t = 0;
    return texts.map((text, i) => {
      t += i ? (gaps[i] ?? 50) : 0;
      const w = { text, startMs: t, endMs: t + 300, speaker };
      t += 300;
      return w;
    });
  };

  it("cuts unpunctuated speech at the speaker's pauses", () => {
    const words = say("a b c d e f g h i j".split(" "), { 5: 500 });
    expect(dubPhrases(words).map((p) => p.text)).toEqual(["a b c d e", "f g h i j"]);
  });

  it("keeps a short pause inside a phrase that is still too short", () => {
    const words = say(["a", "b", "c", "d"], { 1: 500 });
    expect(dubPhrases(words).map((p) => p.text)).toEqual(["a b c d"]);
  });

  it("never lets a phrase run past maxMs, cutting at its longest pause", () => {
    const words = say(Array.from({ length: 40 }, (_, i) => `w${i}`), { 9: 200, 20: 300 });
    const phrases = dubPhrases(words);
    expect(phrases.length).toBeGreaterThan(1);
    for (const p of phrases) expect(p.endMs - p.startMs).toBeLessThanOrEqual(7000);
    expect(phrases.map((p) => p.text).join(" ")).toBe(words.map((w) => w.text).join(" "));
  });

  it("ends at sentence marks in any script and at speaker changes", () => {
    const words = [...say(["नमस्ते", "दोस्तों।", "आज"]), ...say(["hi"], {}, "B").map((w) => ({ ...w, startMs: 2000, endMs: 2300 }))];
    expect(dubPhrases(words).map((p) => [p.text, p.speaker])).toEqual([
      ["नमस्ते दोस्तों।", "A"],
      ["आज", "A"],
      ["hi", "B"],
    ]);
  });

  it("dubs a translated sentence whole, whatever the gaps between its guessed word times", () => {
    const words = say(["Choose", "your", "topic", "and", "make", "at", "least", "3", "videos.", "Views", "will", "be", "less."], { 3: 400, 5: 950, 7: 1200 });
    expect(dubPhrases(words).length).toBeGreaterThan(2);
    expect(dubPhrases(words, TRANSLATED_PHRASE).map((p) => p.text)).toEqual(["Choose your topic and make at least 3 videos.", "Views will be less."]);
  });

  it("drops fillers but keeps their timing", () => {
    const words = say(["um", "so", "yes"]).map((w, i) => ({ ...w, isFiller: i === 0 }));
    expect(dubPhrases(words)).toEqual([{ text: "so yes", startMs: 0, endMs: 1000, speaker: "A" }]);
  });

  it("skips Whisper's repeated-token loops but keeps real repetition", () => {
    const loop = say(Array.from({ length: 20 }, (_, i) => (i % 2 ? "-ve" : "-h")));
    expect(dubPhrases(loop)).toEqual([]);
    expect(dubPhrases(say(["no,", "no,", "no,", "please"])).map((p) => p.text)).toEqual(["no, no, no, please"]);
  });
});
