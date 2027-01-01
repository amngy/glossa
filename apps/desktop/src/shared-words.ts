import { errorMessage } from '@glossa/core';
import { invoke } from '@tauri-apps/api/core';
import { oneAtATime, syncWords, type SharedWords } from '@/lib/word-sync';

/** The word list shared with the browser extension: a file that src-tauri/src/words.rs reads and writes. */
const file: SharedWords = {
  read: () => invoke<{ text: string | null; version: string }>('words_read'),
  write: (text, version) => invoke<boolean>('words_write', { text, version }),
};

/** Why the last try failed, if it did. This side's own list is safe either way. */
export let sharingError: string | undefined;

export const syncSharedWords = oneAtATime(async () => {
  try {
    await syncWords(file);
    sharingError = undefined;
  } catch (error) {
    sharingError = errorMessage(error);
  }
});

const CHECK_MS = 3000;

/** Takes in what the extension saves while the app is open. For the overlay window, which is always there. */
export function followSharedWords(): void {
  let seen: number | null = null;
  const look = async () => {
    const modified = await invoke<number>('words_modified').catch(() => null);
    if (modified === null || modified === seen) return;
    seen = modified;
    await syncSharedWords();
  };
  void syncSharedWords().then(look);
  setInterval(() => void look(), CHECK_MS);
}

/** Saves a file in the Downloads folder and returns its path. */
export const saveToDownloads = (name: string, text: string) => invoke<string>('save_to_downloads', { name, text });
