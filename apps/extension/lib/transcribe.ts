import { browser, storage, type Browser } from '#imports';
import { baseLanguage, speechPhrases } from '@glossa/core';
import { CHROME_SPEECH } from './chrome-speech';
import { sendMessage, type MessageMap } from './messages';
import { installedSpeechPack } from './packs';
import { updateSettings, type Settings } from './settings';
import { startOnTab } from './video-sites';
import { getVocab } from './vocab-store';

/** The spoken language last transcribed on each site, by host. Apart from Settings, like the video sites. */
const spokenLanguages = storage.defineItem<Record<string, string>>('local:spokenLanguages', { fallback: {} });

export const TAB_CAPTURE = { permissions: ['tabCapture'] as Browser.runtime.ManifestPermission[] };

export function isYouTube(url: string | undefined): boolean {
  try {
    return !!url && /(^|\.)youtube\.com$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

function host(url: string | undefined): string {
  try {
    return url ? new URL(url).hostname : '';
  } catch {
    return '';
  }
}

/** The language to listen for on this page: the one last used on its site, else the last one used anywhere. */
export async function spokenLanguageFor(url: string | undefined, settings: Settings): Promise<string> {
  return (
    (await spokenLanguages.getValue())[host(url)] ||
    settings.spokenLanguage ||
    (baseLanguage(settings.nativeLanguage) === 'ja' ? 'en' : 'ja')
  );
}

export async function rememberSpokenLanguage(url: string | undefined, language: string): Promise<void> {
  const site = host(url);
  if (site) await spokenLanguages.setValue({ ...(await spokenLanguages.getValue()), [site]: language });
}

/**
 * Look-ahead reads the audio YouTube's player has buffered, or the audio of a plain video file (`directSrc`,
 * from `findDirectVideo`), so it needs no tab capture.
 */
export function usesLookAhead(tab: Browser.tabs.Tab, settings: Settings, directSrc?: string | null): boolean {
  return settings.lookAhead && (isYouTube(tab.url) || !!directSrc);
}

/** Runs in each frame of the tab: the largest video playing a file over http(s), not a stream fed by the page. */
function largestFileVideo(): { src: string; area: number } | null {
  let best: { src: string; area: number } | null = null;
  for (const video of document.querySelectorAll('video')) {
    const src = video.currentSrc || video.src;
    // Streaming playlists (HLS, DASH) aren't one file.
    if (!/^https?:/i.test(src) || /\.(m3u8|mpd)(\?|#|$)/i.test(src)) continue;
    const box = video.getBoundingClientRect();
    const area = box.width * box.height;
    if (area > 0 && area > (best?.area ?? 0)) best = { src, area };
  }
  return best;
}

/**
 * The file a plain `<video src>` on the tab plays, for look-ahead; null where videos are fed by the page
 * (Media Source Extensions, as on most streaming sites) or there is none. Needs the activeTab grant.
 */
export async function findDirectVideo(tab: Browser.tabs.Tab): Promise<string | null> {
  if (tab.id === undefined || isYouTube(tab.url)) return null;
  try {
    const frames = await browser.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: largestFileVideo });
    const found = frames.map((frame) => frame.result).filter((result): result is { src: string; area: number } => !!result);
    return found.sort((a, b) => b.area - a.area)[0]?.src ?? null;
  } catch {
    return null;
  }
}

/**
 * Starts transcribing a tab, starting Glossa's overlay there first if needed. Only right after the viewer
 * clicked Glossa's button or pressed its shortcut: tab capture needs that. Tab capture's permission must
 * already be granted unless look-ahead is used. With `directSrc`, access to that file's server must be. The background worker passes its own `asrStart`, since it
 * can't message itself.
 */
export async function startTranscribing(
  tab: Browser.tabs.Tab,
  settings: Settings,
  language: string,
  asrStart: (request: MessageMap['asrStart']['request']) => Promise<unknown> = (request) => sendMessage('asrStart', request),
  directSrc?: string | null,
): Promise<void> {
  const tabId = tab.id!;
  const pack = (await installedSpeechPack())?.id;
  void rememberSpokenLanguage(tab.url, language);
  if (language !== settings.spokenLanguage) void updateSettings({ spokenLanguage: language });
  if (usesLookAhead(tab, settings, directSrc) && (pack || settings.companion)) {
    if (directSrc) {
      await startOnTab(tabId);
      await asrStart({ tabId, src: directSrc, language, pack: pack ?? '' });
    } else await asrStart({ tabId, language, pack: pack ?? '' });
    return;
  }
  if (import.meta.env.FIREFOX) {
    // No tab capture: the page's own copy of Glossa hears the video.
    if (!isYouTube(tab.url)) await startOnTab(tabId);
    await asrStart({ tabId, fromTab: true, language, pack: pack ?? '' });
    return;
  }
  const streamId = await browser.tabCapture.getMediaStreamId({ targetTabId: tabId });
  // Other sites need Glossa's overlay started first; YouTube's is always there.
  if (!isYouTube(tab.url)) await startOnTab(tabId);
  const phrases = settings.chromeSpeech ? speechPhrases(tab.title, await getVocab(), language) : undefined;
  await asrStart({ tabId, streamId, language, pack: (settings.chromeSpeech ? CHROME_SPEECH : pack) ?? '', phrases });
}
