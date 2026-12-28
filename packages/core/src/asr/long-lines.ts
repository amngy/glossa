/**
 * Keeps lines of recognised speech to about two rows. Engines end a line at a pause; Chrome's and Whisper can run
 * on for 50 words and more without one, often without punctuation. Such a line is cut at a full stop or comma, else
 * before a word that starts a clause, else between any two words.
 */

import type { Cue } from '../subtitles/types';
import { baseLanguage } from '../text/language';
import { tokenize } from '../text/segment';
import { endsSentence, lineLength, lineLimits } from './sentences';
import type { SpokenLine } from './transcribe';

/** Words a new clause or phrase often starts with. */
const STARTS_CLAUSE: Record<string, string> = {
  en: 'and but or so because which who that when where while if then than although though since until after before like',
  de: 'und aber oder denn weil dass wenn als ob obwohl während wo damit sondern also dann bevor nachdem',
  es: 'y pero o porque que cuando donde mientras si aunque entonces como pues sino',
  fr: 'et mais ou donc car parce que qui quand où si comme puis alors lorsque',
  it: 'e ma o perché che quando dove mentre se anche quindi però come allora',
  pt: 'e mas ou porque que quando onde enquanto se embora então como pois',
  ru: 'и а но или потому что который когда где если хотя пока чтобы как то',
};
/** A line shouldn't end on these: the word after them belongs to them. */
const BINDS_NEXT: Record<string, string> = {
  en: 'a an the my your his her its our their this these of to in on at for with from very and or but',
  de: 'der die das den dem des ein eine einen einem einer mein dein sein ihr unser zu in an auf für mit von sehr und oder aber',
  es: 'el la los las un una unos unas mi tu su de a en con por para muy y o',
  fr: 'le la les un une des mon ton son de à en avec pour très et ou',
  it: 'il lo la i gli le un uno una mio tuo suo di a in con per molto e o',
  pt: 'o a os as um uma meu seu de em com por para muito e ou',
  ru: 'в на с к у о за из по для от и а но очень мой твой его её',
};

/** Scripts written without spaces between words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const CLAUSE_END = /[,;:、，；：—][\s"'”’」』)）\]]*$/u;

/** Words with the space and marks after them, so that joined up they give `text` again. */
function words(text: string, lang: string): string[] {
  if (!UNSPACED.test(text)) return text.match(/\S+\s*/g) ?? [];
  const parts: string[] = [];
  let opening = '';
  for (const { text: part, isWord } of tokenize(text, lang)) {
    if (isWord) {
      parts.push(opening + part);
      opening = '';
    } else if (/^[「『（【《〈([{“‘]+$/u.test(part) || parts.length === 0) opening += part;
    else parts[parts.length - 1] += part;
  }
  if (opening) parts.push(opening);
  return parts;
}

/** How long a line may get before it's cut, and the shortest and longest first part of a cut. */
function sizes(lang: string): { over: number; most: number; least: number } {
  const over = lineLimits(lang).line;
  // A first part longer than half a line gets nothing joined to it again (joinSentences).
  return { over, most: over - 10, least: Math.min(Math.floor(over / 2) + 1, over - 10) };
}

const bare = (word: string) => word.toLocaleLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

/** How many words the first line takes, leaving at least `following` behind it; 0 if no place will do. */
function cutAt(parts: readonly string[], lang: string, following: number): number {
  const base = baseLanguage(lang);
  const starts = new Set(STARTS_CLAUSE[base]?.split(' '));
  const binds = new Set(BINDS_NEXT[base]?.split(' '));
  const { most, least } = sizes(lang);
  let best = 0;
  let bestRank = -Infinity;
  let first = '';
  for (let count = 1; count <= parts.length - following; count++) {
    first += parts[count - 1]!;
    const length = lineLength(first.trimEnd());
    if (length > most) break;
    if (length < least) continue;
    const before = parts[count - 1]!.trim();
    const next = bare(parts[count] ?? '');
    let rank = 0;
    if (endsSentence(before)) rank = 3;
    else if (CLAUSE_END.test(before)) rank = 2;
    else if (binds.has(bare(before))) rank = -1;
    else if (starts.has(next)) rank = 1;
    if (rank >= bestRank) [best, bestRank] = [count, rank];
  }
  return best;
}

/** Cuts `parts` into lines while they're longer than one. Returns the lines and the words left over. */
function cutLines(parts: string[], lang: string, following: number): { lines: string[]; rest: string[] } {
  const lines: string[] = [];
  let rest = parts;
  while (lineLength(rest.join('').trimEnd()) > sizes(lang).over) {
    const count = cutAt(rest, lang, following);
    if (!count) break;
    lines.push(rest.slice(0, count).join('').trimEnd());
    rest = rest.slice(count);
  }
  return { lines, rest };
}

/** A finished line as lines of at most about two rows each. */
export function splitLine(text: string, lang: string): string[] {
  const { lines, rest } = cutLines(words(text.trim(), lang), lang, 1);
  const last = rest.join('').trimEnd();
  return last ? [...lines, last] : lines;
}

/** `splitLine` for a timed line: each part gets the share of the time its length has of the whole. */
export function splitCue(cue: Cue, lang: string): Cue[] {
  const parts = splitLine(cue.text, lang);
  if (parts.length < 2) return [cue];
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  let done = 0;
  return parts.map((text) => {
    const start = cue.start + ((cue.end - cue.start) * done) / total;
    done += text.length;
    return { start, end: cue.start + ((cue.end - cue.start) * done) / total, text };
  });
}

/** This many words have to follow a cut in a line still being spoken: the newest ones may yet change. */
const FOLLOWING = 3;
/** Characters of the lines already cut off that are looked for again in the next guess, and how far from their old place. */
const TAIL = 12;
const DRIFT = 40;

/**
 * Cuts a line that's still being recognised: feed it every guess the engine makes of the whole line. Parts cut off
 * come back once, as finished lines, and `rest` is what's still open. The engine may reword what it said, so the
 * place reached is found again by its last letters.
 */
export class LongLine {
  /** Letters and digits of the parts already cut off. */
  private done = '';
  /** When the open part began (wall-clock milliseconds). */
  private from: number | undefined;

  constructor(private readonly lang: string) {}

  /** `now`: when this guess arrived; `started`: when the whole line did; `final`: it won't change any more. */
  feed(text: string, { now, started = now, final = false }: { now: number; started?: number; final?: boolean }): { lines: SpokenLine[]; rest: string } {
    const open = this.open(words(text.trim(), this.lang));
    const cut = final ? { lines: splitLine(open.join(''), this.lang), rest: [] } : cutLines(open, this.lang, FOLLOWING);
    const rest = cut.rest.join('').trim();
    let start = this.from ?? started;
    // Engines give no word times, so the parts share the time since the open part began by their length.
    const length = cut.lines.reduce((sum, line) => sum + line.length, rest.length);
    const span = Math.max(now - start, cut.lines.length * 500);
    const lines = cut.lines.map((line): SpokenLine => {
      const endWall = start + (span * line.length) / length;
      const spoken = { startWall: start, endWall, text: line };
      start = endWall;
      this.done += line.split(/\s+/).map(bare).join('');
      return spoken;
    });
    if (lines.length > 0 || this.from === undefined) this.from = start;
    return { lines, rest };
  }

  /** The words of a guess that come after the parts already cut off. */
  private open(parts: string[]): string[] {
    if (!this.done) return parts;
    const all = parts.map((part) => bare(part)).join('');
    const tail = this.done.slice(-TAIL);
    let at = this.done.length;
    let nearest = DRIFT + 1;
    for (let found = all.indexOf(tail); found >= 0; found = all.indexOf(tail, found + 1)) {
      const end = found + tail.length;
      if (Math.abs(end - this.done.length) < nearest) [at, nearest] = [end, Math.abs(end - this.done.length)];
    }
    let letters = 0;
    let skip = 0;
    while (skip < parts.length && letters < at) letters += bare(parts[skip++]!).length;
    return parts.slice(skip);
  }
}
