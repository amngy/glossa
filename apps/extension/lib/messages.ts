import { browser } from '#imports';
import type { DictionaryEntry, ExplainRequest, FoundRow, GlossRequest, LinesRequest, AnswerRequest, VideoAnswer, ReadingToken, SpeechSegment, TranslationRequest, WordChange } from '@glossa/core';
import type { AsrStatus } from './asr';
import type { OnDeviceStatus } from './on-device';
import type { Secrets } from './settings';
import type { TranslatorStatus } from './translation-models';
import type { SharingStatus } from './word-sync';

/** The typefaces of the overlay, by file name in assets/fonts. */
export type OverlayFont = 'commissioner' | 'literata';

/** Requests that pages and content scripts send to the background worker. Those a content script may send are in `FOR_WEB_PAGES`. */
export interface MessageMap {
  translate: { request: TranslationRequest; response: string };
  /** Lines that follow each other, in one request to the AI model. Null if it can't do that; then ask line by line. */
  translateLines: { request: LinesRequest; response: string[] | null };
  lookup: { request: { word: string; lang: string; /** Language for the definitions. */ to: string }; response: DictionaryEntry[] };
  /** The same lookup, answered by the configured AI model. */
  lookupAi: { request: { word: string; lang: string }; response: DictionaryEntry[] };
  explain: { request: ExplainRequest; response: string };
  /** Ask the video: the lines that may answer a question and, from some AIs, a written answer. */
  askVideo: { request: Omit<AnswerRequest, 'answerIn'>; response: VideoAnswer };
  /** Glosses pieces of a sentence in the speaker's order, with the configured AI model. */
  gloss: { request: GlossRequest; response: string[] };
  /** Runs a tiny request against the configured AI provider. */
  testAi: { request: null; response: string };
  /** The models that an OpenAI-compatible server has; `status` is the server's error, if it answered at all. */
  aiModels: { request: { baseUrl: string; apiKey: string }; response: { state: 'found'; names: string[] } | { state: 'failed'; status?: number } };
  /** Runs a tiny request against the configured translator. */
  testTranslator: { request: null; response: string };
  /** Saves, removes or marks words. */
  changeWords: { request: WordChange; response: null };
  /** Brings the words shared between the extension and the desktop app up to date. */
  syncWords: { request: null; response: SharingStatus };
  /** Firefox: whether Glossa's own translator has the models for these languages (lib/translation-models.ts). */
  translatorStatus: { request: { from: string; to: string }; response: TranslatorStatus };
  /** Firefox: translates with them. `sentence` is the line a single word is in. */
  translatorTranslate: { request: { from: string; to: string; text: string; sentence?: string }; response: string };
  /** The file of one of the overlay's typefaces, as base64 (lib/overlay-font.ts). */
  font: { request: { name: OverlayFont }; response: string };
  /** Opens Glossa's settings, in the extension at `page`: the part after the #, e.g. "packs". */
  openOptions: { request: { page?: string }; response: null };
  /** The on-device model, by id from ON_DEVICE_MODELS. */
  onDeviceStatus: { request: { model: string }; response: OnDeviceStatus };
  /** Starts the download; follow it with onDeviceStatus. */
  onDeviceDownload: { request: { model: string }; response: null };
  onDeviceDelete: { request: { model: string }; response: null };
  /** Whether the subtitle reader is installed, so the overlay can offer it. */
  pictureReady: { request: null; response: boolean };
  /** The rows of text in a PNG (data URL) of part of a video frame, in fractions of that part. */
  /** `all`: every piece of text, not only the biggest few. */
  readPicture: { request: { image: string; all?: boolean }; response: FoundRow[] };
  /** Readings for a line: furigana (Japanese, from the "Japanese readings" pack) or pinyin (Chinese). */
  readings: { request: { text: string; lang: string }; response: ReadingToken[] };
  /**
   * Reads text with the offline voice pack; in Firefox with a system voice if there is one. `pack` says that nothing
   * was read, but the pack would speak this language if it were installed, `offline` that the pack read it.
   */
  speak: { request: { text: string; lang: string; slow?: boolean }; response: { spoken: boolean; pack: boolean; offline?: boolean } };
  /** Does nothing. Firefox unloads the background page, and the offline voice with it, after half a minute without messages. */
  keepVoice: { request: Record<string, never>; response: null };
  /**
   * Starts recognising the speech in a tab's audio. `streamId` comes from tabCapture.getMediaStreamId;
   * without it, the YouTube page sends the audio its player has buffered (look-ahead), or, with `src`,
   * the offscreen document reads the audio of that video file ahead of the playhead, or, with `fromTab`, the page
   * captures its video's sound.
   */
  asrStart: { request: { tabId: number; streamId?: string; src?: string; fromTab?: boolean; language: string; pack: string; phrases?: string[] }; response: null };
  /**
   * From a YouTube page: transcribe it without being asked (`autoTranscribe`), in `language` or else the one last picked.
   * `no-speech-pack`: nothing here knows the language. `busy`: another tab that's playing is being transcribed.
   */
  asrAuto: { request: { language?: string; title: string; url: string }; response: 'started' | 'no-speech-pack' | 'busy' | 'off' };
  asrStop: { request: null; response: null };
  /** For the settings page. Only the background opens and closes the box that the keys are in (lib/key-box.ts). */
  getSecrets: { request: null; response: Secrets };
  updateSecrets: { request: Partial<Secrets>; response: null };
  /** Pauses recognition while the viewer replays a part that was already transcribed, or an ad plays. */
  asrHold: { request: { hold: boolean }; response: null };
  /** Starts the desktop companion if needed and returns its engines' names. Needs the nativeMessaging permission. */
  companionPing: { request: null; response: { engine: string; live?: string } };
  /** From the offscreen document: one utterance for the companion, `pcm` as from `encodePcm`. */
  companionTranscribe: { request: { pcm: string; language: string }; response: { language: string; segments: SpeechSegment[] } };
  asrStatus: { request: null; response: AsrStatus };
  /** Opens the tab again, which tab capture sometimes needs (see lib/transcribe.ts). */
  reopenTab: { request: { tabId: number }; response: null };
}

export type MessageType = keyof MessageMap;

/** What the overlay asks for. It runs in a web page's process, so everything else is only for Glossa's own pages. */
const FOR_WEB_PAGES: ReadonlySet<MessageType> = new Set<MessageType>([
  'translate', 'translateLines', 'lookup', 'lookupAi', 'explain', 'askVideo', 'gloss', 'changeWords', 'translatorStatus',
  'translatorTranslate', 'font', 'openOptions', 'pictureReady', 'readPicture', 'readings', 'speak', 'keepVoice', 'asrAuto', 'asrStop', 'asrHold', 'asrStatus',
]);
/** The overlay's own changes to the saved words; clearing them all or restoring a backup is up to the settings page. */
const isPageRequest = (type: MessageType, payload: unknown): boolean =>
  FOR_WEB_PAGES.has(type) && (type !== 'changeWords' || ['save', 'remove', 'set-known'].includes((payload as WordChange).type));
/** What works before the viewer has agreed to anything: the way to the question. */
const BEFORE_CONSENT: ReadonlySet<MessageType> = new Set<MessageType>(['openOptions']);

/** Whether a message comes from a content script instead of one of Glossa's own pages. The browser fills in the sender. */
export function fromWebPage(sender: unknown): boolean {
  const { tab, url } = sender as { tab?: unknown; url?: string };
  return url ? !url.startsWith(`${location.origin}/`) : !!tab;
}

interface Envelope {
  glossa: true;
  type: MessageType;
  payload: unknown;
}

type Reply = { ok: true; data: unknown } | { ok: false; error: string };

function isEnvelope(message: unknown): message is Envelope {
  return typeof message === 'object' && message !== null && (message as Envelope).glossa === true;
}

/** Error texts of programs on the computer can name its folders, and so the viewer. Pages can read what Glossa shows. */
export const withoutFolders = (text: string): string => text.replace(/(?:\b[a-z]:\\|\\\\|\/(?:home|users)\/)[^"'<>|\n]*/gi, '…');

export async function sendMessage<T extends MessageType>(
  type: T,
  payload: MessageMap[T]['request'],
): Promise<MessageMap[T]['response']> {
  const reply = (await browser.runtime.sendMessage({ glossa: true, type, payload } satisfies Envelope)) as
    | Reply
    | undefined;
  if (!reply) throw new Error('Glossa’s background worker did not respond. Try reloading the page.');
  if (!reply.ok) throw new Error(reply.error);
  return reply.data as MessageMap[T]['response'];
}

export type MessageHandlers = {
  /** `tabId` is the tab it came from, if from a page. */
  [T in MessageType]: (payload: MessageMap[T]['request'], tabId?: number) => Promise<MessageMap[T]['response']>;
};

/** `mayServePages` says whether web pages get answers at all yet. */
export function handleMessages(handlers: MessageHandlers, mayServePages: () => Promise<boolean> = async () => true): void {
  browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    if (sender.id !== browser.runtime.id || !isEnvelope(message)) return;
    const handler = handlers[message.type] as ((payload: unknown, tabId?: number) => Promise<unknown>) | undefined;
    if (!handler) return;
    const forPage = fromWebPage(sender);
    if (forPage && !isPageRequest(message.type, message.payload)) return;
    const allowed = forPage && !BEFORE_CONSENT.has(message.type) ? mayServePages() : Promise.resolve(true);
    allowed.then((yes) => {
      if (!yes) throw new Error('Glossa hasn’t started yet. Open its settings.');
      return handler(message.payload, forPage ? (sender as { tab?: { id?: number } }).tab?.id : undefined);
    }).then(
      (data) => sendResponse({ ok: true, data } satisfies Reply),
      (reason: unknown) => {
        const error = reason instanceof Error ? reason.message : String(reason);
        sendResponse({ ok: false, error: forPage ? withoutFolders(error) : error } satisfies Reply);
      },
    );
    return true; // keeps the channel open for the async response
  });
}
