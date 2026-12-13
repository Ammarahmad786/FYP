// Japanese, Chinese, Thai, Lao, Khmer, Myanmar and Tibetan are written without spaces between
// words. Captions still split them into timed words (for highlighting), so the gap between two
// words depends on what they are: none between two such words, a space otherwise. Mixed lines
// ("iPhone を買った") keep the space around the Latin word.

const UNSPACED_CHAR =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}　-〿！-／：-＠ー]/u;

const DIGIT = /[0-9０-９]/;

/** Whether a space belongs between word `a` and the next word `b`. */
export function spaceBetween(a: string, b: string): boolean {
  const last = [...a].at(-1) ?? "";
  const first = [...b][0] ?? "";
  const a1 = UNSPACED_CHAR.test(last);
  const b1 = UNSPACED_CHAR.test(first);
  // Numbers sit right against these scripts too: "1週間", "3个星期".
  return !((a1 && (b1 || DIGIT.test(first))) || (b1 && DIGIT.test(last)));
}

/** Words joined as they're written: with spaces, except inside unspaced scripts. */
export function joinWords(words: string[]): string {
  let out = "";
  words.forEach((w, i) => {
    out += i > 0 && spaceBetween(words[i - 1], w) ? ` ${w}` : w;
  });
  return out;
}
