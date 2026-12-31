import { browser } from '#imports';
import { SPEECH_RATES } from '@glossa/core';
import type { TtsWorkerReply, TtsWorkerRequest } from './tts';

/**
 * Speaks in the offscreen document: the worker synthesizes, this plays. A new request replaces the one
 * before. Resolves once the first piece starts playing.
 */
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
    waiting?.resolve();
  } catch (error) {
    waiting?.reject(error instanceof Error ? error : new Error(String(error)));
  }
  waiting = undefined;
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
  const id = ++current;
  return new Promise((resolve, reject) => {
    waiting = { resolve, reject };
    worker!.postMessage({ id, pieces, speed: SPEECH_RATES.pack[slow ? 'slow' : 'normal'] } satisfies TtsWorkerRequest);
  });
}
