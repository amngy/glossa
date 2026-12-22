import { emptyWordList, parseWordList, serializeWordList } from '@glossa/core';
import { mergeWords } from './vocab-store';

/** The word list that the extension and the desktop app share: a file that the app keeps (src-tauri/src/words.rs). */
export interface SharedWords {
  /** The file's text, or null if there is none yet. `version` names what was read. */
  read(): Promise<{ text: string | null; version: string }>;
  /** Replaces the file, unless it has changed since `version`: then nothing is written, and this is false. */
  write(text: string, version: string): Promise<boolean>;
}

export interface SharingStatus {
  on: boolean;
  /** When the two lists were last the same. */
  syncedAt?: number;
  error?: string;
}

/** Brings this side's list and the shared one to the same state. A file that can't be read is left alone. */
export async function syncWords(shared: SharedWords): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { text, version } = await shared.read();
    const theirs = text === null ? emptyWordList() : parseWordList(text);
    const merged = serializeWordList(await mergeWords(theirs));
    if (text !== null && merged === serializeWordList(theirs)) return;
    if (await shared.write(merged, version)) return;
    // The other side wrote in between: take that in as well.
  }
  throw new Error('The shared word list is busy. Glossa tries again later.');
}

/** Runs `task` now, or once more after the run that is under way. */
export function oneAtATime(task: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null;
  let next: Promise<void> | null = null;
  const start = () => {
    running = task().finally(() => (running = null));
    return running;
  };
  return () => {
    if (!running) return start();
    next ??= running.catch(() => {}).then(() => {
      next = null;
      return start();
    });
    return next;
  };
}
