import { env } from '@huggingface/transformers';
import { PACKS, readPackFile } from './packs';

/** Model files are asked for as `<POOL><pack id>/<file>` and answered from the pack. */
const POOL = 'https://glossa-pack.invalid/';

/**
 * Points transformers.js, in a worker, at the installed packs in the extension's own storage, so that
 * nothing is requested from the network. Model ids are pack ids.
 */
export function usePacksForModels(): void {
  env.allowLocalModels = false;
  env.remoteHost = POOL;
  env.remotePathTemplate = '{model}/';
  env.useBrowserCache = false;
  env.useWasmCache = false;
  env.fetch = async (input) => {
    const url = String(input);
    const [id, ...path] = url.startsWith(POOL) ? url.slice(POOL.length).split('/') : [];
    const pack = PACKS.find((candidate) => candidate.id === id);
    const bytes = pack && (await readPackFile(pack, path.join('/')));
    return bytes ? new Response(bytes) : new Response(null, { status: 404, statusText: 'Not installed' });
  };
  // The WebAssembly runtime ships inside the extension: extensions can't run code downloaded at runtime.
  // One thread: multiple threads need cross-origin isolation, which extension pages don't have.
  env.backends.onnx.wasm!.numThreads = 1;
  env.backends.onnx.wasm!.wasmPaths = {
    // Workers have no chrome.runtime; they run at the extension's own origin.
    mjs: new URL('/ort/ort-wasm-simd-threaded.mjs', self.location.href).href,
    wasm: new URL('/ort/ort-wasm-simd-threaded.wasm', self.location.href).href,
  };
}
