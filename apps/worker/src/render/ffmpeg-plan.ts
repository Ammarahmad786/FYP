// Builds the FFmpeg command for a render: one fast-seeked input per kept segment, concatenated with
// 10 ms audio fades at every edit (no clicks), then the speaker-following crop (a time-varying
// expression) or a multi-speaker panel layout (split screen / grid), scale, and libass caption burn-in.

import path from "node:path";
import type { PanelCrop, PanelRect } from "@creatorsync/core/layout";
import { cropSize, type Keyframe } from "@creatorsync/core/reframe";
import { lookToFfmpeg, type Look } from "@creatorsync/core/look";
import type { Range } from "@creatorsync/core/types";

export interface FfmpegPlanInput {
  input: string;
  /** Source ranges to keep, in order. `volume` 1 = as recorded. */
  keep: (Range & { volume?: number; look?: Look | null })[];
  hasAudio: boolean;
  hasVideo: boolean;
  source: { width: number; height: number };
  output: { width: number; height: number; fps: number };
  /** Camera path in output time (cx normalised to source width). Null = centre crop. */
  keyframes: Keyframe[] | null;
  /** Multi-speaker layout: where each panel sits in the output and which source region it shows. */
  panels?: RenderPanel[];
  /** Pictures and videos on top of the picture, lowest lane first. Times are output time. */
  overlays?: RenderOverlay[];
  /** Extra sound mixed under the source audio. */
  sounds?: RenderSound[];
  /** ASS file name relative to the working directory. */
  subtitles?: string;
  fontsDir?: string;
  mode: "video" | "audio";
  outFile: string;
}

/** A sound placed on the output timeline, starting `trimMs` into its file. */
export interface RenderSound extends Range {
  file: string;
  trimMs: number;
  volume: number;
}

export interface RenderOverlay extends RenderSound {
  media: "video" | "image";
  hasAudio: boolean;
  full: boolean;
  /** Centre and width as shares of the frame. */
  x: number;
  y: number;
  w: number;
  opacity: number;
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
  const totalMs = p.keep.reduce((sum, k) => sum + k.endMs - k.startMs, 0);
  let input = n;
  const overlays = withVideo ? (p.overlays ?? []).map((o) => ({ ...o, index: input++ })) : [];
  for (const o of overlays) {
    if (o.media === "image") args.push("-loop", "1", "-framerate", String(p.output.fps), "-t", sec(o.endMs - o.startMs), "-i", o.file);
    else args.push("-ss", sec(o.trimMs), "-t", sec(o.endMs - o.startMs), "-i", o.file);
  }
  // An audio-only export still carries the sound of video overlays.
  const audible = (s: RenderSound) => s.volume > 0;
  const sounds = [
    ...overlays.filter((o) => o.hasAudio && audible(o)),
    ...[...(withVideo ? [] : (p.overlays ?? []).filter((o) => o.hasAudio)), ...(p.sounds ?? [])].filter(audible).map((s) => {
      args.push("-ss", sec(s.trimMs), "-t", sec(s.endMs - s.startMs), "-i", s.file);
      return { ...s, index: input++ };
    }),
  ];
  const hasSound = p.hasAudio || sounds.length > 0;
  const filtered = p.keep.some((k) => lookToFfmpeg(k.look));
  p.keep.forEach((k, i) => {
    const d = (k.endMs - k.startMs) / 1000;
    if (withVideo) {
      const look = lookToFfmpeg(k.look);
      // Pieces must reach concat in one pixel format, filtered or not.
      parts.push(`[${i}:v]setpts=PTS-STARTPTS,fps=${p.output.fps}${look && `,${look}`}${filtered ? ",format=yuv420p" : ""}[v${i}]`);
    }
    if (p.hasAudio) {
      parts.push(
        `[${i}:a]asetpts=PTS-STARTPTS,aresample=48000,volume=${(k.volume ?? 1).toFixed(3)},afade=t=in:d=${FADE_S},afade=t=out:st=${Math.max(0, d - FADE_S).toFixed(3)}:d=${FADE_S}[a${i}]`,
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
      parts.push(`${p.panels.map((_, i) => `[p${i}]`).join("")}xstack=inputs=${n}:layout=${layout}:fill=black,format=yuv420p[base]`);
    } else {
      const crop = cropFilter(p.source, p.output, p.keyframes ?? [{ tMs: 0, cx: 0.5 }]);
      parts.push(`[vc]${crop}${crop ? "," : ""}scale=${W}:${H}:flags=lanczos,setsar=1,format=yuv420p[base]`);
    }
    // Captions and titles go over the overlays, so they are burned in last.
    let below = "base";
    overlays.forEach((o, i) => {
      const at = sec(o.startMs);
      const size = o.full ? `scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H}` : `scale=${even(W * o.w)}:-2:flags=lanczos`;
      parts.push(`[${o.index}:v]setpts=PTS-STARTPTS,fps=${p.output.fps},${size},setsar=1,format=yuva420p,colorchannelmixer=aa=${o.opacity.toFixed(3)},setpts=PTS+${at}/TB[o${i}]`);
      const pos = o.full ? "x=0:y=0" : `x=${(W * o.x).toFixed(0)}-w/2:y=${(H * o.y).toFixed(0)}-h/2`;
      parts.push(`[${below}][o${i}]overlay=${pos}:eof_action=pass:enable='between(t,${at},${sec(o.endMs)})'[l${i}]`);
      below = `l${i}`;
    });
    parts.push(`[${below}]format=yuv420p${subs}[vout]`);
  }

  if (sounds.length) {
    const stereo = "aresample=48000,aformat=channel_layouts=stereo";
    // A silent bed as long as the video keeps sounds in place when the source has no audio of its own.
    parts.push(p.hasAudio ? `[ac]${stereo}[bed]` : `anullsrc=r=48000:cl=stereo,atrim=duration=${sec(totalMs)}[bed]`);
    sounds.forEach((s, i) => {
      const d = (s.endMs - s.startMs) / 1000;
      parts.push(`[${s.index}:a]asetpts=PTS-STARTPTS,${stereo},volume=${s.volume.toFixed(3)},afade=t=in:d=${FADE_S},afade=t=out:st=${Math.max(0, d - FADE_S).toFixed(3)}:d=${FADE_S},adelay=${Math.round(s.startMs)}:all=1[x${i}]`);
    });
    parts.push(`[bed]${sounds.map((_, i) => `[x${i}]`).join("")}amix=inputs=${sounds.length + 1}:duration=first:normalize=0,alimiter=limit=0.97:level=0[aout]`);
  }

  const filterGraph = parts.join(";\n");
  const out: string[] = [];
  if (withVideo) out.push("-map", "[vout]");
  if (hasSound) out.push("-map", sounds.length ? "[aout]" : "[ac]");

  if (p.mode === "audio") {
    const wav = p.outFile.endsWith(".wav");
    out.push(...(wav ? ["-c:a", "pcm_s16le"] : ["-c:a", "libmp3lame", "-b:a", "192k"]));
  } else {
    out.push(...videoCodec(path.extname(p.outFile)), "-r", String(p.output.fps));
    if (hasSound) out.push(...audioCodec(path.extname(p.outFile)));
    if (/\.(mp4|mov)$/.test(p.outFile)) out.push("-movflags", "+faststart");
  }
  return { args: [...args, "-/filter_complex", "graph.txt", ...out, p.outFile], filterGraph };
}

/** Codecs each file type plays with everywhere it is commonly opened. */
function videoCodec(ext: string): string[] {
  if (ext === ".webm") return ["-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "32", "-deadline", "realtime", "-cpu-used", "5", "-row-mt", "1"];
  // AVI players expect MPEG-4 Part 2; H.264 in AVI has no proper frame timing.
  if (ext === ".avi") return ["-c:v", "mpeg4", "-vtag", "xvid", "-q:v", "3"];
  return ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20"];
}

function audioCodec(ext: string): string[] {
  if (ext === ".webm") return ["-c:a", "libopus", "-b:a", "128k"];
  if (ext === ".avi") return ["-c:a", "libmp3lame", "-b:a", "192k"];
  return ["-c:a", "aac", "-b:a", "160k"];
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
