import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { BrowserTranslator, OpenAICompatibleChatModel, type ChatModel, type TranslationRequest, type Translator } from '@glossa/core';
import type { Settings } from '@/lib/settings';

/**
 * Gemma, which the app downloads and runs by itself (src-tauri/src/gemma.rs). In the settings it's the `on-device`
 * provider, as Glossa's own model is in the extension. Where it can't run or is too slow for live lines, the built-in
 * translator does those.
 */

export interface GemmaStatus {
  supported: boolean;
  downloading: boolean;
  /** Bytes still to download. 0 when it's here. */
  missingBytes: number;
  loaded: boolean;
  /** How long a line took when it was loaded last. */
  speed: { ms: number; slow: boolean } | null;
  /** Always too slow for live lines on this PC. */
  hopeless: boolean;
  /** Why it couldn't be loaded the last time. */
  problem: string | null;
}

interface Connection {
  url: string;
  key: string;
  slow: boolean;
}

/** The Rust side fails with plain text. */
const call = <T>(command: string): Promise<T> => invoke<T>(command).catch((error: unknown) => Promise.reject(error instanceof Error ? error : new Error(String(error))));

export const gemmaStatus = () => call<GemmaStatus>('gemma_status');
export const downloadGemma = () => call<void>('gemma_download');
export const cancelGemmaDownload = () => call<void>('gemma_cancel_download');
export const deleteGemma = () => call<void>('gemma_delete');
/** Loads Gemma if it isn't, which takes seconds, and times it. */
export const connectGemma = () => call<Connection>('gemma_connect');
export const onGemmaProgress = (listener: (progress: { done: number; total: number }) => void) =>
  listen<{ done: number; total: number }>('gemma-progress', (event) => listener(event.payload));

const modelAt = ({ url, key }: Connection): ChatModel => new OpenAICompatibleChatModel({ baseUrl: url, apiKey: key, model: 'gemma4:e4b' });

/** Gemma, loaded first if need be. */
export const gemma = async (): Promise<ChatModel> => modelAt(await connectGemma());

/** Gemma if it can answer right away, and quickly enough for live lines. */
export async function quickGemma(): Promise<ChatModel | null> {
  if (!(await gemmaStatus()).loaded) return null;
  const connection = await connectGemma();
  return connection.slow ? null : modelAt(connection);
}

/**
 * Who translates this: Gemma, or the built-in translator while Gemma isn't loaded or for live lines it's too slow
 * for. A clicked word can wait a little. Without the languages for the built-in translator, it's always Gemma.
 */
export async function gemmaOrBuiltIn({ from, to, sentence }: TranslationRequest, withModel: (model: ChatModel) => Translator): Promise<Translator> {
  const builtIn = new BrowserTranslator();
  const { loaded } = await gemmaStatus();
  const model = loaded && sentence ? await gemma().catch(() => null) : await quickGemma().catch(() => null);
  if (!model) return (await builtIn.availability(from, to)) === 'available' ? builtIn : withModel(await gemma());
  const translator = withModel(model);
  return {
    name: translator.name,
    // Its process may end at any time, for example when Windows runs out of memory.
    translate: (request, signal) =>
      translator.translate(request, signal).catch(async (error: unknown) => {
        if (signal?.aborted || (await builtIn.availability(from, to)) !== 'available') throw error;
        return builtIn.translate(request);
      }),
  };
}

/** Loads Gemma once Glossa listens, if it's to translate. Resolves with what to tell the viewer, if the built-in translator has to do it. */
export async function prepareGemma({ translator, ai }: Settings): Promise<string | null> {
  if (translator !== 'ai' || ai.provider !== 'on-device') return null;
  const { missingBytes, hopeless } = await gemmaStatus();
  // Settings says so already.
  if (missingBytes > 0 || hopeless) return null;
  try {
    const { slow } = await connectGemma();
    return slow ? 'Gemma is too slow on this PC right now, so the built-in translator does the subtitles.' : null;
  } catch (error) {
    return `The built-in translator does the subtitles. ${error instanceof Error ? error.message : String(error)}`;
  }
}
