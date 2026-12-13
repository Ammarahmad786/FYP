// Mock data layer until the Phase 3 ingest pipeline exists. Transcripts are synthesised from
// scripted dialogue with realistic word timings (fillers, pauses, sentence gaps) so the editor
// exercises the same code paths as real Whisper/Deepgram output.

import type { Clip, ProjectData, ProjectSummary, ScoreBreakdown, Speaker, Word } from "@creatorsync/core/types";

type Line = [speakerLabel: string, text: string];

const FILLER = /^(um|uh|er|hmm)[,.]?$/i;
const PAUSE_TOKEN = "[pause]";

const KEYWORD_EMOJI: Record<string, string> = {
  million: "🚀",
  hook: "🎣",
  seconds: "⏱️",
  money: "💰",
  consistency: "📅",
  talent: "✨",
  burning: "🔥",
  systems: "⚙️",
  ai: "🤖",
  brain: "🧠",
  ideas: "💡",
  phone: "📱",
  world: "🌍",
  algorithm: "📊",
  graph: "📈",
  price: "🏷️",
  value: "💎",
  churn: "📉",
  tripled: "🚀",
  customers: "🤝",
};

/** Deterministic PRNG so server and client render identical timings. */
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9']/g, "");

function synthesizeWords(lines: Line[], seed: number): Word[] {
  const rand = mulberry32(seed);
  const words: Word[] = [];
  let t = 600;
  let prevSpeaker: string | null = null;

  for (const [speaker, text] of lines) {
    if (prevSpeaker && prevSpeaker !== speaker) t += 450 + rand() * 300;
    prevSpeaker = speaker;

    for (const token of text.split(/\s+/).filter(Boolean)) {
      if (token === PAUSE_TOKEN) {
        t += 1300 + rand() * 500;
        continue;
      }
      const isFiller = FILLER.test(token);
      const letters = token.replace(/[^\p{L}\p{N}]/gu, "").length;
      const dur = isFiller ? 380 + rand() * 120 : Math.min(700, 130 + letters * 45 + rand() * 60);
      const key = normalize(token);
      const emoji = KEYWORD_EMOJI[key] ?? null;
      words.push({
        id: `w${words.length}`,
        index: words.length,
        startMs: Math.round(t),
        endMs: Math.round(t + dur),
        text: token,
        speaker,
        confidence: isFiller ? 0.71 : 0.9 + rand() * 0.09,
        isFiller,
        keywordScore: emoji ? 0.85 + rand() * 0.15 : null,
        emoji,
      });
      t += dur + 60 + rand() * 90;
      if (/,$/.test(token)) t += 160;
      if (/[.?!]$/.test(token)) t += 320 + rand() * 120;
    }
  }
  return words;
}

function findPhrase(words: Word[], phrase: string, from = 0): number {
  const target = phrase.split(/\s+/).map(normalize);
  for (let i = from; i <= words.length - target.length; i++) {
    if (target.every((p, k) => normalize(words[i + k].text) === p)) return i;
  }
  throw new Error(`Phrase not found in mock transcript: "${phrase}"`);
}

interface ClipSpec {
  title: string;
  hook: string;
  start: string;
  end: string;
  score: number;
  breakdown: ScoreBreakdown;
  hashtags: string[];
}

function buildClips(words: Word[], specs: ClipSpec[]): Clip[] {
  return specs.map((s, n) => {
    const a = findPhrase(words, s.start);
    const endWords = s.end.split(/\s+/).length;
    const b = findPhrase(words, s.end, a) + endWords - 1;
    return {
      id: `clip_${n + 1}`,
      title: s.title,
      hook: s.hook,
      startMs: Math.max(0, words[a].startMs - 150),
      endMs: words[b].endMs + 250,
      viralScore: s.score,
      scoreBreakdown: s.breakdown,
      hashtags: s.hashtags,
    };
  });
}

interface ProjectSpec {
  summary: Omit<ProjectSummary, "durationMs" | "clipCount">;
  sourceName: string;
  speakers: Speaker[];
  lines: Line[];
  clips: ClipSpec[];
  seed: number;
}

const CREATOR_LAB: ProjectSpec = {
  summary: {
    id: "creator-lab-42",
    name: "Creator Lab Ep. 42 — Omar Siddiqui",
    status: "READY",
    updatedAt: "2026-10-26T15:20:00Z",
    gradient: ["#7c3aed", "#db2777"],
  },
  sourceName: "creator-lab-ep42-master.mp4",
  seed: 42,
  speakers: [
    { label: "SPEAKER_00", displayName: "Sara (host)", color: "#a78bfa", faceX: 0.3 },
    { label: "SPEAKER_01", displayName: "Omar", color: "#f472b6", faceX: 0.71 },
  ],
  lines: [
    ["SPEAKER_00", "Welcome back to the Creator Lab. Today I'm sitting down with Omar, who grew his channel from zero to a million subscribers in eighteen months."],
    ["SPEAKER_01", "Um, thanks for having me. Honestly, it still feels kind of unreal."],
    ["SPEAKER_00", "So what was the moment things actually changed?"],
    ["SPEAKER_01", "Uh, it was when I stopped making long videos for the algorithm [pause] and started making short clips for people. The first three seconds are everything. If your hook doesn't land, nobody sticks around for the idea."],
    ["SPEAKER_00", "That's a bold claim. Three seconds?"],
    ["SPEAKER_01", "Three seconds. I literally rewrote every opening line ten times. Um, the money followed later, but the hook was the engine. [pause] Here's the thing nobody tells you: consistency beats talent. I posted every single day for a year, even when it felt like shouting into the void."],
    ["SPEAKER_00", "And how did you keep that pace without burning out?"],
    ["SPEAKER_01", "Systems. Uh, I batch record on Mondays, my editor cuts on Tuesdays, and AI handles the captions and the clips. That alone saved me twenty hours a week. My brain finally had room for new ideas again."],
    ["SPEAKER_00", "If someone starts today with just a phone, what should they do first?"],
    ["SPEAKER_01", "Pick one platform, post one clip a day, and study your retention graph like it's your report card. Um, the world doesn't need another perfect video. It needs your honest one."],
  ],
  clips: [
    {
      title: "The 3-second hook rule",
      hook: "If your hook doesn't land, nobody sticks around.",
      start: "uh it was when",
      end: "for the idea",
      score: 92,
      breakdown: { hook: 95, emotion: 84, density: 90, pacing: 93, standalone: 96 },
      hashtags: ["#contentcreator", "#youtubetips", "#hooks"],
    },
    {
      title: "Consistency beats talent",
      hook: "Here's the thing nobody tells you…",
      start: "here's the thing nobody",
      end: "into the void",
      score: 87,
      breakdown: { hook: 91, emotion: 88, density: 80, pacing: 85, standalone: 90 },
      hashtags: ["#consistency", "#creatoreconomy", "#motivation"],
    },
    {
      title: "Start today with just a phone",
      hook: "The world doesn't need another perfect video.",
      start: "if someone starts today",
      end: "your honest one",
      score: 81,
      breakdown: { hook: 78, emotion: 86, density: 79, pacing: 82, standalone: 84 },
      hashtags: ["#smallcreator", "#shortsadvice"],
    },
    {
      title: "The batching system that saves 20 hours",
      hook: "AI handles the captions and the clips.",
      start: "systems uh i batch",
      end: "new ideas again",
      score: 74,
      breakdown: { hook: 70, emotion: 66, density: 85, pacing: 76, standalone: 72 },
      hashtags: ["#productivity", "#aitools"],
    },
  ],
};

const FOUNDER_FRIDAY: ProjectSpec = {
  summary: {
    id: "founder-friday-pricing",
    name: "Founder Friday — Pricing mistakes",
    status: "READY",
    updatedAt: "2026-10-24T09:05:00Z",
    gradient: ["#0ea5e9", "#22c55e"],
  },
  sourceName: "founder-friday-17.mov",
  seed: 7,
  speakers: [
    { label: "SPEAKER_00", displayName: "Ali (host)", color: "#38bdf8", faceX: 0.33 },
    { label: "SPEAKER_01", displayName: "Hina", color: "#4ade80", faceX: 0.68 },
  ],
  lines: [
    ["SPEAKER_00", "Hina, what's the biggest pricing mistake you see founders make?"],
    ["SPEAKER_01", "Um, charging for their costs instead of the value. Customers don't care what it costs you to build. They care what it saves them. [pause] We tripled our price and, uh, our churn actually went down."],
    ["SPEAKER_00", "Wait, churn went down after a price increase?"],
    ["SPEAKER_01", "Because the right customers took us seriously. Cheap pricing attracts people who never commit."],
  ],
  clips: [
    {
      title: "We tripled our price — churn dropped",
      hook: "We tripled our price and our churn went down.",
      start: "we tripled our price",
      end: "who never commit",
      score: 91,
      breakdown: { hook: 96, emotion: 82, density: 88, pacing: 90, standalone: 94 },
      hashtags: ["#saas", "#pricing", "#startups"],
    },
    {
      title: "Price on value, not cost",
      hook: "Customers don't care what it costs you to build.",
      start: "charging for their costs",
      end: "saves them",
      score: 84,
      breakdown: { hook: 86, emotion: 74, density: 90, pacing: 84, standalone: 85 },
      hashtags: ["#founders", "#pricingstrategy"],
    },
  ],
};

const READY_SPECS = [CREATOR_LAB, FOUNDER_FRIDAY];

function buildProject(spec: ProjectSpec): ProjectData {
  const words = synthesizeWords(spec.lines, spec.seed);
  const durationMs = words[words.length - 1].endMs + 1200;
  return {
    id: spec.summary.id,
    name: spec.summary.name,
    sourceName: spec.sourceName,
    durationMs,
    aspectRatio: "PORTRAIT_9_16",
    language: "en",
    speakers: spec.speakers,
    words,
    clips: buildClips(words, spec.clips).sort((a, b) => b.viralScore - a.viralScore),
    derivedAssets: [
      { kind: "PROXY", label: "Editing proxy", detail: "720p H.264 · keyframe every 1s" },
      { kind: "AUDIO_EXTRACT", label: "Audio extract", detail: "16 kHz mono FLAC" },
      { kind: "WAVEFORM", label: "Waveform peaks", detail: "50 ms buckets" },
      { kind: "THUMBNAIL", label: "Thumbnails", detail: "1 per second" },
    ],
    brandKit: {
      id: "brand_default",
      name: "CreatorSync Default",
      primaryColor: "#8b5cf6",
      secondaryColor: "#ec4899",
      accentColor: "#facc15",
      watermarkText: "@creatorlab",
    },
  };
}

const cache = new Map<string, ProjectData>();

export function getProject(id: string): ProjectData | null {
  const spec = READY_SPECS.find((s) => s.summary.id === id);
  if (!spec) return null;
  if (!cache.has(id)) cache.set(id, buildProject(spec));
  return cache.get(id)!;
}

export function listProjects(): ProjectSummary[] {
  const ready = READY_SPECS.map((s) => {
    const p = getProject(s.summary.id)!;
    return { ...s.summary, durationMs: p.durationMs, clipCount: p.clips.length };
  });
  return [
    ...ready,
    {
      id: "q3-product-webinar",
      name: "Q3 product webinar (full)",
      status: "PROCESSING",
      progress: 64,
      durationMs: 47 * 60_000,
      updatedAt: "2026-10-27T08:41:00Z",
      clipCount: 0,
      gradient: ["#f97316", "#eab308"],
    },
    {
      id: "lahore-food-vlog",
      name: "Lahore street food vlog (Urdu)",
      status: "UPLOADING",
      progress: 22,
      durationMs: 12 * 60_000,
      updatedAt: "2026-10-27T09:02:00Z",
      clipCount: 0,
      gradient: ["#14b8a6", "#6366f1"],
    },
  ];
}
