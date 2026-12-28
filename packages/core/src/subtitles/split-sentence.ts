import { endsSentence, joinRows, joinText, startsSpeaker } from '../asr/sentences';
import { baseLanguage } from '../text/language';
import { tokenize } from '../text/segment';
import type { Cue } from './types';

/**
 * A sentence often runs over two or three subtitles. Translators that take no context get each part wrong by itself
 * ("I have the man who was yesterday"), so the parts are put together, translated as one sentence, and the
 * translation is divided over the same subtitles again.
 */

/** Longest pause (seconds) inside one sentence. */
const MAX_GAP = 1;
const MAX_LINES = 3;
/** Some tracks have no full stops; then nothing tells where a sentence ends. */
const MIN_PUNCTUATED = 0.3;
/** How many lines on each side of the line are looked at for that. */
const SAMPLE = 30;

function punctuated(cues: readonly Cue[], index: number): boolean {
  const near = cues.slice(Math.max(0, index - SAMPLE), index + SAMPLE);
  return near.filter((cue) => endsSentence(cue.text)).length >= near.length * MIN_PUNCTUATED;
}

/** The lines that make up the sentence `cues[index]` is part of: `[first, last]`. Just the line itself if it stands alone. */
export function sentenceLines(cues: readonly Cue[], index: number): [first: number, last: number] {
  /** Whether the sentence of line `i` goes on in the next one. */
  const goesOn = (i: number): boolean => {
    const cue = cues[i];
    const next = cues[i + 1];
    return !!cue && !!next && !endsSentence(cue.text) && next.start - cue.end < MAX_GAP && !startsSpeaker(next.text) && !joinRows(cue.text).includes('\n');
  };
  if (!goesOn(index) && !goesOn(index - 1)) return [index, index];
  if (!punctuated(cues, index)) return [index, index];
  let first = index;
  while (goesOn(first - 1)) first--;
  // A very long sentence is cut every few lines, at the same places whichever of its lines is asked for.
  first += Math.floor((index - first) / MAX_LINES) * MAX_LINES;
  let last = first;
  while (last - first + 1 < MAX_LINES && goesOn(last)) last++;
  return [first, last];
}

/** The lines as one text to translate. */
export function joinLines(cues: readonly Cue[]): string {
  return cues.map((cue) => joinRows(cue.text)).reduce(joinText);
}

/** Words that begin a new part of a sentence, so it can be divided before them but not after. */
const LINKS: Record<string, string> = {
  en: 'that because if when who which until and but or before after so to not',
  de: 'dass weil wenn der die das und oder aber bis als ob wo wer',
};
/** Words that belong to the next one. */
const LEANING: Record<string, string> = {
  en: 'a an the of in on at with for from my your his her our their i he she we you they is are was were',
  de: 'ein eine einen einem einer den dem des mit im am in an auf zu von ich er sie wir du ihr',
};
const wordSet = (lists: Record<string, string>, lang: string) => new Set(lists[baseLanguage(lang)]?.split(' '));

/** Where `text` can be divided: the start of each word but the first, with punctuation kept on the word before it. */
function wordStarts(text: string, lang: string): number[] {
  const starts = [...text.matchAll(/(?<=\s)\S/gu)].map((match) => match.index);
  if (!/^(ja|zh|th|lo|km|my)$/.test(baseLanguage(lang))) return starts;
  let at = 0;
  const words: number[] = [];
  for (const token of tokenize(text, lang)) {
    if (at > 0 && token.isWord) words.push(at);
    at += token.text.length;
  }
  return words;
}

/**
 * Divides a sentence's translation over its lines. Each gets about the share of the text it had in the original;
 * nearby, a comma or the start of a clause is a better place, and "the" or "my" is not left hanging.
 * Following the translation word by word (Firefox's models can tell which word came from which) divided 21 test
 * sentences no better.
 */
export function divideTranslation(text: string, lines: readonly string[], lang: string): string[] {
  const starts = wordStarts(text, lang);
  // Too short to divide: the whole of it goes under each line.
  if (starts.length < lines.length - 1) return lines.map(() => text);
  const links = wordSet(LINKS, lang);
  const leaning = wordSet(LEANING, lang);
  const total = lines.reduce((sum, line) => sum + line.length, 0) || 1;
  const parts: string[] = [];
  let from = 0;
  let before = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    before += lines[i]!.length;
    const wanted = (before / total) * text.length;
    let best = -Infinity;
    let cut = from;
    // Leaves at least a word for each line to come.
    for (const start of starts.slice(0, starts.length - (lines.length - 2 - i))) {
      if (start <= from) continue;
      const head = text.slice(0, start).trimEnd();
      const last = /\S+$/u.exec(head)?.[0].toLowerCase() ?? '';
      const next = /^[\p{L}\p{M}'’]+/u.exec(text.slice(start))?.[0].toLowerCase() ?? '';
      const score =
        -Math.abs(start - wanted) / text.length +
        (/[,;:.!?…、。，；！？]["”’»」]?$/u.test(head) ? 0.35 : 0) +
        (links.has(next) ? 0.15 : 0) -
        (links.has(last) || leaning.has(last) ? 0.3 : 0);
      if (score > best) [best, cut] = [score, start];
    }
    parts.push(text.slice(from, cut).trim());
    from = cut;
  }
  return [...parts, text.slice(from).trim()];
}
