import { defineUnlistedScript } from '#imports';
import { pipeline } from '@huggingface/transformers';
import type { AsrWorkerReply, AsrWorkerRequest } from '@/lib/asr';
import { usePacksForModels } from '@/lib/pack-env';

/**
 * Runs Whisper (transformers.js with ONNX Runtime on the CPU, as WebAssembly) on this device. Started
 * as a worker by the offscreen document. The model files come from the installed speech pack in the
 * extension's own storage; nothing is requested from the network.
 */

export default defineUnlistedScript({
  exclude: ['firefox'],
  main() {
    usePacksForModels();

    const scope = self as unknown as {
      onmessage: ((event: MessageEvent<AsrWorkerRequest>) => void) | null;
      postMessage(message: AsrWorkerReply): void;
    };
    type Transcriber = (
      samples: Float32Array,
      options: Record<string, unknown>,
    ) => Promise<{ chunks?: { timestamp: [number, number | null]; text: string }[]; text: string }>;
    let transcriber: Promise<Transcriber> | undefined;

    const fail = (error: unknown, id?: number) =>
      scope.postMessage({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });

    scope.onmessage = async (event) => {
      const request = event.data;
      if (request.type === 'load') {
        transcriber = pipeline('automatic-speech-recognition', request.pack, { dtype: 'q8', device: 'wasm' }) as unknown as Promise<Transcriber>;
        transcriber.then(() => scope.postMessage({ type: 'ready' }), (error: unknown) => fail(error));
        return;
      }
      try {
        if (!transcriber) throw new Error('The speech model isn’t loaded.');
        const result = await (await transcriber)(request.samples, {
          language: request.language || undefined,
          task: 'transcribe',
          return_timestamps: true,
        });
        const chunks = (result.chunks ?? [{ timestamp: [0, null] as [number, number | null], text: result.text }]).map((chunk) => ({
          start: chunk.timestamp[0],
          end: chunk.timestamp[1],
          text: chunk.text,
        }));
        scope.postMessage({ type: 'lines', id: request.id, chunks });
      } catch (error) {
        fail(error, request.id);
      }
    };
  },
});
