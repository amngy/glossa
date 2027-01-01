import { browser } from '#imports';
import type { AppProgram } from './app-gemma';

/**
 * Glossa's desktop app, as the browser starts it for this extension (native messaging): one program that reads and
 * writes the shared words (shared-words.ts) and asks Gemma (app-gemma.ts). It works while the app is closed, needs no
 * open port, and the browser lets only this extension do it.
 */
export const APP_PROGRAM = 'com.glossa.words';

const NATIVE_MESSAGING = { permissions: ['nativeMessaging' as const] };

export const mayAskApp = (): Promise<boolean> => browser.permissions.contains(NATIVE_MESSAGING).catch(() => false);

/** Call it from a click: Firefox asks the viewer, and needs one. */
export const askForApp = (): Promise<boolean> => browser.permissions.request(NATIVE_MESSAGING).catch(() => false);

export const appProgram: AppProgram = {
  mayAsk: mayAskApp,
  connect() {
    const port = browser.runtime.connectNative(APP_PROGRAM);
    // Read, or Chrome reports it as an error nobody handled.
    port.onDisconnect.addListener(() => void browser.runtime.lastError);
    return port;
  },
};
