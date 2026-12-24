import { storage } from '#imports';
import {
  changeWordList,
  knownKeys,
  mergeWordLists,
  serializeWordList,
  wordKey,
  type SavedWord,
  type WordChange,
  type WordList,
} from '@glossa/core';
import { sendMessage } from './messages';

/**
 * Saved and known words. Pages read them from storage, and change them through the background worker
 * (`changeWords`), so that two changes at the same moment can't undo each other.
 */

const vocabItem = storage.defineItem<SavedWord[]>('local:vocab', { fallback: [] });
/** `vocabKey`s of words the viewer marked as known. Kept apart from saved words, which are what's exported. */
const knownItem = storage.defineItem<string[]>('local:known', { fallback: [] });
/** What merging needs besides the two lists above: when words were removed, and marked as known or not. */
const historyItem = storage.defineItem<Pick<WordList, 'removed' | 'known'>>('local:wordHistory', { fallback: { removed: {}, known: {} } });

export const vocabKey = wordKey;

export function getVocab(): Promise<SavedWord[]> {
  return vocabItem.getValue();
}

export function watchVocab(callback: (words: SavedWord[]) => void): () => void {
  return vocabItem.watch((words) => callback(words ?? []));
}

export function getKnown(): Promise<string[]> {
  return knownItem.getValue();
}

export function watchKnown(callback: (keys: string[]) => void): () => void {
  return knownItem.watch((keys) => callback(keys ?? []));
}

/** Saves a word, or refreshes it (keeping its id and date) if it was saved before. */
export async function saveWord(word: Omit<SavedWord, 'id' | 'createdAt' | 'updatedAt'>): Promise<void> {
  await sendMessage('changeWords', { type: 'save', word });
}

export async function removeWord(word: SavedWord): Promise<void> {
  await sendMessage('changeWords', { type: 'remove', key: vocabKey(word.word, word.lang) });
}

export async function clearVocab(): Promise<void> {
  await sendMessage('changeWords', { type: 'clear' });
}

export async function setKnown(word: string, lang: string, known: boolean): Promise<void> {
  await sendMessage('changeWords', { type: 'set-known', key: vocabKey(word, lang), known });
}

export async function clearKnown(): Promise<void> {
  await sendMessage('changeWords', { type: 'clear-known' });
}

export async function getWordList(): Promise<WordList> {
  const [words, known, history] = await Promise.all([vocabItem.getValue(), knownItem.getValue(), historyItem.getValue()]);
  // Marks from before their dates were kept count as the oldest.
  const undated = known.filter((key) => !history.known[key]).map((key) => [key, { known: true, at: 0 }] as const);
  return mergeWordLists({ words, removed: history.removed, known: { ...history.known, ...Object.fromEntries(undated) } }, { words: [], removed: {}, known: {} });
}

// ------------------------------------------------ for the background worker

let last: Promise<unknown> = Promise.resolve();

/** One change at a time, also across the windows of the desktop app and the web player's tabs. */
function alone<T>(task: () => Promise<T>): Promise<T> {
  if (globalThis.navigator?.locks) return navigator.locks.request('glossa-words', task) as Promise<T>;
  const result = last.then(task);
  last = result.catch(() => {});
  return result;
}

function update(change: (list: WordList) => WordList): Promise<WordList> {
  return alone(async () => {
    const before = await getWordList();
    const after = change(before);
    if (serializeWordList(after) === serializeWordList(before)) return after;
    // First: if this is cut short, the lists are put right from it by the next change.
    await historyItem.setValue({ removed: after.removed, known: after.known });
    if (serializeWordList({ ...after, removed: {}, known: {} }) !== serializeWordList({ ...before, removed: {}, known: {} })) {
      await vocabItem.setValue(after.words);
    }
    if (knownKeys(after).join('\n') !== knownKeys(before).join('\n')) await knownItem.setValue(knownKeys(after));
    return after;
  });
}

export async function changeWords(change: WordChange): Promise<null> {
  await update((list) => changeWordList(list, change));
  return null;
}

/** Takes in another copy of the list and returns the two merged. */
export function mergeWords(other: WordList): Promise<WordList> {
  return update((list) => mergeWordLists(list, other));
}
