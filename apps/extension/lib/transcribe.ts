import { browser, type Browser } from '#imports';
import { baseLanguage, speechPhrases } from '@glossa/core';
import type { AudioSource } from './asr';
import { CHROME_SPEECH } from './chrome-speech';
import { sendMessage, type MessageMap } from './messages';
import { installedSpeechPack, isPackInstalled, LANGUAGE_FINDER } from './packs';
import { updateSettings, type Settings } from './settings';
import { rememberSpokenLanguage } from './spoken-language';
import { startOnTab } from './video-sites';
import { getVocab } from './vocab-store';

export const TAB_CAPTURE = { permissions: ['tabCapture'] as Browser.runtime.ManifestPermission[] };

/**
 * Chrome lets an extension hear a tab only if it already had the listening permission when the viewer first used
 * it on that tab. Given later (in Settings while installing a speech pack, or from the popup), the tab stays
 * refused, through reloads and the shortcut, until it is opened again.
 */
export const REOPEN_TAB = 'Chrome needs this tab opened again before Glossa can listen to it. Close the tab, reopen it (Ctrl+Shift+T, or ⌘⇧T on a Mac), then press Transcribe again.';

async function tabStream(tabId: number): Promise<string> {
  try {
    return await browser.tabCapture.getMediaStreamId({ targetTabId: tabId });
  } catch (error) {
    if (error instanceof Error && error.message.includes('has not been invoked')) throw new Error(REOPEN_TAB);
    throw error;
  }
}

export function isYouTube(url: string | undefined): boolean {
  try {
    return !!url && /(^|\.)youtube\.com$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** The video a YouTube page is about, or null on its other pages and elsewhere. */
export function youTubeVideo(url: string | undefined): string | null {
  if (!url || !isYouTube(url)) return null;
  const { pathname, searchParams } = new URL(url);
  return pathname === '/watch' ? searchParams.get('v') : null;
}

/** Answered by Glossa on a YouTube page, so that one without it can be told apart. */
export const PING = { glossaPing: true } as const;
/** Answered there with `youTubeVideo` of the page's address, which the browser may not tell the background. */
export const WHICH_VIDEO = { glossaVideo: true } as const;

/** Answered there with the language that YouTube's own captions say is spoken, or null. */
export const WHICH_LANGUAGE = { glossaLanguage: true } as const;

/** Whether Glossa can find the spoken language by itself: with the finder, for a speech pack (Chrome's engine has to be told). */
export async function findsLanguage(settings: Settings): Promise<boolean> {
  return !settings.chromeSpeech && (await isPackInstalled(LANGUAGE_FINDER));
}

/** The language that YouTube's captions say is spoken in the tab, or empty. Cheaper and surer than listening. */
export async function captionLanguage(tab: Browser.tabs.Tab): Promise<string> {
  if (tab.id === undefined || !isYouTube(tab.url)) return '';
  const answer: unknown = await browser.tabs.sendMessage(tab.id, WHICH_LANGUAGE, { frameId: 0 }).catch(() => null);
  return typeof answer === 'string' ? answer : '';
}

/**
 * A YouTube tab that was open while Glossa was installed, updated or reloaded has none of it, and what is sent
 * there is dropped without a word. Reloading the tab once brings it back.
 */
async function ensureOnYouTube(tabId: number): Promise<void> {
  const answers = () => browser.tabs.sendMessage(tabId, PING).then((answer) => answer === true, () => false);
  if (await answers()) return;
  await browser.tabs.reload(tabId);
  for (let tries = 0; tries < 200; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (await answers()) return;
  }
  throw new Error('Glossa couldn’t start on this page. Reload the tab and try again.');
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
 * already be granted, except on YouTube or with look-ahead. With `directSrc`, access to that file's server must be.
 * The background worker passes its own `asrStart`, since it can't message itself. With an empty `language`, Glossa
 * finds it: from YouTube's captions, or by listening.
 */
export async function startTranscribing(
  tab: Browser.tabs.Tab,
  settings: Settings,
  language: string,
  asrStart: (request: MessageMap['asrStart']['request']) => Promise<unknown> = (request) => sendMessage('asrStart', request),
  directSrc?: string | null,
): Promise<void> {
  const tabId = tab.id!;
  // Only what the viewer picked is remembered, not what Glossa finds.
  if (language && !tab.incognito) void rememberSpokenLanguage(tab.url, language);
  if (language && settings.spokenLanguage && language !== settings.spokenLanguage) void updateSettings({ spokenLanguage: language });
  if (isYouTube(tab.url)) await ensureOnYouTube(tabId);
  language ||= await captionLanguage(tab);
  if (!language && !(await findsLanguage(settings))) throw new Error('Pick the language spoken in this video first, in Glossa’s toolbar button.');
  // Without one, the session looks for it once the language is known, or offers the download.
  const pack = language ? (await installedSpeechPack(language))?.id : '';
  if (usesLookAhead(tab, settings, directSrc) && (pack || !settings.chromeSpeech)) {
    if (directSrc) {
      await startOnTab(tabId);
      await asrStart({ tabId, source: { from: 'file', src: directSrc }, language, pack: pack ?? '' });
    } else await asrStart({ tabId, source: { from: 'player' }, language, pack: pack ?? '' });
    return;
  }
  if (import.meta.env.FIREFOX) {
    // No tab capture: the page's own copy of Glossa hears the video.
    if (!isYouTube(tab.url)) await startOnTab(tabId);
    await asrStart({ tabId, source: { from: 'page' }, language, pack: pack ?? '' });
    return;
  }
  let source: AudioSource = { from: 'page' };
  try {
    source = { from: 'tab', streamId: await tabStream(tabId) };
  } catch (error) {
    // On YouTube, the page's own copy of Glossa can hear the video, with no permission and no need to open the tab again.
    if (!isYouTube(tab.url)) throw error;
  }
  // Other sites need Glossa's overlay started first.
  if (!isYouTube(tab.url)) await startOnTab(tabId);
  const phrases = settings.chromeSpeech ? speechPhrases(tab.title, await getVocab(), language) : undefined;
  await asrStart({ tabId, source, language, pack: (settings.chromeSpeech ? CHROME_SPEECH : pack) ?? '', phrases });
}

/**
 * Transcribes a YouTube video that started playing, for `autoTranscribe`. Nobody clicked Glossa, so there's no tab
 * capture: the sound comes from the page, or from what the player has loaded (look-ahead). An empty `language` is found by
 * listening. Says whether anything here can recognise the language.
 */
export async function startByItself(
  { tabId, title }: { tabId: number; title: string },
  settings: Settings,
  language: string,
  asrStart: (request: MessageMap['asrStart']['request']) => Promise<unknown>,
): Promise<boolean> {
  if (!language) {
    // Videos in the viewer's own language need no lines.
    await asrStart({ tabId, source: { from: settings.lookAhead ? 'player' : 'page' }, language, pack: '', unwanted: baseLanguage(settings.nativeLanguage) });
    return true;
  }
  const pack = (await installedSpeechPack(language))?.id;
  if (settings.lookAhead && pack) {
    await asrStart({ tabId, source: { from: 'player' }, language, pack });
    return true;
  }
  const chrome = !import.meta.env.FIREFOX && settings.chromeSpeech;
  if (!pack && !chrome) return false;
  const phrases = chrome ? speechPhrases(title, await getVocab(), language) : undefined;
  await asrStart({ tabId, source: { from: 'page' }, language, pack: (chrome ? CHROME_SPEECH : pack) ?? '', phrases });
  return true;
}
