import * as ort from 'onnxruntime-web/wasm';
import { LANGUAGE_FINDER, readPackFile } from './packs';

/** Opens the language finder in a worker. It takes speech (16 kHz mono) and gives what `LanguageFinder` (core) reads. */
export async function openLanguageFinder(): Promise<(samples: Float32Array) => Promise<Float32Array>> {
  const [file] = LANGUAGE_FINDER.files;
  const bytes = await readPackFile(LANGUAGE_FINDER, file!.name);
  if (!bytes) throw new Error('The language finder isn’t installed.');
  const session = await ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ['wasm'] });
  return async (samples) => {
    const { logp } = await session.run({ wav: new ort.Tensor('float32', samples, [1, samples.length]) });
    return logp!.data as Float32Array;
  };
}
