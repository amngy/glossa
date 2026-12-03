import { browser, storage } from '#imports';
import type { Cue } from '@glossa/core';

/** Lines recognised from one video's audio, as the engine cut them (before `joinSentences`). */
export interface SavedTranscript {
  lang: string;
  spoken: Cue[];
}

// shortcut: keeps the last 30 videos (about 60 KB per hour of speech); add a setting if people want more.
export const MAX_TRANSCRIPTS = 30;
/** Keys of saved transcripts, least recently saved first. Each transcript is its own item, so a new line rewrites one video only. */
const indexItem = storage.defineItem<string[]>('local:transcripts', { fallback: [] });
const itemKey = (key: string) => `local:transcript:${key}` as const;

export function loadTranscript(key: string): Promise<SavedTranscript | null> {
  return storage.getItem<SavedTranscript>(itemKey(key));
}

export async function saveTranscript(key: string, transcript: SavedTranscript): Promise<void> {
  await storage.setItem(itemKey(key), transcript);
  const keys = await indexItem.getValue();
  if (keys.at(-1) === key) return;
  const next = [...keys.filter((k) => k !== key), key];
  const dropped = next.splice(0, Math.max(0, next.length - MAX_TRANSCRIPTS));
  await Promise.all(dropped.map((k) => storage.removeItem(itemKey(k))));
  await indexItem.setValue(next);
}

export function watchTranscriptCount(callback: (count: number) => void): () => void {
  void indexItem.getValue().then((keys) => callback(keys.length));
  return indexItem.watch((keys) => callback(keys?.length ?? 0));
}

/** Removes every saved transcript, also any that two tabs saving at once left out of the index. */
export async function clearTranscripts(): Promise<void> {
  const all = await browser.storage.local.get(null);
  await browser.storage.local.remove(Object.keys(all).filter((k) => k.startsWith('transcript:')));
  await indexItem.setValue([]);
}
