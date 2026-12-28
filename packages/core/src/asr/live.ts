import { isVerbFinal } from '../text/gloss';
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

/** Ends a clause: a comma, or a full stop and its like. The Latin ones only before a space, so "3.5" stays whole. */
const CLAUSE_END = /[、，；：。．！？…]+|[,;:.!?]+(?=\s|$)/gu;
const SENTENCE_END = /[。．！？….!?]$/u;
/** A clause with fewer words than this waits for the next one: "well," or "え、" alone comes out as nonsense. */
const CLAUSE_WORDS = 3;
/** Without a comma for this many words, the line is translated anyway, up to its last two words. */
const LONG_CLAUSE_WORDS = 8;
const HELD_BACK_WORDS = 2;

/**
 * The part of a line still being spoken that goes to the translator. Without an AI model, its settled words up to
 * the last comma or full stop: such translators make up the rest of a scrap ("早く" → "Come on."). An AI model
 * copes with a scrap, so it gets everything settled but the last two words and translates sooner. So does every
 * translator for Korean, where recognised speech has hardly any commas.
 */
export function translatablePart(settled: string, lang: string, ai: boolean): string {
  return ai || baseLanguage(lang) === 'ko' ? withoutLastWords(settled, lang) : finishedClauses(settled, lang);
}

/** The settled words up to the last comma or full stop. Long speech without one is translated too, unless the verb comes last. */
function finishedClauses(settled: string, lang: string): string {
  const end = [...settled.matchAll(CLAUSE_END)].at(-1);
  const upToEnd = end ? settled.slice(0, end.index + end[0].length) : '';
  const clauses = SENTENCE_END.test(upToEnd) || wordCount(upToEnd, lang) >= CLAUSE_WORDS ? upToEnd : '';
  if (isVerbFinal(lang) || wordCount(settled.slice(clauses.length), lang) < LONG_CLAUSE_WORDS + HELD_BACK_WORDS) return clauses;
  return withoutLastWords(settled, lang);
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
