import { browser } from '#imports';
import { SPEECH_RATES, stretch } from '@glossa/core';
import type { TtsWorkerReply, TtsWorkerRequest } from './tts';

/**
 * Speaks in the offscreen document: the worker synthesizes, this plays. A new request replaces the one
 * before. Resolves once the first piece starts playing.
 *
 * Each line is synthesized once, at one speed. Slow stretches that sound without lowering the voice (`stretch`):
 * the model's own speed mostly lengthens the pauses, not the words. The last few lines are kept, so hearing one
 * again is immediate. Played through an AudioContext, as Firefox refuses an audio element here where the viewer
 * blocks autoplay (LibreWolf does).
 */
interface Line {
  key: string;
  /** In order. */
  pieces: { audio: Float32Array; sampleRate: number; slow?: Float32Array }[];
}

const heard = new Map<string, Line>();
const HEARD_MAX = 5;
let worker: Worker | undefined;
let job = 0;
/** The line the worker is synthesizing. */
let making: Line | undefined;
let context: AudioContext | undefined;
let sources: AudioBufferSourceNode[] = [];
let playAt = 0;
let playing: { line: Line; slow: boolean; next: number } | undefined;
let waiting: { resolve: () => void; reject: (error: Error) => void } | undefined;

function answer(error?: unknown): void {
  if (error === undefined) waiting?.resolve();
  else waiting?.reject(error instanceof Error ? error : new Error(String(error)));
  waiting = undefined;
}

/** Queues the pieces that are there and not yet queued, one after the other. */
function playReady(): void {
  if (!playing) return;
  context ??= new AudioContext();
  try {
    for (let piece; (piece = playing.line.pieces[playing.next]); playing.next++) {
      if (playing.slow && !piece.slow) {
        piece.slow = stretch(piece.audio, piece.sampleRate, SPEECH_RATES.pack.slowPlayback);
        // Scheduled in a task of its own: Firefox's audio clock stands still during one, so a piece started
        // after this work would be late, and the next one would overlap it.
        setTimeout(playReady);
        return;
      }
      const audio = playing.slow ? piece.slow! : piece.audio;
      const buffer = context.createBuffer(1, audio.length, piece.sampleRate);
      buffer.getChannelData(0).set(audio);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      playAt = Math.max(playAt, context.currentTime);
      source.start(playAt);
      playAt += buffer.duration;
      sources.push(source);
      answer();
    }
  } catch (error) {
    // Don't keep a line that can't be played.
    heard.delete(playing.line.key);
    if (making === playing.line) making = undefined;
    answer(error);
  }
}

function stop(): void {
  playing = undefined;
  for (const source of sources) source.stop();
  sources = [];
  playAt = 0;
}

function onReply({ data }: MessageEvent<TtsWorkerReply>): void {
  const line = making;
  if (data.id !== job || !line) return;
  if ('error' in data) {
    making = undefined;
    if (playing?.line === line) answer(new Error(data.error));
    return;
  }
  line.pieces.push({ audio: data.audio, sampleRate: data.sampleRate });
  if (data.last) {
    making = undefined;
    heard.set(line.key, line);
    if (heard.size > HEARD_MAX) heard.delete(heard.keys().next().value!);
  }
  if (playing?.line === line) playReady();
}

function startWorker(): Worker {
  const next = new Worker(browser.runtime.getURL('/tts-worker.js'));
  next.onmessage = onReply;
  next.onerror = (event) => {
    answer(new Error(`The extra voice stopped: ${event.message}`));
    making = undefined;
    next.terminate();
    worker = undefined;
  };
  return next;
}

/** Has the worker synthesize `pieces`, dropping what it was doing. No pieces: it only drops that. */
function synthesize(pieces: string[]): void {
  worker ??= startWorker();
  worker.postMessage({ id: ++job, pieces, speed: SPEECH_RATES.pack.speed } satisfies TtsWorkerRequest);
}

export function speakWithPack(pieces: string[], slow = false): Promise<void> {
  answer(); // the press before is replaced, not failed
  stop();
  const key = pieces.join('');
  // The one being synthesized counts too: Slow pressed right after Listen waits for the same sound.
  let line = heard.get(key) ?? (making?.key === key ? making : undefined);
  if (!line) {
    line = { key, pieces: [] };
    synthesize(pieces);
    making = line; // once it's on its way, so that a press never waits for a worker that didn't start
  } else if (making && making !== line) {
    making = undefined;
    synthesize([]);
  }
  playing = { line, slow, next: 0 };
  return new Promise((resolve, reject) => {
    waiting = { resolve, reject };
    playReady();
  });
}
