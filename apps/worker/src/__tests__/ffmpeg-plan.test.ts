import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toASS } from "@creatorsync/core/ass";
import { CAPTION_PRESETS } from "@creatorsync/core/captions/presets";
import type { Word } from "@creatorsync/core/types";
import { ffmpeg, ffprobe } from "../lib/ffmpeg";
import { panelCrop, panelRects } from "@creatorsync/core/layout";
import { buildFfmpegPlan, cropFilter } from "../render/ffmpeg-plan";
import { prepareFont } from "../render/fonts";

describe("cropFilter", () => {
  it("is empty when the aspect already matches", () => {
    expect(cropFilter({ width: 1920, height: 1080 }, { width: 3840, height: 2160 }, [])).toBe("");
  });

  it("writes the camera path as a sum of clipped ramps in source pixels", () => {
    const f = cropFilter({ width: 1920, height: 1080 }, { width: 1080, height: 1920 }, [
      { tMs: 0, cx: 0.3 },
      { tMs: 4999, cx: 0.3 },
      { tMs: 5000, cx: 0.7 },
    ]);
    // 9:16 window in a 1080p frame is 608×1080; centred on 0.3 → x = 576 - 304 = 272.
    expect(f).toBe("crop=w=608:h=1080:x='272.0+768.0*clip((t-4.999)/0.001,0,1)':y=0");
  });
});

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"]);
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasFfmpeg)("rendering with ffmpeg", () => {
  let dir: string;
  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "cs-render-"));
    await ffmpeg(["-f", "lavfi", "-i", "testsrc2=size=640x360:rate=30:duration=6", "-f", "lavfi", "-i", "sine=frequency=440:duration=6", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", path.join(dir, "src.mp4")]);
  });
  afterAll(() => fs.rm(dir, { recursive: true, force: true }));

  it("cuts, reframes to 9:16 and burns captions", async () => {
    const words: Word[] = ["This", "is", "a", "caption", "test."].map((text, i) => ({
      id: `w${i}`, index: i, startMs: i * 400, endMs: i * 400 + 350, text, speaker: "SPEAKER_00", confidence: 1, isFiller: false, keywordScore: null, emoji: null,
    }));
    const font = await prepareFont("Montserrat", 900, path.join(dir, "fonts"));
    await fs.writeFile(path.join(dir, "captions.ass"), toASS(words, CAPTION_PRESETS.HORMOZI, { width: 360, height: 640, fontName: font, watermark: "@creatorsync" }));
    const plan = buildFfmpegPlan({
      input: path.join(dir, "src.mp4"),
      keep: [{ startMs: 0, endMs: 1500 }, { startMs: 3000, endMs: 5000 }],
      hasAudio: true,
      hasVideo: true,
      source: { width: 640, height: 360 },
      output: { width: 360, height: 640, fps: 30 },
      
      keyframes: [{ tMs: 0, cx: 0.3 }, { tMs: 3500, cx: 0.7 }],
      subtitles: "captions.ass",
      fontsDir: "fonts",
      mode: "video",
      outFile: "out.mp4",
    });
    await fs.writeFile(path.join(dir, "graph.txt"), plan.filterGraph);
    await ffmpeg(plan.args, { cwd: dir });
    const probe = await ffprobe(path.join(dir, "out.mp4"));
    expect(probe.video).toMatchObject({ width: 360, height: 640 });
    expect(probe.audio).not.toBeNull();
    expect(probe.durationMs).toBeGreaterThan(3400);
    expect(probe.durationMs).toBeLessThan(3700);
  }, 60_000);

  it("tiles speaker panels (split screen, 3 rows, 2×2 grid) and exports audio-only", async () => {
    const source = { width: 640, height: 360 };
    const output = { width: 360, height: 640, fps: 30 };
    for (const n of [2, 3, 4]) {
      const faces = Array.from({ length: n }, (_, i) => ({ cx: (i + 0.5) / n, cy: 0.4, w: 0.1 }));
      const panels = panelRects(n).map((rect, i) => ({ rect, crop: panelCrop(source, { width: output.width * rect.w, height: output.height * rect.h }, faces[i]) }));
      const plan = buildFfmpegPlan({
        input: path.join(dir, "src.mp4"), keep: [{ startMs: 0, endMs: 2000 }], hasAudio: true, hasVideo: true,
        source, output, keyframes: null, panels, mode: "video", outFile: `panels-${n}.mp4`,
      });
      await fs.writeFile(path.join(dir, "graph.txt"), plan.filterGraph);
      await ffmpeg(plan.args, { cwd: dir });
      expect((await ffprobe(path.join(dir, `panels-${n}.mp4`))).video).toMatchObject({ width: 360, height: 640 });
    }

    const audio = buildFfmpegPlan({
      input: path.join(dir, "src.mp4"), keep: [{ startMs: 0, endMs: 1000 }, { startMs: 2000, endMs: 3000 }], hasAudio: true, hasVideo: true,
      source: { width: 640, height: 360 }, output: { width: 360, height: 640, fps: 30 },
      keyframes: null, mode: "audio", outFile: "out.mp3",
    });
    await fs.writeFile(path.join(dir, "graph.txt"), audio.filterGraph);
    await ffmpeg(audio.args, { cwd: dir });
    const p = await ffprobe(path.join(dir, "out.mp3"));
    expect(p.video).toBeNull();
    expect(p.durationMs).toBeGreaterThan(1900);
  }, 60_000);
});
