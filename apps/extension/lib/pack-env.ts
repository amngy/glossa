import { env } from '@huggingface/transformers';
import { PACKS, readPackFile } from './packs';

/** Model files are asked for as `<POOL><pack id>/<file>` and answered from the pack. */
const POOL = 'https://glossa-pack.invalid/';

/** Half of the processor's threads, so that the video keeps playing smoothly; more than four hardly help. */
export function modelThreads(isolated = self.crossOriginIsolated, processors = navigator.hardwareConcurrency): number {
  return isolated ? Math.min(4, Math.max(1, Math.floor(processors / 2))) : 1;
}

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
  // Threads need the cross-origin isolation asked for in the manifest (wxt.config.ts).
  env.backends.onnx.wasm!.numThreads = modelThreads();
  env.backends.onnx.wasm!.wasmPaths = {
    // Workers have no chrome.runtime; they run at the extension's own origin.
    mjs: new URL('/ort/ort-wasm-simd-threaded.mjs', self.location.href).href,
    wasm: new URL('/ort/ort-wasm-simd-threaded.wasm', self.location.href).href,
  };
}
