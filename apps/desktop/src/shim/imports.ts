/**
 * What the extension's code imports from WXT (`#imports`), for the desktop app. The overlay, its controller
 * and lib/ run here unchanged:
 * - `storage` keeps settings and saved words in the app's own web storage, and API keys in the operating
 *   system's credential store (through the Rust side), never in a file.
 * - `browser.runtime` passes messages within the page, to the handlers in src/background.ts.
 * - `ContentScriptContext` runs the listeners and timers that the extension removes when a page unloads.
 */
import { invoke } from '@tauri-apps/api/core';

// ------------------------------------------------------------------ messages

type MessageListener = (
  message: unknown,
  sender: { id: string },
  sendResponse: (response: unknown) => void,
) => boolean | void | Promise<unknown>;

const messageListeners = new Set<MessageListener>();
const RUNTIME_ID = 'glossa-desktop';

export const browser = {
  /** Chrome's, which the shared setup of browser models asks about. The app never shows that setup. */
  offscreen: undefined as unknown,
  /** The app may talk to any server, so there's nothing to ask for. */
  permissions: {
    contains: async (_: { origins: string[] }) => true,
    request: async (_: { origins: string[] }) => true,
    remove: async (_: { origins: string[] }) => true,
  },
  /** `local` only, as transcript-store uses it. Keys are without the `local:` prefix, as in the extension. */
  storage: {
    local: {
      async get(_keys: null): Promise<Record<string, unknown>> {
        const all: Record<string, unknown> = {};
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key?.startsWith(`${PREFIX}local:`)) all[key.slice(PREFIX.length + 'local:'.length)] = parse(localStorage.getItem(key));
        }
        return all;
      },
      async remove(keys: string[]): Promise<void> {
        for (const key of keys) await write(`local:${key}`, null);
      },
    },
  },
  runtime: {
    id: RUNTIME_ID,
    onMessage: {
      addListener: (listener: MessageListener) => void messageListeners.add(listener),
      removeListener: (listener: MessageListener) => void messageListeners.delete(listener),
      hasListener: (listener: MessageListener) => messageListeners.has(listener),
    },
    /** Like the extension's: the first listener that answers (returning true, then calling back) wins. */
    sendMessage(message: unknown): Promise<unknown> {
      return new Promise((resolve) => {
        let answered = false;
        const respond = (response: unknown) => {
          if (answered) return;
          answered = true;
          resolve(response);
        };
        let waiting = false;
        for (const listener of [...messageListeners]) {
          const result = listener(message, { id: RUNTIME_ID }, respond);
          if (result === true) waiting = true;
          else if (result instanceof Promise) {
            waiting = true;
            void result.then(respond);
          }
        }
        if (!waiting) respond(undefined);
      });
    },
  },
};

// ------------------------------------------------------------------- storage

type StorageKey = `local:${string}` | `session:${string}` | `sync:${string}`;
type Watcher = (value: unknown, old: unknown) => void;

/** API keys: only this item goes to the credential store. */
const SECRETS_KEY = 'local:secrets';
const PREFIX = 'glossa:';
const watchers = new Map<string, Set<Watcher>>();

function notify(key: string, value: unknown, old: unknown): void {
  for (const watcher of watchers.get(key) ?? []) watcher(value, old);
}

function parse(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

// Another window of the app (the settings window) changed something.
globalThis.addEventListener?.('storage', (event: StorageEvent) => {
  if (!event.key?.startsWith(PREFIX)) return;
  notify(event.key.slice(PREFIX.length), parse(event.newValue), parse(event.oldValue));
});

async function read(key: string): Promise<unknown> {
  if (key === SECRETS_KEY) return parse(await invoke<string | null>('secrets_get'));
  return parse(localStorage.getItem(PREFIX + key));
}

async function write(key: string, value: unknown): Promise<void> {
  const old = await read(key);
  if (key === SECRETS_KEY) await invoke('secrets_set', { value: JSON.stringify(value ?? {}) });
  else if (value === null || value === undefined) localStorage.removeItem(PREFIX + key);
  else localStorage.setItem(PREFIX + key, JSON.stringify(value));
  notify(key, value ?? null, old);
}

export interface StorageItem<T> {
  getValue(): Promise<T>;
  setValue(value: T): Promise<void>;
  removeValue(): Promise<void>;
  watch(callback: (value: T, old: T) => void): () => void;
}

export const storage = {
  defineItem<T>(key: StorageKey, options: { fallback: T }): StorageItem<T> {
    const withFallback = (value: unknown) => (value === null || value === undefined ? options.fallback : (value as T));
    return {
      getValue: async () => withFallback(await read(key)),
      setValue: (value) => write(key, value),
      removeValue: () => write(key, null),
      watch(callback) {
        const watcher: Watcher = (value, old) => callback(withFallback(value), withFallback(old));
        const set = watchers.get(key) ?? new Set();
        set.add(watcher);
        watchers.set(key, set);
        return () => set.delete(watcher);
      },
    };
  },
  getItem: async <T>(key: StorageKey): Promise<T | null> => (await read(key)) as T | null,
  setItem: (key: StorageKey, value: unknown) => write(key, value),
  removeItem: (key: StorageKey) => write(key, null),
};

// ------------------------------------------------------------------- context

/** The page's lifetime: in the app the page lives until the window closes, so this mostly hands out timers. */
export class ContentScriptContext {
  private readonly cleanups: (() => void)[] = [];
  private readonly abort = new AbortController();

  get signal(): AbortSignal {
    return this.abort.signal;
  }

  get isInvalid(): boolean {
    return this.abort.signal.aborted;
  }

  addEventListener(
    target: EventTarget,
    type: string,
    // The extension's handlers take the specific event type (KeyboardEvent…), as with WXT's typed overloads.
    handler: (event: any) => void,
    options?: AddEventListenerOptions,
  ): void {
    target.addEventListener(type, handler, { ...options, signal: this.abort.signal });
  }

  setTimeout(handler: () => void, timeout?: number): number {
    const id = window.setTimeout(handler, timeout);
    this.cleanups.push(() => clearTimeout(id));
    return id;
  }

  setInterval(handler: () => void, timeout?: number): number {
    const id = window.setInterval(handler, timeout);
    this.cleanups.push(() => clearInterval(id));
    return id;
  }

  requestAnimationFrame(callback: FrameRequestCallback): number {
    return window.requestAnimationFrame((time) => {
      if (!this.abort.signal.aborted) callback(time);
    });
  }

  onInvalidated(callback: () => void): () => void {
    this.cleanups.push(callback);
    return () => {
      const index = this.cleanups.indexOf(callback);
      if (index !== -1) this.cleanups.splice(index, 1);
    };
  }

  /** Stops everything, e.g. before the window closes. */
  invalidate(): void {
    this.abort.abort();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }
}
