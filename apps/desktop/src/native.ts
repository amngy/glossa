import { invoke } from '@tauri-apps/api/core';
import { emitTo, listen } from '@tauri-apps/api/event';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import type { AsrEvent } from '@/lib/asr';
import { getSettings } from '@/lib/settings';
import type { HistoryChange } from './history';
import type { MediaControls, MediaState } from './player';

/** Calls into the Rust side (src-tauri/src). */

/** Choices only the desktop app has; the rest is in the extension's settings. */
export interface DesktopPrefs {
  /** `apps`: every app but Glossa. `device`: all that the default output device plays. */
  source: 'apps' | 'device';
  /** Recognise speech on the processor even if there's a graphics card for it. */
  processor: boolean;
  /** Correct the lines with the second model, if it's downloaded. */
  second: boolean;
  /** Take music out of the sound before recognising it, if the model for that is downloaded. */
  cleaner: boolean;
  /** Start a new line when someone else speaks (NVIDIA graphics). */
  speakers: boolean;
  /** Start listening when Glossa opens. */
  autoStart: boolean;
  /** The screen the subtitles are on; empty for the main one. */
  screen: string;
  /** Brings the keyboard to the overlay to look up a word, from any app; empty for none. */
  lookupShortcut: string;
}

const PREFS_KEY = 'glossa-desktop:prefs';
const DEFAULT_PREFS: DesktopPrefs = { source: 'apps', processor: false, second: true, cleaner: false, speakers: false, autoStart: true, screen: '', lookupShortcut: 'super+alt+KeyE' };

export function getPrefs(): DesktopPrefs {
  try {
    return { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<DesktopPrefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function updatePrefs(patch: Partial<DesktopPrefs>): DesktopPrefs {
  const next = { ...getPrefs(), ...patch };
  localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  return next;
}

export interface SpeechStatus {
  supported: boolean;
  listening: boolean;
  /** What's being downloaded now; one part at a time. */
  downloading: SpeechPart | null;
  /** Speech can be recognised with what's downloaded, if only on the processor. */
  ready: boolean;
  /** Bytes still to download for the best this PC can do. */
  missingBytes: number;
  /** Bytes still to download for the second model. */
  secondMissingBytes: number;
  /** The same for the one for Japanese. */
  japaneseMissingBytes: number;
  /** Bytes still to download for taking music out of the sound. */
  cleanerMissingBytes: number;
  /** Bytes still to download for telling speakers apart. */
  speakersMissingBytes: number;
  /** The graphics that can recognise speech. `other`: AMD or Intel. */
  graphics: { kind: 'none' } | { kind: 'nvidia' } | { kind: 'other'; name: string };
  /** Where speech is recognised, once it has been loaded. */
  running: { graphics: boolean; secondGraphics: boolean | null; problem: string | null } | null;
  /** Why AMD or Intel graphics aren't used, once they've been tried. */
  graphicsProblem: string | null;
  /** Where the engine and the model are kept. */
  folder: string;
  /** What's in that folder, in bytes. */
  usedBytes: number;
  /** A scripted demo plays instead of the PC's sound (GLOSSA_DEMO, see the README). */
  demo: boolean;
}

export const speechStatus = () => invoke<SpeechStatus>('speech_status');
/** What can be downloaded: the engine with its model, the second model (Japanese has its own), the one that takes music out of the sound, or the one that tells speakers apart. */
export type SpeechPart = 'speech' | 'second' | 'japanese' | 'cleaner' | 'speakers';
export const downloadSpeech = (part: SpeechPart) => invoke<void>('speech_download', { part });
/** Stops listening and removes what speech recognition downloaded. */
export const deleteSpeech = () => invoke<void>('speech_delete');
/** Has the next start try the AMD or Intel graphics again. */
export const retryGraphics = () => invoke<void>('speech_retry_graphics');
export const cancelSpeechDownload = () => invoke<void>('speech_cancel_download');
export const onSpeechProgress = (listener: (progress: { done: number; total: number }) => void) =>
  listen<{ done: number; total: number }>('speech-progress', (event) => listener(event.payload));

/** Listens to the PC's sound in the language chosen in Settings. Again while listening: starts over with the current choices. */
export async function startListening(): Promise<void> {
  const { spokenLanguage } = await getSettings();
  if (!spokenLanguage) throw new Error('Choose the language you listen to in Glossa’s settings.');
  const { source, processor, second, cleaner, speakers } = getPrefs();
  await invoke('listen_start', { language: spokenLanguage, source, processor, second, cleaner, speakers });
}
export const stopListening = () => invoke<void>('listen_stop');
export const onAsr = (listener: (event: AsrEvent) => void) => listen<AsrEvent>('asr', (event) => listener(event.payload));
export const onToggleListening = (listener: () => void) => listen('toggle-listening', () => listener());

/** Puts the overlay on this screen (or the main one). */
export const useScreen = (screen: string) => invoke<void>('screen_use', { screen });
export const onScreen = (listener: (screen: string) => void) => listen<string>('screen', (event) => listener(event.payload));

/** The mouse moved: where it is, in physical pixels from the overlay's corner. */
export const onMouse = (listener: (at: [x: number, y: number]) => void) => listen<[number, number]>('mouse', (event) => listener(event.payload));

/** The history window's lines come from the overlay window, which hears them. They're never written to a file. */
export const sendHistory = (change: HistoryChange) => emitTo('history', 'history', change);
export const onHistory = (listener: (change: HistoryChange) => void) => listen<HistoryChange>('history', (event) => listener(event.payload));
export const askForHistory = () => emitTo('overlay', 'history-asked');
export const onHistoryAsked = (listener: () => void) => listen('history-asked', () => listener());
export const clearHistory = () => emitTo('overlay', 'history-clear');
export const onHistoryClear = (listener: () => void) => listen('history-clear', () => listener());

/** Reserves this shortcut for Glossa in every app, or none. Fails if another app has it. */
export const reserveShortcut = (shortcut: string | null) => invoke<void>('keyboard_reserve', { shortcut });
export const shortcutAvailable = (shortcut: string) => invoke<boolean>('keyboard_available', { shortcut });
/** The shortcut was pressed; the overlay has the keyboard now. */
export const onLookupKey = (listener: () => void) => listen('lookup-key', () => listener());
/** Gives the keyboard back to the app that had it. */
export const giveKeyboardBack = () => invoke<void>('keyboard_give_back');

interface MediaNews {
  state: MediaState;
  /** What the pause number `turn` paused plays again. */
  resumed: boolean;
  turn: number;
  inFront: string;
}

/**
 * The system's media controls, for pausing whatever plays. The app's side looks what plays and sends it when it
 * changes (`onChange` is called then), while `watch` is on.
 */
export async function followMedia(onChange: () => void): Promise<MediaControls> {
  let news: MediaNews | null = null;
  let turn = 0;
  await listen<MediaNews>('media', (event) => {
    news = event.payload;
    onChange();
  });
  return {
    pause: () => invoke<boolean>('media_pause', { turn: ++turn }),
    resume: () => invoke<void>('media_resume'),
    watch: (on) => {
      news = null;
      void invoke('media_watch', { on });
    },
    // News from before the last pause says nothing about it.
    news: () => news && { ...news, resumed: news.resumed && news.turn === turn },
  };
}

/**
 * Whether a request goes to another server. On Windows the page's own calls to the Rust side are requests
 * to http://ipc.localhost; sent through the Rust side, each would need another such call, without end.
 */
export function isExternal(url: string, origin: string): boolean {
  if (!/^https?:\/\//i.test(url)) return false;
  const target = new URL(url);
  return target.origin !== origin && target.hostname !== 'ipc.localhost';
}

const LOOPBACK = 'localhost,127.0.0.0/8,::1';
const isLoopback = (url: string) => /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(new URL(url).hostname);
/**
 * Keeps a request to this PC on this PC. The Rust side would send it to a proxy that's set in Windows, unlike
 * browsers. It can't be told "no proxy", only another one; this one is never asked.
 */
const NO_PROXY = { all: { url: 'http://127.0.0.1:9', noProxy: LOOPBACK } };

/**
 * Sends the page's requests to other servers (translators, AI models, Wiktionary) through the Rust side.
 * The app's own pages have an origin no server expects, so browsers' cross-origin rules would block most
 * of them; the requests themselves are the same as the extension's.
 *
 * They say no origin, like any program's on the PC. The app's own (http://tauri.localhost on Windows) is one
 * Ollama refuses with a 403.
 */
export function routeFetchThroughApp(): void {
  const pageFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!isExternal(url, location.origin)) return pageFetch(input, init);
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    // An empty one takes it out (Cargo feature `unsafe-headers` of tauri-plugin-http).
    headers.set('Origin', '');
    return tauriFetch(input, { ...init, headers, ...(isLoopback(url) && { proxy: NO_PROXY }) });
  };
}

export interface ExtensionStatus {
  /** This build of the app carries the browser extension. */
  included: boolean;
  /** Its files are in `folder`. Whether a browser uses them can't be told from here. */
  unpacked: boolean;
  folder: string;
  browsers: { id: string; name: string }[];
  /** This build carries the file for Firefox, signed by Mozilla. */
  firefox: boolean;
}

export const extensionStatus = () => invoke<ExtensionStatus>('extension_status');
/** Puts the extension's files in their folder; updates them if they're there. */
export const unpackExtension = () => invoke<void>('extension_unpack');
/** Opens the signed file in Firefox. `opened` is false if Firefox wasn't found; `path` is the file. */
export const openInFirefox = () => invoke<{ path: string; opened: boolean }>('extension_open_firefox');
export const openBrowser = (id: string) => invoke<void>('extension_open_browser', { id });
