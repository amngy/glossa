import { storage } from '#imports';
import { baseLanguage, COMMON_LANGUAGES, languageName } from '@glossa/core';

export interface LanguageOption {
  code: string;
  label: string;
}

/** Picker options like "German — Deutsch", sorted by English name. Includes `current` if it isn't a common language. */
export function languageOptions(current?: string): LanguageOption[] {
  const codes = new Set<string>(COMMON_LANGUAGES);
  if (current) codes.add(current);
  return [...codes]
    .map((code) => {
      const english = languageName(code, 'en');
      const native = languageName(code, code);
      return { code, label: native && native.toLowerCase() !== english.toLowerCase() ? `${english} — ${native}` : english };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

const MAX_RECENT = 4;
const MAX_LIKELY = 6;

/** Languages last picked in any of Glossa's language lists on this device, the newest first. */
const recentLanguages = storage.defineItem<string[]>('local:recentLanguages', { fallback: [] });

export const getRecentLanguages = (): Promise<string[]> => recentLanguages.getValue();

export async function rememberLanguages(...codes: string[]): Promise<void> {
  const before = await recentLanguages.getValue();
  await recentLanguages.setValue([...new Set([...codes.filter(Boolean), ...before])].slice(0, MAX_RECENT));
}

/** The languages to offer first: the picked one, the last ones picked, and the browser's own. */
export function likelyLanguages(current: string, recent: readonly string[], browserLanguages: readonly string[] = navigator.languages): string[] {
  const own = browserLanguages.map(baseLanguage).filter((code) => (COMMON_LANGUAGES as readonly string[]).includes(code));
  return [...new Set([current, ...recent, ...own].filter(Boolean))].slice(0, MAX_LIKELY);
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Options with a word that starts like `query`, in English or in the language itself ("magy", "Hung"), then any containing it. */
export function findLanguages(options: readonly LanguageOption[], query: string): LanguageOption[] {
  const wanted = plain(query.trim());
  if (!wanted) return [...options];
  const starts = (option: LanguageOption) => plain(option.label).split(/[\s—()]+/).some((word) => word.startsWith(wanted));
  const matching = options.filter((option) => plain(option.label).includes(wanted));
  return [...matching.filter(starts), ...matching.filter((option) => !starts(option))];
}
