import fs from "node:fs/promises";
import path from "node:path";
import { UnrecoverableError } from "bullmq";
import { env } from "@creatorsync/backend/config";
import type { ExportSettings } from "@creatorsync/backend/exports";
import { storage } from "@creatorsync/backend/storage";
import { toASS } from "@creatorsync/core/ass";
import { CAPTION_PRESETS } from "@creatorsync/core/captions/presets";
import { isRtl, localizeStyle } from "@creatorsync/core/dub";
import { panelCrop, panelRects, panelSpeakers } from "@creatorsync/core/layout";
import { computeCropPath, cropSize, type Keyframe } from "@creatorsync/core/reframe";
import { clipSegments, outputDurationOf, outputSize, outputWords, remapKeyframes, type Resolution } from "@creatorsync/core/render";
import { buildCues, toJSON, toSRT, toTXT, toVTT } from "@creatorsync/core/subtitles";
import { applyWordEdits, isTrackOff, segmentsWithin, sliceItems, timelineParts, VIDEO_TRACK, type TextItem, type TimelineItem } from "@creatorsync/core/timeline";
import { isNeutral, type Look } from "@creatorsync/core/look";
import type { Range } from "@creatorsync/core/types";
import { prisma, type ExportFormat } from "@creatorsync/db";
import { ffmpeg, ffprobe } from "../lib/ffmpeg";
import { getSource, loadTranscript, primaryTranscript, saveDerived } from "../lib/media";
import type { StepHandler } from "../lib/step";
import { buildFfmpegPlan, type RenderOverlay, type RenderPanel, type RenderSound } from "../render/ffmpeg-plan";
import { prepareFont } from "../render/fonts";
import { renderWithRemotion } from "../render/remotion-engine";
import { loadFaceAnalysis, speakerFaces } from "./finalize";

const TEXT_FORMATS: Partial<Record<ExportFormat, { ext: string; mime: string }>> = {
  SRT: { ext: "srt", mime: "application/x-subrip" },
  VTT: { ext: "vtt", mime: "text/vtt" },
  ASS: { ext: "ass", mime: "text/x-ssa" },
  TXT: { ext: "txt", mime: "text/plain" },
  JSON: { ext: "json", mime: "application/json" },
};

const VIDEO_CONTAINERS: Partial<Record<ExportFormat, { ext: string; mime: string }>> = {
  MP4: { ext: "mp4", mime: "video/mp4" },
  MOV: { ext: "mov", mime: "video/quicktime" },
  MKV: { ext: "mkv", mime: "video/x-matroska" },
  WEBM: { ext: "webm", mime: "video/webm" },
  AVI: { ext: "avi", mime: "video/x-msvideo" },
};

export const renderExport: StepHandler = async ({ data, scratch, progress, log }) => {
  if (!data.exportId) throw new UnrecoverableError("render_export needs an exportId");
  const exp = await prisma.export.update({ where: { id: data.exportId }, data: { status: "ACTIVE" }, include: { clip: true } });
  const settings = exp.settings as unknown as ExportSettings;
  const source = await getSource(data.mediaFileId);
  const transcript = await primaryTranscript(source.id);
  if (!transcript || !source.durationMs) throw new UnrecoverableError("Project has not finished processing");
  const { words: heard, speakers } = await loadTranscript(transcript.id);
  const words = applyWordEdits(heard, settings.wordEdits ?? {});

  // Urdu/Arabic/Hindi transcripts (dubs) need a font that has the script.
  const style = localizeStyle(settings.style ?? CAPTION_PRESETS.HORMOZI, transcript.language);
  const durationMs = source.durationMs;
  const offTracks = settings.offTracks ?? [];
  // From the editor: the timeline's own pieces, in its order. From the Clipper: the video minus cuts.
  const segments = settings.segments?.map((s) => ({ ...s, startMs: Math.min(s.startMs, durationMs), endMs: Math.min(s.endMs, durationMs) }));
  const keep: (Range & { volume?: number; frameX?: number | null; look?: Look | null })[] = segments
    ? (exp.clip ? segmentsWithin(segments, exp.clip) : segments.filter((s) => s.endMs - s.startMs >= 40)).map((s) => (offTracks.includes(VIDEO_TRACK) ? { ...s, volume: 0 } : s))
    : clipSegments(settings.cuts ?? [], durationMs, exp.clip ?? undefined, exp.clip ? settings.intro : null);
  const items = segments ? sliceItems((settings.items ?? []).filter((i) => !isTrackOff(offTracks, i)), timelineParts(segments, exp.clip)) : [];
  if (!keep.length) throw new UnrecoverableError("Nothing left to render: every part of the selection is cut");
  const words2 = outputWords(words, keep);
  const outMs = outputDurationOf(keep);
  const size = outputSize(settings.aspectRatio, (exp.height ?? 1080) as Resolution);
  const baseName = `renders/${exp.id}`;
  log(`${exp.format} ${size.width}x${size.height}, ${keep.length} segment(s), ${(outMs / 1000).toFixed(1)}s, ${words2.length} words`);

  // ── Subtitle / transcript files ──────────────────────────────────────────────────────────────
  const text = TEXT_FORMATS[exp.format];
  if (text) {
    const content =
      exp.format === "SRT" ? toSRT(buildCues(words2, []))
      : exp.format === "VTT" ? toVTT(buildCues(words2, []))
      : exp.format === "TXT" ? toTXT(words2, [], speakers)
      : exp.format === "JSON" ? toJSON(words2, [], outMs)
      : toASS(words2, style, { ...size, fontName: style.fontFamily, watermark: settings.watermark });
    return finish(exp.id, exp.clipId, await saveDerived(source, "SUBTITLE", `${baseName}.${text.ext}`, { data: content }, text.mime));
  }

  // A project with another background or sound plays its treated copy (same length and frame size).
  const picture = settings.treatedMediaId ? await getSource(settings.treatedMediaId) : source;
  const input = await storage().toLocalFile(picture.storageKey, scratch);
  const hasAudio = !!source.audioCodec;
  const hasVideo = !!source.width && !!source.height;
  const { overlays, sounds } = await loadAssets(items, source.projectId!, scratch);

  // ── Audio-only ───────────────────────────────────────────────────────────────────────────────
  if (exp.format === "MP3" || exp.format === "WAV") {
    if (!hasAudio && !sounds.length && !overlays.some((o) => o.hasAudio)) throw new UnrecoverableError("There is no sound to export");
    const out = path.join(scratch, `out.${exp.format.toLowerCase()}`);
    const plan = buildFfmpegPlan({ input, keep, hasAudio, hasVideo, source: { width: 1, height: 1 }, output: { ...size, fps: 30 }, keyframes: null, overlays, sounds, mode: "audio", outFile: out });
    await fs.writeFile(path.join(scratch, "graph.txt"), plan.filterGraph);
    await ffmpeg(plan.args, { cwd: scratch, durationMs: outMs, onProgress: progress });
    const mime = exp.format === "MP3" ? "audio/mpeg" : "audio/wav";
    return finish(exp.id, exp.clipId, await saveDerived(source, "RENDER", `${baseName}.${exp.format.toLowerCase()}`, { file: out }, mime, { durationMs: outMs }));
  }

  // ── Video ────────────────────────────────────────────────────────────────────────────────────
  if (!hasVideo) throw new UnrecoverableError("Source has no video track");
  const src = { width: source.width!, height: source.height! };
  const fps = exp.fps ?? 30;
  const faces = await loadFaceAnalysis(source, words, scratch);

  // Camera path over the whole source, then re-timed through the edit.
  let keyframes: Keyframe[] = [{ tMs: 0, cx: 0.5 }];
  if (faces && cropSize(src, size).width < 1) {
    const camera = computeCropPath({ durationMs, source: src, target: size, words, tracks: faces.tracks, speakerTrack: faces.speakerTrack });
    keyframes = camera.keyframes;
  }
  keyframes = remapKeyframes(keyframes, keep);

  // Split screen / grid: one panel per speaker who talks most in the rendered range, left to right
  // as they sit. With fewer than two located faces it falls back to the speaker-following crop.
  let panels: RenderPanel[] | null = null;
  if ((settings.layout === "SPLIT_SCREEN" || settings.layout === "GRID") && faces) {
    const positions = speakerFaces(faces);
    const range = exp.clip ?? { startMs: Math.min(...keep.map((k) => k.startMs)), endMs: Math.max(...keep.map((k) => k.endMs)) };
    const labels = panelSpeakers(words, speakers, positions, settings.layout === "SPLIT_SCREEN" ? 2 : 4, range);
    if (labels.length >= 2) {
      const rects = panelRects(labels.length);
      panels = labels.map((label, i) => ({ rect: rects[i], crop: panelCrop(src, { width: size.width * rects[i].w, height: size.height * rects[i].h }, positions[label]!) }));
    }
  }

  const container = VIDEO_CONTAINERS[exp.format];
  if (!container) throw new UnrecoverableError(`Cannot export ${exp.format}`);
  const out = path.join(scratch, `out.${container.ext}`);
  // Titles, overlays, extra sound, per-clip volume, colour filters and other file types only exist in the FFmpeg engine.
  const plain = exp.format === "MP4" && !items.length && keep.every((k) => (k.volume ?? 1) === 1 && isNeutral(k.look));
  if (env().RENDER_ENGINE === "remotion" && plain) {
    log("engine: remotion");
    const videoUrl = await storage().signGet(picture.storageKey, { expiresSec: 6 * 3600, internal: true });
    await renderWithRemotion(
      { videoUrl, source: src, keep, words: words2, style: exp.burnCaptions ? style : null, rtl: isRtl(transcript.language), keyframes, panels, watermark: settings.watermark ?? null, ...size, fps },
      out,
      progress,
    );
  } else {
    log("engine: ffmpeg");
    let subtitles: string | undefined;
    const captions = exp.burnCaptions ? words2 : [];
    const titles = items.filter((i): i is TextItem => i.kind === "TEXT" && !!i.text.trim()).sort((a, b) => a.track - b.track);
    // The watermark is drawn here too, so it must not depend on captions being on.
    if (captions.length || titles.length || settings.watermark) {
      const fonts = path.join(scratch, "fonts");
      const fontName = await prepareFont(style.fontFamily, style.fontWeight, fonts);
      const texts = [];
      for (const t of titles) texts.push({ ...t, fontName: await prepareFont(t.fontFamily, 700, fonts) });
      await fs.writeFile(path.join(scratch, "captions.ass"), toASS(captions, { ...style, fontFamily: fontName }, { ...size, fontName, watermark: settings.watermark, texts }));
      subtitles = "captions.ass";
    }
    const plan = buildFfmpegPlan({
      input,
      keep,
      hasAudio,
      hasVideo,
      source: src,
      output: { ...size, fps },
      keyframes,
      panels: panels ?? undefined,
      overlays,
      sounds,
      subtitles,
      fontsDir: subtitles ? "fonts" : undefined,
      mode: "video",
      outFile: out,
    });
    await fs.writeFile(path.join(scratch, "graph.txt"), plan.filterGraph);
    await ffmpeg(plan.args, { cwd: scratch, durationMs: outMs, onProgress: (p) => progress(p * 0.97) });
  }

  const media = await saveDerived(source, "RENDER", `${baseName}.${container.ext}`, { file: out }, container.mime, { durationMs: outMs, width: size.width, height: size.height, fps });
  progress(1);
  return finish(exp.id, exp.clipId, media);
};

/** Downloads the pictures, videos and sounds on the timeline, each file once. */
async function loadAssets(items: TimelineItem[], projectId: string, scratch: string): Promise<{ overlays: RenderOverlay[]; sounds: RenderSound[] }> {
  const used = items.filter((i) => i.kind !== "TEXT");
  const files = new Map<string, { file: string; hasAudio: boolean }>();
  for (const id of new Set(used.map((i) => i.assetId))) {
    const media = await prisma.mediaFile.findFirst({ where: { id, projectId, deletedAt: null, status: "READY" } });
    if (!media) throw new UnrecoverableError("A picture, video or sound on the timeline has been deleted");
    const dir = path.join(scratch, id); // Files from different uploads can share a name.
    await fs.mkdir(dir, { recursive: true });
    const file = await storage().toLocalFile(media.storageKey, dir);
    files.set(id, { file, hasAudio: media.kind !== "IMAGE" && !!(await ffprobe(file)).audio });
  }
  return {
    overlays: used.filter((i) => i.kind === "OVERLAY").sort((a, b) => a.track - b.track).map((i) => ({ ...i, ...files.get(i.assetId)! })),
    sounds: used.filter((i) => i.kind === "AUDIO" && files.get(i.assetId)!.hasAudio).map((i) => ({ startMs: i.startMs, endMs: i.endMs, trimMs: i.trimMs, volume: i.volume, file: files.get(i.assetId)!.file })),
  };
}

async function finish(exportId: string, clipId: string | null, media: { id: string; sizeBytes: bigint | null }) {
  await prisma.export.update({ where: { id: exportId }, data: { status: "COMPLETED", outputMediaId: media.id, completedAt: new Date(), error: null } });
  if (clipId) await prisma.clip.update({ where: { id: clipId }, data: { status: "RENDERED" } });
  return { outputMediaId: media.id, sizeBytes: Number(media.sizeBytes ?? 0) };
}
