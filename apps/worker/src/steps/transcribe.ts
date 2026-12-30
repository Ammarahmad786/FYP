import fs from "node:fs/promises";
import { UnrecoverableError } from "bullmq";
import { env } from "@creatorsync/backend/config";
import { storage } from "@creatorsync/backend/storage";
import { enrichWords, fromDeepgram, segmentSentences, speakerLabels, type RawWord } from "@creatorsync/core/transcript";
import { prisma, type TranscriptionProvider } from "@creatorsync/db";
import { getDerived, getSource } from "../lib/media";
import { callMl } from "../lib/ml";
import type { StepHandler } from "../lib/step";

const SPEAKER_COLORS = ["#a78bfa", "#34d399", "#f472b6", "#60a5fa", "#fbbf24", "#f87171"];

interface MlTranscript {
  language: string;
  duration_ms: number;
  model: string;
  diarized: boolean;
  words: { text: string; start_ms: number; end_ms: number; confidence: number; speaker: string | null }[];
}

interface AsrResult {
  provider: TranscriptionProvider;
  model: string;
  language: string;
  words: RawWord[];
}

async function whisper(audioUrl: string, language: string | null, onProgress: (p: number) => void): Promise<AsrResult> {
  // No model: the ML service picks it by spoken language (WHISPER_MODEL, WHISPER_MODEL_UR).
  const r = await callMl<MlTranscript>("/v1/transcribe", { audio_url: audioUrl, language, diarize: true }, onProgress);
  return {
    provider: "WHISPER",
    model: r.model,
    language: r.language,
    words: r.words.map((w) => ({ text: w.text, startMs: w.start_ms, endMs: w.end_ms, confidence: w.confidence, speaker: w.speaker })),
  };
}

/** Deepgram Nova: cloud ASR with built-in diarization. Audio bytes are posted (local URLs aren't reachable). */
async function deepgram(audioFile: string, language: string | null): Promise<AsrResult> {
  const key = env().DEEPGRAM_API_KEY;
  if (!key) throw new UnrecoverableError("ASR_PROVIDER=deepgram but DEEPGRAM_API_KEY is not set");
  const params = new URLSearchParams({ model: "nova-3", punctuate: "true", diarize: "true", filler_words: "true", smart_format: "true", ...(language ? { language } : { detect_language: "true" }) });
  const res = await fetch(`https://api.deepgram.com/v1/listen?${params}`, {
    method: "POST",
    headers: { Authorization: `Token ${key}`, "Content-Type": "audio/flac" },
    body: await fs.readFile(audioFile),
  });
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new UnrecoverableError(`Deepgram ${res.status}: ${await res.text()}`);
  if (!res.ok) throw new Error(`Deepgram ${res.status}: ${await res.text()}`);
  const json = await res.json();
  return {
    provider: "DEEPGRAM",
    model: "nova-3",
    language: json.results?.channels?.[0]?.detected_language ?? language ?? "en",
    words: fromDeepgram(json),
  };
}

export const transcribe: StepHandler = async ({ data, scratch, progress, log }) => {
  const source = await getSource(data.mediaFileId);
  const audio = await getDerived(source.id, "AUDIO_EXTRACT");
  if (!audio) throw new Error("Audio extract missing; prepare_audio must run first");

  const project = await prisma.project.findUniqueOrThrow({ where: { id: data.projectId }, select: { editorSettings: true } });
  const spoken = (project.editorSettings as { spokenLanguage?: string } | null)?.spokenLanguage ?? null;
  const asr =
    env().ASR_PROVIDER === "deepgram"
      ? await deepgram(await storage().toLocalFile(audio.storageKey, scratch), spoken)
      : await whisper(await storage().signGet(audio.storageKey, { expiresSec: 3600, internal: true }), spoken, (p) => progress(p * 0.9));
  log(`${asr.provider} ${asr.model}: ${asr.words.length} words, language=${asr.language}`);

  const words = enrichWords(asr.words);
  const sentences = segmentSentences(words);
  const labels = speakerLabels(words);

  // Re-runs replace the previous transcript (cascade deletes segments, words and speakers).
  await prisma.$transaction(
    async (tx) => {
      await tx.transcript.deleteMany({ where: { mediaFileId: source.id } });
      const transcript = await tx.transcript.create({
        data: {
          mediaFileId: source.id,
          language: asr.language,
          provider: asr.provider,
          model: asr.model,
          status: "COMPLETED",
          fullText: words.map((w) => w.text).join(" "),
          wordCount: words.length,
        },
      });
      const speakers = await tx.speaker.createManyAndReturn({
        data: labels.map((label, i) => ({ transcriptId: transcript.id, label, displayName: `Speaker ${i + 1}`, color: SPEAKER_COLORS[i % SPEAKER_COLORS.length] })),
      });
      const speakerId = new Map(speakers.map((s) => [s.label, s.id]));
      const segments = await tx.transcriptSegment.createManyAndReturn({
        data: sentences.map((s, i) => ({
          transcriptId: transcript.id,
          speakerId: speakerId.get(s.speaker),
          index: i,
          startMs: s.startMs,
          endMs: s.endMs,
          text: s.text,
          confidence: avg(words.slice(s.from, s.to + 1).map((w) => w.confidence)),
        })),
        select: { id: true, index: true },
      });
      const segmentByIndex = new Map(segments.map((s) => [s.index, s.id]));
      const wordRows = sentences.flatMap((s, si) =>
        words.slice(s.from, s.to + 1).map((w) => ({
          transcriptId: transcript.id,
          segmentId: segmentByIndex.get(si)!,
          index: w.index,
          startMs: w.startMs,
          endMs: w.endMs,
          text: w.text,
          confidence: w.confidence,
          isFiller: w.isFiller,
          keywordScore: w.keywordScore,
          emoji: w.emoji,
        })),
      );
      for (let i = 0; i < wordRows.length; i += 5000) await tx.transcriptWord.createMany({ data: wordRows.slice(i, i + 5000) });
    },
    { timeout: 120_000 },
  );

  progress(1);
  return { words: words.length, speakers: labels.length, language: asr.language, fillers: words.filter((w) => w.isFiller).length };
};

const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 1000) / 1000 : null);
