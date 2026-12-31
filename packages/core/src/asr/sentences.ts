import type { Cue } from '../subtitles/types';
import { baseLanguage } from '../text/language';
import { reopened } from './japanese';

/** Sentence-final punctuation, maybe followed by closing quotes or brackets. */
const SENTENCE_END = /[.!?。！？…‼⁇][\s"'”’」』)）\]]*$/u;
/** A comma and its like, at the end. */
const CLAUSE_PAUSE = /[,;:、，；：][\s"'”’」』)）\]]*$/u;
/** Scripts written without spaces between words. */
const NO_SPACE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;

export function endsSentence(text: string): boolean {
  return SENTENCE_END.test(text.trim());
}

/** `text` as it goes on in the next line, or undefined where its sentence ends. */
export function unfinished(text: string): string | undefined {
  return endsSentence(text) ? reopened(text) : text;
}

/** Joins two pieces of one sentence, with a space unless the script at the seam uses none. */
export function joinText(first: string, second: string): string {
  const a = first.trimEnd();
  const b = second.trimStart();
  if (!a || !b) return a + b;
  return NO_SPACE.test(a.at(-1)!) || NO_SPACE.test(b[0]!) ? a + b : `${a} ${b}`;
}

/** How a row begins when it isn't the rest of the row above: someone else speaks ("- Hi.", ">> Hi.", "（母）はい"). */
const NEW_SPEAKER = /^[-‐‑‒–—―−<>＜＞(（]/;

/** Whether a line begins with someone starting to speak. */
export function startsSpeaker(text: string): boolean {
  return NEW_SPEAKER.test(text.trimStart());
}

/**
 * A subtitle's rows as running text. The row breaks are there to fit the screen, often in the middle of a sentence,
 * but translators such as DeepL and Firefox's models take each row for a sentence of its own. Rows of different
 * speakers stay apart.
 */
export function joinRows(text: string): string {
  return text.split('\n').reduce((joined, row) => (startsSpeaker(row) ? `${joined}\n${row}` : joinText(joined, row)));
}

/** How much room a line takes: characters of scripts without spaces are about twice as wide as letters. */
export function lineLength(text: string): number {
  return text.length + (text.match(WIDE)?.length ?? 0);
}

/** The longest joined line, as `lineLength` counts: about two rows of subtitles. */
export const LONGEST_LINE = 110;

/**
 * How long a line of recognised speech may be and still get the next words: at most `start(text)`, and `line`
 * with them. Japanese and Chinese are read a short line at a time, so a piece of theirs that ends a clause
 * stands on its own sooner. One that stops in the middle of a clause still gets the rest, up to about 40
 * characters: with 30, two halves of a sentence rarely fitted together.
 */
export function lineLimits(lang: string): { start: (text: string) => number; line: number } {
  if (!['ja', 'zh', 'yue'].includes(baseLanguage(lang))) return { start: () => LONGEST_LINE / 2, line: LONGEST_LINE };
  return { start: (text) => (CLAUSE_PAUSE.test(text.trim()) ? 20 : 80), line: 80 };
}

export interface SentenceOptions {
  /** Longest pause (seconds) inside one sentence. */
  gap?: number;
  /** Longest joined line, in seconds and `lineLength`, for speech without punctuation. */
  maxSeconds?: number;
  maxLength?: number;
  /** A line longer than this gets nothing joined to it. */
  maxFirst?: number | ((text: string) => number);
}

/**
 * Speech engines cut lines at pauses, not at sentence ends, so fast speech gives sentence fragments that
 * translate badly on their own. Joins each line that doesn't end a sentence with the next one, if the
 * pause between them is short. Cues must be sorted; returns new cues.
 */
export function joinSentences(cues: readonly Cue[], { gap = 1.5, maxSeconds = 10, maxLength = LONGEST_LINE, maxFirst = Infinity }: SentenceOptions = {}): Cue[] {
  const joined: Cue[] = [];
  for (const cue of cues) {
    const last = joined.at(-1);
    const open = last && unfinished(last.text);
    if (
      last &&
      open &&
      !startsSpeaker(cue.text) &&
      cue.start - last.end < gap &&
      cue.end - last.start <= maxSeconds &&
      lineLength(open) <= (typeof maxFirst === 'function' ? maxFirst(open) : maxFirst) &&
      lineLength(open) + lineLength(cue.text) <= maxLength
    ) {
      joined[joined.length - 1] = { start: last.start, end: Math.max(last.end, cue.end), text: joinText(open, cue.text) };
    } else joined.push({ ...cue });
  }
  return joined;
}

/**
 * Recognised lines as shown. `growing`: they show up word by word, so they finish the way they were shown. Japanese and
 * Chinese keep to their shorter lines either way.
 */
export function joinSpokenLines(cues: readonly Cue[], lang: string, growing: boolean): Cue[] {
  const { start, line } = lineLimits(lang);
  if (growing) return joinSentences(cues, { maxFirst: start, maxLength: line, maxSeconds: 30 });
  return joinSentences(cues, line < LONGEST_LINE ? { maxFirst: start, maxLength: line } : {});
}
