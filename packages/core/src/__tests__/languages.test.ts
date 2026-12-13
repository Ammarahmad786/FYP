import { describe, expect, it } from "vitest";
import { ALL_LANGUAGES, DUB_LANGUAGES, dubLanguage, isRtl, localizeStyle, tokenize } from "../dub";
import { CAPTION_PRESETS } from "../captions/presets";

describe("languages", () => {
  it("covers Whisper's languages, with a voice and an NLLB code for each dub target", () => {
    expect(ALL_LANGUAGES.length).toBeGreaterThan(90);
    expect(DUB_LANGUAGES.length).toBe(ALL_LANGUAGES.length);
    for (const l of ALL_LANGUAGES.filter((x) => x.voice?.approximate)) {
      expect(l.voice?.engine, l.code).toBe("piper");
      expect(l.voice?.espeak, l.code).toMatch(/^[a-z]{2,3}(-[a-z0-9]+)?$/);
    }
    expect(ALL_LANGUAGES.filter((x) => x.voice?.approximate).map((x) => x.code).sort()).toEqual(
      ["be", "bs", "gl", "hr", "ln", "mi", "mk", "mt", "oc", "ps", "sa", "sd", "yi", "yue"],
    );
    for (const l of DUB_LANGUAGES) {
      expect(l.nllb).toMatch(/^[a-z]{3}_[A-Z][a-z]{3}$/);
      expect(l.voice!.model).toMatch(/^(facebook\/mms-tts-[a-z0-9_-]+|[a-z]{2,3}_[A-Z]{2}-[a-z0-9_]+-(x_low|low|medium|high))$/);
    }
    for (const code of ["en", "ur", "hi", "ar", "es", "ja", "zh", "it", "ru", "ko", "bn", "fa", "tr"]) expect(dubLanguage(code)?.voice).toBeTruthy();
  });

  it("picks a script font and direction", () => {
    expect(dubLanguage("ur")!.font).toBe("Noto Nastaliq Urdu");
    expect(dubLanguage("fa")!.font).toBe("Noto Naskh Arabic");
    expect(dubLanguage("ja")!.font).toBe("Noto Sans JP");
    expect(dubLanguage("es")!.font).toBeNull();
    expect(isRtl("he")).toBe(true);
    expect(isRtl("ru")).toBe(false);
    const ru = localizeStyle({ ...CAPTION_PRESETS.HORMOZI, uppercase: true }, "ru");
    expect(ru.fontFamily).toBe("Noto Sans");
    expect(ru.uppercase).toBe(true);
    expect(localizeStyle(CAPTION_PRESETS.HORMOZI, "ja").uppercase).toBe(false);
  });

  it("splits unspaced scripts into words and keeps punctuation attached", () => {
    const ja = tokenize("今日は良い天気です。", "ja");
    expect(ja.length).toBeGreaterThan(2);
    expect(ja.join("")).toBe("今日は良い天気です。");
    expect(ja.at(-1)!.endsWith("。")).toBe(true);
    expect(tokenize("hello  big world", "en")).toEqual(["hello", "big", "world"]);
  });
});
