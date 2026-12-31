import { baseLanguage } from './text/language';
import { normalizeWord } from './text/segment';
import type { SavedWord } from './vocab';

/**
 * The viewer's words, in a form that two copies (the extension's, the desktop app's, a backup) can be merged:
 * for each word the newest change wins, and removals are remembered so that a merge doesn't bring words back.
 * Merging gives the same result in any order and any number of times.
 */
export interface WordList {
  words: SavedWord[];
  /** When each removed word was removed, by `wordKey`. */
  removed: Record<string, number>;
  /** Words marked as known, or no longer known, and when. By `wordKey`. */
  known: Record<string, { known: boolean; at: number }>;
}

export type WordChange =
  | { type: 'save'; word: Omit<SavedWord, 'id' | 'createdAt' | 'updatedAt'> }
  | { type: 'remove'; key: string }
  | { type: 'clear' }
  | { type: 'set-known'; key: string; known: boolean }
  | { type: 'clear-known' }
  /** Adds what the list lacks. Nothing in the list is removed or replaced. */
  | { type: 'restore'; from: WordList };

const FORMAT = 'glossa-words';
const VERSION = 1;

/** Identity of a word: the same word in the same language is stored once. */
export function wordKey(word: string, lang: string): string {
  return `${baseLanguage(lang)}|${normalizeWord(word, lang)}`;
}

export function emptyWordList(): WordList {
  return { words: [], removed: {}, known: {} };
}

export function knownKeys(list: WordList): string[] {
  return Object.keys(list.known).filter((key) => list.known[key]!.known);
}

const changedAt = (word: SavedWord) => word.updatedAt ?? word.createdAt;

/** The same text for the same value, whatever the order its fields were added in. */
function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );
}

/** The newest copy, whole: its translation and its sentence belong together. */
function newest(a: SavedWord, b: SavedWord): SavedWord {
  const difference = changedAt(a) - changedAt(b) || (stableJson(a) > stableJson(b) ? 1 : -1);
  return difference > 0 ? a : b;
}

export function mergeWordLists(a: WordList, b: WordList): WordList {
  const words = new Map<string, SavedWord>();
  for (const word of [...a.words, ...b.words]) {
    const key = wordKey(word.word, word.lang);
    const other = words.get(key);
    words.set(key, other ? newest(other, word) : word);
  }
  const removed: WordList['removed'] = {};
  for (const [key, at] of [...Object.entries(a.removed), ...Object.entries(b.removed)]) {
    removed[key] = Math.max(at, removed[key] ?? 0);
  }
  for (const [key, at] of Object.entries(removed)) {
    const word = words.get(key);
    if (word && changedAt(word) <= at) words.delete(key);
  }
  const known: WordList['known'] = {};
  for (const [key, mark] of [...Object.entries(a.known), ...Object.entries(b.known)]) {
    const other = known[key];
    if (!other || mark.at > other.at || (mark.at === other.at && mark.known)) known[key] = mark;
  }
  return { words: [...words.values()], removed, known };
}

/** The latest time a date can hold. A list with a later one can't be read back. */
const LATEST = 8.64e15;
const after = (now: number, ...times: number[]) => Math.min(LATEST, Math.max(now, ...times.map((time) => time + 1)));

const isKey = (key: string) => key.includes('|');
/** Room for the language before the word. */
const isShortKey = (key: string) => isKey(key) && key.length <= 2 * LONGEST_WORD;

/** Pages choose titles, addresses and subtitles. Without limits, one word could fill the storage that all of them share. */
const LONGEST_WORD = 200;
const LONGEST_TITLE = 300;
const LONGEST_ADDRESS = 2000;
const LONGEST_TEXT = 4000;

function tidy<T extends Omit<SavedWord, 'id' | 'createdAt' | 'updatedAt'>>(word: T): T {
  const { source } = word;
  const cut = (text: string | undefined) => text?.slice(0, LONGEST_TEXT);
  return {
    ...word,
    word: word.word.slice(0, LONGEST_WORD),
    sentence: cut(word.sentence)!,
    translation: cut(word.translation),
    definition: cut(word.definition),
    sentenceTranslation: cut(word.sentenceTranslation),
    source: source && {
      ...source,
      url: source.url.length > LONGEST_ADDRESS ? '' : source.url,
      title: source.title?.slice(0, LONGEST_TITLE),
      time: Number.isFinite(source.time) ? source.time : undefined,
    },
  };
}

/** Applies something the viewer did. Later than anything known about the word, even if a clock was wrong. */
export function changeWordList(list: WordList, change: WordChange, now = Date.now()): WordList {
  const find = (key: string) => list.words.find((word) => wordKey(word.word, word.lang) === key);
  const wordTime = (key: string) => {
    const word = find(key);
    return after(now, word ? changedAt(word) : 0, list.removed[key] ?? 0);
  };
  const knownTime = (key: string) => after(now, list.known[key]?.at ?? 0);

  switch (change.type) {
    case 'save': {
      const word = tidy(change.word);
      const key = wordKey(word.word, word.lang);
      const existing = find(key);
      const at = wordTime(key);
      const saved: SavedWord = existing
        ? { ...existing, ...word, updatedAt: at }
        : { ...word, id: crypto.randomUUID(), createdAt: at };
      return { ...list, words: existing ? list.words.map((word) => (word === existing ? saved : word)) : [...list.words, saved] };
    }
    case 'remove': {
      const existing = find(change.key);
      if (!existing) return list;
      return {
        ...list,
        words: list.words.filter((word) => word !== existing),
        removed: { ...list.removed, [change.key]: wordTime(change.key) },
      };
    }
    case 'clear': {
      const removed = { ...list.removed };
      for (const word of list.words) {
        const key = wordKey(word.word, word.lang);
        removed[key] = after(now, changedAt(word), removed[key] ?? 0);
      }
      return { ...list, words: [], removed };
    }
    case 'set-known':
      if (!isShortKey(change.key)) return list;
      return { ...list, known: { ...list.known, [change.key]: { known: change.known, at: knownTime(change.key) } } };
    case 'clear-known':
      return {
        ...list,
        known: Object.fromEntries(
          Object.entries(list.known).map(([key, mark]) => [key, mark.known ? { known: false, at: knownTime(key) } : mark]),
        ),
      };
    case 'restore': {
      const present = new Set(list.words.map((word) => wordKey(word.word, word.lang)));
      const back = change.from.words.flatMap((from) => {
        if (from.word.length > LONGEST_WORD || present.has(wordKey(from.word, from.lang))) return [];
        // A date in the future, from a wrong clock or a doctored file, would win over what the viewer does next.
        const word = { ...tidy(from), createdAt: Math.min(from.createdAt, now), updatedAt: from.updatedAt && Math.min(from.updatedAt, now) };
        const removedAt = list.removed[wordKey(word.word, word.lang)] ?? 0;
        // Removed after the backup was made: it counts as saved again now.
        return changedAt(word) <= removedAt ? { ...word, updatedAt: after(now, removedAt) } : word;
      });
      const known: WordList['known'] = {};
      for (const key of knownKeys(change.from).filter(isShortKey)) {
        const mark = list.known[key];
        if (mark?.known) continue;
        known[key] = { known: true, at: mark ? knownTime(key) : Math.min(change.from.known[key]!.at, now) };
      }
      return mergeWordLists(list, { words: back, removed: {}, known });
    }
  }
}

/** The text that is written to files. Equal lists give equal text. */
export function serializeWordList(list: WordList): string {
  const byKey = list.words.map((word) => [wordKey(word.word, word.lang), word] as const);
  byKey.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return stableJson({ format: FORMAT, version: VERSION, words: byKey.map(([, word]) => word), removed: list.removed, known: list.known });
}

/** What goes into a backup: the words, without a record of what was removed. */
export function toBackup(list: WordList): WordList {
  return {
    words: list.words,
    removed: {},
    known: Object.fromEntries(Object.entries(list.known).filter(([, mark]) => mark.known)),
  };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= LATEST;
const optionalText = (value: unknown) => value === undefined || typeof value === 'string';

function readWord(value: unknown): SavedWord | null {
  if (!isObject(value)) return null;
  const { id, word, lang, translation, definition, sentence, sentenceTranslation, source, createdAt, updatedAt } = value;
  if (typeof id !== 'string' || typeof word !== 'string' || typeof lang !== 'string' || typeof sentence !== 'string') return null;
  if (![translation, definition, sentenceTranslation].every(optionalText)) return null;
  if (!isTime(createdAt) || !(updatedAt === undefined || isTime(updatedAt))) return null;
  // Fields this version doesn't know are kept: a newer Glossa on the other side may use them.
  const result = { ...value } as unknown as SavedWord;
  if (source !== undefined) {
    if (!isObject(source) || typeof source.url !== 'string' || !optionalText(source.title)) return null;
    // JSON has no Infinity, which a live stream's time can be.
    if (source.time !== undefined && source.time !== null && typeof source.time !== 'number') return null;
    if (source.time === null) result.source = { ...result.source!, time: undefined };
    // The address becomes a link on the settings page. The desktop app has none.
    if (!/^https?:\/\//i.test(source.url)) result.source = { ...result.source, url: '' };
  }
  return result;
}

/**
 * Reads a backup or the shared file. Throws, with a message for the viewer, if it isn't one or can't be read
 * in full: writing back a list with parts missing would lose words.
 */
export function parseWordList(text: string): WordList {
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    data = null;
  }
  if (!isObject(data) || data.format !== FORMAT || typeof data.version !== 'number') throw new Error('This isn’t a list of words from Glossa.');
  if (data.version > VERSION) throw new Error('This list of words is from a newer version of Glossa. Update Glossa first.');
  const damaged = () => new Error('This list of words is damaged.');
  const { words, removed = {}, known = {} } = data;
  if (!Array.isArray(words) || !isObject(removed) || !isObject(known)) throw damaged();
  const list = emptyWordList();
  for (const value of words) {
    const word = readWord(value);
    if (!word) throw damaged();
    list.words.push(word);
  }
  for (const [key, at] of Object.entries(removed)) {
    if (!isKey(key) || !isTime(at)) throw damaged();
    list.removed[key] = at;
  }
  for (const [key, mark] of Object.entries(known)) {
    if (!isKey(key) || !isObject(mark) || typeof mark.known !== 'boolean' || !isTime(mark.at)) throw damaged();
    list.known[key] = { known: mark.known, at: mark.at };
  }
  // Two entries for one word (a file edited by hand) become one.
  return mergeWordLists(list, emptyWordList());
}
