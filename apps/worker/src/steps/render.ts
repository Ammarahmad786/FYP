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
import { keepSegments, outputDurationOf, outputSize, outputWords, remapKeyframes, type Resolution } from "@creatorsync/core/render";
import { buildCues, toJSON, toSRT, toTXT, toVTT } from "@creatorsync/core/subtitles";
import { prisma, type ExportFormat } from "@creatorsync/db";
import { ffmpeg } from "../lib/ffmpeg";
import { getSource, loadTranscript, primaryTranscript, saveDerived } from "../lib/media";
import type { StepHandler } from "../lib/step";
import { buildFfmpegPlan, type RenderPanel } from "../render/ffmpeg-plan";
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

export const renderExport: StepHandler = async ({ data, scratch, progress, log }) => {
  if (!data.exportId) throw new UnrecoverableError("render_export needs an exportId");
  const exp = await prisma.export.update({ where: { id: data.exportId }, data: { status: "ACTIVE" }, include: { clip: true } });
  const settings = exp.settings as unknown as ExportSettings;
  const source = await getSource(data.mediaFileId);
  const transcript = await primaryTranscript(source.id);
  if (!transcript || !source.durationMs) throw new UnrecoverableError("Project has not finished processing");
  const { words, speakers } = await loadTranscript(transcript.id);

  // Urdu/Arabic/Hindi transcripts (dubs) need a font that has the script.
  const style = localizeStyle(settings.style ?? CAPTION_PRESETS.HORMOZI, transcript.language);
  const durationMs = source.durationMs;
  const keep = keepSegments(settings.cuts ?? [], durationMs, exp.clip ?? undefined);
  if (!keep.length) throw new UnrecoverableError("Nothing left to render: every part of the selection is cut");
  const words2 = outputWords(words, keep, durationMs);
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

  const input = await storage().toLocalFile(source.storageKey, scratch);
  const hasAudio = !!source.audioCodec;
  const hasVideo = !!source.width && !!source.height;

  // ── Audio-only ───────────────────────────────────────────────────────────────────────────────
  if (exp.format === "MP3" || exp.format === "WAV") {
    if (!hasAudio) throw new UnrecoverableError("Source has no audio");
    const out = path.join(scratch, `out.${exp.format.toLowerCase()}`);
    const plan = buildFfmpegPlan({ input, keep, hasAudio, hasVideo, source: { width: 1, height: 1 }, output: { ...size, fps: 30 }, keyframes: null, mode: "audio", outFile: out });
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
    keyframes = remapKeyframes(camera.keyframes, keep);
  }

  // Split screen / grid: one panel per speaker who talks most in the rendered range, left to right
  // as they sit. With fewer than two located faces it falls back to the speaker-following crop.
  let panels: RenderPanel[] | null = null;
  if ((settings.layout === "SPLIT_SCREEN" || settings.layout === "GRID") && faces) {
    const positions = speakerFaces(faces);
    const range = { startMs: keep[0].startMs, endMs: keep[keep.length - 1].endMs };
    const labels = panelSpeakers(words, speakers, positions, settings.layout === "SPLIT_SCREEN" ? 2 : 4, range);
    if (labels.length >= 2) {
      const rects = panelRects(labels.length);
      panels = labels.map((label, i) => ({ rect: rects[i], crop: panelCrop(src, { width: size.width * rects[i].w, height: size.height * rects[i].h }, positions[label]!) }));
    }
  }

  const out = path.join(scratch, "out.mp4");
  if (env().RENDER_ENGINE === "remotion") {
    log("engine: remotion");
    const videoUrl = await storage().signGet(source.storageKey, { expiresSec: 6 * 3600, internal: true });
    await renderWithRemotion(
      { videoUrl, source: src, keep, words: words2, style: exp.burnCaptions ? style : null, rtl: isRtl(transcript.language), keyframes, panels, watermark: settings.watermark ?? null, ...size, fps },
      out,
      progress,
    );
  } else {
    log("engine: ffmpeg");
    let subtitles: string | undefined;
    if (exp.burnCaptions && words2.length) {
      // libass can't lay out Nastaliq (every glyph renders as a box); Naskh covers the same Urdu letters.
      const family = style.fontFamily === "Noto Nastaliq Urdu" ? "Noto Naskh Arabic" : style.fontFamily;
      const fontName = await prepareFont(family, style.fontWeight, path.join(scratch, "fonts"));
      await fs.writeFile(path.join(scratch, "captions.ass"), toASS(words2, { ...style, fontFamily: fontName }, { ...size, fontName, watermark: settings.watermark }));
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
      subtitles,
      fontsDir: subtitles ? "fonts" : undefined,
      mode: "video",
      outFile: out,
    });
    await fs.writeFile(path.join(scratch, "graph.txt"), plan.filterGraph);
    await ffmpeg(plan.args, { cwd: scratch, durationMs: outMs, onProgress: (p) => progress(p * 0.97) });
  }

  const media = await saveDerived(source, "RENDER", `${baseName}.mp4`, { file: out }, "video/mp4", { durationMs: outMs, width: size.width, height: size.height, fps });
  progress(1);
  return finish(exp.id, exp.clipId, media);
};

async function finish(exportId: string, clipId: string | null, media: { id: string; sizeBytes: bigint | null }) {
  await prisma.export.update({ where: { id: exportId }, data: { status: "COMPLETED", outputMediaId: media.id, completedAt: new Date(), error: null } });
  if (clipId) await prisma.clip.update({ where: { id: clipId }, data: { status: "RENDERED" } });
  return { outputMediaId: media.id, sizeBytes: Number(media.sizeBytes ?? 0) };
}
