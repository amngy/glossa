import { errorMessage } from '@glossa/core';
import { browser } from '#imports';
import { AsrSession } from './asr-capture';
import { isAheadAudio, isAheadPlayhead, isPageAudio, type AsrEnvelope, type AsrEvent, type AsrRequest } from './asr';
import { CHROME_SPEECH, ChromeSpeechSession } from './chrome-speech';
import { japaneseReadings } from './japanese-readings';
import type { OffscreenMessage, OffscreenReply, OffscreenRequest, WorkerReply, WorkerRequest } from './on-device';
import { readPicture } from './picture-host';
import { speakWithPack } from './tts-player';

/**
 * Runs what needs a page and workers: the on-device model, speech recognition, Japanese readings and the offline
 * voice. In Chrome the page is the offscreen document, since the background is a service worker, which can't start
 * workers and would drop the model whenever the browser stops it. Firefox's background is a page itself.
 */

// ------------------------------------------------------------ on-device model (entrypoints/llm-worker.ts)

let llm: Worker | undefined;
const pending = new Map<number, (reply: OffscreenReply) => void>();
let nextId = 0;

function startLlm(): Worker {
  const worker = new Worker(browser.runtime.getURL('/llm-worker.js'));
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    pending.get(event.data.id)?.(event.data.reply);
    pending.delete(event.data.id);
  };
  worker.onerror = (event) => {
    // The worker failed to start or crashed: fail everything waiting on it.
    for (const resolve of pending.values()) resolve({ ok: false, error: `The on-device model stopped: ${event.message}` });
    pending.clear();
  };
  return worker;
}

async function askLlm(request: OffscreenRequest): Promise<unknown> {
  if (import.meta.env.FIREFOX) throw new Error('Glossa’s on-device model needs Chrome or Edge.');
  llm ??= startLlm();
  const reply = await new Promise<OffscreenReply>((resolve) => {
    const id = nextId++;
    pending.set(id, resolve);
    llm!.postMessage({ id, request } satisfies WorkerRequest);
  });
  if (!reply.ok) throw new Error(reply.error);
  return reply.data;
}

// ------------------------------------------------------------ speech recognition

let asr: AsrSession | ChromeSpeechSession | null = null;
/** Counts starts and stops, so that a start still waiting for the weights notices a later one. */
let turn = 0;
/** The tab that is listened to, from the moment that's asked for, and the YouTube video in it. */
let listening: { tabId: number; video: string | null } | null = null;
/** The voice detector's weights, which ship inside the extension (scripts/fetch-model-libs.mjs downloads them for the build). */
let voice: Promise<ArrayBuffer> | undefined;

function voiceWeights(): Promise<ArrayBuffer> {
  return (voice ??= fetch(new URL('/vad/silero_vad_16k.safetensors', location.href)).then((response) => response.arrayBuffer()));
}

async function startAsr({ tabId, source, language, pack, unwanted, phrases, video }: Extract<AsrRequest, { type: 'asr-start' }>, tell: (message: AsrEnvelope) => void): Promise<void> {
  const mine = ++turn;
  listening = { tabId, video: video ?? null };
  const weights = await voiceWeights();
  if (mine !== turn) return;
  asr?.stop(asr.tabId !== tabId);
  const emit = (event: AsrEvent) => tell({ glossaAsr: true, tabId, event });
  const onEnd = () => {
    if (asr === session) asr = null;
    if (mine === turn) listening = null;
  };
  const session = pack === CHROME_SPEECH ? new ChromeSpeechSession(tabId, emit, onEnd) : new AsrSession(tabId, emit, onEnd, weights);
  asr = session;
  (session instanceof ChromeSpeechSession ? session.start(source, language, phrases) : session.start(source, language, pack, unwanted)).catch((error: unknown) => {
    if (asr !== session) return; // stopped while it was starting
    emit({ kind: 'error', message: errorMessage(error) });
    session.stop();
  });
}

/** Audio and times that come straight from the tab's content script, in order; only the tab being transcribed is heard. */
export function hearTab(message: unknown, tabId: number | undefined): void {
  if (!asr || asr.tabId !== tabId) return;
  if (isPageAudio(message)) return asr.hear(message);
  if (!(asr instanceof AsrSession)) return;
  if (isAheadAudio(message)) asr.feed(message);
  else if (isAheadPlayhead(message)) asr.setPlayhead(message.time, message.restart);
}

/** Answers one request. `tell` gets what speech recognition has to say to the tab, at any later time. */
export async function runOnDevice(request: OffscreenMessage, tell: (message: AsrEnvelope) => void): Promise<unknown> {
  switch (request.type) {
    case 'readings':
      return japaneseReadings(request.text);
    case 'read-picture':
      return readPicture(request.image, request.all);
    case 'speak':
      return speakWithPack(request.pieces, request.slow);
    case 'asr-start':
      // The tab sends its audio once it has the answer, so the session has to exist by then.
      await startAsr(request, tell);
      return null;
    case 'asr-hold':
      if (asr && (request.tabId ?? asr.tabId) === asr.tabId) asr.hold = request.hold;
      return null;
    case 'asr-language':
      if (asr instanceof AsrSession && (request.tabId ?? asr.tabId) === asr.tabId) await asr.pickLanguage(request.language);
      return null;
    case 'asr-status':
      return listening?.tabId ?? null;
    case 'asr-stop':
      if (listening && request.tabId !== undefined && request.tabId !== listening.tabId) return null;
      if (listening && request.video && request.video === listening.video) return null;
      turn++;
      listening = null;
      asr?.stop();
      return null;
    default:
      return askLlm(request);
  }
}
