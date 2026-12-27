import { generateCandidates, overlapRatio, selectClips } from "@creatorsync/core/clips";
import { mapDubTime, type DubMapEntry } from "@creatorsync/core/dub";
import { prisma } from "@creatorsync/db";
import { rankWithClaude } from "../clips/llm";
import { getSource, loadTranscript, primaryTranscript } from "../lib/media";
import type { StepHandler } from "../lib/step";

const SHORTLIST = 12;
const FINAL = 8;

export const analyzeVirality: StepHandler = async ({ data, progress, log }) => {
  const source = await getSource(data.mediaFileId);
  const transcript = await primaryTranscript(source.id);
  if (!transcript) throw new Error("No transcript");
  const { words } = await loadTranscript(transcript.id);
  const project = await prisma.project.findUniqueOrThrow({ where: { id: data.projectId }, select: { name: true, dubOfId: true, editorSettings: true } });
  // A dub keeps the original's clips (chosen on the original language), moved onto its own timeline.
  // If the original has none, the dub looks for its own.
  if (project.dubOfId && (await prisma.clip.count({ where: { projectId: project.dubOfId, status: { not: "REJECTED" } } }))) return copyClipsFromOriginal(data.projectId, project.dubOfId, source.id, transcript.id, (project.editorSettings as { dubMap?: DubMapEntry[] }).dubMap ?? [], log);

  // Short videos get proportionally shorter clips; a 40 s upload can still yield a 15 s highlight.
  const duration = source.durationMs ?? 0;
  const maxMs = Math.min(60_000, Math.max(12_000, duration * 0.6));
  const options = { minMs: Math.min(15_000, maxMs * 0.5), maxMs, targetMs: Math.min(35_000, maxMs * 0.7) };

  // Clips the user edited, downloaded or removed stay as they are, and aren't suggested a second time.
  const settled = await prisma.clip.findMany({ where: { projectId: data.projectId, status: { not: "SUGGESTED" } }, select: { startMs: true, endMs: true } });
  const candidates = generateCandidates(words, options).filter((c) => settled.every((s) => overlapRatio(s, c) <= 0.5));
  const shortlist = selectClips(candidates, { ...options, maxClips: SHORTLIST, maxOverlap: 0.5 });
  log(`${candidates.length} candidate windows → ${shortlist.length} shortlisted`);
  progress(0.2);

  const ranked = await rankWithClaude(shortlist, { projectName: project.name });
  const final = selectClips(ranked, { ...options, maxClips: FINAL }) as typeof ranked;
  log(`ranked by ${final[0]?.source ?? "nothing"}: ${final.map((c) => c.score).join(", ")}`);
  progress(0.9);

  await prisma.$transaction(async (tx) => {
    // Keep clips the user already accepted or rendered; replace only suggestions.
    await tx.clip.deleteMany({ where: { projectId: data.projectId, status: "SUGGESTED" } });
    for (const [rank, c] of final.entries()) {
      await tx.clip.create({
        data: {
          projectId: data.projectId,
          sourceMediaId: source.id,
          transcriptId: transcript.id,
          startMs: c.startMs,
          endMs: c.endMs,
          title: c.title,
          hook: c.hook,
          summary: c.rationale,
          viralScore: c.score,
          scoreBreakdown: { ...c.breakdown, rationale: c.rationale, rankedBy: c.source },
          rank: rank + 1,
          socialCopies: {
            create: (["TIKTOK", "INSTAGRAM", "YOUTUBE"] as const).map((platform) => ({ platform, title: c.title, caption: c.hook, hashtags: c.hashtags })),
          },
        },
      });
    }
  });

  progress(1);
  return { candidates: candidates.length, clips: final.length, rankedBy: final[0]?.source ?? null, topScore: final[0]?.score ?? null };
};

async function copyClipsFromOriginal(projectId: string, originalId: string, sourceMediaId: string, transcriptId: string, map: DubMapEntry[], log: (m: string) => void) {
  const clips = await prisma.clip.findMany({ where: { projectId: originalId, status: { not: "REJECTED" } }, include: { socialCopies: true }, orderBy: { rank: "asc" } });
  await prisma.$transaction(async (tx) => {
    await tx.clip.deleteMany({ where: { projectId, status: "SUGGESTED" } });
    for (const c of clips) {
      await tx.clip.create({
        data: {
          projectId,
          sourceMediaId,
          transcriptId,
          startMs: mapDubTime(map, c.startMs),
          endMs: Math.max(mapDubTime(map, c.startMs) + 1000, mapDubTime(map, c.endMs)),
          title: c.title,
          hook: c.hook,
          summary: c.summary,
          viralScore: c.viralScore,
          scoreBreakdown: c.scoreBreakdown ?? undefined,
          rank: c.rank,
          socialCopies: { create: c.socialCopies.map((s) => ({ platform: s.platform, title: s.title, caption: s.caption, hashtags: s.hashtags })) },
        },
      });
    }
  });
  log(`copied ${clips.length} clip(s) from the original project`);
  return { clips: clips.length, copiedFrom: originalId };
}
