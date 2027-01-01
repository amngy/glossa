import { defineUnlistedScript } from '#imports';
import { LogitsProcessor, LogitsProcessorList, pipeline, type Tensor } from '@huggingface/transformers';
import { errorMessage, loopingRound, quietestSplit } from '@glossa/core';
import { openLanguageFinder } from '@/lib/language-finder-model';
import type { AsrWorkerReply, AsrWorkerRequest } from '@/lib/asr';
import { usePacksForModels } from '@/lib/pack-env';
import { LANGUAGE_FINDER, PARAKEET_EUROPEAN, PARAKEET_JAPANESE, PARAKEET_V3 } from '@/lib/packs';
import { openParakeet, type Hear } from '@/lib/parakeet';

/**
 * Runs Parakeet or Whisper (with ONNX Runtime on the CPU, as WebAssembly) on this device. Started
 * as a worker by lib/asr-capture.ts. The model files come from the installed speech pack in the
 * extension's own storage; nothing is requested from the network.
 */

const SAMPLE_RATE = 16000;
/** Whisper writes at most 448 tokens, a few of which are taken. */
const MOST_TOKENS = 440;
/** Far more tokens than anyone says in a second, in any language. */
const TOKENS_PER_SECOND = 16;
/** Shorter sound that sends Whisper into a loop isn't worth a second try. */
const WORTH_SPLITTING = 2 * SAMPLE_RATE;

/** Ends the text as soon as Whisper gets stuck repeating itself. */
class LoopGuard extends LogitsProcessor {
  looped = false;

  constructor(private readonly endToken: number) {
    super();
  }

  override _call(tokens: bigint[][], scores: Tensor): Tensor {
    // The tokens from the end token on are marks and times, which differ from one round to the next.
    const words = tokens[0]!.map(Number).filter((token) => token < this.endToken);
    if (loopingRound(words) > 0) {
      this.looped = true;
      const data = scores.data as Float32Array;
      data.fill(-Infinity);
      data[this.endToken] = 0;
    }
    return scores;
  }
}

export default defineUnlistedScript({
  main() {
    usePacksForModels();

    const scope = self as unknown as {
      onmessage: ((event: MessageEvent<AsrWorkerRequest>) => void) | null;
      postMessage(message: AsrWorkerReply): void;
    };
    interface Chunk {
      timestamp: [number, number | null];
      text: string;
    }
    type Transcriber = ((samples: Float32Array, options: Record<string, unknown>) => Promise<{ chunks?: Chunk[]; text: string }>) & {
      model: { generation_config: { eos_token_id: number | number[] } };
    };
    /** Whisper wants to know the language; Parakeet hears it. */
    let finder: ReturnType<typeof openLanguageFinder> | undefined;
    let engine: Promise<Hear | ((samples: Float32Array, language: string) => ReturnType<Hear>)> | undefined;

    const fail = (error: unknown, id?: number) =>
      scope.postMessage({ type: 'error', id, message: errorMessage(error) });

    /** Recognises one utterance. Where Whisper gets into a loop, its two halves usually go well. */
    async function hear(whisper: Transcriber, samples: Float32Array, language: string, maySplit = true): Promise<Chunk[]> {
      const guard = new LoopGuard([whisper.model.generation_config.eos_token_id].flat()[0]!);
      const processors = new LogitsProcessorList();
      processors.push(guard);
      const result = await whisper(samples, {
        language: language || undefined,
        task: 'transcribe',
        return_timestamps: true,
        logits_processor: processors,
        // Also keeps transformers.js from reading on after the speech, where Whisper makes up lines for the silence.
        max_new_tokens: Math.min(MOST_TOKENS, 20 + Math.ceil((samples.length / SAMPLE_RATE) * TOKENS_PER_SECOND)),
      });
      if (guard.looped && maySplit && samples.length >= WORTH_SPLITTING) {
        const at = quietestSplit(samples, SAMPLE_RATE);
        const first = await hear(whisper, samples.subarray(0, at), language, false);
        const second = await hear(whisper, samples.subarray(at), language, false);
        const later = (seconds: number) => seconds + at / SAMPLE_RATE;
        return [...first, ...second.map(({ timestamp: [start, end], text }): Chunk => ({ timestamp: [later(start), end === null ? null : later(end)], text }))];
      }
      return result.chunks ?? [{ timestamp: [0, null], text: result.text }];
    }

    async function openWhisper(pack: string) {
      const whisper = (await pipeline('automatic-speech-recognition', pack, { dtype: 'q8', device: 'wasm' })) as unknown as Transcriber;
      return async (samples: Float32Array, language: string) =>
        (await hear(whisper, samples, language)).map(({ timestamp: [start, end], text }) => ({ start, end, text }));
    }

    scope.onmessage = async (event) => {
      const request = event.data;
      if (request.type === 'load' && request.pack === LANGUAGE_FINDER.id) {
        finder = openLanguageFinder();
        finder.then(() => scope.postMessage({ type: 'ready' }), (error: unknown) => fail(error));
        return;
      }
      if (request.type === 'load') {
        const parakeet = [PARAKEET_EUROPEAN, PARAKEET_V3, PARAKEET_JAPANESE].find((pack) => pack.id === request.pack);
        const opening = parakeet ? openParakeet(parakeet) : openWhisper(request.pack);
        engine = opening;
        opening.then(() => scope.postMessage({ type: 'ready' }), (error: unknown) => fail(error));
        return;
      }
      try {
        if (request.type === 'identify') {
          if (!finder) throw new Error('The language finder isn’t loaded.');
          scope.postMessage({ type: 'identified', id: request.id, output: await (await finder)(request.samples) });
          return;
        }
        if (!engine) throw new Error('The speech model isn’t loaded.');
        const chunks = await (await engine)(request.samples, request.language);
        scope.postMessage({ type: 'lines', id: request.id, chunks });
      } catch (error) {
        fail(error, request.id);
      }
    };
  },
});
