import { jaModel, Parser } from './budoux';
import { baseLanguage } from './language';

/**
 * Verb-final languages: their verb (and with it what the sentence says) comes last, so a fluent
 * translation of a sentence still being spoken has to wait for its end. A source-order gloss doesn't.
 */
const VERB_FINAL = new Set(['ja', 'ko', 'hi']);

/** Whether speech in `from` gets a source-order gloss when translated into `to`. */
export function wantsSourceOrderGloss(from: string, to: string): boolean {
  // Between two verb-final languages a fluent translation already keeps the order.
  return VERB_FINAL.has(baseLanguage(from)) && !VERB_FINAL.has(baseLanguage(to));
}

/**
 * Hindi postpositions and auxiliaries, written as separate words but glossed with the word before:
 * "स्टेशन पर" is one piece ("at the station"), as is "गया था" ("had gone").
 */
const HINDI_ATTACHED = new Set(
  'ने को से में पर का की के तक लिए वाला वाली वाले है हैं हूँ हूं हो था थी थे थीं रहा रही रहे गया गई गए गये चुका चुकी चुके सकता सकती सकते'.split(' '),
);

let japaneseParser: Parser | undefined;

const HAS_LETTER = /[\p{L}\p{N}]/u;

/**
 * Splits text into the pieces an interpreter would render one after another: Japanese phrases
 * (BudouX: 駅で | 友達に | 会いました), Korean words (eojeol, which carry their particles), and Hindi
 * words with their postpositions and auxiliaries. Punctuation stays with the piece before it.
 */
export function glossChunks(text: string, lang: string): string[] {
  const base = baseLanguage(lang);
  const parts = base === 'ja' ? (japaneseParser ??= new Parser(jaModel)).parse(text) : text.split(/\s+/);
  const chunks: string[] = [];
  for (const raw of parts) {
    const part = raw.trim();
    if (!part) continue;
    const attaches = !HAS_LETTER.test(part) || (base === 'hi' && HINDI_ATTACHED.has(part.replace(/[।,.!?]+$/u, '')));
    if (attaches && chunks.length > 0) chunks[chunks.length - 1] += base === 'ja' ? part : ` ${part}`;
    else chunks.push(part);
  }
  return chunks;
}

/** The pieces that start or go on after the first part of the line, `covered`, which is translated already. */
export function glossAfter<T extends { source: string }>(pieces: readonly T[], covered: string): readonly T[] {
  const length = (text: string) => text.replace(/\s+/g, '').length;
  const translated = length(covered);
  let end = 0;
  const first = pieces.findIndex((piece) => (end += length(piece.source)) > translated);
  return first === -1 ? [] : pieces.slice(first);
}

/**
 * The pieces of a line that can be glossed now. While the line is still being spoken, only pieces
 * inside its first `settledLength` characters, and never its last piece, which may still grow
 * (会い → 会いました). Without `settledLength` the line is finished and every piece counts.
 */
export function settledGlossChunks(text: string, lang: string, settledLength?: number): string[] {
  const chunks = glossChunks(text, lang);
  if (settledLength === undefined) return chunks;
  const settled: string[] = [];
  let end = 0;
  for (const chunk of chunks.slice(0, -1)) {
    end = text.indexOf(chunk, end) + chunk.length;
    if (end > settledLength) break;
    settled.push(chunk);
  }
  return settled;
}
