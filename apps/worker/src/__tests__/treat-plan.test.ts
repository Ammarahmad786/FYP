import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { buildTreatArgs, type TreatPlanInput } from "../render/treat-plan";

const dir = mkdtempSync(path.join(tmpdir(), "treat-"));
const at = (name: string) => path.join(dir, name);
const ff = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
const times = (file: string) => execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "frame=pts_time", "-of", "csv=p=0", file]).toString().trim().split("\n").map((l) => Number(l.replace(",", "")));
/** Average colour of a small square, one second in. */
const colour = (file: string, x: number, y: number) => [...execFileSync("ffmpeg", ["-v", "error", "-ss", "1", "-i", file, "-frames:v", "1", "-vf", `crop=16:16:${x}:${y},scale=1:1:flags=area,format=rgb24`, "-f", "rawvideo", "-"])];
const loudness = (file: string, hz: number) => Number(/mean_volume: ([-\d.]+)/.exec(execFileSync("sh", ["-c", `ffmpeg -hide_banner -i "${file}" -af "bandpass=f=${hz}:w=20,bandpass=f=${hz}:w=20,volumedetect" -f null - 2>&1`]).toString())![1]);
const near = (got: number[], want: number[]) => got.forEach((v, i) => expect(Math.abs(v - want[i])).toBeLessThan(12));

let base: TreatPlanInput;
beforeAll(() => {
  // A red picture with a 440 Hz tone; the matte says the person fills the left half.
  ff("-f", "lavfi", "-i", "color=red:s=360x640:r=30:d=2", "-f", "lavfi", "-i", "sine=440:d=2", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-c:a", "aac", at("src.mp4"));
  ff("-f", "lavfi", "-i", "color=black:s=180x320:r=30:d=2,drawbox=0:0:90:320:white:fill", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-color_range", "tv", at("matte.mp4"));
  ff("-f", "lavfi", "-i", "color=blue:s=300x100", "-frames:v", "1", at("bg.png"));
  ff("-f", "lavfi", "-i", "sine=1000:d=2", at("speech.flac"));
  base = { source: at("src.mp4"), width: 360, height: 640, durationMs: 2000, background: { kind: "none" }, hasAudio: true, outFile: at("out.mp4") };
});

describe("background and sound", () => {
  it("puts a colour behind the person and keeps every frame's time", () => {
    ff(...buildTreatArgs({ ...base, background: { kind: "color", color: "#22C55E" }, matte: at("matte.mp4") }));
    near(colour(at("out.mp4"), 40, 300), [254, 0, 0]);
    near(colour(at("out.mp4"), 300, 300), [34, 197, 94]);
    expect(times(at("out.mp4"))).toEqual(times(at("src.mp4")));
  });

  it("fills the frame with a picture of another shape", () => {
    ff(...buildTreatArgs({ ...base, background: { kind: "image", assetId: "x" }, matte: at("matte.mp4"), image: at("bg.png") }));
    near(colour(at("out.mp4"), 300, 10), [0, 0, 254]);
    near(colour(at("out.mp4"), 300, 620), [0, 0, 254]);
    expect(times(at("out.mp4"))).toHaveLength(60);
  });

  it("blurs", () => {
    ff(...buildTreatArgs({ ...base, background: { kind: "blur" }, matte: at("matte.mp4") }));
    expect(times(at("out.mp4"))).toHaveLength(60);
  });

  it("swaps the sound without re-encoding the picture", () => {
    const args = buildTreatArgs({ ...base, sound: at("speech.flac") });
    expect(args.join(" ")).toContain("-c:v copy");
    ff(...args);
    expect(loudness(at("out.mp4"), 1000)).toBeGreaterThan(loudness(at("out.mp4"), 440) + 20);
  });

  it("needs its files", () => {
    expect(() => buildTreatArgs({ ...base, background: { kind: "blur" } })).toThrow(/matte/);
    expect(() => buildTreatArgs({ ...base, background: { kind: "image", assetId: "x" }, matte: at("matte.mp4") })).toThrow(/picture/);
  });
});
