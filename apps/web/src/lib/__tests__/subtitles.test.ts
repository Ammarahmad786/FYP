import { describe, expect, it } from "vitest";
import { buildPages, pageAt } from "@creatorsync/core/captions/paging";
import { getProject } from "../mock/projects";
import { buildCues, formatTimestamp, toJSON, toSRT, toVTT } from "@creatorsync/core/subtitles";
import type { Word } from "@creatorsync/core/types";

const w = (index: number, startMs: number, endMs: number, text: string, speaker = "S0"): Word => ({
  id: `w${index}`,
  index,
  startMs,
  endMs,
  text,
  speaker,
  confidence: 1,
  isFiller: false,
  keywordScore: null,
  emoji: null,
});

const words = [w(0, 0, 300, "Hello"), w(1, 350, 700, "big"), w(2, 750, 1100, "world."), w(3, 1500, 1900, "Bye", "S1")];

describe("formatTimestamp", () => {
  it("formats SRT and VTT timestamps", () => {
    expect(formatTimestamp(3_723_045, ",")).toBe("01:02:03,045");
    expect(formatTimestamp(1500, ".")).toBe("00:00:01.500");
  });
});

describe("buildCues", () => {
  it("splits on sentence end and speaker change", () => {
    const cues = buildCues(words, []);
    expect(cues.map((c) => c.text)).toEqual(["Hello big world.", "Bye"]);
  });

  it("drops cut words and shifts later cues onto the output timeline", () => {
    const cues = buildCues(words, [{ startMs: 350, endMs: 750 }]); // cut "big"
    expect(cues[0]).toMatchObject({ text: "Hello world.", startMs: 0, endMs: 700 });
    expect(cues[1]).toMatchObject({ text: "Bye", startMs: 1100, endMs: 1500 });
  });

  it("serialises to SRT and VTT", () => {
    const cues = buildCues(words, []);
    expect(toSRT(cues)).toBe("1\n00:00:00,000 --> 00:00:01,100\nHello big world.\n\n2\n00:00:01,500 --> 00:00:01,900\nBye\n");
    expect(toVTT(cues).startsWith("WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.100\n")).toBe(true);
  });

  it("exports word-level JSON with output durations", () => {
    const json = JSON.parse(toJSON(words, [{ startMs: 350, endMs: 750 }], 2000));
    expect(json.durationMs).toBe(1600);
    expect(json.words.map((x: { text: string }) => x.text)).toEqual(["Hello", "world.", "Bye"]);
  });
});

describe("caption paging", () => {
  it("chunks by words-per-page and finds the visible page", () => {
    const pages = buildPages(words, [], { maxWordsPerLine: 2, maxLines: 1 });
    expect(pages.map((p) => p.words.map((x) => x.text).join(" "))).toEqual(["Hello big", "world.", "Bye"]);
    expect(pageAt(pages, 400)?.words[0].text).toBe("Hello");
    expect(pageAt(pages, 1300)?.words[0].text).toBe("world."); // held after the last word
    expect(pageAt(pages, 1600)?.words[0].text).toBe("Bye");
  });
});

describe("mock projects", () => {
  it("produce monotonic word timings and resolvable clips", () => {
    const p = getProject("creator-lab-42")!;
    expect(p.words.length).toBeGreaterThan(150);
    for (let i = 1; i < p.words.length; i++) expect(p.words[i].startMs).toBeGreaterThanOrEqual(p.words[i - 1].endMs);
    expect(p.clips[0].viralScore).toBe(92);
    for (const c of p.clips) expect(c.endMs).toBeGreaterThan(c.startMs);
    expect(p.words.some((x) => x.isFiller)).toBe(true);
    expect(getProject("founder-friday-pricing")!.clips).toHaveLength(2);
  });
});
