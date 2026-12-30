// Dubbing a project into another language, as two steps on the dubbed copy:
//   dub_audio  translate each spoken phrase (NLLB), speak it (Piper or MMS-TTS) in the original
//              speaker's voice (OpenVoice), fit it to the original timing, mix one voice track, and
//              write the translated transcript.
//   lip_sync   regenerate the active speaker's mouth to match the new track (Wav2Lip), then mux.
// The copy's source video doesn't exist until lip_sync uploads it; the rest of the chain is the
// normal ingest (probe, proxy, faces, clips), so the editor treats the dub like any other project.

import fs from "node:fs/promises";
import path from "node:path";
import { UnrecoverableError } from "bullmq";
import { env } from "@creatorsync/backend/config";
import { derivedKey, storage } from "@creatorsync/backend/storage";
import { DUB_SOURCE_LANGUAGES, TRANSLATED_PHRASE, dubLanguage, dubPhrases, fitDubLines, timeWords, type DubMapEntry, type PhraseWord } from "@creatorsync/core/dub";
import { prisma, type Prisma } from "@creatorsync/db";
import { ffmpeg } from "../lib/ffmpeg";
import { getDerived, getSource, primaryTranscript, saveDerived } from "../lib/media";
import { callMl } from "../lib/ml";
import type { StepHandler } from "../lib/step";

const SPEAK_BATCH = 12;
const SAMPLE_RATE = 16000;
// Whisper gets almost every word of these wrong; the AI service transcribes them with another model.
const WHISPER_CANT_FOLLOW = new Set(["pa", "ps"]);

/** Gaps shorter than this between one speaker's dubbed phrases are lip-synced too. */
const LIP_BRIDGE_MS = 1200;

interface MlWords {
  model: string;
  words: { text: string; start_ms: number; end_ms: number }[];
}

/** The speaker of the original word nearest to time t. */
function speakerAt(words: PhraseWord[], t: number): string | null {
  let best: PhraseWord | undefined;
  let dist = Infinity;
  for (const w of words) {
    const d = t < w.startMs ? w.startMs - t : t > w.endMs ? t - w.endMs : 0;
    if (d < dist) [best, dist] = [w, d];
  }
  return best?.speaker ?? null;
}

interface DubLineSource {
  text: string;
  startMs: number;
  endMs: number;
  speaker: string | null;
}

/** The dubbed project, the project it copies, and the copy's (not yet uploaded) source media. */
async function loadDub(projectId: string) {
  const project = await prisma.project.findUniqueOrThrow({ where: { id: projectId }, include: { sourceMedia: true } });
  if (!project.dubOfId || !project.dubLanguage || !project.sourceMedia) throw new UnrecoverableError("Not a dubbed project");
  const original = await prisma.project.findUniqueOrThrow({ where: { id: project.dubOfId }, include: { sourceMedia: true } });
  if (!original.sourceMedia) throw new UnrecoverableError("The original project has no media");
  const transcript = await primaryTranscript(original.sourceMedia.id);
  if (!transcript) throw new UnrecoverableError("The original project has no transcript");
  return { project, original, transcript, target: project.dubLanguage, media: project.sourceMedia, sourceMedia: original.sourceMedia };
}

export const dubAudio: StepHandler = async ({ data, scratch, progress, log }) => {
  const { project, transcript, target, media, sourceMedia } = await loadDub(data.projectId);
  const from = dubLanguage(transcript.language);
  const to = dubLanguage(target);
  if (!from || !DUB_SOURCE_LANGUAGES.includes(from.code)) throw new UnrecoverableError(`Dubbing from "${transcript.language}" is not supported`);
  if (!to?.voice) throw new UnrecoverableError(`Dubbing into "${target}" is not supported (no voice)`);
  if (!sourceMedia.durationMs) throw new UnrecoverableError("The original video has no duration");

  // One line per spoken phrase (cut at the speaker's pauses), so the dub starts and stops with the
  // mouth; fillers ("um", "uh") aren't worth translating.
  const segments = await prisma.transcriptSegment.findMany({
    where: { transcriptId: transcript.id },
    orderBy: { index: "asc" },
    include: { speaker: { select: { label: true } }, words: { select: { text: true, isFiller: true, startMs: true, endMs: true }, orderBy: { index: "asc" } } },
  });
  const sourceWords: PhraseWord[] = segments.flatMap((s) => s.words.map((w) => ({ ...w, speaker: s.speaker?.label ?? null })));
  const originalAudio = await getDerived(sourceMedia.id, "AUDIO_EXTRACT");
  const audioUrl = originalAudio ? await storage().signGet(originalAudio.storageKey, { expiresSec: 6 * 3600, internal: true }) : null;

  // Non-English speech goes through English: Whisper translates the original audio itself, which
  // copes with mixed speech ("Urdu with English words") far better than translating its transcript,
  // and English is the direction NLLB translates best.
  let words = sourceWords;
  let source = from;
  if (from.code !== "en" && !WHISPER_CANT_FOLLOW.has(from.code) && audioUrl && env().DUB_PIVOT === "whisper") {
    try {
      const english = await callMl<MlWords>("/v1/transcribe", { audio_url: audioUrl, language: from.code, task: "translate", diarize: false, keep_fillers: false }, (p) => progress(p * 0.3));
      const pivot = english.words.map((w) => ({ text: w.text, startMs: w.start_ms, endMs: w.end_ms, speaker: speakerAt(sourceWords, (w.start_ms + w.end_ms) / 2) }));
      if (pivot.length) {
        words = pivot;
        source = dubLanguage("en")!;
        log(`speech translated to English by ${english.model} (${pivot.length} words)`);
      }
    } catch (e) {
      log(`English speech translation failed, translating the transcript instead: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  progress(0.3);

  const lines: DubLineSource[] = dubPhrases(words, words === sourceWords ? {} : TRANSLATED_PHRASE);
  if (!lines.length) throw new UnrecoverableError("There is no speech to dub");
  const speakerLabels = [...new Set(lines.map((l) => l.speaker ?? "SPEAKER_00"))].sort();
  log(`${lines.length} lines, ${speakerLabels.length} speaker(s), ${transcript.language} → ${source.code === transcript.language ? "" : `${source.code} → `}${target}`);

  const { texts } = await callMl<{ texts: string[] }>("/v1/translate", { texts: lines.map((l) => l.text), source: source.nllb, target: to.nllb }, (p) => progress(0.3 + p * 0.1));
  progress(0.4);

  // Each person's own speech in the original, so the ML service can give the dub their voice.
  const reference = audioUrl
    ? { audio_url: audioUrl, speakers: speakerLabels.map((label) => lines.filter((l) => (l.speaker ?? "SPEAKER_00") === label).map((l) => [l.startMs, l.endMs])) }
    : null;
  if (!reference) log("no original audio extract; using stock voices");

  // Speech per line, synthesised in batches (responses carry base64 WAV).
  const wavFiles: string[] = [];
  const speechMs: number[] = [];
  for (let i = 0; i < texts.length; i += SPEAK_BATCH) {
    const batch = texts.slice(i, i + SPEAK_BATCH).map((text, j) => ({ text, voice: speakerLabels.indexOf(lines[i + j].speaker ?? "SPEAKER_00") }));
    const { items } = await callMl<{ items: { audio: string; duration_ms: number }[] }>("/v1/speak", { voice: to.voice, items: batch, reference });
    for (const [j, item] of items.entries()) {
      const file = path.join(scratch, `line-${i + j}.wav`);
      await fs.writeFile(file, Buffer.from(item.audio, "base64"));
      wavFiles.push(file);
      speechMs.push(item.duration_ms);
    }
    progress(0.4 + 0.45 * Math.min(1, (i + SPEAK_BATCH) / texts.length));
  }
  // NLLB holds ~2.5 GB; free it before lip sync needs the memory.
  await fetch(`${env().ML_SERVICE_URL}/v1/dub/unload`, { method: "POST" }).catch(() => {});

  // Fit each line to its slot, speeding up long ones, and lay them on one track.
  const placements = fitDubLines(lines.map((l, i) => ({ startMs: l.startMs, endMs: l.endMs, speechMs: speechMs[i] })), { totalMs: sourceMedia.durationMs });
  const totalMs = Math.max(sourceMedia.durationMs, ...placements.map((p) => p.endMs));
  const track = new Float32Array(Math.ceil((totalMs / 1000) * SAMPLE_RATE));
  for (const [i, placement] of placements.entries()) {
    if (!speechMs[i]) continue;
    // Always through ffmpeg: voices come at their own rate (Piper 22.05 kHz, MMS 16 kHz) and the
    // track is SAMPLE_RATE; long lines are also sped up here.
    const file = path.join(scratch, `line-${i}-track.wav`);
    await ffmpeg(["-i", wavFiles[i], ...(placement.tempo !== 1 ? ["-filter:a", `atempo=${placement.tempo}`] : []), "-ar", String(SAMPLE_RATE), "-ac", "1", "-c:a", "pcm_s16le", file]);
    const samples = readPcm16(await fs.readFile(file));
    track.set(samples.subarray(0, Math.max(0, track.length - msToSample(placement.startMs))), msToSample(placement.startMs));
  }
  const dubWav = path.join(scratch, "dub.wav");
  await fs.writeFile(dubWav, writePcm16(track));
  await saveDerived(media, "TTS_AUDIO", "dub.wav", { file: dubWav }, "audio/wav", { durationMs: totalMs, sampleRate: SAMPLE_RATE, audioChannels: 1, audioCodec: "pcm_s16le" });
  progress(0.9);

  // The translated transcript lives on the dub's own media, so the editor, captions and exports use it.
  const original = await prisma.speaker.findMany({ where: { transcriptId: transcript.id } });
  const dubMap: DubMapEntry[] = placements.map((p, i) => ({ src: [lines[i].startMs, lines[i].endMs], dub: [p.startMs, p.endMs] }));
  await prisma.$transaction(
    async (tx) => {
      await tx.transcript.deleteMany({ where: { mediaFileId: media.id } });
      const t = await tx.transcript.create({
        data: {
          mediaFileId: media.id,
          language: target,
          provider: "MANUAL",
          model: "nllb-200 + piper/mms-tts + openvoice",
          status: "COMPLETED",
          fullText: texts.join(" "),
          wordCount: 0,
        },
      });
      const speakers = await tx.speaker.createManyAndReturn({
        data: original.map((s) => ({ transcriptId: t.id, label: s.label, displayName: s.displayName, color: s.color, faceX: s.faceX, faceY: s.faceY, faceW: s.faceW, faceTrackId: s.faceTrackId })),
      });
      const speakerId = new Map(speakers.map((s) => [s.label, s.id]));
      let index = 0;
      for (const [i, p] of placements.entries()) {
        const tokens = timeWords(texts[i], { startMs: p.startMs, endMs: p.endMs }, target);
        if (!tokens.length) continue;
        const segment = await tx.transcriptSegment.create({
          data: { transcriptId: t.id, speakerId: speakerId.get(lines[i].speaker ?? ""), index: i, startMs: p.startMs, endMs: p.endMs, text: texts[i] },
        });
        await tx.transcriptWord.createMany({
          data: tokens.map((w) => ({ transcriptId: t.id, segmentId: segment.id, index: index++, startMs: w.startMs, endMs: w.endMs, text: w.text, confidence: 1, isFiller: false })),
        });
      }
      await tx.transcript.update({ where: { id: t.id }, data: { wordCount: index } });
      await tx.project.update({
        where: { id: project.id },
        data: { editorSettings: { ...((project.editorSettings as Prisma.JsonObject) ?? {}), dubMap: dubMap as unknown as Prisma.InputJsonValue } },
      });
    },
    { timeout: 120_000 },
  );

  progress(1);
  const sped = placements.filter((p) => p.tempo > 1).length;
  return { lines: lines.length, speakers: speakerLabels.length, language: target, spedUpLines: sped, durationMs: totalMs };
};

export const lipSync: StepHandler = async ({ data, scratch, progress, log }) => {
  const { project, media, sourceMedia } = await loadDub(data.projectId);
  const dubAudioFile = await getDerived(media.id, "TTS_AUDIO");
  if (!dubAudioFile) throw new Error("Dubbed audio missing; dub_audio must run first");
  const store = storage();
  const duration = sourceMedia.durationMs ?? 0;

  // Who talks when, and where their face is: one target per dubbed line of a speaker with a face.
  const transcript = await primaryTranscript(media.id);
  const segments = transcript
    ? await prisma.transcriptSegment.findMany({ where: { transcriptId: transcript.id }, orderBy: { startMs: "asc" }, include: { speaker: true } })
    : [];
  // Each target spans both where the dub speaks and where the original did: where the speaker's
  // own lips moved but the dub is silent, the model closes them instead of leaving them talking.
  const dubMap = ((project.editorSettings as { dubMap?: DubMapEntry[] } | null)?.dubMap ?? []) as DubMapEntry[];
  const targets: { start_ms: number; end_ms: number; cx: number; cy: number; label: string }[] = [];
  for (const s of segments) {
    if (s.speaker?.faceX == null) continue;
    const src = dubMap[s.index]?.src;
    const start = Math.min(s.startMs, src?.[0] ?? s.startMs);
    const end = Math.max(s.endMs, src?.[1] ?? s.endMs);
    const last = targets[targets.length - 1];
    // Short gaps between one speaker's phrases stay synced, so the face doesn't flicker between
    // the generated and the original mouth.
    if (last && last.label === s.speaker.label && start - last.end_ms < LIP_BRIDGE_MS) last.end_ms = Math.max(last.end_ms, end);
    else targets.push({ start_ms: start, end_ms: end, cx: s.speaker.faceX, cy: s.speaker.faceY ?? 0.4, label: s.speaker.label });
  }

  const health = await fetch(`${env().ML_SERVICE_URL}/healthz`)
    .then((r) => r.json() as Promise<{ lipsync?: boolean }>)
    .catch(() => ({ lipsync: false }));
  const video = path.join(scratch, "video.mp4");
  let lipSynced = false;

  if (!health.lipsync) {
    log("lip sync skipped: no model. Start MuseTalk (npm run lips) or add .data/models/wav2lip_gan.pth");
  } else if (!targets.length) {
    log("lip sync skipped: no speaker's face was located");
  } else {
    const tmpKey = derivedKey(media.storageKey, "lips.mp4");
    const r = await callMl<{ frames: number; synced_frames: number; engine: string }>(
      "/v1/lipsync",
      {
        video_url: await store.signGet(sourceMedia.storageKey, { expiresSec: 6 * 3600, internal: true }),
        audio_url: await store.signGet(dubAudioFile.storageKey, { expiresSec: 6 * 3600, internal: true }),
        output_url: await store.signPut(tmpKey, "video/mp4", { expiresSec: 6 * 3600 }),
        targets: targets.map(({ label: _label, ...t }) => t),
      },
      (p) => progress(p * 0.85),
    );
    log(`lip-synced ${r.synced_frames}/${r.frames} frames over ${targets.length} line(s) with ${r.engine}`);
    await fs.copyFile(await store.toLocalFile(tmpKey, scratch), video);
    await store.delete(tmpKey);
    lipSynced = true;
  }

  // Picture (lip-synced, or the original) + the dubbed voice track.
  const picture = lipSynced ? video : await store.toLocalFile(sourceMedia.storageKey, scratch);
  const audio = await store.toLocalFile(dubAudioFile.storageKey, scratch);
  const out = path.join(scratch, "dubbed.mp4");
  await ffmpeg(
    ["-i", picture, "-i", audio, "-map", "0:v:0", "-map", "1:a:0", "-c:v", lipSynced ? "copy" : "libx264", ...(lipSynced ? [] : ["-preset", "veryfast", "-crf", "18"]), "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-t", (duration / 1000).toFixed(3), "-movflags", "+faststart", out],
    { durationMs: duration, onProgress: (p) => progress(0.85 + p * 0.13) },
  );
  await store.putFile(media.storageKey, out, "video/mp4");
  const { size } = await fs.stat(out);
  await prisma.mediaFile.update({ where: { id: media.id }, data: { status: "UPLOADED", sizeBytes: BigInt(size), mimeType: "video/mp4" } });
  progress(1);
  return { lipSynced, targets: targets.length };
};

const msToSample = (ms: number) => Math.round((ms / 1000) * SAMPLE_RATE);

/** Samples of a 16-bit PCM WAV (the ML service's and ffmpeg's output), as floats. */
function readPcm16(buf: Buffer): Float32Array {
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    if (id === "data") {
      const end = Math.min(buf.length, offset + 8 + size);
      const out = new Float32Array((end - offset - 8) >> 1);
      for (let i = 0; i < out.length; i++) out[i] = buf.readInt16LE(offset + 8 + i * 2) / 32768;
      return out;
    }
    offset += 8 + size + (size & 1);
  }
  return new Float32Array(0);
}

function writePcm16(samples: Float32Array): Buffer {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write("WAVEfmt ", 8, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
  return buf;
}
