import { browser } from '#imports';
import type { TranslatorReply, TranslatorRequest } from './local-translator';
import { translationModelsFor } from './translation-models';

/** Background side of Glossa's own translator in Firefox: starts the worker that translates and hands it the texts. */

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, { resolve: (text: string) => void; reject: (error: Error) => void }>();

/** Starts afresh with the next text, e.g. after the translator crashed. */
function drop(reason: string): void {
  worker?.terminate();
  worker = undefined;
  for (const { reject } of waiting.values()) reject(new Error(reason));
  waiting.clear();
}

function start(): Worker {
  const started = new Worker(`${browser.runtime.getURL('/')}translator-worker.js`);
  started.onmessage = ({ data }: MessageEvent<TranslatorReply>) => {
    const request = waiting.get(data.id);
    waiting.delete(data.id);
    if ('text' in data) return request?.resolve(data.text);
    request?.reject(new Error(data.error));
    if (data.broken) drop('The translator stopped. Try again.');
  };
  started.onerror = (event) => drop(`The translator stopped: ${event.message}`);
  return started;
}

export function translateLocally({ from, to, text, sentence }: { from: string; to: string; text: string; sentence?: string }): Promise<string> {
  const models = translationModelsFor(from, to);
  if (!models) return Promise.reject(new Error('The built-in translator doesn’t support this language pair.'));
  worker ??= start();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker!.postMessage({ id, models, text, sentence, to } satisfies TranslatorRequest);
  });
}
