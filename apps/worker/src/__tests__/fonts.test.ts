import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { captionStyleSchema } from "@creatorsync/backend/exports";
import { BUILT_IN_FONTS, CAPTION_LIBRARY } from "@creatorsync/core/captions/presets";
import { prepareFont } from "../render/fonts";

describe("caption fonts", () => {
  it("ships a font file for every built-in font (FFmpeg engine)", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cs-fonts-"));
    for (const font of BUILT_IN_FONTS) {
      // A family that isn't packaged silently falls back to Inter, so check it resolved to itself.
      expect(await prepareFont(font.id, 800, path.join(dir, font.id))).toBe(font.id);
      expect((await fs.readdir(path.join(dir, font.id))).some((f) => f.endsWith(".woff"))).toBe(true);
    }
    await fs.rm(dir, { recursive: true });
  });

  it("accepts every library style in an export request", () => {
    for (const { name, style } of CAPTION_LIBRARY) expect(captionStyleSchema.safeParse(style).success, name).toBe(true);
  });
});
