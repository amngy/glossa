import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';

/** Calls into the Rust side (src-tauri/src). */

/** Reads a subtitle file mpv is showing. The Rust side only reads subtitle files, and at most 20 MB. */
export async function readFileFromDisk(path: string): Promise<File> {
  const bytes = await invoke<ArrayBuffer>('read_subtitle_file', { path });
  return new File([bytes], path.replace(/^.*[\\/]/, ''));
}

/** Where mpv listens, unless the viewer set another path in Settings. Matches the README's mpv.conf line. */
export function defaultMpvPath(): string {
  return /Windows/i.test(navigator.userAgent) ? '\\\\.\\pipe\\mpv-glossa' : '/tmp/mpv-glossa';
}

export const MPV_PATH_KEY = 'glossa-desktop:mpvPath';

export function mpvPath(): string {
  return localStorage.getItem(MPV_PATH_KEY) || defaultMpvPath();
}

export const connectMpv = (path: string) => invoke<void>('mpv_connect', { path });
export const sendToMpv = (line: string) => invoke<void>('mpv_send', { line });
export const onMpvLine = (listener: (line: string) => void) => listen<string>('mpv-line', (event) => listener(event.payload));
export const onMpvClosed = (listener: () => void) => listen('mpv-closed', () => listener());

/** Keeps the overlay over the window of this process (mpv), or stops following with null. */
export const followProcess = (pid: number | null) => invoke<void>('follow_process', { pid });

/**
 * Sends the page's requests to other servers (translators, AI models, Wiktionary) through the Rust side.
 * The app's own pages have an origin no server expects, so browsers' cross-origin rules would block most
 * of them; the requests themselves are the same as the extension's.
 */
export function routeFetchThroughApp(): void {
  const pageFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const external = /^https?:\/\//i.test(url) && new URL(url).origin !== location.origin;
    return external ? tauriFetch(input, init) : pageFetch(input, init);
  };
}
