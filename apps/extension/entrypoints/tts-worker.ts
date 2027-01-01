import { errorMessage } from '@glossa/core';
import { defineUnlistedScript } from '#imports';
import { pipeline } from '@huggingface/transformers';
import { usePacksForModels } from '@/lib/pack-env';
import { readPackFile, VOICE_PACK } from '@/lib/packs';
import type { TtsWorkerReply, TtsWorkerRequest } from '@/lib/tts';

/**
 * Runs the offline voice (Supertonic 3 with transformers.js, on the CPU as WebAssembly) on this device.
 * Started as a worker by lib/tts-player.ts. Everything comes from the installed voice pack.
 */
export default defineUnlistedScript({
  main() {
    usePacksForModels();

    const scope = self as unknown as {
      onmessage: ((event: MessageEvent<TtsWorkerRequest>) => void) | null;
      postMessage(message: TtsWorkerReply): void;
    };
    type Synthesizer = (text: string, options: Record<string, unknown>) => Promise<{ audio: Float32Array; sampling_rate: number }>;

    async function load() {
      const voice = await readPackFile(VOICE_PACK, 'voices/F1.bin');
      if (!voice) throw new Error('The extra voice isn’t installed. Install it in Settings → Your downloads.');
      const synthesize = (await pipeline('text-to-speech', VOICE_PACK.id, {
        device: 'wasm',
        // The 8-bit denoiser sounds like the full one and is faster; the other two don't survive quantization.
        dtype: { text_encoder: 'fp32', latent_denoiser: 'q8', voice_decoder: 'fp32' },
      })) as unknown as Synthesizer;
      return { synthesize, voice: new Float32Array(voice) };
    }
    let model: ReturnType<typeof load> | undefined;

    let latest = 0;

    scope.onmessage = async ({ data: { id, pieces, speed } }) => {
      latest = id;
      try {
        model ??= load();
        const { synthesize, voice } = await model.catch((error: unknown) => {
          model = undefined; // try again next time
          throw error;
        });
        for (const [i, piece] of pieces.entries()) {
          if (id !== latest) return; // replaced: don't synthesize what nobody will hear
          const { audio, sampling_rate } = await synthesize(piece, { speaker_embeddings: voice, num_inference_steps: 5, speed });
          scope.postMessage({ id, audio, sampleRate: sampling_rate, last: i === pieces.length - 1 });
        }
      } catch (error) {
        scope.postMessage({ id, error: errorMessage(error) });
      }
    };
  },
});
