import { baseLanguage, languageName } from '@glossa/core';
import { sendMessage } from './messages';

/**
 * Glossa's own translator in Firefox, put where Chrome has its built-in one, so that the overlay uses it the same way:
 * https://developer.chrome.com/docs/ai/translator-api. The desktop app does this too (apps/desktop/src/translator.ts).
 */

/** Between the background page and the worker that translates. */
export interface TranslatorRequest {
  id: number;
  /** One model, or two by way of English. */
  models: string[];
  text: string;
  sentence?: string;
  to: string;
}
export type TranslatorReply = { id: number; text: string } | { id: number; error: string; broken: boolean };

interface Pair {
  sourceLanguage: string;
  targetLanguage: string;
}

const args = ({ sourceLanguage: from, targetLanguage: to }: Pair) => ({ from, to });

const translator = {
  availability: async (pair: Pair) => (await sendMessage('translatorStatus', args(pair))).availability,
  async create(pair: Pair) {
    // A download needs access to GitHub's servers, which only a page of the extension can ask for.
    if ((await translator.availability(pair)) !== 'available') {
      throw new Error(`${languageName(pair.sourceLanguage)} isn’t downloaded yet. Download it in Glossa’s settings, under Your downloads.`);
    }
    return {
      translate: (text: string, options?: { sentence?: string }) => sendMessage('translatorTranslate', { ...args(pair), text, sentence: options?.sentence }),
    };
  },
};

/** Call before anything looks for the browser's translator. Does nothing where the browser has one. */
export function provideTranslator(): void {
  if (!import.meta.env.FIREFOX || 'Translator' in globalThis) return;
  Object.defineProperty(globalThis, 'Translator', { value: translator, configurable: true });
}

/** Whether languages for the built-in translator are downloaded in Glossa's settings, not by the browser. */
export const downloadsInSettings = (): boolean => (globalThis as { Translator?: unknown }).Translator === translator;

/** The settings page that offers the download for `lang`. */
export const downloadPage = (lang: string): string => `translation?from=${baseLanguage(lang)}`;
