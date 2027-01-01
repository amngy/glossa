import { browser } from '#imports';
import { LanguageFinder } from '@glossa/core';
import type { AsrWorkerReply, AsrWorkerRequest } from './asr';
import { LANGUAGE_FINDER } from './packs';

/** What the model takes. */
const SAMPLE_RATE = 16000;

interface Callbacks {
  /** The language was found, or turned out to be another one than found before. */
  onLanguage(language: string): void;
  /** It won't say any more. */
  onDone(): void;
  onError(message: string): void;
}

/** Finds the spoken language from the speech of a video, with the language finder in a worker of its own. */
export class LanguageListener {
  private readonly finder: LanguageFinder;
  private readonly worker: Worker;
  /** All the speech so far; the finder is done after two minutes of it. */
  private readonly speech: Float32Array[] = [];
  private heard = 0;
  private asking = false;
  private stopped = false;

  constructor(unwanted: string | undefined, private readonly on: Callbacks) {
    this.finder = new LanguageFinder(unwanted);
    this.worker = new Worker(browser.runtime.getURL('/asr-worker.js'));
    this.worker.onmessage = (event: MessageEvent<AsrWorkerReply>) => this.onReply(event.data);
    this.worker.onerror = (event) => this.fail(`Finding the language stopped: ${event.message}`);
    this.worker.postMessage({ type: 'load', pack: LANGUAGE_FINDER.id } satisfies AsrWorkerRequest);
  }

  /** It listened long enough and can't tell. */
  get gaveUp(): boolean {
    return this.finder.gaveUp;
  }

  /** Speech that ended. It's copied, since the recogniser takes the samples with it. */
  add(samples: Float32Array): void {
    if (this.stopped) return;
    this.speech.push(samples.slice());
    this.heard += samples.length;
    this.look();
  }

  /** Asks the model once there's enough speech. `unfinished`: what's being said right now, so that it needn't wait for a pause. */
  look(unfinished: Float32Array | null = null): void {
    if (this.stopped || this.asking) return;
    const pieces = unfinished ? [...this.speech, unfinished] : this.speech;
    const stretch = this.finder.next((this.heard + (unfinished?.length ?? 0)) / SAMPLE_RATE);
    if (!stretch) return;
    const from = stretch.from * SAMPLE_RATE;
    const samples = new Float32Array((stretch.to - stretch.from) * SAMPLE_RATE);
    let at = 0;
    for (const piece of pieces) {
      const part = piece.subarray(Math.max(0, from - at), Math.max(0, from + samples.length - at));
      if (part.length > 0) samples.set(part, Math.max(0, at - from));
      at += piece.length;
    }
    this.asking = true;
    this.worker.postMessage({ type: 'identify', id: 0, samples } satisfies AsrWorkerRequest, [samples.buffer]);
  }

  stop(): void {
    this.stopped = true;
    this.worker.terminate();
    this.speech.length = 0;
  }

  private fail(message: string): void {
    if (this.stopped) return;
    this.stop();
    this.on.onError(message);
  }

  private onReply(reply: AsrWorkerReply): void {
    if (this.stopped) return;
    if (reply.type === 'error') return this.fail(reply.message);
    if (reply.type !== 'identified') return;
    this.asking = false;
    const language = this.finder.hear(reply.output);
    if (language) this.on.onLanguage(language);
    if (this.stopped) return;
    if (this.finder.done) {
      this.stop();
      this.on.onDone();
    } else this.look();
  }
}
