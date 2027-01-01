import { errorMessage } from '@glossa/core';
import { defineUnlistedScript } from '#imports';
import type { TranslatorReply, TranslatorRequest } from '@/lib/local-translator';
import { readModel } from '@/lib/translation-models';

/**
 * Runs Glossa's own translator in Firefox: Mozilla's models with packages/translator, compiled to WebAssembly.
 * Started by the background page (lib/local-translator-host.ts). The models come from the extension's storage.
 */

/** Loaded models, at about 60 MB each: enough for two languages in turn, both by way of English. */
const MOST_LOADED = 4;

/** What packages/translator/src/wasm.rs exports. */
interface Engine {
  memory: WebAssembly.Memory;
  reserve(bytes: number): number;
  load(...files: number[]): number;
  unload(engine: number): void;
  translate(first: number, second: number, ...texts: number[]): number;
  answer(): number;
  answer_bytes(): number;
}

export default defineUnlistedScript({
  include: ['firefox'],
  main() {
    const scope = self as unknown as {
      onmessage: ((event: MessageEvent<TranslatorRequest>) => void) | null;
      postMessage(message: TranslatorReply): void;
    };
    // Workers have no `browser`; they run at the extension's own origin.
    const engine = fetch(new URL('/translator/translator.wasm', self.location.href))
      .then((response) => response.arrayBuffer())
      .then((bytes) => WebAssembly.instantiate(bytes, {}))
      .then(({ instance }) => instance.exports as unknown as Engine);

    /** Each loaded model's number, the one used last at the end. */
    const loaded = new Map<string, number>();

    /** Writes `bytes` where the engine takes them from. */
    const put = (wasm: Engine, bytes: Uint8Array): [number, number] => {
      const at = wasm.reserve(bytes.length);
      new Uint8Array(wasm.memory.buffer).set(bytes, at);
      return [at, bytes.length];
    };
    const answer = (wasm: Engine) => new TextDecoder().decode(new Uint8Array(wasm.memory.buffer, wasm.answer(), wasm.answer_bytes()));

    async function model(wasm: Engine, name: string): Promise<number> {
      let number = loaded.get(name);
      loaded.delete(name);
      if (number === undefined) {
        const { model, shortlist, vocab, srcVocab = vocab, trgVocab = vocab } = await readModel(name);
        const oldest = loaded.size >= MOST_LOADED && loaded.entries().next().value;
        if (oldest) {
          wasm.unload(oldest[1]);
          loaded.delete(oldest[0]);
        }
        number = wasm.load(...put(wasm, model!), ...put(wasm, srcVocab!), ...put(wasm, trgVocab!), ...put(wasm, shortlist!));
        if (number < 0) throw new Error(answer(wasm));
      }
      loaded.set(name, number);
      return number;
    }

    async function translate({ models, text, sentence, to }: TranslatorRequest): Promise<string> {
      const wasm = await engine;
      const first = await model(wasm, models[0]!);
      const second = models[1] ? await model(wasm, models[1]) : -1;
      const encode = (value: string) => put(wasm, new TextEncoder().encode(value));
      const failed = wasm.translate(first, second, ...encode(text), ...encode(sentence ?? ''), ...encode(to));
      if (failed) throw new Error(answer(wasm));
      return answer(wasm);
    }

    // One after the other: loading waits for storage, and the engine is used by one request at a time.
    let last: Promise<unknown> = Promise.resolve();
    scope.onmessage = ({ data }) => {
      last = last.then(() => translate(data)).then(
        (text) => scope.postMessage({ id: data.id, text: text as string }),
        (error: unknown) =>
          // After a WebAssembly error the engine can't be used again.
          scope.postMessage({ id: data.id, error: errorMessage(error), broken: error instanceof WebAssembly.RuntimeError }),
      );
    };
  },
});
