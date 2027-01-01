import * as ort from 'onnxruntime-web/wasm';
import { collapse, hearGaps, melPicture, piecesToSegments, readTokens, SentenceEnds, transduce, withoutWeights, type SpeechPiece } from '@glossa/core';
import { PARAKEET_JAPANESE, readPackFile, type Pack } from './packs';

/** Turns one utterance into lines, timed in seconds from its start. */
export type Hear = (samples: Float32Array) => Promise<{ start: number; end: number | null; text: string }[]>;

const { Tensor } = ort;
const length = (frames: number) => new Tensor('int64', [BigInt(frames)], [1]);
const count = (value: number) => new Tensor('int32', [value], [1]);

async function open(pack: Pack, name: string): Promise<ort.InferenceSession> {
  const bytes = await readPackFile(pack, name);
  if (!bytes) throw new Error('The speech pack isn’t installed completely. Remove it in Settings → Your downloads → One by one and install it again.');
  const file = new Uint8Array(bytes);
  // Without `disable_prepacking`, the runtime keeps a second copy of the weights and is no faster.
  const extra = { session: { disable_prepacking: '1' } };
  return ort.InferenceSession.create(withoutWeights(file, name), { executionProviders: ['wasm'], externalData: [{ path: name, data: file }], extra });
}

/** What the text model remembers: its output for the last token, and its state after it. */
interface Memory {
  output: ort.Tensor;
  state: ort.Tensor;
  cell: ort.Tensor;
}

/** The 25 European languages (a TDT model): one network hears, one follows the text so far, one decides. */
async function openEuropean(pack: Pack): Promise<(samples: Float32Array) => Promise<SpeechPiece[]>> {
  const encoder = await open(pack, 'encoder.int8.onnx');
  const decoder = await open(pack, 'decoder.int8.onnx');
  const joiner = await open(pack, 'joiner.int8.onnx');
  const nothing = () => new Tensor('float32', new Float32Array(2 * 640), [2, 1, 640]);
  return (samples) =>
    transduce<Memory>(samples, {
      bands: 128,
      blank: 8192,
      async encode(mel, frames) {
        const { outputs, encoded_lengths: steps } = await encoder.run({ audio_signal: new Tensor('float32', mel, [1, 128, frames]), length: length(frames) });
        const [, width, all] = outputs!.dims as [number, number, number];
        const found = outputs!.data as Float32Array;
        const data = new Float32Array(found.length);
        for (let step = 0; step < all; step++) for (let i = 0; i < width; i++) data[step * width + i] = found[i * all + step]!;
        return { data, steps: Number((steps!.data as BigInt64Array)[0]), width };
      },
      async predict(token, memory) {
        const out = await decoder.run({
          targets: new Tensor('int32', [token], [1, 1]),
          target_length: count(1),
          'states.1': memory?.state ?? nothing(),
          'onnx::Slice_3': memory?.cell ?? nothing(),
        });
        return { output: out.outputs!, state: out.states!, cell: out['162']! };
      },
      async join(moment, memory) {
        const out = await joiner.run({ encoder_outputs: new Tensor('float32', moment.slice(), [1, moment.length, 1]), decoder_outputs: memory.output });
        return out.outputs!.data as Float32Array;
      },
    });
}

/** Japanese (a CTC model): one network. */
async function openJapanese(pack: Pack): Promise<(samples: Float32Array) => Promise<SpeechPiece[]>> {
  const model = await open(pack, 'model.int8.onnx');
  return async (samples) => {
    const { data, frames } = melPicture(samples, 80);
    const { logprobs } = await model.run({ audio_signal: new Tensor('float32', data, [1, 80, frames]), length: length(frames) });
    const [, steps, width] = logprobs!.dims as [number, number, number];
    return collapse(logprobs!.data as Float32Array, steps, width, width - 1);
  };
}

export async function openParakeet(pack: Pack): Promise<Hear> {
  const file = await readPackFile(pack, 'tokens.txt');
  const tokens = readTokens(new TextDecoder().decode(file));
  if (pack === PARAKEET_JAPANESE) {
    const recognise = await openJapanese(pack);
    // Ships inside the extension.
    const sentences = new SentenceEnds(await (await fetch(new URL('/speech/japanese-ends.bin', location.href))).arrayBuffer());
    return async (samples) => {
      const pieces = await hearGaps(samples, recognise, tokens);
      return piecesToSegments(pieces, tokens, sentences.after(pieces, tokens));
    };
  }
  const recognise = await openEuropean(pack);
  return async (samples) => piecesToSegments(await recognise(samples), tokens);
}
