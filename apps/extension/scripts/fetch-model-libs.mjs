// Downloads the compiled WebGPU code for Glossa's on-device models into public/webllm/, so it ships
// inside the extension. Browser extension stores don't allow downloading code at runtime; the model
// weights are data and are downloaded when the user asks for them.
//
// The files come from WebLLM's prebuilt model libraries, pinned to a commit and checked by SHA-256.
// Run automatically before `dev`, `build` and `zip`.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const COMMIT = '025bcaf3780fa8254f5e5efd3bfea0a5397248f4'; // mlc-ai/binary-mlc-llm-libs, for WebLLM 0.2.85
const BASE = `https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/${COMMIT}/web-llm-models/v0_2_84/base`;
const FILES = {
  'Qwen3.5-2B-q4f16_1_cs1k-webgpu.wasm': 'b0f951d411e4fd59fe2af76be9328905ae30549e570a192a841c958b293ecd53',
  'Qwen3.5-4B-q4f16_1_cs1k-webgpu.wasm': '7e8f9895daa710a83952efac4d5c6f36e9f89dc684b25022746d881bdc904712',
  'Qwen3.5-9B-q4f16_1_cs1k-webgpu.wasm': '3014c1d8958083edf621145596a6d7a832178aef2aefe48a0dbde16d38f7c857',
  // For GPUs without 16-bit shader support.
  'Qwen3.5-2B-q4f32_1_cs1k-webgpu.wasm': '0fc73363adf9b9c81f652421138b61bec238a1387b01c8fccffd9d3ea45be9dd',
};

// Tells speech from other sound, for speech recognition (packages/core/src/asr/voice.ts). MIT licence.
const VOICE_BASE = 'https://raw.githubusercontent.com/snakers4/silero-vad/v6.2.1';
const VOICE_FILES = {
  'src/silero_vad/data/silero_vad_16k.safetensors': 'c59271c284ae9c8335d795d60e0bfdb71aaaceec578d9bd9ffc1b8153c319ea1',
  LICENSE: '2e63e9a38b6e8fc0c7bc37ce174caca1862870856c6daf5697cfb785e925520b',
};

const publicDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// GitHub answers 503 now and then, sometimes for a minute, which failed whole builds. So it gets two minutes.
async function download(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url);
      if (response.ok) return Buffer.from(await response.arrayBuffer());
      const error = new Error(`${url}: HTTP ${response.status}`);
      error.final = response.status < 500 && response.status !== 429;
      throw error;
    } catch (error) {
      if (error.final || attempt === 8) throw error;
      const seconds = Math.min(2 ** attempt, 30);
      console.log(`failed (${error.message}), trying again in ${seconds} s`);
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
    }
  }
}

async function fetchAll(base, files, folder) {
  const outDir = join(publicDir, folder);
  mkdirSync(outDir, { recursive: true });
  for (const [name, expected] of Object.entries(files)) {
    const path = join(outDir, basename(name));
    if (existsSync(path) && sha256(readFileSync(path)) === expected) continue;
    process.stdout.write(`Downloading ${name}… `);
    const data = await download(`${base}/${name}`);
    const actual = sha256(data);
    if (actual !== expected) throw new Error(`${name}: SHA-256 mismatch (expected ${expected}, got ${actual})`);
    writeFileSync(path, data);
    console.log(`${(data.length / 1e6).toFixed(1)} MB`);
  }
}

await fetchAll(BASE, FILES, 'webllm');
await fetchAll(VOICE_BASE, VOICE_FILES, 'vad');

// The WebAssembly runtime for speech recognition (ONNX Runtime Web, a dependency of transformers.js)
// also has to ship inside the extension. It comes from node_modules, so the lockfile pins it.
import { copyFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';

const transformers = realpathSync(createRequire(import.meta.url).resolve('@huggingface/transformers'));
const ortDist = join(transformers.slice(0, transformers.lastIndexOf('node_modules') + 'node_modules'.length), 'onnxruntime-web', 'dist');
const ortOut = join(publicDir, 'ort');
mkdirSync(ortOut, { recursive: true });
for (const name of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) copyFileSync(join(ortDist, name), join(ortOut, name));
