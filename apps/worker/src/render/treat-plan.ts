// FFmpeg command that puts a new background behind the people in a video (using a matte made by the
// ML service) and/or swaps its sound for the separated speech or music.

import type { TreatmentBackground } from "@creatorsync/core/treatment";

export interface TreatPlanInput {
  source: string;
  width: number;
  height: number;
  durationMs: number;
  background: TreatmentBackground;
  matte?: string;
  image?: string;
  /** Replaces the source's sound. */
  sound?: string;
  hasAudio: boolean;
  outFile: string;
}

export function buildTreatArgs(p: TreatPlanInput): string[] {
  const inputs = ["-i", p.source];
  const add = (...args: string[]) => {
    inputs.push(...args);
    return inputs.filter((a) => a === "-i").length - 1;
  };
  const maps: string[] = [];
  const graph: string[] = [];

  if (p.background.kind === "none") maps.push("-map", "0:v:0", "-c:v", "copy");
  else {
    if (!p.matte) throw new Error("A new background needs a matte");
    const W = p.width - (p.width % 2);
    const H = p.height - (p.height % 2);
    const m = add("-i", p.matte);
    // The matte comes from the smaller preview copy. Lifting the darks removes faint ghosts of the old background.
    graph.push(`[${m}:v]scale=${W}:${H}:flags=bicubic,format=gray,lutyuv=y='clip((val-20)*1.12,0,255)'[m]`);
    const blur = p.background.kind === "blur";
    graph.push(`[0:v]scale=${W}:${H},setsar=1${blur ? ",split[v][b]" : "[v]"}`);
    graph.push("[v][m]alphamerge[person]");
    if (blur) graph.push(`[b]gblur=sigma=${Math.round(Math.max(W, H) / 48)}:steps=2[bg]`);
    else if (p.background.kind === "color") graph.push(`color=c=0x${p.background.color.slice(1)}:s=${W}x${H}:r=30:d=${(p.durationMs / 1000 + 1).toFixed(3)}[bg]`);
    else {
      if (!p.image) throw new Error("The background picture is missing");
      const i = add("-loop", "1", "-framerate", "30", "-t", (p.durationMs / 1000 + 1).toFixed(3), "-i", p.image);
      graph.push(`[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},setsar=1[bg]`);
    }
    // The person's own timing leads, so frame times (and lip sync) match the original exactly.
    graph.push(`[bg][person]overlay=format=auto:shortest=1,format=yuv420p[out]`);
    maps.push("-map", "[out]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "17");
  }

  if (p.sound) maps.push("-map", `${add("-i", p.sound)}:a:0`);
  else if (p.hasAudio) maps.push("-map", "0:a:0");
  if (p.sound || p.hasAudio) maps.push("-c:a", "aac", "-b:a", "192k");
  return [...inputs, ...(graph.length ? ["-filter_complex", graph.join(";")] : []), ...maps, "-t", (p.durationMs / 1000).toFixed(3), "-movflags", "+faststart", p.outFile];
}
