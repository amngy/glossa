/**
 * Stand-ins for the extension APIs that the shared overlay and settings code imports from `#imports`
 * (WXT). The player aliases `#imports` to this file (vite.config.ts, tsconfig.json), so that code runs
 * here unchanged. Only what that code uses is implemented:
 *
 * - `storage`: WXT's item API, kept in this origin's IndexedDB and shared with the player's other tabs.
 * - `browser.runtime` messaging: `sendMessage` calls the handlers in src/handlers.ts in this page,
 *   where the extension would ask its background worker.
 * - `ContentScriptContext`: listeners and timers tied to the page's lifetime.
 */

// ---------------------------------------------------------------------------------- storage

/** Where values are kept. IndexedDB in the browser; a Map in tests. */
export interface KeyValueBackend {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(keys: string[]): Promise<void>;
  keys(): Promise<string[]>;
}

export function memoryBackend(): KeyValueBackend {
  const map = new Map<string, unknown>();
  return {
    get: async (key) => structuredClone(map.get(key)),
    set: async (key, value) => void map.set(key, structuredClone(value)),
    remove: async (keys) => keys.forEach((key) => map.delete(key)),
    keys: async () => [...map.keys()],
  };
}

const DB_NAME = 'glossa';
const STORE = 'kv';

export function indexedDbBackend(): KeyValueBackend {
  let opened: Promise<IDBDatabase> | undefined;
  const db = () =>
    (opened ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }));
  async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
    const transaction = (await db()).transaction(STORE, mode);
    const request = work(transaction.objectStore(STORE));
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve(request ? request.result : (undefined as T));
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  }
  return {
    get: (key) => run('readonly', (store) => store.get(key)),
    set: (key, value) => run('readwrite', (store) => void store.put(value, key)),
    remove: (keys) => run('readwrite', (store) => keys.forEach((key) => store.delete(key))),
    keys: async () => (await run('readonly', (store) => store.getAllKeys())).map(String),
  };
}

type WatchCallback<T> = (newValue: T, oldValue: T) => void;

export interface StorageItem<T> {
  getValue(): Promise<T>;
  setValue(value: T): Promise<void>;
  watch(callback: WatchCallback<T>): () => void;
}

/** WXT's `storage`, as far as Glossa uses it. Keys look like `local:settings`. */
export function createStorage(backend: KeyValueBackend, channel?: BroadcastChannel) {
  const watchers = new Map<string, Set<(value: unknown) => void>>();
  /** Last value seen per watched key, so watchers get the old value and only hear real changes. */
  const lastSeen = new Map<string, unknown>();

  const notify = async (key: string) => {
    const set = watchers.get(key);
    if (!set?.size) return;
    const value = (await backend.get(key)) ?? null;
    set.forEach((callback) => callback(value));
  };
  channel?.addEventListener('message', (event: MessageEvent<{ key?: string }>) => {
    if (typeof event.data?.key === 'string') void notify(event.data.key);
  });
  const changed = async (key: string) => {
    await notify(key);
    channel?.postMessage({ key });
  };

  function watchKey(key: string, callback: (value: unknown) => void): () => void {
    let set = watchers.get(key);
    if (!set) watchers.set(key, (set = new Set()));
    set.add(callback);
    return () => set.delete(callback);
  }

  return {
    async getItem<T>(key: string): Promise<T | null> {
      return ((await backend.get(key)) as T | undefined) ?? null;
    },
    async setItem<T>(key: string, value: T): Promise<void> {
      await backend.set(key, value);
      await changed(key);
    },
    async removeItem(key: string): Promise<void> {
      await backend.remove([key]);
      await changed(key);
    },
    defineItem<T>(key: string, options: { fallback: T }): StorageItem<T> {
      const withFallback = (value: unknown) => (value ?? structuredClone(options.fallback)) as T;
      return {
        getValue: async () => withFallback(await backend.get(key)),
        async setValue(value) {
          await backend.set(key, value);
          await changed(key);
        },
        watch(callback) {
          const seenKey = `${key}#${Math.random()}`;
          void backend.get(key).then((value) => {
            if (!lastSeen.has(seenKey)) lastSeen.set(seenKey, value ?? null);
          });
          const stop = watchKey(key, (value) => {
            const old = lastSeen.get(seenKey) ?? null;
            lastSeen.set(seenKey, value);
            if (JSON.stringify(old) !== JSON.stringify(value)) callback(withFallback(value), withFallback(old));
          });
          return () => {
            stop();
            lastSeen.delete(seenKey);
          };
        },
      };
    },
    /** For `browser.storage.local`: every key, without the `local:` prefix. */
    backend,
  };
}

const inBrowser = typeof indexedDB !== 'undefined';
export const storage = createStorage(
  inBrowser ? indexedDbBackend() : memoryBackend(),
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('glossa-storage') : undefined,
);

// --------------------------------------------------------------------------------- messaging

interface MessageSender {
  id?: string;
}
type MessageListener = (message: unknown, sender: MessageSender, sendResponse: (response: unknown) => void) => unknown;

const RUNTIME_ID = 'glossa-player';
const listeners = new Set<MessageListener>();

/**
 * Delivers a message to this page's listeners, like `runtime.sendMessage` delivers to the extension's
 * other pages. The first listener to answer wins; a listener answers later by returning true (and
 * calling `sendResponse`) or a promise. Messages and answers are copied, as they would be between pages.
 */
function sendMessage(message: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    let done = false;
    let pending = 0;
    const respond = (response: unknown) => {
      if (done) return;
      done = true;
      resolve(structuredClone(response));
    };
    for (const listener of [...listeners]) {
      const result = listener(structuredClone(message), { id: RUNTIME_ID }, respond);
      if (result === true) pending++;
      else if (result instanceof Promise) {
        pending++;
        void result.then(respond);
      }
      if (done) return;
    }
    if (pending === 0) resolve(undefined);
  });
}

async function localGet(keys: null): Promise<Record<string, unknown>> {
  void keys;
  const all: Record<string, unknown> = {};
  for (const key of await storage.backend.keys()) {
    if (key.startsWith('local:')) all[key.slice('local:'.length)] = await storage.backend.get(key);
  }
  return all;
}

export const browser = {
  runtime: {
    id: RUNTIME_ID,
    sendMessage,
    onMessage: {
      addListener: (listener: MessageListener) => void listeners.add(listener),
      removeListener: (listener: MessageListener) => void listeners.delete(listener),
    },
  },
  storage: {
    local: {
      get: localGet,
      async remove(keys: string[]): Promise<void> {
        await Promise.all(keys.map((key) => storage.removeItem(`local:${key}`)));
      },
    },
  },
};

// ---------------------------------------------------------------------------------- context

/** WXT's content script context: listeners and timers that stop when the context is invalidated. */
export class ContentScriptContext {
  private readonly controller = new AbortController();

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  get isInvalid(): boolean {
    return this.controller.signal.aborted;
  }

  addEventListener<K extends keyof WindowEventMap>(target: Window, type: K, handler: (event: WindowEventMap[K]) => void, options?: AddEventListenerOptions): void;
  addEventListener<K extends keyof DocumentEventMap>(target: Document, type: K, handler: (event: DocumentEventMap[K]) => void, options?: AddEventListenerOptions): void;
  addEventListener(target: EventTarget, type: string, handler: (event: Event) => void, options?: AddEventListenerOptions): void;
  addEventListener(target: EventTarget, type: string, handler: (event: Event) => void, options?: AddEventListenerOptions): void {
    target.addEventListener(type, handler, { ...options, signal: this.signal });
  }

  onInvalidated(callback: () => void): () => void {
    this.signal.addEventListener('abort', callback);
    return () => this.signal.removeEventListener('abort', callback);
  }

  requestAnimationFrame(callback: FrameRequestCallback): number {
    return requestAnimationFrame((time) => {
      if (!this.isInvalid) callback(time);
    });
  }

  setTimeout(callback: () => void, ms?: number): number {
    return window.setTimeout(() => {
      if (!this.isInvalid) callback();
    }, ms);
  }

  setInterval(callback: () => void, ms?: number): number {
    const id = window.setInterval(() => {
      if (!this.isInvalid) callback();
    }, ms);
    this.onInvalidated(() => clearInterval(id));
    return id;
  }

  /** Stops everything started through this context. */
  invalidate(): void {
    this.controller.abort();
  }
}
