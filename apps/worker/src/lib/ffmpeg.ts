import { spawn } from "node:child_process";

export interface ProbeResult {
  durationMs: number;
  sizeBytes: number;
  formatName: string;
  video: { width: number; height: number; fps: number; codec: string; rotation: number } | null;
  audio: { codec: string; sampleRate: number; channels: number } | null;
}

interface FfprobeJson {
  format: { duration?: string; size?: string; format_name?: string };
  streams: {
    codec_type: string;
    codec_name?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    sample_rate?: string;
    channels?: number;
    tags?: { rotate?: string };
    side_data_list?: { rotation?: number }[];
  }[];
}

export async function ffprobe(file: string): Promise<ProbeResult> {
  const { stdout } = await run("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", file]);
  const json = JSON.parse(stdout) as FfprobeJson;
  const v = json.streams.find((s) => s.codec_type === "video" && s.width);
  const a = json.streams.find((s) => s.codec_type === "audio");
  const rotation = Math.abs(Number(v?.tags?.rotate ?? v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0)) % 180;
  return {
    durationMs: Math.round(Number(json.format.duration ?? 0) * 1000),
    sizeBytes: Number(json.format.size ?? 0),
    formatName: json.format.format_name ?? "",
    video: v
      ? {
          // Phone footage is often stored landscape with a rotation flag; report what viewers see.
          width: rotation === 90 ? v.height! : v.width!,
          height: rotation === 90 ? v.width! : v.height!,
          fps: parseRate(v.avg_frame_rate) || parseRate(v.r_frame_rate) || 30,
          codec: v.codec_name ?? "",
          rotation,
        }
      : null,
    audio: a ? { codec: a.codec_name ?? "", sampleRate: Number(a.sample_rate ?? 0), channels: a.channels ?? 0 } : null,
  };
}

function parseRate(r?: string): number {
  if (!r) return 0;
  const [n, d] = r.split("/").map(Number);
  return d ? Math.round((n / d) * 1000) / 1000 : n;
}

export interface FfmpegOptions {
  cwd?: string;
  /** Expected output duration, used to turn ffmpeg's out_time into 0–1 progress. */
  durationMs?: number;
  onProgress?: (p: number) => void;
  signal?: AbortSignal;
}

/** Runs ffmpeg with machine-readable progress on stdout. Rejects with the stderr tail on failure. */
export function ffmpeg(args: string[], opts: FfmpegOptions = {}): Promise<void> {
  const full = ["-hide_banner", "-nostdin", "-y", "-progress", "pipe:1", "-nostats", "-loglevel", "error", ...args];
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", full, { cwd: opts.cwd, signal: opts.signal });
    let stderr = "";
    let buf = "";
    child.stdout.on("data", (chunk: Buffer) => {
      buf += chunk.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const m = line.match(/^out_time_us=(\d+)/);
        if (m && opts.durationMs && opts.onProgress) opts.onProgress(Math.min(1, Number(m[1]) / 1000 / opts.durationMs));
      }
    });
    child.stderr.on("data", (c: Buffer) => {
      stderr = (stderr + c.toString()).slice(-4000);
    });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim()}`))));
  });
}

function run(cmd: string, args: string[]): Promise<{ stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c: Buffer) => (stdout += c.toString()));
    child.stderr.on("data", (c: Buffer) => (stderr += c.toString()));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve({ stdout }) : reject(new Error(`${cmd} exited with ${code}: ${stderr.trim()}`))));
  });
}

/** Streams raw mono s16le PCM and reduces it to `perSecond` peak values in 0–100. */
export function waveformPeaks(file: string, perSecond = 50): Promise<number[]> {
  const rate = 8000;
  const window = rate / perSecond;
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", ["-hide_banner", "-nostdin", "-loglevel", "error", "-i", file, "-ac", "1", "-ar", String(rate), "-f", "s16le", "-"]);
    const peaks: number[] = [];
    let max = 0;
    let n = 0;
    let carry: Buffer | null = null;
    child.stdout.on("data", (chunk: Buffer) => {
      const data: Buffer = carry ? Buffer.concat([carry, chunk]) : chunk;
      const usable = data.length - (data.length % 2);
      for (let i = 0; i < usable; i += 2) {
        max = Math.max(max, Math.abs(data.readInt16LE(i)));
        if (++n === window) {
          peaks.push(max);
          max = 0;
          n = 0;
        }
      }
      carry = usable < data.length ? data.subarray(usable) : null;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg waveform exited with ${code}`));
      if (n) peaks.push(max);
      // Normalise to the loudest 99.5th-percentile peak so one clap doesn't flatten everything.
      const sorted = [...peaks].sort((a, b) => a - b);
      const ref = sorted[Math.floor(sorted.length * 0.995)] || 1;
      resolve(peaks.map((p) => Math.min(100, Math.round((p / ref) * 100))));
    });
  });
}
