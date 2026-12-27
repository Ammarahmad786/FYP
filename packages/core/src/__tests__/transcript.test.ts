import { describe, expect, it } from "vitest";
import { clipLines, enrichWords, fromDeepgram, keywordScores, segmentSentences, speakerLabels } from "../transcript";

describe("enrichWords", () => {
  it("forces a monotonic timeline and tags fillers, keywords and emoji", () => {
    const words = enrichWords([
      { text: "Um,", startMs: 0, endMs: 200, confidence: 0.6 },
      { text: "we", startMs: 180, endMs: 150, confidence: 0.9 }, // overlaps and runs backwards
      { text: "made", startMs: 400, endMs: 600, confidence: 0.9, speaker: "SPEAKER_01" },
      { text: "a", startMs: 600, endMs: 650, confidence: 0.9 },
      { text: "million.", startMs: 650, endMs: 1100, confidence: 1.4 },
    ]);
    expect(words.map((w) => w.startMs)).toEqual([0, 200, 400, 600, 650]);
    expect(words[1].endMs).toBe(240); // minimum 40 ms
    expect(words[0].isFiller).toBe(true);
    expect(words[4].emoji).toBe("🚀");
    expect(words[4].confidence).toBe(1);
    expect(words[1].keywordScore).toBeNull(); // stopword
    expect(words[4].keywordScore).toBe(1);
    expect(words[0].speaker).toBe("SPEAKER_00");
    expect(words[2].speaker).toBe("SPEAKER_01");
    expect(words.map((w) => w.id)).toEqual(["w0", "w1", "w2", "w3", "w4"]);
  });

  it("drops empty tokens", () => {
    expect(enrichWords([{ text: "  ", startMs: 0, endMs: 10, confidence: 1 }])).toEqual([]);
  });
});

describe("keywordScores", () => {
  it("prefers rare, long and numeric words", () => {
    const s = keywordScores(["revenue", "revenue", "revenue", "algorithm", "2024", "the"]);
    expect(s[5]).toBeNull();
    expect(s[3]!).toBeGreaterThan(s[0]!);
    expect(Math.max(...s.map((x) => x ?? 0))).toBe(1);
  });
});

describe("segmentSentences", () => {
  it("splits on punctuation, speaker changes and long gaps", () => {
    const words = enrichWords([
      { text: "Hello", startMs: 0, endMs: 200, confidence: 1 },
      { text: "there.", startMs: 250, endMs: 500, confidence: 1 },
      { text: "Second", startMs: 600, endMs: 800, confidence: 1 },
      { text: "part", startMs: 3000, endMs: 3200, confidence: 1 },
      { text: "reply", startMs: 3300, endMs: 3500, confidence: 1, speaker: "SPEAKER_01" },
    ]);
    expect(segmentSentences(words).map((s) => s.text)).toEqual(["Hello there.", "Second", "part", "reply"]);
    expect(speakerLabels(words)).toEqual(["SPEAKER_00", "SPEAKER_01"]);
  });
});

describe("fromDeepgram", () => {
  it("maps seconds, punctuation and speaker numbers", () => {
    const raw = fromDeepgram({ results: { channels: [{ alternatives: [{ words: [{ word: "hi", punctuated_word: "Hi!", start: 1.5, end: 1.8, confidence: 0.9, speaker: 1 }] }] }] } });
    expect(raw).toEqual([{ text: "Hi!", startMs: 1500, endMs: 1800, confidence: 0.9, speaker: "SPEAKER_01" }]);
  });
});

describe("clipLines", () => {
  // Real Whisper output: no full stops, and pauses hidden inside the word that follows them.
  const urdu = "آج:440 میں:100 آپ:140 کو:140 بتاؤں:380 گا:200 کہ:160 ایک:200 اچھا:420 کانٹینٹ:800 کیسے:480 بناتے:520 ہیں:180 سب:760 سے:80 پہلے:360 اپنا:360 ٹاپک:320 چنیں:340 اور:220 ہر:380 ہفتے:440 تین:320 ویڈیوز:420 بنائیں:420 شروع:800 میں:140 ویوز:280 کم:320 آئیں:220 گے:200 لیکن:580 ہمت:460 نہ:160 ہاریں:300";
  let t = 0;
  const raw = urdu.split(" ").map((x) => {
    const [text, ms] = x.split(":");
    const w = { text, startMs: t, endMs: t + Number(ms), confidence: 0.9 };
    t = w.endMs;
    return w;
  });

  it("splits Urdu speech without full stops after its closing verbs", () => {
    const lines = clipLines(enrichWords(raw));
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(l.endMs - l.startMs).toBeLessThanOrEqual(8000);
    expect(lines.map((l) => l.text.split(" ").at(-1))).toEqual(expect.arrayContaining(["ہیں"]));
    expect(lines.map((l) => l.text).join(" ")).toBe(raw.map((w) => w.text).join(" "));
  });

  it("leaves a punctuated sentence whole", () => {
    const long = Array.from({ length: 30 }, (_, i) => ({ text: i === 29 ? "end." : "word", startMs: i * 350, endMs: i * 350 + 340, confidence: 0.9 }));
    expect(clipLines(enrichWords(long))).toHaveLength(1);
  });
});
