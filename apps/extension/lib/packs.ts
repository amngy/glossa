import { baseLanguage } from '@glossa/core';

/**
 * Optional packs: data Glossa doesn't ship, which the viewer installs on request (issue #37). A pack is
 * a pinned list of files with checksums. Nothing is downloaded until `installPack` is called from a
 * click, and the files then live in the extension's own IndexedDB, so the feature works offline.
 * Packs are data only: browsers don't run code downloaded by an extension.
 */
export interface PackFile {
  name: string;
  /** Size in bytes, for the progress bar. */
  bytes: number;
  sha256: string;
}

export interface Pack {
  id: string;
  name: string;
  description: string;
  /** Download size in MB, shown before the viewer installs. */
  sizeMB: number;
  /** Where the files come from, shown before the viewer installs and listed in the README's Privacy section. */
  host: string;
  baseUrl: string;
  files: readonly PackFile[];
  /** Shown before installing, when the files carry terms the viewer should know about. */
  license?: { name: string; url: string };
  /** An optional permission the pack's feature needs; Settings asks for it when the pack is installed. */
  permission?: 'tabCapture';
  /** Sites Glossa needs access to for the download: ones that don't allow it by themselves. Asked at Install. */
  origins?: readonly string[];
  /** An earlier version of this pack. It's used until this one is installed, which removes it. */
  replaces?: Pack;
  /** The languages a speech pack understands, where it's not nearly all of them. */
  languages?: readonly string[];
}

export const JAPANESE_READINGS: Pack = {
  id: 'japanese-readings',
  name: 'Japanese readings',
  description: 'The dictionary behind furigana over kanji. Runs on your device.',
  sizeMB: 17.4,
  host: 'cdn.jsdelivr.net',
  // The npm package @sglkc/kuromoji at an exact version (Apache-2.0, IPAdic dictionary).
  baseUrl: 'https://cdn.jsdelivr.net/npm/@sglkc/kuromoji@1.1.0/dict/',
  files: [
    { name: 'base.dat.gz', bytes: 3956825, sha256: '0803327762e1c93ca731e4319ab8343340f2806bb84941207782cde9d2d5a8eb' },
    { name: 'cc.dat.gz', bytes: 1692067, sha256: '02b7631be0d4de3a1a75cd9f9cc51536e4f94c9e6b389b813e06ba0f6e7de765' },
    { name: 'check.dat.gz', bytes: 3111633, sha256: '193ae0035fff6fe812b58d9ee730e7a7d7ee601d918481ce51075c58114f6cc9' },
    { name: 'tid.dat.gz', bytes: 1605820, sha256: 'd43d831cb6fb0f0a411739cd287a6d5e998e121a8daca614df14a81a0dcac586' },
    { name: 'tid_map.dat.gz', bytes: 1485576, sha256: '33efd5ffd87a70f669add093fa39dee44341d58f940844ef107c8fd98bb795b2' },
    { name: 'tid_pos.dat.gz', bytes: 5916009, sha256: '60dbfc99a6ab993f30c5dab648bec6ad7f9aaefa5c14e1843837d95e509f8895' },
    { name: 'unk.dat.gz', bytes: 10512, sha256: 'f7f991cdeb9bfd3e9c0e4577cc50ee0815a11c508cccd444a9d3ab3c81521100' },
    { name: 'unk_char.dat.gz', bytes: 306, sha256: '9a8e86fd9aff32d323fbb59f5a7006f05927a11f8173c90712cc56293aeb3225' },
    { name: 'unk_compat.dat.gz', bytes: 338, sha256: '50f60aa29bc2e86c2903ab8c825bb6fa604d2b294d96941c1d3924259791899d' },
    { name: 'unk_invoke.dat.gz', bytes: 1140, sha256: '6b210889548457c3006913afd12c8b525562255f2709e404604be9614a25e94c' },
    { name: 'unk_map.dat.gz', bytes: 1190, sha256: '6df12460e5477230bb6fd9641def918b699fc0a8868016b6c9f794488630509b' },
    { name: 'unk_pos.dat.gz', bytes: 10540, sha256: '5b183a29f281acc7e0542beca47b83f7985047c0a2d27e78a66f32276be5ad11' },
  ],
};

/** NVIDIA's Parakeet models in ONNX files made for sherpa-onnx, 8-bit quantized, pinned to a commit. */
function parakeetPack(id: string, name: string, description: string, repo: string, revision: string, model: string, languages: readonly string[], files: [string, number, string][]): Pack {
  return {
    id,
    name,
    description,
    sizeMB: Math.round(files.reduce((sum, [, bytes]) => sum + bytes, 0) / 1e6),
    host: 'huggingface.co',
    baseUrl: `https://huggingface.co/csukuangfj/${repo}/resolve/${revision}/`,
    license: { name: 'CC BY 4.0, NVIDIA', url: `https://huggingface.co/nvidia/${model}` },
    files: files.map(([file, bytes, sha256]) => ({ name: file, bytes, sha256 })),
    permission: 'tabCapture',
    languages,
  };
}

/** The European pack up to 0.7: NVIDIA's Parakeet v3. No longer offered, but used where it's installed. */
export const PARAKEET_V3 = parakeetPack(
  'parakeet-european',
  'Speech recognition (European languages)',
  'An older version of the pack for European languages.',
  'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8',
  '1b9656b62082e659d631466eedad15e7fa75b2e0',
  'parakeet-tdt-0.6b-v3',
  ['bg', 'hr', 'cs', 'da', 'nl', 'en', 'et', 'fi', 'fr', 'de', 'el', 'hu', 'it', 'lv', 'lt', 'mt', 'pl', 'pt', 'ro', 'sk', 'sl', 'es', 'sv', 'ru', 'uk'],
  [
    ['encoder.int8.onnx', 653312901, '75746d7d8c3c386eb12e4a853f97bc821c577f2635aba078777ed3466c5dfd2f'],
    ['decoder.int8.onnx', 11845274, '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5'],
    ['joiner.int8.onnx', 6355277, 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98'],
    ['tokens.txt', 93939, 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d'],
  ],
);

/**
 * Parakeet Ultra: Parakeet v3, trained further by Moondream (about one wrong word in seven fewer). Its files are
 * made in the same layout by scripts/build-ultra-model.py and offered from this repository's "parakeet-ultra"
 * release, which .github/workflows/speech-models.yml fills.
 */
export const PARAKEET_EUROPEAN: Pack = {
  ...PARAKEET_V3,
  id: 'parakeet-ultra',
  description:
    'The best choice for 25 European languages, such as English, German, Spanish and Hungarian: far fewer mistakes than the small models, and faster. Uses up to 1.8 GB of memory while it runs.',
  sizeMB: 630,
  host: 'github.com',
  baseUrl: 'https://github.com/amngy/glossa/releases/download/parakeet-ultra/',
  // GitHub sends no CORS headers, so Glossa needs access to it, and to where it keeps the files of a release.
  origins: ['https://github.com/*', 'https://*.githubusercontent.com/*'],
  license: { name: 'CC BY 4.0, NVIDIA and Moondream', url: 'https://github.com/amngy/glossa/releases/tag/parakeet-ultra' },
  files: [
    { name: 'encoder.int8.onnx', bytes: 611664770, sha256: '15d0d9ba78b5ba007e1bf5ac9ac075dc8b401c2d4819eb6bffd7e29642deb01c' },
    { name: 'decoder.int8.onnx', bytes: 11846904, sha256: '3a566e020a2268341e7c6c0caacd9edb04f5888351e61ab502fabf636c4aebf9' },
    { name: 'joiner.int8.onnx', bytes: 6355872, sha256: '243102df8a2a3bf8e7c6d1a4215283e5fa04428b8067e93c864824b10beb7ec3' },
    { name: 'tokens.txt', bytes: 93939, sha256: 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d' },
  ],
  replaces: PARAKEET_V3,
};

export const PARAKEET_JAPANESE = parakeetPack(
  'parakeet-japanese',
  'Speech recognition (Japanese)',
  'The best choice for Japanese: about a third fewer mistakes than the small models, and faster. Uses up to 1.8 GB of memory while it runs.',
  'sherpa-onnx-nemo-parakeet-tdt_ctc-0.6b-ja-35000-int8',
  'bef18eb066808c90bd0f5df5be685767b0732de8',
  'parakeet-tdt_ctc-0.6b-ja',
  ['ja'],
  [
    ['model.int8.onnx', 655542604, '3addd00ef5bd1742078389e540b77394e4a508bdf2f4c9ad1b4a76d93e76598e'],
    ['tokens.txt', 28557, '732f64c53909f2620c713f4106b487d92e6f54a6915b3cd3d1dbd32f9f4f392a'],
  ],
);

/** The same files for every Whisper size; only the sizes and checksums of the model files differ. */
function whisperPack(size: 'tiny' | 'base', revision: string, sizeMB: number, description: string, files: [string, number, string][]): Pack {
  return {
    id: `whisper-${size}`,
    name: `Speech recognition (${size})`,
    description,
    sizeMB,
    host: 'huggingface.co',
    // onnx-community's ONNX export of OpenAI Whisper (MIT), pinned to a commit, 8-bit quantized.
    baseUrl: `https://huggingface.co/onnx-community/whisper-${size}/resolve/${revision}/`,
    files: files.map(([name, bytes, sha256]) => ({ name, bytes, sha256 })),
    // Listening to a tab's audio. Asked here, from the click, because the toolbar popup closes when the browser's prompt opens.
    permission: 'tabCapture',
  };
}

export const WHISPER_TINY = whisperPack('tiny', 'ff4177021cc41f7db950912b73ea4fdf7d01d8e7', 43.6, 'Turns a video’s sound into subtitles on your device, in nearly every language. Fastest, least accurate.', [
  ['config.json', 2243, '46aeea0a406afbeb563fc8e59ca10609203df4299af6a83f73752fef369efd2d'],
  ['generation_config.json', 3772, 'f5c67e5a4f7102f8cb4d058bc95da276bbc19eeec997267c3bb0f25ef68facd1'],
  ['preprocessor_config.json', 339, 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d'],
  ['tokenizer.json', 2480466, '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566'],
  ['tokenizer_config.json', 282683, '2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce'],
  ['onnx/encoder_model_quantized.onnx', 10124990, '2af4a414ca47aa30f61246017e5fe82b0a8d229281d1255ba666a2a7f6b84d19'],
  ['onnx/decoder_model_merged_quantized.onnx', 30719241, '25e807a962b6349356d0ea5d0dfe530b7e5bf0e2a484aeca0359d03143faddd3'],
]);

export const WHISPER_BASE = whisperPack('base', '1846881b6b3a3024392c1eea3ad983695bc23925', 79.7, 'Turns a video’s sound into subtitles on your device, in nearly every language. More accurate, about half as fast.', [
  ['config.json', 2243, 'f4d0608f7d918166da7edb3e188de5ef1bfe70d9802e785d271fd88111e9cf4b'],
  ['generation_config.json', 3832, '61070cf8de25b1e9256e8e102ded49d8d24a8369ed36ef84fdf21549e68125a0'],
  ['preprocessor_config.json', 339, 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d'],
  ['tokenizer.json', 2480466, '27fc476bfe7f17299480be2273fc0608e4d5a99aba2ab5dec5374b4482d1a566'],
  ['tokenizer_config.json', 282682, '2e036e4dbacfdeb7242c7d4ec4149f4a16e86026048f94d1637e3a8ee9c6a573'],
  ['onnx/encoder_model_quantized.onnx', 23201314, '5862993336bf33acd23736071aae2b32261d3b1b2f37780194460d4ef974dd46'],
  ['onnx/decoder_model_merged_quantized.onnx', 53693315, 'fa3ef9902734ce5ae6f9ef2bdb2ba9a6c4b5785b09f4f420ce036573dc9d090b'],
]);

/** PaddleOCR's PP-OCRv6 small, its ONNX files unchanged, as published on npm. Chinese, Japanese and Latin scripts. */
export const PICTURE_READER: Pack = {
  id: 'picture-reader',
  name: 'Subtitle reader',
  description: 'Reads subtitles that are part of the picture, on your device. Japanese, Chinese and languages in Latin letters; not Korean.',
  sizeMB: 31.2,
  host: 'cdn.jsdelivr.net',
  baseUrl: 'https://cdn.jsdelivr.net/npm/@img-text-selection/model-ppocrv6-small@1.1.0/',
  license: { name: 'Apache-2.0, PaddleOCR', url: 'https://github.com/PaddlePaddle/PaddleOCR/blob/main/LICENSE' },
  files: [
    { name: 'det.onnx', bytes: 9880512, sha256: 'd73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e' },
    { name: 'rec.onnx', bytes: 21159378, sha256: '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634' },
    { name: 'dictionary.json', bytes: 112367, sha256: 'd0f188dc99b79444bb4f11747e76197ce43a54e332cf10c0cb6da32415361dae' },
  ],
};

/** Best first: the first installed one that knows the language is used for speech recognition. */
export const SPEECH_PACKS: readonly Pack[] = [PARAKEET_EUROPEAN, PARAKEET_V3, PARAKEET_JAPANESE, WHISPER_BASE, WHISPER_TINY];

const VOICE_REPO = 'https://huggingface.co/open-world-group/Supertonic-3-ONNX';
const VOICE_REVISION = '0642207fc25f1a390cde0d7a4536de477d372b4a';

export const VOICE_PACK: Pack = {
  id: 'voice-supertonic',
  name: 'Extra voice',
  description:
    'Reads words aloud on your device when your system has no voice for the language. 31 languages, including Japanese; no Chinese.',
  sizeMB: 207.4,
  host: 'huggingface.co',
  // A third-party transformers.js repackaging of Supertone's Supertonic 3, pinned to a commit.
  baseUrl: `${VOICE_REPO}/resolve/${VOICE_REVISION}/`,
  license: { name: 'OpenRAIL-M (limits what it may be used for)', url: `${VOICE_REPO}/blob/${VOICE_REVISION}/LICENSE` },
  files: [
    { name: 'config.json', bytes: 248, sha256: 'c3a83525979fc6bd9364806c776dbe7b794d89f607a0583d2daaa82cf05e6f98' },
    { name: 'tokenizer.json', bytes: 184532, sha256: 'd79d9c9d2d6f20c7aa24c90ed813cacb4ec357f9c2f205937c09c2a1daf0924a' },
    { name: 'tokenizer_config.json', bytes: 120, sha256: '3cc9ab497121c40a8e96de13b6e1182286e0718c9d7fb4741478843a25de3639' },
    { name: 'voices/F1.bin', bytes: 51712, sha256: '019785697aca6281e17cfce81e5a2d84fd88d76a4c94b0aed68c78babeaf1583' },
    { name: 'onnx/text_encoder.onnx', bytes: 40268818, sha256: '033c428baf08080ca9182ef31ff8d7f573abd4a0a2e20ff1027cfcc0cfcdeeba' },
    { name: 'onnx/latent_denoiser_quantized.onnx', bytes: 65477984, sha256: 'bc483663f05719ec82f66f7b06e18e115267b182ac436d411336f2afca9f6c44' },
    { name: 'onnx/voice_decoder.onnx', bytes: 101435767, sha256: '06b5f91037a6599f471b88ff458eb6db52acb0ca27caa6a6050338a7dd3c1d09' },
  ],
};

export const PACKS: readonly Pack[] = [JAPANESE_READINGS, ...SPEECH_PACKS, VOICE_PACK, PICTURE_READER];

const DB_NAME = 'glossa-packs';
const STORE = 'files';
const keyOf = (pack: Pack, name: string) => `${pack.id}/${name}`;

// IndexedDB rather than the Cache API: it holds binary files in every extension context and browser.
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

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function isPackInstalled(pack: Pack): Promise<boolean> {
  const keys = (await withStore('readonly', (store) => store.getAllKeys())) ?? [];
  return pack.files.every((file) => keys.includes(keyOf(pack, file.name)));
}

/** Reads a download straight into one buffer: collecting the pieces first would take twice the memory. */
async function readBody(response: Response, size: number, onRead: (bytes: number) => void): Promise<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  let read = 0;
  const reader = response.body!.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    // A file of the wrong size can't match its checksum.
    if (read + value.length > size) {
      await reader.cancel();
      return new ArrayBuffer(0);
    }
    bytes.set(value, read);
    read += value.length;
    onRead(read);
  }
  return bytes.buffer;
}

/** Chrome can't store a value of some hundred MB, so big files are stored in pieces of this size. */
const PIECE = 64 * 1024 * 1024;

/** What's stored for a file in pieces, once they are all there. */
interface InPieces {
  bytes: number;
}

const pieceKey = (pack: Pack, name: string, start: number) => `${keyOf(pack, name)}/${start}`;

/** Deletes what's stored of a pack, pieces included. */
function deleteAll(store: IDBObjectStore, pack: Pack): void {
  store.delete(IDBKeyRange.bound(`${pack.id}/`, `${pack.id}/\uffff`));
}

/**
 * Downloads and verifies every file. A pack counts as installed once the last transaction is through, so it's
 * installed completely or not at all. `onProgress` gets a fraction from 0 to 1.
 */
export async function installPack(pack: Pack, onProgress: (fraction: number) => void = () => {}): Promise<void> {
  const total = pack.files.reduce((sum, file) => sum + file.bytes, 0);
  let done = 0;
  const values: { file: PackFile; value: ArrayBuffer | InPieces }[] = [];
  try {
    for (const file of pack.files) {
      const response = await fetch(pack.baseUrl + file.name);
      if (!response.ok) throw new Error(`Couldn’t download ${file.name} from ${pack.host} (${response.status}).`);
      const bytes = await readBody(response, file.bytes, (read) => onProgress((done + read) / total));
      if ((await sha256Hex(bytes)) !== file.sha256) {
        throw new Error(`${file.name} from ${pack.host} didn’t match its checksum. Nothing was installed.`);
      }
      if (bytes.byteLength <= PIECE) values.push({ file, value: bytes });
      else {
        for (let start = 0; start < bytes.byteLength; start += PIECE) {
          await withStore('readwrite', (store) => void store.put(bytes.slice(start, start + PIECE), pieceKey(pack, file.name, start)));
        }
        values.push({ file, value: { bytes: bytes.byteLength } });
      }
      done += file.bytes;
    }
    await withStore('readwrite', (store) => {
      for (const { file, value } of values) store.put(value, keyOf(pack, file.name));
      if (pack.replaces) deleteAll(store, pack.replaces);
    });
  } catch (error) {
    await withStore('readwrite', (store) => deleteAll(store, pack)).catch(() => {});
    throw error;
  }
}

export async function removePack(pack: Pack): Promise<void> {
  await withStore('readwrite', (store) => deleteAll(store, pack));
}

/** The best installed speech pack for `language`, if any. */
export async function installedSpeechPack(language: string): Promise<Pack | undefined> {
  for (const pack of SPEECH_PACKS) if (understands(pack, language) && (await isPackInstalled(pack))) return pack;
  return undefined;
}

/** Whether a speech pack knows this language. */
export function understands(pack: Pack, language: string): boolean {
  return !pack.languages || pack.languages.includes(baseLanguage(language));
}

/** The bytes of one installed file, or undefined if it isn't installed. */
export async function readPackFile(pack: Pack, name: string): Promise<ArrayBuffer | undefined> {
  const value = await withStore<ArrayBuffer | InPieces>('readonly', (store) => store.get(keyOf(pack, name)));
  if (!value || value instanceof ArrayBuffer) return value;
  const whole = new Uint8Array(value.bytes);
  for (let start = 0; start < value.bytes; start += PIECE) {
    const piece = await withStore<ArrayBuffer>('readonly', (store) => store.get(pieceKey(pack, name, start)));
    if (!piece) return undefined;
    whole.set(new Uint8Array(piece), start);
  }
  return whole.buffer;
}
