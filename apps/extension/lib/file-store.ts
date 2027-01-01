/**
 * A store in a database of the extension's own, for what the settings' storage can't hold. IndexedDB rather than the
 * Cache API: it holds binary files in every extension context and browser.
 */
export type WithStore = <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void) => Promise<T | undefined>;

/** Runs something in one transaction, which is either through completely or not at all. */
export function openStore(database: string, name = 'files'): WithStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(database, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

  return async (mode, run) => {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction(name, mode);
        const request = run(transaction.objectStore(name));
        transaction.oncomplete = () => resolve(request ? request.result : undefined);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      db.close();
    }
  };
}

/**
 * The body of a download, or null if it isn't the expected file. Read straight into one buffer: collecting the pieces
 * first would take twice the memory. `onRead` gets the bytes read so far.
 */
export async function readChecked(response: Response, { bytes: size, sha256 }: { bytes: number; sha256: string }, onRead: (bytes: number) => void): Promise<ArrayBuffer | null> {
  const bytes = new Uint8Array(size);
  let read = 0;
  const reader = response.body!.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    // A file of the wrong size can't match its checksum.
    if (read + part.value.length > size) {
      await reader.cancel();
      return null;
    }
    bytes.set(part.value, read);
    read += part.value.length;
    onRead(read);
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('') === sha256 ? bytes.buffer : null;
}
