import { baseLanguage } from '../text/language';
import { tokenize } from '../text/segment';

/**
 * Where to seek so a live stream plays `delay` seconds behind its live edge, or null when it already
 * does (or there is nothing to seek in). Look-ahead needs audio ahead of the playhead, which a stream
 * sitting at the live edge never has.
 */
export function learnerDelayTarget(current: number, seekableStart: number, seekableEnd: number, delay: number): number | null {
  if (!(delay > 0) || !Number.isFinite(seekableStart) || !Number.isFinite(seekableEnd)) return null;
  const target = Math.max(seekableStart, seekableEnd - delay);
  return current > target ? target : null;
}

/** A live line split by how sure the recogniser is. `settled` is a prefix of `text`. */
export interface LiveText {
  text: string;
  /** As many words as once stayed the same across two updates (or everything, once the line is final). */
  settled: string;
}

const SENTENCE_END = /[。．.!?！？…]$/u;
/** Without an AI model, fewer words than this wait: such translators make up the rest of a scrap ("早く" → "Come on."). */
const LEAST_WORDS = 3;
const HELD_BACK_WORDS = 2;

/**
 * The part of a line still being spoken that goes to the translator, always without its last two words. An AI model
 * gets the settled words. Other translators are free and fast, so they get the recogniser's newest guess, which is
 * sooner by about one update, once it has three words or ends a sentence. Korean words carry more, so it never waits.
 */
export function translatablePart({ text, settled }: LiveText, lang: string, ai: boolean): string {
  if (ai) return withoutLastWords(settled, lang);
  const part = withoutLastWords(text, lang);
  return baseLanguage(lang) === 'ko' || SENTENCE_END.test(part) || wordCount(part, lang) >= LEAST_WORDS ? part : '';
}

/** `text` without its last two words, which the sentence may still change; nothing if it has no more than that. */
function withoutLastWords(text: string, lang: string): string {
  const tokens = tokenize(text, lang);
  const words = tokens.flatMap((token, i) => (token.isWord ? [i] : []));
  return tokens.slice(0, words.at(-HELD_BACK_WORDS) ?? 0).map((token) => token.text).join('').trimEnd();
}

function wordCount(text: string, lang: string): number {
  return tokenize(text, lang).filter((token) => token.isWord).length;
}

/** Characters of the longest common prefix of two token lists, compared token by token. */
function agreedLength(a: readonly string[], b: readonly string[]): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/**
 * Splits the hypotheses of a line being recognised into settled and provisional text (the
 * LocalAgreement idea: a word is settled once two updates in a row agree on it). The settled part never
 * gets shorter: a correction changes its words, but words that turned white don't turn grey again. Feed one
 * line at a time; `final` ends it.
 */
export class LiveLine {
  private previous: string[] = [];
  private settledCount = 0;

  constructor(private readonly lang: string) {}

  update(text: string, final = false): LiveText {
    const tokens = tokenize(text, this.lang);
    const parts = tokens.map((token) => token.text);
    // The last word may still grow, so it settles only by agreement.
    const count = final ? parts.length : Math.max(agreedLength(this.previous, parts), Math.min(this.settledCount, parts.length - 1));
    this.previous = parts;
    this.settledCount = count;
    return { text, settled: parts.slice(0, count).join('') };
  }

  reset(): void {
    this.previous = [];
    this.settledCount = 0;
  }
}
