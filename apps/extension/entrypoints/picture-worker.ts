import { defineUnlistedScript } from '#imports';
import { decodeRow, detectionInput, recognitionInput, textBoxes, withoutWeights, type FoundRow, type ImageTensor } from '@glossa/core';
import * as ort from 'onnxruntime-web/wasm';
import { modelThreads } from '@/lib/pack-env';
import { PICTURE_READER, readPackFile } from '@/lib/packs';
import type { PictureReply, PictureWorkerRequest } from '@/lib/picture-worker-messages';

/** Reads the text in pictures with PP-OCRv6 on this device, from the installed subtitle reader pack. */
export default defineUnlistedScript({
  main() {
    ort.env.wasm.numThreads = modelThreads();
    ort.env.wasm.wasmPaths = {
      mjs: new URL('/ort/ort-wasm-simd-threaded.mjs', self.location.href).href,
      wasm: new URL('/ort/ort-wasm-simd-threaded.wasm', self.location.href).href,
    };

    async function file(name: string): Promise<ArrayBuffer> {
      const bytes = await readPackFile(PICTURE_READER, name);
      if (!bytes) throw new Error('The subtitle reader isn’t installed. Install it in Settings → Videos without subtitles.');
      return bytes;
    }

    async function open(name: string): Promise<ort.InferenceSession> {
      const bytes = new Uint8Array(await file(name));
      // As in lib/parakeet.ts: without `disable_prepacking`, the runtime keeps a second copy of the weights.
      const extra = { session: { disable_prepacking: '1' } };
      return ort.InferenceSession.create(withoutWeights(bytes, name), { executionProviders: ['wasm'], externalData: [{ path: name, data: bytes }], extra });
    }

    async function load() {
      const detector = await open('det.onnx');
      const recogniser = await open('rec.onnx');
      const characters = JSON.parse(new TextDecoder().decode(await file('dictionary.json'))) as string[];
      return { detector, recogniser, characters };
    }
    let model: ReturnType<typeof load> | undefined;
    /** Lines waiting to be read. */
    let waiting = 0;

    async function run(session: ort.InferenceSession, input: ImageTensor): Promise<ort.Tensor> {
      const outputs = await session.run({ [session.inputNames[0]!]: new ort.Tensor('float32', input.data, [1, 3, input.height, input.width]) });
      return outputs[session.outputNames[0]!]!;
    }

    async function read(image: string, all?: boolean): Promise<FoundRow[]> {
      model ??= load();
      const { detector, recogniser, characters } = await model.catch((error: unknown) => {
        model = undefined; // try again next time
        throw error;
      });
      const bitmap = await createImageBitmap(await (await fetch(image)).blob());
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height);
      const input = detectionInput(pixels);
      const marked = await run(detector, input);
      const rows: FoundRow[] = [];
      // The biggest rows are the ones that can be the subtitle. All of them are wanted with the video paused.
      for (const box of textBoxes(marked.data as Float32Array, input.width, input.height).sort((a, b) => b.width * b.height - a.width * a.height).slice(0, all ? 40 : 4)) {
        // All of a frame takes a while. A line that's waiting goes first: the video has moved on by then.
        if (all) await new Promise((resolve) => setTimeout(resolve));
        if (all && waiting > 0) break;
        const output = await run(recogniser, recognitionInput(pixels, box));
        const [, steps, classes] = output.dims as [number, number, number];
        rows.push({ ...decodeRow(output.data as Float32Array, steps, classes, characters), box });
      }
      return rows;
    }

    const scope = self as unknown as {
      onmessage: ((event: MessageEvent<PictureWorkerRequest>) => void) | null;
      postMessage(message: PictureReply): void;
    };
    // One picture at a time: a session runs one input at once.
    let queue = Promise.resolve();
    scope.onmessage = ({ data: { id, image, all } }) => {
      if (!all) waiting++;
      queue = queue.then(async () => {
        if (!all) waiting--;
        try {
          scope.postMessage({ id, rows: await read(image, all) });
        } catch (error) {
          scope.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
        }
      });
    };
  },
});
