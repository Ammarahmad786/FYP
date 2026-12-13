// Small English lexicons used by transcript enrichment and clip scoring. Deliberately plain data
// so they are easy to audit and extend per language later.

export const SENTENCE_END = /[.?!]["')\]]?$/;

/** Lower-cases and strips punctuation: `"Million,"` → `"million"`. */
export function normalizeToken(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "").replace(/^'+|'+$/g, "");
}

/** Single-token disfluencies. "like" and "you know" are excluded: too often meaningful. */
export const FILLERS = new Set(["um", "umm", "uh", "uhh", "uhm", "er", "erm", "ah", "hmm", "hm", "mm", "mhm"]);

export const STOPWORDS = new Set(
  `a about above after again against all am an and any are as at be because been before being below between both but by
  can could did do does doing down during each few for from further had has have having he her here hers herself him
  himself his how i if in into is it its itself just let me more most my myself no nor not now of off on once only or
  other our ours ourselves out over own same she should so some such than that the their theirs them themselves then
  there these they this those through to too under until up very was we were what when where which while who whom why
  will with would you your yours yourself yourselves i'm it's that's don't you're we're they're i've i'd i'll can't
  won't didn't doesn't isn't wasn't gonna wanna gotta yeah okay ok oh like really actually basically literally kind sort
  thing things stuff get got going go know think mean said say right well also even still much many lot`.split(/\s+/),
);

export const KEYWORD_EMOJI: Record<string, string> = {
  million: "🚀",
  billion: "🚀",
  money: "💰",
  dollars: "💵",
  revenue: "📈",
  growth: "📈",
  hook: "🎣",
  seconds: "⏱️",
  time: "⏰",
  consistency: "📅",
  talent: "✨",
  burning: "🔥",
  fire: "🔥",
  systems: "⚙️",
  ai: "🤖",
  brain: "🧠",
  ideas: "💡",
  idea: "💡",
  phone: "📱",
  world: "🌍",
  algorithm: "📊",
  data: "📊",
  love: "❤️",
  heart: "❤️",
  secret: "🤫",
  mistake: "⚠️",
  mistakes: "⚠️",
  failed: "💥",
  failure: "💥",
  win: "🏆",
  winning: "🏆",
  goal: "🎯",
  goals: "🎯",
  focus: "🎯",
  coffee: "☕",
  team: "🤝",
  rocket: "🚀",
  video: "🎬",
  camera: "🎥",
  music: "🎵",
  book: "📚",
  learn: "📚",
  school: "🎓",
  health: "💪",
  gym: "💪",
  sleep: "😴",
  crazy: "🤯",
  insane: "🤯",
  happy: "😄",
  sad: "😢",
  scared: "😱",
  problem: "🧩",
  question: "❓",
  why: "🤔",
};

/** Words that make an opening line grab attention. */
export const HOOK_PHRASES = [
  "here's",
  "here is",
  "the secret",
  "the truth",
  "nobody",
  "no one",
  "most people",
  "everyone",
  "stop",
  "never",
  "biggest",
  "mistake",
  "how to",
  "how i",
  "why",
  "what if",
  "imagine",
  "the reason",
  "you need",
  "you're",
  "the one thing",
  "i was wrong",
  "this is",
  "if you",
];

/** Emotionally loaded vocabulary; counted per 100 words for the emotion score. */
export const INTENSITY_WORDS = new Set(
  `amazing awesome incredible insane crazy wild shocking unbelievable huge massive best worst terrible horrible hate
  love obsessed terrified scared afraid angry furious broke rich failed failure fired quit died dead killed destroyed
  ruined changed transformed secret truth lie lied wrong mistake regret never always everything nothing million
  billion free fast instantly impossible dangerous painful brutal honest shocked embarrassing proud`.split(/\s+/),
);

/** First words that signal the clip depends on earlier context. */
export const DANGLING_STARTS = new Set(["and", "but", "so", "because", "which", "that", "this", "it", "he", "she", "they", "then", "also", "or"]);
