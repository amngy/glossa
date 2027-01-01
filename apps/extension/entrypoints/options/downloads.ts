import { errorMessage } from '@glossa/core';
import { useEffect, useState } from 'preact/hooks';

/**
 * Downloads run in the settings page and end with it, but not with the part of the settings that started them. So
 * their progress is kept here, where every part finds it again, and other open settings tabs hear about it.
 */

export interface Download {
  /** What's being downloaded, where one `key` stands for several things. */
  what?: string;
  /** In the unit the download counts in. A `total` of 0 means it doesn't say how far it is. */
  done: number;
  total: number;
}

type Message =
  | { type: 'progress'; key: string; download: Download }
  | { type: 'ended'; key: string; error?: string }
  | { type: 'stop'; key: string }
  /** From a page that just opened. */
  | { type: 'hello' };

/** Sent to `window` when a download has ended, in this tab or another. */
export const DOWNLOAD_ENDED = 'glossa-download-ended';
/** The other tabs needn't hear about every piece. */
const TELL_EVERY_MS = 200;

const running = new Map<string, Download>();
const errors = new Map<string, string>();
/** Those of this tab. */
const own = new Map<string, AbortController>();
const listeners = new Set<() => void>();
const channel = new BroadcastChannel('glossa-downloads');
const tell = (message: Message) => channel.postMessage(message);
const changed = () => listeners.forEach((listener) => listener());
const lockName = (key: string) => `glossa-download:${key}`;

function end(key: string, error?: string): void {
  if (!running.delete(key)) return;
  if (error) errors.set(key, error);
  changed();
  window.dispatchEvent(new Event(DOWNLOAD_ENDED));
}

channel.onmessage = ({ data }: MessageEvent<Message>) => {
  if (data.type === 'hello') {
    for (const key of own.keys()) tell({ type: 'progress', key, download: running.get(key)! });
  } else if (data.type === 'stop') own.get(data.key)?.abort();
  else if (own.has(data.key)) return;
  else if (data.type === 'ended') end(data.key, data.error);
  else {
    // The other tab holds the lock while it downloads, so it's free again even if that tab was closed.
    if (!running.has(data.key)) void navigator.locks.request(lockName(data.key), () => end(data.key));
    errors.delete(data.key);
    running.set(data.key, data.download);
    changed();
  }
};
tell({ type: 'hello' });

// Leaving would stop them, so the browser asks first.
window.addEventListener('beforeunload', (event) => {
  if (own.size > 0) event.preventDefault();
});

/**
 * Runs a download under `key`, unless that's running already. `run` is called right away, so it may ask for what
 * browsers only allow after a click. `describe` words its error.
 */
export function startDownload(
  key: string,
  run: (onProgress: (done: number, total: number) => void, signal: AbortSignal) => Promise<unknown>,
  { what, describe = errorMessage }: { what?: string; describe?: (error: unknown) => string } = {},
): void {
  if (running.has(key)) return;
  const abort = new AbortController();
  own.set(key, abort);
  let told = 0;
  const progress = (done: number, total: number) => {
    const download = { what, done, total };
    running.set(key, download);
    changed();
    if (Date.now() - told < TELL_EVERY_MS) return;
    told = Date.now();
    tell({ type: 'progress', key, download });
  };
  errors.delete(key);
  const work = run(progress, abort.signal).then(
    () => undefined,
    (error: unknown) => (abort.signal.aborted ? undefined : describe(error)),
  );
  void navigator.locks.request(lockName(key), () => work);
  progress(0, 0);
  void work.then((error) => {
    own.delete(key);
    tell({ type: 'ended', key, error });
    end(key, error);
  });
}

/** Whether no other download runs, so that one that has just finished can give back its access to the server. */
export const isLastDownload = (): boolean => running.size <= 1;

/** Stops a download that can be stopped, also one of another tab. */
export function stopDownload(key: string): void {
  const abort = own.get(key);
  if (abort) abort.abort();
  else tell({ type: 'stop', key });
}

/** Once the viewer has moved on to something else under the same key. */
export function forgetError(key: string): void {
  if (errors.delete(key)) changed();
}

export const isDownloading = (key: string): boolean => running.has(key);

/** The download under `key`, if it's running, and why the last one failed. */
export function useDownload(key: string): { download?: Download; error?: string } {
  const [, update] = useState({});
  useEffect(() => {
    const listener = () => update({});
    listeners.add(listener);
    return () => void listeners.delete(listener);
  }, []);
  return { download: running.get(key), error: errors.get(key) };
}
