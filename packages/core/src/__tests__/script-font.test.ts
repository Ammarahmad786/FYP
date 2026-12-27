import { expect, it } from "vitest";
import { dubLanguage, scriptFont } from "../dub";

it("switches font only for letters the Latin fonts lack", () => {
  expect(scriptFont("BIG NEWS 2026!", "ur")).toBeNull();
  expect(scriptFont("Café", "ur")).toBeNull();
  expect(scriptFont("اہم خبر", "ur")).toBe(dubLanguage("ur")!.font);
  expect(scriptFont("اہم خبر", "en")).toBe(dubLanguage("ur")!.font);
  for (const [text, code] of [["खबर", "hi"], ["Новости", "ru"], ["新闻", "zh"], ["ニュース", "ja"]]) expect(scriptFont(text), code).toBe(dubLanguage(code)!.font);
});
