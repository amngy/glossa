/** Part of a text, from `start` up to `end`. */
export interface TextRange {
  start: number;
  end: number;
}

/** Accents of Latin, Greek and Cyrillic letters. Not the marks of other scripts: か and が are different sounds. */
const ACCENTS = /[\u0300-\u036f]/g;

const fold = (text: string): string => text.normalize('NFKD').replace(ACCENTS, '').normalize('NFC').toLowerCase();

const words = (query: string): string => fold(query).replace(/\s+/g, ' ').trim();

/**
 * Where `query` is in `text`, whatever the case, accents, character width and line breaks. Empty if it isn't
 * there or has nothing to search for.
 */
export function findText(text: string, query: string): TextRange[] {
  const wanted = words(query);
  if (!wanted) return [];
  let folded = '';
  /** For each character of `folded`, the one of `text` it comes from. */
  const from: TextRange[] = [];
  let at = 0;
  for (const char of text) {
    const range = { start: at, end: (at += char.length) };
    let part = fold(char);
    if (/^\s+$/.test(part)) part = folded.endsWith(' ') ? '' : ' ';
    folded += part;
    for (let i = 0; i < part.length; i++) from.push(range);
  }
  const found: TextRange[] = [];
  for (let i = folded.indexOf(wanted); i !== -1; i = folded.indexOf(wanted, i + wanted.length)) {
    found.push({ start: from[i]!.start, end: from[i + wanted.length - 1]!.end });
  }
  return found;
}
