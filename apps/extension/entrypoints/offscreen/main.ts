import { browser } from '#imports';
import { japaneseReadings } from '@/lib/japanese-readings';
import { isOffscreenEnvelope, type OffscreenReply, type WorkerReply, type WorkerRequest } from '@/lib/on-device';
import { isAheadAudio, isAheadPlayhead, type AsrEnvelope, type AsrEvent } from '@/lib/asr';
import { AsrSession } from '@/lib/asr-capture';
import { CHROME_SPEECH, ChromeSpeechSession } from '@/lib/chrome-speech';
import { speakWithPack } from '@/lib/tts-player';

/**
 * Hosts the worker that runs Glossa's on-device model (entrypoints/llm-worker.ts) and relays the
 * background worker's requests to it. Service workers can't start workers themselves, and would drop
 * the model from GPU memory whenever the browser stops them.
 */

const worker = new Worker(browser.runtime.getURL('/llm-worker.js'));
const pending = new Map<number, (reply: OffscreenReply) => void>();
let nextId = 0;

worker.onmessage = (event: MessageEvent<WorkerReply>) => {
  pending.get(event.data.id)?.(event.data.reply);
  pending.delete(event.data.id);
};
worker.onerror = (event) => {
  // The worker failed to start or crashed: fail everything waiting on it.
  for (const resolve of pending.values()) resolve({ ok: false, error: `The on-device model stopped: ${event.message}` });
  pending.clear();
};

let asr: AsrSession | ChromeSpeechSession | null = null;
/** The voice detector's weights, which ship inside the extension (scripts/fetch-model-libs.mjs downloads them for the build). */
let voice: Promise<ArrayBuffer> | undefined;

function voiceWeights(): Promise<ArrayBuffer> {
  return (voice ??= fetch(new URL('/vad/silero_vad_16k.safetensors', location.href)).then((response) => response.arrayBuffer()));
}

function tellTab(tabId: number, event: AsrEvent): void {
  void browser.runtime.sendMessage({ glossaAsr: true, tabId, event } satisfies AsrEnvelope).catch(() => {});
}

async function startAsr(
  tabId: number,
  streamId: string | undefined,
  src: string | undefined,
  language: string,
  pack: string,
  notice?: string,
  phrases?: string[],
): Promise<void> {
  const weights = await voiceWeights();
  asr?.stop();
  const emit = (event: AsrEvent) => tellTab(tabId, event);
  const onEnd = () => {
    if (asr === session) asr = null;
  };
  // Look-ahead (no stream id) feeds decoded audio, which only the Whisper session takes.
  const session = pack === CHROME_SPEECH && streamId ? new ChromeSpeechSession(tabId, emit, onEnd) : new AsrSession(tabId, emit, onEnd, weights);
  asr = session;
  (session instanceof ChromeSpeechSession ? session.start(streamId!, language, phrases) : session.start(streamId, language, pack, notice, src)).catch((error: unknown) => {
    tellTab(tabId, { kind: 'error', message: error instanceof Error ? error.message : String(error) });
    session.stop();
  });
}

browser.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (sender.id !== browser.runtime.id) return;
  // Look-ahead audio comes straight from the YouTube tab's content script, in order; only that tab's is used.
  if (isAheadAudio(message)) {
    if (asr instanceof AsrSession && asr.tabId === sender.tab?.id) asr.feed(message);
    return;
  }
  if (isAheadPlayhead(message)) {
    if (asr instanceof AsrSession && asr.tabId === sender.tab?.id) asr.setPlayhead(message.time);
    return;
  }
  if (!isOffscreenEnvelope(message)) return;
  const { request } = message;
  if (request.type === 'readings') {
    japaneseReadings(request.text).then(
      (data) => sendResponse({ ok: true, data } satisfies OffscreenReply),
      (error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) } satisfies OffscreenReply),
    );
    return true;
  }
  if (request.type === 'speak') {
    speakWithPack(request.pieces).then(
      () => sendResponse({ ok: true, data: null } satisfies OffscreenReply),
      (error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) } satisfies OffscreenReply),
    );
    return true;
  }
  if (request.type === 'asr-start') {
    // The tab sends look-ahead audio once it has the answer, so the session has to exist by then.
    startAsr(request.tabId, request.streamId, request.src, request.language, request.pack, request.notice, request.phrases).then(
      () => sendResponse({ ok: true, data: null } satisfies OffscreenReply),
      (error: unknown) => sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) } satisfies OffscreenReply),
    );
    return true;
  }
  if (request.type === 'asr-hold') {
    if (asr instanceof AsrSession) asr.hold = request.hold;
    sendResponse({ ok: true, data: null } satisfies OffscreenReply);
    return;
  }
  if (request.type === 'asr-stop') {
    asr?.stop();
    sendResponse({ ok: true, data: null } satisfies OffscreenReply);
    return;
  }
  const id = nextId++;
  pending.set(id, sendResponse);
  worker.postMessage({ id, request } satisfies WorkerRequest);
  return true;
});
