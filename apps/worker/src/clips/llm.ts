// Viral clip extraction, stage 2: Claude judges the heuristic shortlist the way an experienced
// short-form editor would, and writes the title, hook and hashtags. Its scores are blended with the
// heuristics rather than replacing them, so one odd judgement can't bury a strong clip.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { UnrecoverableError } from "bullmq";
import { z } from "zod";
import { env } from "@creatorsync/backend/config";
import { totalScore, type ClipCandidate } from "@creatorsync/core/clips";
import { formatTimestamp } from "@creatorsync/core/subtitles";
import type { ScoreBreakdown } from "@creatorsync/core/types";

const score = z.number().int().min(0).max(100);

const ReviewSchema = z.object({
  clips: z.array(
    z.object({
      id: z.number().int().describe("The candidate number from the list"),
      hook: score.describe("Do the first 3 seconds stop a scroll?"),
      emotion: score.describe("Emotional charge: surprise, conflict, humour, vulnerability, conviction"),
      density: score.describe("Insight or entertainment per second; no rambling"),
      pacing: score.describe("Energy and rhythm of delivery"),
      standalone: score.describe("Makes complete sense without the rest of the video"),
      title: z.string().describe("Punchy title, max 60 characters, no clickbait lies"),
      hook_line: z.string().describe("On-screen hook text for the first seconds, max 70 characters"),
      hashtags: z.array(z.string()).describe("3-5 relevant hashtags including the #"),
      rationale: z.string().describe("One sentence on why this would or would not perform"),
    }),
  ),
});

export interface RankedClip extends ClipCandidate {
  rationale: string | null;
  source: "heuristic" | "llm";
}

const SYSTEM = `You are a senior short-form video editor who has cut thousands of TikToks, Reels and Shorts from long podcasts and talks.
You will receive numbered candidate clips (timestamps and verbatim transcript) from one video.
Score every candidate on each criterion from 0 to 100, calibrated so that 50 is an average podcast moment and 85+ is a clip you would confidently post.
Judge only what is in the transcript; do not reward clips for topics you find important if the delivery is flat.
Write titles, hook lines and hashtags in the language of the transcript.`;

const LLM_WEIGHT = 0.6;

export async function rankWithClaude(candidates: ClipCandidate[], context: { projectName: string }): Promise<RankedClip[]> {
  const heuristic = candidates.map((c) => ({ ...c, rationale: null, source: "heuristic" as const }));
  const e = env();
  if (!e.ANTHROPIC_API_KEY || !candidates.length) return heuristic;

  const list = candidates
    .map((c, i) => `<candidate id="${i}" start="${formatTimestamp(c.startMs, ".")}" end="${formatTimestamp(c.endMs, ".")}">\n${c.text}\n</candidate>`)
    .join("\n\n");

  const client = new Anthropic({ apiKey: e.ANTHROPIC_API_KEY, maxRetries: 3 });
  let response;
  try {
    response = await client.beta.messages.parse({
      model: e.ANTHROPIC_MODEL,
      max_tokens: 16000,
      // Server-side fallback: if a safety classifier declines, the API re-runs on a recommended model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(ReviewSchema) },
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: `Video: "${context.projectName}"\n\n${list}\n\nReview all ${candidates.length} candidates.`,
        },
      ],
    });
  } catch (err) {
    // Bad requests and auth problems won't fix themselves; everything else BullMQ retries.
    if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      throw new UnrecoverableError(`Claude rejected the clip review: ${err.message}`);
    }
    throw err;
  }

  if (response.stop_reason === "refusal" || !response.parsed_output) {
    // Fall back to the heuristic ranking rather than failing the whole ingest.
    return heuristic;
  }

  const reviews = new Map(response.parsed_output.clips.map((r) => [r.id, r]));
  return candidates.map((c, i) => {
    const r = reviews.get(i);
    if (!r) return heuristic[i];
    const blend = (k: keyof ScoreBreakdown) => Math.round((1 - LLM_WEIGHT) * c.breakdown[k] + LLM_WEIGHT * r[k]);
    const breakdown: ScoreBreakdown = {
      hook: blend("hook"),
      emotion: blend("emotion"),
      density: blend("density"),
      pacing: blend("pacing"),
      standalone: blend("standalone"),
    };
    return {
      ...c,
      breakdown,
      score: totalScore(breakdown),
      title: r.title.slice(0, 80),
      hook: r.hook_line.slice(0, 90),
      hashtags: r.hashtags.slice(0, 5).map((h) => (h.startsWith("#") ? h : `#${h}`)),
      rationale: r.rationale,
      source: "llm" as const,
    };
  });
}
