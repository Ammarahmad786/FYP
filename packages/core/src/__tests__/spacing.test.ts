import { describe, expect, it } from "vitest";
import { joinWords, spaceBetween } from "../captions/spacing";
import { toASS } from "../ass";
import { CAPTION_PRESETS } from "../captions/presets";
import { words } from "./helpers";

describe("caption word spacing", () => {
  it("joins unspaced scripts without spaces", () => {
    expect(joinWords(["到着", "して", "1ヶ月"])).toBe("到着して1ヶ月");
    expect(joinWords(["1", "週間", "後"])).toBe("1週間後");
    expect(joinWords(["我", "申请", "了", "签证。"])).toBe("我申请了签证。");
    expect(joinWords(["สวัสดี", "ครับ"])).toBe("สวัสดีครับ");
  });
  it("keeps spaces for spaced scripts and around Latin words", () => {
    expect(joinWords(["hello", "world"])).toBe("hello world");
    expect(joinWords(["안녕", "하세요"])).toBe("안녕 하세요");
    expect(joinWords(["iPhone", "を", "買った"])).toBe("iPhone を買った");
    expect(spaceBetween("میں", "آیا")).toBe(true);
    expect(joinWords(["in", "2024", "we"])).toBe("in 2024 we");
  });
});

describe("ASS captions in unspaced scripts", () => {
  it("writes Japanese words without spaces and English with them", () => {
    const ja = toASS(words("到着 して 1ヶ月"), CAPTION_PRESETS.HORMOZI, { width: 1080, height: 1920, fontName: "Noto Sans JP" });
    const event = ja.split("\n").find((l) => l.startsWith("Dialogue"))!;
    expect(event.replace(/\{[^}]*\}/g, "")).toMatch(/到着して1ヶ月/);
    const en = toASS(words("make it count."), CAPTION_PRESETS.HORMOZI, { width: 1080, height: 1920, fontName: "Montserrat" });
    expect(en.split("\n").find((l) => l.startsWith("Dialogue"))!.replace(/\{[^}]*\}/g, "")).toMatch(/MAKE IT COUNT\./);
  });
});
