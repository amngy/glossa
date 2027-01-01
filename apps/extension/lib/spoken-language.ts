import { storage } from '#imports';
import { baseLanguage, languageName } from '@glossa/core';
import type { Settings } from './settings';

/**
 * The spoken language last picked on each site, by host. Empty: Glossa finds it by listening, whatever Settings say.
 * Apart from Settings, like the video sites.
 */
const spokenLanguages = storage.defineItem<Record<string, string>>('local:spokenLanguages', { fallback: {} });

/** Sites whose subtitle list doesn't say which language is spoken, so Glossa loads the one picked in the popup. */
const LISTED_BY_LANGUAGE = /^www\.(disneyplus\.com|primevideo\.com|amazon\.(com|co\.uk|de|co\.jp))$/;

function host(url: string | undefined): string {
  try {
    return url ? new URL(url).hostname : '';
  } catch {
    return '';
  }
}

export function needsSpokenLanguage(url: string | undefined): boolean {
  return LISTED_BY_LANGUAGE.test(host(url));
}

/** The language spoken on this page: the one last picked on its site, else the one in Settings. Empty: listen for it. */
export async function spokenLanguageFor(url: string | undefined, settings: Settings): Promise<string> {
  return (await spokenLanguages.getValue())[host(url)] ?? settings.spokenLanguage;
}

/** The same where nothing can be heard first, so that there has to be one: at last the one named in the setup. */
export async function likelySpokenLanguage(url: string | undefined, settings: Settings): Promise<string> {
  return (await spokenLanguageFor(url, settings)) || settings.spokenLanguage || settings.usualLanguage || (baseLanguage(settings.nativeLanguage) === 'ja' ? 'en' : 'ja');
}

export async function rememberSpokenLanguage(url: string | undefined, language: string): Promise<void> {
  const site = host(url);
  if (site) await spokenLanguages.setValue({ ...(await spokenLanguages.getValue()), [site]: language });
}

/** Calls back when another spoken language is picked for the site of `url`. */
export function watchSpokenLanguage(url: string, callback: () => void): () => void {
  const site = host(url);
  return spokenLanguages.watch((now, before) => {
    if (now?.[site] !== before?.[site]) callback();
  });
}

/** For a title with subtitles in neither the spoken language nor the viewer's own. */
export function missingLanguagesHint(spoken: string, native: string): string {
  const languages = spoken === native ? languageName(native) : `${languageName(spoken)} or ${languageName(native)}`;
  return `This title has no ${languages} subtitles. Pick another spoken language in Glossa’s popup, or load a file:`;
}
