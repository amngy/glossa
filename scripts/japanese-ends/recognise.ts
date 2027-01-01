// What Parakeet hears in the videos of videos.json, cut into stretches as the extension does it. Goes on where it stopped.
//   npx tsx recognise.ts     sources/yodas-audio/<shard>/<video>.f32 (16 kHz, mono)  ->  heard/<shard>_<video>.json
// Needs onnxruntime-node, the extension's Japanese pack in sources/parakeet and its Silero weights as sources/vad.safetensors.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import * as ort from 'onnxruntime-node';
import { collapse, Endpointer, hearGaps, melPicture, readTokens, VoiceDetector } from '../../packages/core/src/index';

const RATE = 16_000;
const bytes = (path: string) => new Uint8Array(readFileSync(path)).buffer;
const tokens = readTokens(readFileSync('sources/parakeet/tokens.txt', 'utf8'));
const voice = bytes('sources/vad.safetensors');
const model = await ort.InferenceSession.create('sources/parakeet/model.int8.onnx');

async function hear(samples: Float32Array) {
  const { data, frames } = melPicture(samples, 80);
  const { logprobs } = await model.run({
    audio_signal: new ort.Tensor('float32', data, [1, 80, frames]),
    length: new ort.Tensor('int64', [BigInt(frames)], [1]),
  });
  const [, steps, width] = logprobs!.dims as [number, number, number];
  return collapse(logprobs!.data as Float32Array, steps, width, width - 1);
}

mkdirSync('heard', { recursive: true });
const videos = JSON.parse(readFileSync('videos.json', 'utf8')) as Record<string, string[]>;
for (const [shard, names] of Object.entries(videos)) {
  for (const name of names) {
    const sound = `sources/yodas-audio/${shard}/${name}.f32`;
    const out = `heard/${shard}_${name}.json`;
    if (existsSync(out) || !existsSync(sound)) continue;
    const cutter = new Endpointer(new VoiceDetector(voice), { maxLength: 15 });
    const stretches = [];
    for (const { start, samples } of [...cutter.push(new Float32Array(bytes(sound))), ...cutter.flush()]) {
      const pieces = await hearGaps(samples, hear, tokens);
      stretches.push({ start: start / RATE, pieces: pieces.map((piece) => [tokens[piece.token], piece.start, piece.end]) });
    }
    writeFileSync(out, JSON.stringify(stretches));
  }
}
