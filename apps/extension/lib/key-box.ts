/**
 * Encrypts the API keys before they're stored. The browser keeps an extension's settings as plain text on disk,
 * and hands them to any of its content scripts, which run in web pages' processes. The key for this encryption is in
 * the extension's own database instead, which only its background and its own pages can open, and the browser
 * won't give out its bytes. It doesn't protect from a program that can already read the viewer's whole profile.
 */

const DATABASE = 'glossa-keys';
const STORE = 'keys';
const NAME = 'secrets';

export interface Sealed {
  iv: string;
  sealed: string;
}

export const isSealed = (value: unknown): value is Sealed => typeof (value as Partial<Sealed> | null)?.sealed === 'string';

const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function loadKey(): Promise<CryptoKey> {
  const made = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const database = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, 'readwrite');
      const store = transaction.objectStore(STORE);
      let key = made;
      const stored = store.get(NAME);
      // In one transaction, so that the background and the settings page can't each make their own.
      stored.onsuccess = () => {
        if (stored.result) key = stored.result as CryptoKey;
        else store.put(made, NAME);
      };
      transaction.oncomplete = () => resolve(key);
      transaction.onerror = transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

let key: Promise<CryptoKey> | undefined;
const getKey = () =>
  (key ??= loadKey().catch((error: unknown) => {
    key = undefined;
    throw error;
  }));

/** Null where the browser can't: without a database for extensions, or on a page without encryption (plain http). */
export async function seal(value: unknown): Promise<Sealed | null> {
  try {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await getKey(), new TextEncoder().encode(JSON.stringify(value)));
    return { iv: toBase64(iv), sealed: toBase64(new Uint8Array(bytes)) };
  } catch {
    return null;
  }
}

/** Null if the encryption key is gone, e.g. because the browser cleared the extension's database. */
export async function unseal<T>({ iv, sealed }: Sealed): Promise<T | null> {
  try {
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, await getKey(), fromBase64(sealed));
    return JSON.parse(new TextDecoder().decode(bytes)) as T;
  } catch {
    return null;
  }
}
