import {
  AnthropicChatModel,
  baseLanguage,
  BrowserLanguageModel,
  chineseReadings,
  LibreTranslateTranslator,
  LlmDictionary,
  LlmExplainer,
  LlmGlosser,
  LlmTranslator,
  LruCache,
  OpenAICompatibleChatModel,
  WiktionaryDictionary,
  type ChatModel,
  type Translator,
  answerRoom,
  askVideo,
} from '@glossa/core';
import { handleMessages } from '@/lib/messages';
import { getSecrets, getSettings, keyFor, sealStoredSecrets, updateSecrets } from '@/lib/settings';
import { speak } from '@/lib/speech';
import { changeWords } from '@/lib/vocab-store';

/** Fired when the overlay's settings button is pressed; the app opens its settings. */
export const OPEN_SETTINGS_EVENT = 'glossa:open-settings';

const NOT_IN_PLAYER = 'This isn’t in the web player yet. The browser extension has it.';

const builtInModel = new BrowserLanguageModel();

/** The configured AI model, or null when AI is off. */
export async function createChatModel(): Promise<ChatModel | null> {
  const [settings, secrets] = await Promise.all([getSettings(), getSecrets()]);
  const { provider, model, baseUrl } = settings.ai;
  switch (provider) {
    case 'built-in':
      return builtInModel;
    case 'on-device':
      throw new Error(`Glossa’s downloadable model: ${NOT_IN_PLAYER} Choose another AI model in settings.`);
    case 'anthropic':
      if (!secrets.anthropicApiKey) throw new Error('Add your Anthropic API key in settings.');
      return new AnthropicChatModel({ apiKey: secrets.anthropicApiKey, model });
    case 'openai-compatible':
      if (!baseUrl || !model) throw new Error('Set the server URL and model name in settings.');
      return new OpenAICompatibleChatModel({ baseUrl, model, apiKey: keyFor('openaiCompatible', secrets, baseUrl) });
    case 'none':
      return null;
  }
}

/** The configured translator. The browser's built-in one runs in the overlay instead. */
export async function createTranslator(): Promise<Translator> {
  const [settings, secrets] = await Promise.all([getSettings(), getSecrets()]);
  switch (settings.translator) {
    case 'deepl':
      // DeepL's API doesn't allow requests from web pages (no CORS); the extension isn't a web page.
      throw new Error('DeepL doesn’t accept requests from web pages. Choose another translator in settings.');
    case 'libretranslate':
      return new LibreTranslateTranslator({ url: settings.libreTranslateUrl, apiKey: keyFor('libreTranslate', secrets, settings.libreTranslateUrl) });
    case 'ai': {
      const model = await createChatModel();
      if (!model) throw new Error('Choose an AI model in settings to translate with AI.');
      return new LlmTranslator(model);
    }
    case 'browser':
      throw new Error('The built-in browser translator runs in the page.');
  }
}

/**
 * A failed fetch from a page is usually the server refusing the player's address (CORS), or the
 * server not running. Says what to check.
 */
export function describeNetworkError(error: unknown): Error {
  if (error instanceof TypeError && /fetch|network|load failed/i.test(error.message)) {
    return new Error(
      `Couldn’t reach the server. Check that it’s running and that it allows requests from ${location.origin}` +
        ' (for Ollama, set OLLAMA_ORIGINS). See the player’s README.',
    );
  }
  return error instanceof Error ? error : new Error(String(error));
}

function describeDictionaryError(error: unknown): Error {
  if (error instanceof TypeError) return new Error('Couldn’t reach Wiktionary. Check your connection.');
  return error instanceof Error ? error : new Error(String(error));
}

/** Answers the overlay's requests in this page, where the extension asks its background worker. */
export function startHandlers(): void {
  void sealStoredSecrets();
  const dictionary = new WiktionaryDictionary();
  const cache = new LruCache<string, Promise<unknown>>(1000);

  function cached<T>(key: string, load: () => Promise<T>, describe = describeNetworkError): Promise<T> {
    const hit = cache.get(key) as Promise<T> | undefined;
    if (hit) return hit;
    const pending = load().catch((error: unknown) => {
      cache.delete(key);
      throw describe(error);
    });
    cache.set(key, pending);
    return pending;
  }

  const unavailable = async (): Promise<never> => {
    throw new Error(NOT_IN_PLAYER);
  };

  handleMessages({
    async translate(request) {
      const settings = await getSettings();
      const usesContext = settings.translator === 'ai' || settings.translator === 'deepl';
      const context = usesContext ? `|${JSON.stringify([request.sentence ?? '', request.context ?? null])}` : '';
      const key = `t|${settings.translator}|${settings.ai.provider}:${settings.ai.model}|${request.from}>${request.to}|${request.text}${context}`;
      return cached(key, async () => (await createTranslator()).translate(request));
    },

    async translateLines(request) {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('Choose an AI model in Glossa’s settings to translate with AI.');
      const aiModel = settings.ai.provider === 'on-device' ? settings.ai.onDeviceModel : settings.ai.model;
      return cached(`tl|${settings.ai.provider}:${aiModel}|${JSON.stringify(request)}`, () => new LlmTranslator(model).translateLines(request));
    },

    lookup: ({ word, lang, to }) => cached(`d|${lang}>${to}|${word}`, () => dictionary.lookup(word, lang, to), describeDictionaryError),

    async lookupAi({ word, lang }) {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('Choose an AI model in settings.');
      const key = `da|${model.name}|${settings.nativeLanguage}|${lang}|${word}`;
      return cached(key, () => new LlmDictionary(model).lookup(word, lang, settings.nativeLanguage));
    },

    async askVideo(request) {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('Choose an AI model in Glossa’s settings to ask questions.');
      const asked = { ...request, answerIn: settings.nativeLanguage };
      return askVideo(model, asked, answerRoom(settings.ai)).catch((error: unknown) => Promise.reject(describeNetworkError(error)));
    },
    async explain(request) {
      const model = await createChatModel();
      if (!model) throw new Error('Choose an AI model in settings to get explanations.');
      return cached(`e|${model.name}|${JSON.stringify(request)}`, () => new LlmExplainer(model).explain(request));
    },

    async gloss(request) {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('Choose an AI model in settings.');
      const key = `g|${settings.ai.provider}:${settings.ai.model}|${request.from}>${request.to}|${JSON.stringify([request.before ?? '', request.chunks])}`;
      return cached(key, () => new LlmGlosser(model).gloss(request));
    },

    async testAi() {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('No AI model selected.');
      return new LlmExplainer(model)
        .explain({ kind: 'word', word: 'amigos', sentence: '¡Hola, amigos!', lang: 'es', explainIn: settings.nativeLanguage })
        .catch((error: unknown) => Promise.reject(describeNetworkError(error)));
    },

    aiModels: unavailable,
    async testTranslator() {
      const settings = await getSettings();
      return (await createTranslator())
        .translate({ text: 'Where is the library?', from: 'en', to: settings.nativeLanguage })
        .catch((error: unknown) => Promise.reject(describeNetworkError(error)));
    },

    changeWords,
    // The player's words aren't shared with the desktop app.
    syncWords: async () => ({ on: false }),
    getSecrets,
    updateSecrets: async (patch) => (await updateSecrets(patch), null),

    async openOptions() {
      window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
      return null;
    },

    // Pinyin is bundled with core. Japanese readings need the extension's optional pack (kuromoji).
    // Reading the picture needs the video's frames; only the extension has them so far.
    pictureReady: async () => false,
    readPicture: async () => [],
    readings: async ({ text, lang }) => (baseLanguage(lang) === 'zh' ? chineseReadings(text) : []),

    // Only the system's voices: the extension's offline voice pack isn't here. The overlay leaves them to this
    // handler, as in Firefox's extension (see vite.config.ts).
    speak: async ({ text, lang, slow }) => ({ spoken: await speak(text, lang, slow), pack: false }),
    keepVoice: async () => null,

    font: unavailable,
    translatorStatus: unavailable,
    translatorTranslate: unavailable,
    onDeviceStatus: unavailable,
    onDeviceDownload: unavailable,
    onDeviceDelete: unavailable,
    asrStart: unavailable,
    asrStop: async () => null,
    asrAuto: async () => 'off',
    asrHold: async () => null,
    companionPing: unavailable,
    companionTranscribe: unavailable,
    asrStatus: async () => ({ tabId: null }),
    reopenTab: async () => null,
  });
}
