import { storage } from '#imports';
import { baseLanguage } from '@glossa/core';
import { isSealed, seal, unseal, type Sealed } from './key-box';
import { DEFAULT_ON_DEVICE_MODEL } from './on-device-models';

/** Where translations of words and lines come from. */
export type TranslatorChoice = 'browser' | 'ai' | 'libretranslate' | 'deepl';
/**
 * - `built-in`: the browser's own model (Gemini Nano in Chrome)
 * - `on-device`: Glossa's downloadable model, run on the GPU (see on-device-models.ts)
 * - `openai-compatible`: Ollama, LM Studio or any server with an OpenAI-style API
 */
export type AiProvider = 'none' | 'built-in' | 'on-device' | 'anthropic' | 'openai-compatible';
export type TranslationDisplay = 'show' | 'blur' | 'hide';
/**
 * When transcribed Japanese, Korean or Hindi speech gets a gloss in the speaker's order (#46):
 * `pending` while the fluent translation can't be final yet (the line is still spoken or its
 * translation is loading), `always` under every line too.
 */
export type SourceGloss = 'off' | 'pending' | 'always';

/** What a screen reader says by itself when a line shows: nothing, the line, or its translation. */
export type AnnounceLines = 'off' | 'original' | 'translation';

/** How the subtitle lines look (components/overlay/subtitle-styles.ts). */
export type SubtitleStyle = 'marble' | 'glass' | 'cinema' | 'papyrus' | 'vase';

/** Highest the subtitles can be moved, in percent of the video's height, so they stay on screen. */
export const MAX_SUBTITLE_POSITION = 80;
/** Subtitles dragged to the edge of the screen, which only the desktop app allows. Below any real distance to it. */
export const SCREEN_EDGE_POSITION = -60;

export interface Settings {
  enabled: boolean;
  /** Language that translations and explanations are written in. */
  nativeLanguage: string;
  /** The language spoken in videos Glossa transcribes; empty: Glossa finds it by listening (the desktop app needs one). */
  spokenLanguage: string;
  /** What the viewer mostly watches, as named in the setup; empty for "not sure". For downloading ahead. */
  usualLanguage: string;
  /** The setup found a slow computer, so the small speech pack is suggested instead of the large ones. */
  slowComputer: boolean;
  /** Transcribe ahead of the playhead (#44): on YouTube from the audio the player has buffered, elsewhere from a plain video file. Experimental. */
  lookAhead: boolean;
  /** Start transcribing YouTube videos by themselves, unless they have written subtitles in the spoken language. */
  autoTranscribe: boolean;
  /** With look-ahead, pause briefly (at most 1.5 s) when the next line isn't recognised yet. */
  waitForLines: boolean;
  /** Seconds to sit behind the live edge when transcribing a live stream with look-ahead, so there is audio to read ahead. 0: off. */
  liveDelay: number;
  /** Recognise speech with Chrome's on-device engine instead of a speech pack. Off until the viewer opts in. */
  chromeSpeech: boolean;
  translator: TranslatorChoice;
  libreTranslateUrl: string;
  ai: {
    provider: AiProvider;
    /** Empty means the provider's default. */
    model: string;
    /** For OpenAI-compatible servers, e.g. Ollama at http://localhost:11434/v1. */
    baseUrl: string;
    /** Size of the on-device model, an id from ON_DEVICE_MODELS. */
    onDeviceModel: string;
  };
  translationDisplay: TranslationDisplay;
  /** With transcribed speech, also translate the line kept above the current one. */
  translatePrevious: boolean;
  sourceGloss: SourceGloss;
  pauseOnHover: boolean;
  autoPause: boolean;
  /** Underline words that are neither saved nor marked as known, so new ones stand out. */
  markNewWords: boolean;
  /** Show the picked word's translation right under it, as well as in the card. */
  wordMeaning: boolean;
  /** Readings over the line: pinyin for Chinese, furigana or romaji (from the Japanese readings pack) for Japanese. */
  showReadings: boolean;
  /** How Japanese readings are written: kana over the kanji, or romaji over each word. */
  japaneseReadings: 'kana' | 'romaji';
  /** Size of the subtitles; above 1, the word card and the toolbar grow with them. */
  fontScale: number;
  subtitleStyle: SubtitleStyle;
  /** The viewer's own colours as `#rrggbb`; empty for the style's. */
  textColor: string;
  panelColor: string;
  /** How solid the panel behind the subtitles is, from 0 (none) to 1. */
  panelOpacity: number;
  /** Black and white instead of the style's colours. Also on when the system asks for more contrast. */
  highContrast: boolean;
  announceLines: AnnounceLines;
  /** How far the subtitles are raised from their usual spot at the bottom, in percent of the video's height. */
  subtitlePosition: number;
  /** In the list of all lines, blur those still to come, which could give the story away. */
  hideUpcoming: boolean;
}

/**
 * API keys are stored apart from preferences so code that only needs
 * preferences (like the in-page overlay) never loads them. Only the
 * background worker reads this; the extension's settings page asks it for them, to show them for editing.
 * They're encrypted (key-box.ts), except in the desktop app, where the system's credential store does that.
 */
export interface Secrets {
  anthropicApiKey: string;
  openaiCompatibleApiKey: string;
  deeplApiKey: string;
  libreTranslateApiKey: string;
  /**
   * The servers that the keys above were typed for ("https://example.com", or '' if there was no address yet).
   * The addresses are among the settings, which web pages' processes can change; a key only goes to its own server.
   */
  openaiCompatibleServer?: string;
  libreTranslateServer?: string;
}

/** The keys for servers whose address the viewer types. */
export type ServerKey = 'openaiCompatible' | 'libreTranslate';

const serverOf = (url: string): string => (/^https?:/i.test(url) && URL.canParse(url) ? new URL(url).origin : '');

/** The key to send to `url`: none if it was typed for another server. */
export function keyFor(which: ServerKey, secrets: Secrets, url: string): string {
  const server = serverOf(url);
  return server && secrets[`${which}Server`] === server ? secrets[`${which}ApiKey`] : '';
}

/** What to store for a key that's typed while `url` is the server's address. */
export function typedKey(which: ServerKey, key: string, url: string): Partial<Secrets> {
  return { [`${which}ApiKey`]: key, [`${which}Server`]: serverOf(url) };
}

function defaultNativeLanguage(): string {
  return baseLanguage(globalThis.navigator?.language || 'en');
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  nativeLanguage: defaultNativeLanguage(),
  spokenLanguage: '',
  usualLanguage: '',
  slowComputer: false,
  lookAhead: false,
  autoTranscribe: false,
  waitForLines: true,
  liveDelay: 0,
  chromeSpeech: false,
  translator: 'browser',
  libreTranslateUrl: 'http://localhost:5000',
  ai: { provider: 'none', model: '', baseUrl: 'http://localhost:11434/v1', onDeviceModel: DEFAULT_ON_DEVICE_MODEL },
  translationDisplay: 'show',
  translatePrevious: true,
  sourceGloss: 'pending',
  pauseOnHover: true,
  autoPause: false,
  markNewWords: false,
  wordMeaning: true,
  showReadings: false,
  japaneseReadings: 'kana',
  fontScale: 1,
  subtitleStyle: 'marble',
  textColor: '',
  panelColor: '',
  panelOpacity: 0.92,
  highContrast: false,
  announceLines: 'off',
  subtitlePosition: 0,
  hideUpcoming: true,
};

/** Before any key is entered, and where the stored ones can't be read. */
export const EMPTY_SECRETS: Secrets = {
  anthropicApiKey: '',
  openaiCompatibleApiKey: '',
  deeplApiKey: '',
  libreTranslateApiKey: '',
};

const settingsItem = storage.defineItem<Partial<Settings>>('local:settings', { fallback: {} });
const secretsItem = storage.defineItem<Partial<Secrets> | Sealed>('local:secrets', { fallback: {} });

/** Fills in fields added in newer versions so stored settings never miss a key. */
function withDefaults(stored: Partial<Settings> | null): Settings {
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    ai: { ...DEFAULT_SETTINGS.ai, ...stored?.ai },
  };
}

/** Whether Glossa has run in this profile before. */
export const hasStoredSettings = async (): Promise<boolean> => Object.keys((await settingsItem.getValue()) ?? {}).length > 0;

export async function getSettings(): Promise<Settings> {
  return withDefaults(await settingsItem.getValue());
}

export async function updateSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch };
  await settingsItem.setValue(next);
  return next;
}

export function watchSettings(callback: (settings: Settings) => void): () => void {
  return settingsItem.watch((value) => callback(withDefaults(value)));
}

export async function getSecrets(): Promise<Secrets> {
  const stored = await secretsItem.getValue();
  const secrets = { ...EMPTY_SECRETS, ...(isSealed(stored) ? await unseal<Partial<Secrets>>(stored) : stored) };
  // Stored by an earlier version, which sent a key to whatever address was set.
  const { openaiCompatibleServer, libreTranslateServer } = secrets;
  if (openaiCompatibleServer !== undefined && libreTranslateServer !== undefined) return secrets;
  const settings = await getSettings();
  return {
    ...secrets,
    openaiCompatibleServer: openaiCompatibleServer ?? serverOf(settings.ai.baseUrl),
    libreTranslateServer: libreTranslateServer ?? serverOf(settings.libreTranslateUrl),
  };
}

let lastChange: Promise<void> = Promise.resolve();

/** One after another: each change starts from what the one before stored. */
export function updateSecrets(patch: Partial<Secrets>): Promise<void> {
  lastChange = lastChange.catch(() => {}).then(async () => {
    const secrets = { ...(await getSecrets()), ...patch };
    await secretsItem.setValue((import.meta.env.DESKTOP ? null : await seal(secrets)) ?? secrets);
  });
  return lastChange;
}

/** Encrypts keys that an earlier version stored as they were, and notes which servers they're for. When Glossa starts. */
export async function sealStoredSecrets(): Promise<void> {
  const stored = await secretsItem.getValue();
  if (isSealed(stored) || !Object.values(stored).some(Boolean)) return;
  if (!import.meta.env.DESKTOP || stored.openaiCompatibleServer === undefined) await updateSecrets({});
}
