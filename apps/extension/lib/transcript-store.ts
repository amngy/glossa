import { browser, storage } from '#imports';
import type { Cue } from '@glossa/core';

/** Lines recognised from one video's audio, as the engine cut them (before `joinSentences`). */
export interface SavedTranscript {
  lang: string;
  spoken: Cue[];
}

// shortcut: keeps the last 30 videos (about 60 KB per hour of speech); add a setting if people want more.
export const MAX_TRANSCRIPTS = 30;
/**
 * Lines per stored part. A new line rewrites the part it's in, not the whole transcript: saving a line
 * four hours in takes as long as saving one after ten minutes.
 */
export const PART_LINES = 50;

/** What a transcript's own item holds; the lines are in its parts. */
interface TranscriptHead {
  lang: string;
  parts: number;
  /** Which page wrote it. A page that finds another's (or none) here writes all its lines. */
  by: string;
}

/** Keys of saved transcripts, least recently saved first. */
const indexItem = storage.defineItem<string[]>('local:transcripts', { fallback: [] });
const itemKey = (key: string) => `local:transcript:${key}` as const;
const partKey = (key: string, part: number) => `local:transcript:${key}#${part}` as const;
const partCount = (lines: readonly Cue[]) => Math.ceil(lines.length / PART_LINES);
const partOf = (lines: readonly Cue[], part: number) => lines.slice(part * PART_LINES, (part + 1) * PART_LINES);

/** Not `crypto.randomUUID()`: pages without https don't have it, and Glossa runs there too. */
const writer = `${Date.now()}-${Math.random()}`;
/** What this page saved last. */
let saved: { key: string; spoken: readonly Cue[] } | null = null;
/** The transcript to save once the one being saved is done; a newer one replaces it. */
let waiting: { key: string; transcript: SavedTranscript } | null = null;
let saving: Promise<void> | null = null;

/** The browser keeps one storage for private windows and others, so what's heard in a private one isn't stored. */
const inPrivateWindow = (): boolean =>
  !!(globalThis as { chrome?: { extension?: { inIncognitoContext?: boolean } } }).chrome?.extension?.inIncognitoContext;

/** Reads a transcript's own item. Up to version 0.5 it held the lines too. */
const readHead = (key: string) => storage.getItem<TranscriptHead | SavedTranscript>(itemKey(key));

export async function loadTranscript(key: string): Promise<SavedTranscript | null> {
  const head = await readHead(key);
  if (!head || 'spoken' in head) return head;
  const parts = await Promise.all(Array.from({ length: head.parts }, (_, i) => storage.getItem<Cue[]>(partKey(key, i))));
  return { lang: head.lang, spoken: parts.flatMap((part) => part ?? []) };
}

/** Saves a video's lines. `spoken` must be a new array on each call, with the lines that didn't change kept as the same objects. */
export function saveTranscript(key: string, transcript: SavedTranscript): Promise<void> {
  if (inPrivateWindow()) return Promise.resolve();
  // Another video's last lines mustn't be dropped for this one's.
  if (waiting && waiting.key !== key && saving) return saving.catch(() => {}).then(() => saveTranscript(key, transcript));
  waiting = { key, transcript };
  saving ??= (async () => {
    try {
      while (waiting) {
        const next = waiting;
        waiting = null;
        await write(next.key, next.transcript);
      }
    } finally {
      saving = null;
    }
  })();
  return saving;
}

async function write(key: string, { lang, spoken }: SavedTranscript): Promise<void> {
  const head = await readHead(key);
  const stored = head && 'parts' in head ? head : null;
  // Another tab may have written its own lines, or the settings page deleted them all.
  const known = stored?.by === writer && saved?.key === key ? saved.spoken : [];
  const parts = partCount(spoken);
  saved = null;
  await Promise.all(
    Array.from({ length: parts }, (_, i) => {
      const lines = partOf(spoken, i);
      const before = partOf(known, i);
      const same = lines.length === before.length && lines.every((line, j) => line === before[j]);
      return same ? undefined : storage.setItem(partKey(key, i), lines);
    }),
  );
  if (stored?.by !== writer || stored.parts !== parts || stored.lang !== lang) {
    const next: TranscriptHead = { lang, parts, by: writer };
    await storage.setItem(itemKey(key), next);
    await removeParts(key, parts, stored?.parts ?? 0);
  }
  saved = { key, spoken };

  const keys = await indexItem.getValue();
  if (keys.at(-1) === key) return;
  const next = [...keys.filter((k) => k !== key), key];
  const dropped = next.splice(0, Math.max(0, next.length - MAX_TRANSCRIPTS));
  await Promise.all(dropped.map(removeTranscript));
  await indexItem.setValue(next);
}

async function removeParts(key: string, from: number, to: number): Promise<void> {
  for (let i = from; i < to; i++) await storage.removeItem(partKey(key, i));
}

async function removeTranscript(key: string): Promise<void> {
  const head = await readHead(key);
  await storage.removeItem(itemKey(key));
  if (head && 'parts' in head) await removeParts(key, 0, head.parts);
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
