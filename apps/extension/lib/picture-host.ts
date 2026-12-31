import { browser } from '#imports';
import type { FoundRow } from '@glossa/core';
import type { PictureReply, PictureWorkerRequest } from './picture-worker-messages';

/** Hands pictures to the worker that reads them, which starts with the first one. */

let worker: Worker | undefined;
let sequence = 0;
const waiting = new Map<number, { resolve: (rows: FoundRow[]) => void; reject: (error: Error) => void }>();

function start(): Worker {
  const started = new Worker(browser.runtime.getURL('/picture-worker.js'));
  started.onmessage = ({ data }: MessageEvent<PictureReply>) => {
    const call = waiting.get(data.id);
    waiting.delete(data.id);
    if ('error' in data) call?.reject(new Error(data.error));
    else call?.resolve(data.rows);
  };
  started.onerror = () => {
    for (const call of waiting.values()) call.reject(new Error('The subtitle reader stopped. Reload the page to try again.'));
    waiting.clear();
    worker = undefined;
  };
  return started;
}

export function readPicture(image: string, all?: boolean): Promise<FoundRow[]> {
  worker ??= start();
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker!.postMessage({ id, image, all } satisfies PictureWorkerRequest);
  });
}
