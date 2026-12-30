import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toASS } from "@creatorsync/core/ass";
import { CAPTION_PRESETS } from "@creatorsync/core/captions/presets";
import type { Word } from "@creatorsync/core/types";
import { ffmpeg, ffprobe } from "../lib/ffmpeg";
import { panelCrop, panelRects } from "@creatorsync/core/layout";
import { LOOK_PRESETS } from "@creatorsync/core/look";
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

  it.each([
    ["mp4", "h264", "aac"],
    ["mov", "h264", "aac"],
    ["mkv", "h264", "aac"],
    ["webm", "vp9", "opus"],
    ["avi", "mpeg4", "mp3"],
  ])("writes a playable 2:3 .%s", async (ext, video, audio) => {
    const out = path.join(dir, `out-${ext}.${ext}`);
    const plan = buildFfmpegPlan({ input: path.join(dir, "src.mp4"), keep: [{ startMs: 0, endMs: 1000 }, { startMs: 3000, endMs: 4000 }], hasAudio: true, hasVideo: true, source: { width: 640, height: 360 }, output: { width: 240, height: 360, fps: 30 }, keyframes: null, mode: "video", outFile: out });
    await fs.writeFile(path.join(dir, "graph.txt"), plan.filterGraph);
    await ffmpeg(plan.args, { cwd: dir });
    const p = await ffprobe(out);
    expect([p.video?.codec, p.audio?.codec, p.video?.width, p.video?.height]).toEqual([video, audio, 240, 360]);
    expect(Math.abs(p.durationMs! - 2000)).toBeLessThan(120);
    // Every frame decodes.
    expect(spawnSync("ffmpeg", ["-v", "error", "-i", out, "-f", "null", "-"]).stderr.toString()).toBe("");
  });

  it("colours only the filtered clip, with the values CSS filters give", async () => {
    // CSS maths worked by hand for rgb(200,100,50): sRGB, clamped at each step.
    const css = (rgb: number[], l: { brightness: number; contrast: number; saturation: number; warmth: number }) => {
      const c = (v: number) => Math.min(255, Math.max(0, v));
      const [r, g, b] = rgb.map((v) => c((c(v * l.brightness) - 127.5) * l.contrast + 127.5));
      const grey = 0.213 * r + 0.715 * g + 0.072 * b;
      const [R, G, B] = [r, g, b].map((v) => c(grey + (v - grey) * l.saturation));
      const sepia = [0.393 * R + 0.769 * G + 0.189 * B, 0.349 * R + 0.686 * G + 0.168 * B, 0.272 * R + 0.534 * G + 0.131 * B];
      return [R, G, B].map((v, i) => c(v * (1 - l.warmth) + sepia[i] * l.warmth));
    };
    await ffmpeg(["-f", "lavfi", "-i", "color=c=0xC86432:size=64x64:rate=30:duration=2", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv444p", path.join(dir, "flat.mp4")]);
    for (const { id, look } of LOOK_PRESETS) {
      const out = path.join(dir, `look-${id}.mkv`);
      const plan = buildFfmpegPlan({ input: path.join(dir, "flat.mp4"), keep: [{ startMs: 0, endMs: 500, look }, { startMs: 1000, endMs: 1500 }], hasAudio: false, hasVideo: true, source: { width: 64, height: 64 }, output: { width: 64, height: 64, fps: 30 }, keyframes: null, mode: "video", outFile: out });
      await fs.writeFile(path.join(dir, "graph.txt"), plan.filterGraph);
      await ffmpeg(plan.args, { cwd: dir });
      const at = (t: string) => [...execFileSync("ffmpeg", ["-v", "error", "-ss", t, "-i", out, "-frames:v", "1", "-vf", "scale=1:1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"])];
      css([200, 100, 50], look).forEach((v, i) => expect(Math.abs(at("0.2")[i] - v), `${id} channel ${i}`).toBeLessThan(6));
      [200, 100, 50].forEach((v, i) => expect(Math.abs(at("0.7")[i] - v), `${id} unfiltered ${i}`).toBeLessThan(6));
    }
  });

  it("draws overlays and titles at their time and place, and mixes sounds", async () => {
    await ffmpeg(["-f", "lavfi", "-i", "color=c=red:size=100x100", "-frames:v", "1", path.join(dir, "red.png")]);
    await ffmpeg(["-f", "lavfi", "-i", "color=c=blue:size=320x180:rate=30:duration=3", "-f", "lavfi", "-i", "sine=frequency=880:duration=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", path.join(dir, "blue.mp4")]);
    const font = await prepareFont("Inter", 700, path.join(dir, "fonts"));
    const text = { id: "t", kind: "TEXT" as const, track: 0, startMs: 0, endMs: 1000, text: "MMMM", x: 0.5, y: 0.1, sizePx: 200, color: "#ffffff", background: "#00ff00", fontFamily: "Inter", fontName: font };
    await fs.writeFile(path.join(dir, "titles.ass"), toASS([], CAPTION_PRESETS.HORMOZI, { width: 640, height: 360, fontName: font, texts: [text] }));
    const plan = buildFfmpegPlan({
      input: path.join(dir, "src.mp4"),
      // Out of source order, and the source itself muted: anything audible comes from the items.
      keep: [{ startMs: 4000, endMs: 6000, volume: 0 }, { startMs: 0, endMs: 2000, volume: 0 }],
      hasAudio: true,
      hasVideo: true,
      source: { width: 640, height: 360 },
      output: { width: 640, height: 360, fps: 30 },
      keyframes: null,
      overlays: [
        { file: path.join(dir, "blue.mp4"), media: "video", hasAudio: true, startMs: 1000, endMs: 2000, trimMs: 500, volume: 1, full: true, x: 0.5, y: 0.5, w: 1, opacity: 1 },
        { file: path.join(dir, "red.png"), media: "image", hasAudio: false, startMs: 1500, endMs: 3000, trimMs: 0, volume: 1, full: false, x: 0.25, y: 0.5, w: 0.2, opacity: 1 },
      ],
      subtitles: "titles.ass",
      fontsDir: "fonts",
      mode: "video",
      outFile: "items.mp4",
    });
    await fs.writeFile(path.join(dir, "graph.txt"), plan.filterGraph);
    await ffmpeg(plan.args, { cwd: dir });
    const out = path.join(dir, "items.mp4");
    expect(Math.abs((await ffprobe(out)).durationMs - 4000)).toBeLessThan(80);
    const pixel = (t: number, x: number, y: number) => [...execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", out, "-frames:v", "1", "-vf", `crop=2:2:${x}:${y},format=rgb24`, "-f", "rawvideo", "-"]).subarray(0, 3)];
    const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 45);
    expect(near(pixel(1.2, 500, 180), [0, 0, 254])).toBe(true); // full-frame video
    expect(near(pixel(1.8, 160, 180), [254, 0, 0])).toBe(true); // picture above it, at 25%
    expect(near(pixel(2.5, 160, 180), [254, 0, 0])).toBe(true); // still there after the video ends
    expect(near(pixel(2.5, 500, 180), [0, 0, 254])).toBe(false);
    expect(near(pixel(3.5, 160, 180), [254, 0, 0])).toBe(false);
    const loudness = (from: number) => Number(/mean_volume: (-?[\d.]+)/.exec(spawnSync("ffmpeg", ["-ss", String(from), "-t", "0.6", "-i", out, "-af", "volumedetect", "-f", "null", "-"]).stderr.toString())![1]);
    expect(loudness(0.2)).toBeLessThan(-60);
    expect(loudness(1.2)).toBeGreaterThan(-35);
    const green = (t: number) => { const px = execFileSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", out, "-frames:v", "1", "-vf", "crop=300:60:170:6,format=rgb24", "-f", "rawvideo", "-"]); let n = 0; for (let i = 0; i < px.length; i += 3) if (px[i] < 60 && px[i + 1] > 180 && px[i + 2] < 60) n++; return n; };
    expect(green(0.5)).toBeGreaterThan(1000);
    expect(green(1.2)).toBeLessThan(200);
  }, 60_000);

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
