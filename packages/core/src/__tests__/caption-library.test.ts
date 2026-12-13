import { describe, expect, it } from "vitest";
import { toASS } from "../ass";
import { ESTIMATED_FONTS, estimateLineEm } from "../captions/fit";
import { BUILT_IN_FONTS, CAPTION_LIBRARY, libraryStyle } from "../captions/presets";
import { words } from "./helpers";

const FRAMES = [
  { width: 1080, height: 1920 },
  { width: 1080, height: 1350 },
  { width: 1080, height: 1080 },
  { width: 1920, height: 1080 },
];

describe("caption library", () => {
  it("offers 300+ uniquely named styles", () => {
    expect(CAPTION_LIBRARY.length).toBeGreaterThanOrEqual(300);
    expect(new Set(CAPTION_LIBRARY.map((e) => e.id)).size).toBe(CAPTION_LIBRARY.length);
    expect(new Set(CAPTION_LIBRARY.map((e) => e.name)).size).toBe(CAPTION_LIBRARY.length);
  });

  it("uses only built-in fonts, each with a width estimate", () => {
    const builtIn = new Set(BUILT_IN_FONTS.map((f) => f.id));
    for (const { style } of CAPTION_LIBRARY) {
      expect(builtIn.has(style.fontFamily), style.fontFamily).toBe(true);
      expect(ESTIMATED_FONTS, style.fontFamily).toContain(style.fontFamily);
    }
  });

  it("keeps the highlighted word distinguishable", () => {
    for (const { name, style } of CAPTION_LIBRARY) {
      const marked = style.highlightBoxColor || style.activeWordColor !== style.textColor || style.animation !== "NONE";
      expect(marked, name).toBeTruthy();
    }
  });

  it("looks styles up by id", () => {
    expect(libraryStyle("hormozi")?.name).toBe("Hormozi");
    expect(libraryStyle("sticker-yellow")?.highlightBoxColor).toBe("#FDE047");
    expect(libraryStyle("nope")).toBeNull();
  });

  // The FFmpeg engine can't measure text, so every style must be shrunk/moved into the frame by
  // its estimate — including at the edges of the position slider and with long words.
  it("keeps every style's burned-in captions inside every frame", () => {
    const text = words("Unbelievably extraordinary transformations everywhere, honestly incomprehensible");
    for (const { name, style } of CAPTION_LIBRARY) {
      for (const frame of FRAMES) {
        for (const positionY of [0, style.positionY, 1]) {
          const s = { ...style, positionY };
          const scale = Math.min(frame.width, frame.height) / 1080;
          const size = Math.round(s.fontSizePx * scale);
          const ass = toASS(text, s, { ...frame, fontName: s.fontFamily });
          for (const line of ass.split("\n").filter((l) => l.startsWith("Dialogue:") && l.includes(",Caption,"))) {
            const [, , y, fsTag] = line.match(/\\pos\(([\d.]+),([\d.]+)\)(?:\\fs(\d+))?/) ?? [];
            const fs = fsTag ? Number(fsTag) : size;
            const lines = line.slice(line.indexOf("}") + 1).split("\\N").map((l) => l.replace(/\{[^}]*\}/g, "").split(" "));
            const widest = Math.max(...lines.map((l) => estimateLineEm(l, s) * fs));
            const half = (lines.length * s.lineHeight * fs) / 2;
            const where = `${name} ${frame.width}x${frame.height} y=${positionY}`;
            expect(widest, where).toBeLessThanOrEqual(frame.width * 0.88);
            expect(Number(y) - half, where).toBeGreaterThanOrEqual(0);
            expect(Number(y) + half, where).toBeLessThanOrEqual(frame.height);
          }
        }
      }
    }
  });
});
