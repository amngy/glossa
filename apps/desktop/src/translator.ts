import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

/**
 * The app's own translator (src-tauri/src/translate), put where Chrome has its built-in one, so that the
 * overlay uses it as it does in a browser: https://developer.chrome.com/docs/ai/translator-api
 */

export interface TranslatorStatus {
  availability: 'unavailable' | 'downloadable' | 'downloading' | 'available';
  /** Bytes still to download for this pair of languages. */
  missingBytes: number;
  /** Why nothing can be translated on this PC. */
  problem: string | null;
}

interface Pair {
  sourceLanguage: string;
  targetLanguage: string;
}

const args = ({ sourceLanguage: from, targetLanguage: to }: Pair) => ({ from, to });

/** The Rust side fails with plain text. */
const call = <T>(command: string, values?: Record<string, unknown>): Promise<T> =>
  invoke<T>(command, values).catch((error: unknown) => Promise.reject(error instanceof Error ? error : new Error(String(error))));

export const translatorStatus = (pair: Pair) => call<TranslatorStatus>('translator_status', args(pair));
export const downloadTranslator = (pair: Pair) => call<void>('translator_download', args(pair));
export const cancelTranslatorDownload = () => call<void>('translator_cancel_download');
export const onTranslatorProgress = (listener: (progress: { done: number; total: number }) => void) =>
  listen<{ done: number; total: number }>('translator-progress', (event) => listener(event.payload));

/** When the viewer last clicked or pressed a key in this window. */
let lastInput = -Infinity;
/** As long as browsers count a click as the reason for something. */
const INPUT_MS = 5000;

const translator = {
  availability: async (pair: Pair) => (await translatorStatus(pair)).availability,
  async create(pair: Pair) {
    if ((await translatorStatus(pair)).availability !== 'available') {
      // As in Chrome, only a click downloads something. `navigator.userActivation` can't tell here: where the
      // Rust side sends events by running a script, that counts as the viewer's doing.
      if (performance.now() - lastInput > INPUT_MS) throw new Error('Download this language in Glossa’s settings first.');
      await downloadTranslator(pair);
    }
    return { translate: (text: string, options?: { sentence?: string }) => call<string>('translator_translate', { ...args(pair), text, sentence: options?.sentence }) };
  },
};

export function provideTranslator(): void {
  for (const type of ['pointerdown', 'click', 'keydown']) {
    window.addEventListener(type, (event) => event.isTrusted && (lastInput = performance.now()), { capture: true });
  }
  Object.defineProperty(globalThis, 'Translator', { value: translator, configurable: true });
}
