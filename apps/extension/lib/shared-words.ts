import { errorMessage } from '@glossa/core';
import { browser, storage } from '#imports';
import { setUpByApp } from './app-update';
import { oneAtATime, syncWords, type SharedWords, type SharingStatus } from './word-sync';

/**
 * Shares saved words with the desktop app through native messaging: the browser starts the app's program for
 * a moment, and it reads or writes the shared file. This works while the app is closed, needs no open port,
 * and the browser lets only this extension do it.
 */

const WORDS_HOST = 'com.glossa.words';
const NATIVE_MESSAGING = { permissions: ['nativeMessaging' as const] };

/** The viewer's choice. Without one, words are shared if the desktop app set this extension up. */
const choice = storage.defineItem<boolean>('local:shareWords');
const lastSync = storage.defineItem<{ at?: number; error?: string }>('local:shareWordsStatus', { fallback: {} });

async function isSharing(): Promise<boolean> {
  if (!((await choice.getValue()) ?? (await setUpByApp()))) return false;
  return browser.permissions.contains(NATIVE_MESSAGING).catch(() => false);
}

export async function sharingStatus(): Promise<SharingStatus> {
  const [on, { at, error }] = await Promise.all([isSharing(), lastSync.getValue()]);
  return { on, syncedAt: at, error };
}

/** Whether this browser can start programs at all. Firefox for Android can't. */
export function canShareWords(): boolean {
  return !/\bAndroid\b/.test(navigator.userAgent);
}

/** Turns sharing on or off. Call it from a click: Firefox asks for permission, and needs one. */
export async function setSharing(on: boolean): Promise<void> {
  if (on && !(await browser.permissions.request(NATIVE_MESSAGING))) return;
  await choice.setValue(on);
}

type Reply =
  | { type: 'text'; part: string; more: boolean; version: string; missing: boolean }
  | { type: 'written'; ok: boolean }
  | { type: 'error'; message: string };

/** The shared file, through one run of the app's program. */
class NativeWords implements SharedWords {
  private readonly port = browser.runtime.connectNative(WORDS_HOST);
  private readonly replies: Reply[] = [];
  private wake: (() => void) | null = null;
  private ended: Error | null = null;

  constructor() {
    this.port.onMessage.addListener((reply: unknown) => {
      this.replies.push(reply as Reply);
      this.wake?.();
    });
    this.port.onDisconnect.addListener((port) => {
      const detail = (port as { error?: Error }).error?.message ?? browser.runtime.lastError?.message;
      this.ended = new Error(`Glossa’s desktop app wasn’t found${detail ? ` (${detail.replace(/\.$/, '')})` : ''}. Open the app once, then try again.`);
      this.wake?.();
    });
  }

  private async reply(): Promise<Exclude<Reply, { type: 'error' }>> {
    const deadline = Date.now() + 15_000;
    while (!this.replies.length) {
      if (this.ended) throw this.ended;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error('Glossa’s desktop app didn’t answer.');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        this.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
    const reply = this.replies.shift()!;
    if (reply.type === 'error') throw new Error(reply.message);
    return reply;
  }

  async read() {
    this.port.postMessage({ type: 'read' });
    // Programs may send the browser at most 1 MB at a time, so a long list comes in parts.
    let text = '';
    for (;;) {
      const reply = await this.reply();
      if (reply.type !== 'text') throw new Error('Unexpected answer from Glossa’s desktop app.');
      text += reply.part;
      if (!reply.more) return { text: reply.missing ? null : text, version: reply.version };
    }
  }

  async write(text: string, version: string) {
    this.port.postMessage({ type: 'write', text, version });
    const reply = await this.reply();
    return reply.type === 'written' && reply.ok;
  }

  close() {
    this.port.disconnect();
  }
}

/** Brings the two lists together, if sharing is on. Never fails: `sharingStatus` has the error. */
export const syncSharedWords = oneAtATime(async () => {
  if (!canShareWords() || !(await isSharing())) return;
  let words: NativeWords | null = null;
  try {
    words = new NativeWords();
    await syncWords(words);
    await lastSync.setValue({ at: Date.now() });
  } catch (error) {
    const { at } = await lastSync.getValue();
    await lastSync.setValue({ at, error: errorMessage(error) });
  } finally {
    words?.close();
  }
});

/** Coming back to the browser, for example from the app, fetches what changed there. Not more often than this. */
const FOCUS_INTERVAL_MS = 10_000;

/** For the background worker: when to look for changes from the app. Its own changes are sent as they're made. */
export function startSharingWords(): void {
  let lastLook = 0;
  const look = () => {
    if (Date.now() - lastLook < FOCUS_INTERVAL_MS) return;
    lastLook = Date.now();
    void syncSharedWords();
  };
  browser.runtime.onStartup.addListener(look);
  browser.runtime.onInstalled.addListener(look);
  browser.windows?.onFocusChanged.addListener((id) => {
    if (id !== browser.windows.WINDOW_ID_NONE) look();
  });
}
