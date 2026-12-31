import { translationModelFiles, translationRoute, type TranslationModelFile, type TranslationModelList } from '@glossa/core';
import list from '../../../packages/translator/models.json';

/**
 * The models of Glossa's own translator in Firefox, which has none that extensions can use. They're the models
 * Firefox itself translates pages with, from Glossa's copies on GitHub (the "translation-models" release). Nothing
 * is downloaded until the viewer presses the button in Settings; the files then stay in the extension's own storage.
 */
const COPIES = 'https://github.com/amngy/glossa/releases/download/translation-models/';

/** GitHub sends no CORS headers, so Glossa needs access to it, and to where it keeps the files of a release. */
export const TRANSLATION_MODEL_ORIGINS = ['https://github.com/*', 'https://*.githubusercontent.com/*'];

const MODELS = list.models as unknown as TranslationModelList;

export const translationModelsFor = (from: string, to: string): string[] | null => translationRoute(MODELS, from, to);

const DB_NAME = 'glossa-translator';
const STORE = 'files';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request ? request.result : undefined);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

const storedNames = async (): Promise<Set<string>> =>
  new Set(((await withStore('readonly', (store) => store.getAllKeys())) ?? []).map(String));

const missingFiles = (models: string[], stored: ReadonlySet<string>): TranslationModelFile[] =>
  models.flatMap((model) => translationModelFiles(MODELS, model)).filter((file) => !stored.has(file.name));

const size = (files: TranslationModelFile[]): number => files.reduce((sum, file) => sum + file.bytes, 0);

export interface TranslatorStatus {
  availability: 'unavailable' | 'downloadable' | 'available';
  /** Bytes still to download for these languages. */
  missingBytes: number;
}

export async function translatorStatus(from: string, to: string): Promise<TranslatorStatus> {
  const models = translationModelsFor(from, to);
  if (!models) return { availability: 'unavailable', missingBytes: 0 };
  const missingBytes = size(missingFiles(models, await storedNames()));
  return { availability: missingBytes === 0 ? 'available' : 'downloadable', missingBytes };
}

/** The models that are completely here, like "de-en", with their download sizes. */
export async function downloadedModels(): Promise<{ model: string; bytes: number }[]> {
  const stored = await storedNames();
  return Object.keys(MODELS)
    .map((model) => ({ model, files: translationModelFiles(MODELS, model) }))
    .filter(({ files }) => files.every((file) => stored.has(file.name)))
    .map(({ model, files }) => ({ model, bytes: size(files) }));
}

async function fetchFile(file: TranslationModelFile, signal: AbortSignal, onBytes: (bytes: number) => void): Promise<ArrayBuffer> {
  const response = await fetch(COPIES + file.name, { signal });
  if (!response.ok || !response.body) throw new Error(`Couldn’t download the translator from GitHub (${response.status}). Try again later.`);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let bytes = 0;
  const reader = response.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    chunks.push(part.value);
    bytes += part.value.length;
    if (bytes > file.bytes) break; // the check below refuses it
    onBytes(bytes);
  }
  const packed = new Blob(chunks);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await packed.arrayBuffer()));
  if ([...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('') !== file.sha256) {
    throw new Error('A file of the translator arrived damaged. Try again.');
  }
  return new Response(packed.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/** Downloads what's missing for these languages. Files that are here stay, so a stopped download goes on where it was. */
export async function downloadTranslator(from: string, to: string, signal: AbortSignal, onProgress: (done: number, total: number) => void): Promise<void> {
  const models = translationModelsFor(from, to) ?? [];
  const files = missingFiles(models, await storedNames());
  const total = size(files);
  let before = 0;
  onProgress(0, total);
  for (const file of files) {
    const bytes = await fetchFile(file, signal, (done) => onProgress(before + done, total));
    await withStore('readwrite', (store) => void store.put(bytes, file.name));
    before += file.bytes;
  }
  // Files of earlier versions of these models.
  const current = new Set(models.flatMap((model) => translationModelFiles(MODELS, model)).map((file) => file.name));
  const old = [...(await storedNames())].filter((name) => !current.has(name) && models.some((model) => new RegExp(`^${model}-[^-]+-[^-]+$`).test(name)));
  await withStore('readwrite', (store) => {
    for (const name of old) store.delete(name);
  });
}

export async function removeModel(model: string): Promise<void> {
  await withStore('readwrite', (store) => {
    for (const file of translationModelFiles(MODELS, model)) store.delete(file.name);
  });
}

/** The unpacked files of a downloaded model, by part. */
export async function readModel(model: string): Promise<Record<string, Uint8Array>> {
  const parts: Record<string, Uint8Array> = {};
  for (const { part, name } of translationModelFiles(MODELS, model)) {
    const bytes = await withStore<ArrayBuffer>('readonly', (store) => store.get(name));
    if (!bytes) throw new Error('This language isn’t downloaded. Download it in Glossa’s settings, under Translation.');
    parts[part] = new Uint8Array(bytes);
  }
  return parts;
}
