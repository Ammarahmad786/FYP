import path from "node:path";
import { UnrecoverableError } from "bullmq";
import { chargeForMedia, InsufficientCreditsError } from "@creatorsync/backend/credits";
import { storage } from "@creatorsync/backend/storage";
import { billableSeconds } from "@creatorsync/core/plans";
import { prisma } from "@creatorsync/db";
import { ffmpeg, ffprobe, waveformPeaks, type ProbeResult } from "../lib/ffmpeg";
import { getSource, probeFields, saveDerived } from "../lib/media";
import type { StepHandler } from "../lib/step";

/** Max source duration accepted at all; plan limits are enforced by the API before enqueueing. */
const MAX_DURATION_MS = 4 * 60 * 60 * 1000;

async function probeSource(mediaFileId: string, scratch: string) {
  const source = await getSource(mediaFileId);
  const file = await storage().toLocalFile(source.storageKey, scratch);
  let probe;
  try {
    probe = await ffprobe(file);
  } catch (e) {
    throw new UnrecoverableError(`Unreadable media file: ${(e as Error).message}`);
  }
  if (!probe.durationMs) throw new UnrecoverableError("Media file has no duration");
  if (probe.durationMs > MAX_DURATION_MS) throw new UnrecoverableError("Media is longer than 4 hours");
  const updated = await prisma.mediaFile.update({
    where: { id: source.id },
    data: { ...probeFields(probe), sizeBytes: BigInt(probe.sizeBytes || 0), status: "READY", metadata: { format: probe.formatName, rotation: probe.video?.rotation ?? 0 } },
  });
  return { source: updated, file, probe };
}

/** Probe, 16 kHz mono FLAC for ASR, and waveform peaks for the timeline. */
export const prepareAudio: StepHandler = async ({ job, data, scratch, progress, log }) => {
  const { source, file, probe } = await probeSource(data.mediaFileId, scratch);
  if (!probe.audio) throw new UnrecoverableError("This file has no audio track to transcribe");
  log(`probed ${probe.durationMs} ms, video=${probe.video?.width}x${probe.video?.height}, audio=${probe.audio.codec}`);

  // The probed duration is authoritative: settle the upload's hold against it (once per file).
  const seconds = billableSeconds(probe.durationMs);
  try {
    const { charged } = await chargeForMedia(prisma, { workspaceId: data.workspaceId, mediaId: source.id, seconds, jobId: job.id });
    if (charged) {
      log(`charged ${charged} s of credit`);
      await prisma.processingJob.update({ where: { id: job.id! }, data: { creditChargedSeconds: charged } });
    }
  } catch (e) {
    if (e instanceof InsufficientCreditsError) throw new UnrecoverableError(e.message);
    throw e;
  }

  const flac = path.join(scratch, "audio.flac");
  await ffmpeg(["-i", file, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "flac", flac], {
    durationMs: probe.durationMs,
    onProgress: (p) => progress(p * 0.8),
  });
  await saveDerived(source, "AUDIO_EXTRACT", "audio.flac", { file: flac }, "audio/flac", {
    durationMs: probe.durationMs,
    sampleRate: 16000,
    audioChannels: 1,
    audioCodec: "flac",
  });

  const peaks = await waveformPeaks(flac, 50);
  await saveDerived(source, "WAVEFORM", "waveform.json", { data: JSON.stringify({ version: 1, perSecond: 50, peaks }) }, "application/json");
  progress(1);
  return { durationMs: probe.durationMs, hasVideo: !!probe.video };
};

/** 720p H.264 proxy with a keyframe every second (fast scrubbing) and a poster thumbnail. */
export const transcodeProxy: StepHandler = async ({ data, scratch, progress }) => {
  const { source, file, probe } = await probeSource(data.mediaFileId, scratch);
  if (!probe.video) return { skipped: "audio-only source" };

  const proxy = path.join(scratch, "proxy.mp4");
  await makeProxy(file, probe, proxy, (p) => progress(p * 0.95));
  const proxyProbe = await ffprobe(proxy);
  await saveDerived(source, "PROXY", "proxy.mp4", { file: proxy }, "video/mp4", probeFields(proxyProbe));

  const thumb = path.join(scratch, "thumb.jpg");
  await ffmpeg(["-ss", String(Math.min(probe.durationMs * 0.1, 10_000) / 1000), "-i", file, "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "4", thumb]);
  await saveDerived(source, "THUMBNAIL", "thumb.jpg", { file: thumb }, "image/jpeg");
  progress(1);
  return { width: proxyProbe.video?.width, height: proxyProbe.video?.height };
};

/** The small copy browsers play: at most 720 px on the short side, a keyframe every second. */
export async function makeProxy(file: string, probe: ProbeResult, proxy: string, onProgress: (p: number) => void) {
  const video = probe.video!;
  const fps = Math.min(60, Math.round(video.fps) || 30);
  // Scale the short edge to at most 720 px, keeping orientation.
  const scale = video.width >= video.height ? "scale=-2:'min(720,ih)'" : "scale='min(720,iw)':-2";
  await ffmpeg(
    [
      "-i", file,
      "-vf", `${scale},format=yuv420p`,
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "26",
      "-g", String(fps), "-keyint_min", String(fps), "-sc_threshold", "0",
      "-c:a", "aac", "-b:a", "128k", "-ac", "2",
      "-movflags", "+faststart",
      proxy,
    ],
    { durationMs: probe.durationMs, onProgress },
  );
}
