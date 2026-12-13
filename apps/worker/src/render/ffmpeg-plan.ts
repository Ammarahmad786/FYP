// Builds the FFmpeg command for a render: one fast-seeked input per kept segment, concatenated with
// 10 ms audio fades at every edit (no clicks), then the speaker-following crop (a time-varying
// expression) or a multi-speaker panel layout (split screen / grid), scale, and libass caption burn-in.

import type { PanelCrop, PanelRect } from "@creatorsync/core/layout";
import { cropSize, type Keyframe } from "@creatorsync/core/reframe";
import type { Range } from "@creatorsync/core/types";

export interface FfmpegPlanInput {
  input: string;
  /** Source ranges to keep, in order. */
  keep: Range[];
  hasAudio: boolean;
  hasVideo: boolean;
  source: { width: number; height: number };
  output: { width: number; height: number; fps: number };
  /** Camera path in output time (cx normalised to source width). Null = centre crop. */
  keyframes: Keyframe[] | null;
  /** Multi-speaker layout: where each panel sits in the output and which source region it shows. */
  panels?: RenderPanel[];
  /** ASS file name relative to the working directory. */
  subtitles?: string;
  fontsDir?: string;
  mode: "video" | "audio";
  outFile: string;
}

export interface RenderPanel {
  rect: PanelRect;
  crop: PanelCrop;
}

export interface FfmpegPlan {
  args: string[];
  filterGraph: string;
}

const FADE_S = 0.01;

export function buildFfmpegPlan(p: FfmpegPlanInput): FfmpegPlan {
  const args: string[] = [];
  const parts: string[] = [];
  const n = p.keep.length;
  if (!n) throw new Error("Nothing left to render: every part of the video is cut");

  p.keep.forEach((k) => {
    // -ss before -i seeks by keyframe then decodes accurately to the exact start.
    args.push("-ss", sec(k.startMs), "-t", sec(k.endMs - k.startMs), "-i", p.input);
  });

  const withVideo = p.mode === "video" && p.hasVideo;
  p.keep.forEach((k, i) => {
    const d = (k.endMs - k.startMs) / 1000;
    if (withVideo) parts.push(`[${i}:v]setpts=PTS-STARTPTS,fps=${p.output.fps}[v${i}]`);
    if (p.hasAudio) {
      parts.push(
        `[${i}:a]asetpts=PTS-STARTPTS,aresample=48000,afade=t=in:d=${FADE_S},afade=t=out:st=${Math.max(0, d - FADE_S).toFixed(3)}:d=${FADE_S}[a${i}]`,
      );
    }
  });

  const inputs = p.keep.map((_, i) => `${withVideo ? `[v${i}]` : ""}${p.hasAudio ? `[a${i}]` : ""}`).join("");
  parts.push(`${inputs}concat=n=${n}:v=${withVideo ? 1 : 0}:a=${p.hasAudio ? 1 : 0}${withVideo ? "[vc]" : ""}${p.hasAudio ? "[ac]" : ""}`);

  if (withVideo) {
    const { width: W, height: H } = p.output;
    // The `ass` filter hands the file to libass as written. `subtitles` re-parses it through FFmpeg's
    // subtitle decoder, which loses what complex scripts need: Urdu, Arabic… came out as boxes.
    const subs = p.subtitles ? `,ass=f=${p.subtitles}${p.fontsDir ? `:fontsdir=${p.fontsDir}` : ""}` : "";
    if (p.panels && p.panels.length >= 2) {
      const n = p.panels.length;
      const boxes = p.panels.map(({ rect }) => {
        // Even pixel edges, so panels tile the frame exactly.
        const x = even0(W * rect.x);
        const y = even0(H * rect.y);
        return { x, y, w: even0(W * (rect.x + rect.w)) - x, h: even0(H * (rect.y + rect.h)) - y };
      });
      parts.push(`[vc]split=${n}${p.panels.map((_, i) => `[s${i}]`).join("")}`);
      p.panels.forEach(({ crop }, i) => {
        const cw = even(p.source.width * crop.w);
        const ch = even(p.source.height * crop.h);
        const cx = Math.round(Math.min(p.source.width - cw, Math.max(0, p.source.width * crop.x)));
        const cy = Math.round(Math.min(p.source.height - ch, Math.max(0, p.source.height * crop.y)));
        parts.push(`[s${i}]crop=w=${cw}:h=${ch}:x=${cx}:y=${cy},scale=${boxes[i].w}:${boxes[i].h}:flags=lanczos,setsar=1[p${i}]`);
      });
      const layout = boxes.map((b) => `${b.x}_${b.y}`).join("|");
      parts.push(`${p.panels.map((_, i) => `[p${i}]`).join("")}xstack=inputs=${n}:layout=${layout}:fill=black,format=yuv420p${subs}[vout]`);
    } else {
      const crop = cropFilter(p.source, p.output, p.keyframes ?? [{ tMs: 0, cx: 0.5 }]);
      parts.push(`[vc]${crop}${crop ? "," : ""}scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv420p${subs}[vout]`);
    }
  }

  const filterGraph = parts.join(";\n");
  const out: string[] = [];
  if (withVideo) out.push("-map", "[vout]");
  if (p.hasAudio) out.push("-map", "[ac]");

  if (p.mode === "audio") {
    const wav = p.outFile.endsWith(".wav");
    out.push(...(wav ? ["-c:a", "pcm_s16le"] : ["-c:a", "libmp3lame", "-b:a", "192k"]));
  } else {
    out.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-r", String(p.output.fps));
    if (p.hasAudio) out.push("-c:a", "aac", "-b:a", "160k");
    out.push("-movflags", "+faststart");
  }
  return { args: [...args, "-/filter_complex", "graph.txt", ...out, p.outFile], filterGraph };
}

/**
 * crop=… for a target aspect. The x position follows the keyframes as a piecewise-linear
 * expression written as a sum of clipped ramps (no nesting, so hundreds of keyframes are fine).
 */
export function cropFilter(source: { width: number; height: number }, target: { width: number; height: number }, keyframes: Keyframe[]): string {
  const { width, height } = cropSize(source, target);
  if (width >= 0.999 && height >= 0.999) return "";
  const cw = even(source.width * width);
  const ch = even(source.height * height);
  const y = Math.round((source.height - ch) / 2);
  const toX = (cx: number) => clampX(cx * source.width - cw / 2, source.width - cw);

  const kf = keyframes.length ? keyframes : [{ tMs: 0, cx: 0.5 }];
  let expr = toX(kf[0].cx).toFixed(1);
  for (let i = 1; i < kf.length; i++) {
    const dv = toX(kf[i].cx) - toX(kf[i - 1].cx);
    if (Math.abs(dv) < 0.5) continue;
    const t0 = kf[i - 1].tMs / 1000;
    const dt = Math.max(0.001, (kf[i].tMs - kf[i - 1].tMs) / 1000);
    expr += `+${dv.toFixed(1)}*clip((t-${t0.toFixed(3)})/${dt.toFixed(3)},0,1)`;
  }
  return `crop=w=${cw}:h=${ch}:x='${expr}':y=${y}`;
}

const sec = (ms: number) => (ms / 1000).toFixed(3);
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
const even0 = (n: number) => Math.round(n / 2) * 2;
const clampX = (x: number, max: number) => Math.min(max, Math.max(0, x));
