import { browser } from '#imports';
import { SPEECH_RATES } from '@glossa/core';
import type { TtsWorkerReply, TtsWorkerRequest } from './tts';

/**
 * Speaks in the offscreen document: the worker synthesizes, this plays. A new request replaces the one
 * before. Resolves once the first piece starts playing. The last few are kept, so hearing one again is immediate.
 */
type Piece = { audio: Float32Array; sampleRate: number };
const heard = new Map<string, Piece[]>();
const HEARD_MAX = 5;
let making: { key: string; pieces: Piece[] } | undefined;
let worker: Worker | undefined;
let context: AudioContext | undefined;
let sources: AudioBufferSourceNode[] = [];
let current = 0;
let playAt = 0;
let waiting: { resolve: () => void; reject: (error: Error) => void } | undefined;

function onReply({ data }: MessageEvent<TtsWorkerReply>): void {
  if (data.id !== current || !context) return;
  if ('error' in data) {
    waiting?.reject(new Error(data.error));
    waiting = undefined;
    return;
  }
  try {
    play(context, data.audio, data.sampleRate);
    remember(data, data.last);
    waiting?.resolve();
  } catch (error) {
    making = undefined; // a piece is missing: don't keep the rest
    waiting?.reject(error instanceof Error ? error : new Error(String(error)));
  }
  waiting = undefined;
}

function remember({ audio, sampleRate }: Piece, last: boolean): void {
  if (!making) return;
  making.pieces.push({ audio, sampleRate });
  if (!last) return;
  heard.set(making.key, making.pieces);
  if (heard.size > HEARD_MAX) heard.delete(heard.keys().next().value!);
  making = undefined;
}

function play(context: AudioContext, audio: Float32Array, sampleRate: number): void {
  const buffer = context.createBuffer(1, audio.length, sampleRate);
  buffer.getChannelData(0).set(audio);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  playAt = Math.max(playAt, context.currentTime);
  source.start(playAt);
  playAt += buffer.duration;
  sources.push(source);
}

export function speakWithPack(pieces: string[], slow = false): Promise<void> {
  waiting?.resolve(); // replaced, not failed
  for (const source of sources) source.stop();
  sources = [];
  playAt = 0;
  context ??= new AudioContext();
  const speed = SPEECH_RATES.pack[slow ? 'slow' : 'normal'];
  const key = `${speed}|${pieces.join('')}`;
  const id = ++current;
  making = undefined;
  const before = heard.get(key);
  if (before) {
    // Nothing to say, but the worker stops synthesizing what was asked before.
    worker?.postMessage({ id, pieces: [], speed } satisfies TtsWorkerRequest);
    for (const { audio, sampleRate } of before) play(context, audio, sampleRate);
    return Promise.resolve();
  }
  making = { key, pieces: [] };
  if (!worker) {
    worker = new Worker(browser.runtime.getURL('/tts-worker.js'));
    worker.onmessage = onReply;
    worker.onerror = (event) => {
      waiting?.reject(new Error(`The extra voice stopped: ${event.message}`));
      waiting = undefined;
      worker?.terminate();
      worker = undefined;
    };
  }
  return new Promise((resolve, reject) => {
    waiting = { resolve, reject };
    worker!.postMessage({ id, pieces, speed } satisfies TtsWorkerRequest);
  });
}
