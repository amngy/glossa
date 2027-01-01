import { baseLanguage } from '@glossa/core';
import { JAPANESE_READINGS, PARAKEET_EUROPEAN, PARAKEET_JAPANESE, understands, WHISPER_BASE, type Pack } from './packs';

/**
 * What one language needs, so that it can be offered as one download (the setup, and "Your downloads" in the
 * settings). The built-in translator's files come on top in Firefox; their size depends on both languages
 * (lib/translation-models.ts).
 */

/** What listens to the first seconds of a video whose language isn't known (#261). */
export const LANGUAGE_FINDER = WHISPER_BASE;

/** The speech pack to suggest for `language`: the most accurate one, or the small one for a slow computer. */
export function speechPackFor(language: string, slow = false): Pack {
  const best = [PARAKEET_EUROPEAN, PARAKEET_JAPANESE].find((pack) => understands(pack, language));
  return (!slow && best) || WHISPER_BASE;
}

/** The dictionary for readings over the lines, where the language has one to download. Chinese needs none. */
export const readingsPackFor = (language: string): Pack | undefined => (baseLanguage(language) === 'ja' ? JAPANESE_READINGS : undefined);

export const hasReadings = (language: string): boolean => ['ja', 'zh'].includes(baseLanguage(language));
