import {
  AnthropicChatModel,
  baseLanguage,
  BrowserTranslator,
  chineseReadings,
  DeepLTranslator,
  LibreTranslateTranslator,
  listOpenAIModels,
  LlmDictionary,
  LlmExplainer,
  LlmGlosser,
  LlmTranslator,
  LruCache,
  OpenAICompatibleChatModel,
  ProviderError,
  WiktionaryDictionary,
  type ChatModel,
  type TranslationRequest,
  type Translator,
  answerRoom,
  askVideo,
} from '@glossa/core';
import { handleMessages } from '@/lib/messages';
import { getSecrets as readSecrets, getSettings, keyFor, sealStoredSecrets, updateSecrets, type Secrets } from '@/lib/settings';
import { changeWords } from '@/lib/vocab-store';
import { gemma, gemmaOrBuiltIn, quickGemma } from './gemma';
import { sharingError, syncSharedWords } from './shared-words';
import { openSettingsWindow } from './windows';

/**
 * The extension's background worker, for the desktop app: answers the overlay's and the settings
 * window's requests in the page itself. Each window runs its own copy.
 */

const NOT_HERE = 'This isn’t in the desktop app yet.';

/**
 * Without a credential store (no Secret Service on some Linux desktops) there are no keys, but servers
 * that need none (Ollama, LibreTranslate) still work. The settings window shows the store's error.
 */
const getSecrets = (): Promise<Secrets> =>
  readSecrets().catch(() => ({ anthropicApiKey: '', openaiCompatibleApiKey: '', deeplApiKey: '', libreTranslateApiKey: '' }));

/** The AI model the viewer set up, or null if AI is off. */
export async function createChatModel(): Promise<ChatModel | null> {
  const [settings, secrets] = await Promise.all([getSettings(), getSecrets()]);
  const { provider, model, baseUrl } = settings.ai;
  switch (provider) {
    case 'anthropic':
      if (!secrets.anthropicApiKey) throw new Error('Add your Anthropic API key in Glossa’s settings.');
      return new AnthropicChatModel({ apiKey: secrets.anthropicApiKey, model });
    case 'openai-compatible':
      if (!baseUrl || !model) throw new Error('Set the server URL and model name in Glossa’s settings.');
      return new OpenAICompatibleChatModel({ baseUrl, model, apiKey: keyFor('openaiCompatible', secrets, baseUrl) });
    case 'on-device':
      return gemma();
    case 'built-in':
      throw new Error('The desktop app can’t run the browser’s model. Choose another in Settings.');
    case 'none':
      return null;
  }
}

/** `request` is what it's for: Gemma leaves some to the built-in translator. */
export async function createTranslator(request: TranslationRequest): Promise<Translator> {
  const [settings, secrets] = await Promise.all([getSettings(), getSecrets()]);
  switch (settings.translator) {
    case 'deepl':
      if (!secrets.deeplApiKey) throw new Error('Add your DeepL API key in Glossa’s settings.');
      return new DeepLTranslator(secrets.deeplApiKey);
    case 'libretranslate':
      return new LibreTranslateTranslator({ url: settings.libreTranslateUrl, apiKey: keyFor('libreTranslate', secrets, settings.libreTranslateUrl) });
    case 'ai': {
      if (settings.ai.provider === 'on-device') return gemmaOrBuiltIn(request, (model) => new LlmTranslator(model));
      const model = await createChatModel();
      if (!model) throw new Error('Choose an AI model in Glossa’s settings to translate with AI.');
      return new LlmTranslator(model);
    }
    case 'browser':
      // The app's own, which stands where the browser's would (translator.ts).
      return new BrowserTranslator();
  }
}

function describeError(error: unknown): Error {
  if (error instanceof TypeError || /error sending request|connection refused/i.test(String(error))) {
    return new Error('Glossa couldn’t reach the server. Check the URL in Settings and that the server is running.');
  }
  return error instanceof Error ? error : new Error(String(error));
}

export function startBackground(): void {
  // Without a credential store there's nothing to do.
  void sealStoredSecrets().catch(() => {});
  const dictionary = new WiktionaryDictionary();
  const cache = new LruCache<string, Promise<unknown>>(1000);
  const cached = <T>(key: string, load: () => Promise<T>): Promise<T> => {
    const hit = cache.get(key) as Promise<T> | undefined;
    if (hit) return hit;
    const pending = load().catch((error: unknown) => {
      cache.delete(key);
      throw describeError(error);
    });
    cache.set(key, pending);
    return pending;
  };
  const notHere = () => Promise.reject(new Error(NOT_HERE));

  handleMessages({
    async translate(request) {
      const settings = await getSettings();
      const usesContext = settings.translator === 'ai' || settings.translator === 'deepl';
      const context = usesContext ? `|${JSON.stringify([request.sentence ?? '', request.context ?? null])}` : '';
      const translator = await createTranslator(request).catch((error: unknown) => Promise.reject(describeError(error)));
      const key = `t|${settings.translator}|${settings.ai.provider}:${settings.ai.model}|${translator.name}|${request.from}>${request.to}|${request.text}${context}`;
      return cached(key, () => translator.translate(request));
    },
    async translateLines(request) {
      const settings = await getSettings();
      const model = settings.ai.provider === 'on-device' ? await quickGemma() : await createChatModel();
      // Then they're translated one by one, where the built-in translator can step in.
      if (!model && settings.ai.provider === 'on-device') return null;
      if (!model) throw new Error('Choose an AI model in Glossa’s settings to translate with AI.');
      const aiModel = settings.ai.provider === 'on-device' ? settings.ai.onDeviceModel : settings.ai.model;
      return cached(`tl|${settings.ai.provider}:${aiModel}|${JSON.stringify(request)}`, () => new LlmTranslator(model).translateLines(request));
    },

    lookup: ({ word, lang, to }) => cached(`d|${lang}>${to}|${word}`, () => dictionary.lookup(word, lang, to)),
    async lookupAi({ word, lang }) {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('Choose an AI model in Glossa’s settings.');
      return cached(`da|${model.name}|${settings.nativeLanguage}|${lang}|${word}`, () =>
        new LlmDictionary(model).lookup(word, lang, settings.nativeLanguage),
      );
    },
    async askVideo(request) {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('Choose an AI model in Glossa’s settings to ask questions.');
      const asked = { ...request, answerIn: settings.nativeLanguage };
      return askVideo(model, asked, answerRoom(settings.ai)).catch((error: unknown) => Promise.reject(describeError(error)));
    },
    async explain(request) {
      const model = await createChatModel();
      if (!model) throw new Error('Choose an AI model in Glossa’s settings to get explanations.');
      return cached(`e|${model.name}|${JSON.stringify(request)}`, () => new LlmExplainer(model).explain(request));
    },
    async gloss(request) {
      const settings = await getSettings();
      const model = settings.ai.provider === 'on-device' ? await quickGemma() : await createChatModel();
      if (!model) throw new Error('No AI model is ready for this.');
      const key = `g|${settings.ai.provider}:${settings.ai.model}|${request.from}>${request.to}|${JSON.stringify([request.before ?? '', request.chunks])}`;
      return cached(key, () => new LlmGlosser(model).gloss(request));
    },
    async testAi() {
      const [model, settings] = await Promise.all([createChatModel(), getSettings()]);
      if (!model) throw new Error('No AI model selected.');
      return new LlmExplainer(model)
        .explain({ kind: 'word', word: 'amigos', sentence: '¡Hola, amigos!', lang: 'es', explainIn: settings.nativeLanguage })
        .catch((error: unknown) => Promise.reject(describeError(error)));
    },
    async aiModels({ baseUrl, apiKey }) {
      try {
        return { state: 'found', names: await listOpenAIModels({ baseUrl, apiKey }) };
      } catch (error) {
        return { state: 'failed', status: error instanceof ProviderError ? error.status : undefined };
      }
    },
    async testTranslator() {
      const settings = await getSettings();
      const request = { text: 'Where is the library?', from: 'en', to: settings.nativeLanguage };
      return (await createTranslator(request))
        .translate(request)
        .catch((error: unknown) => Promise.reject(describeError(error)));
    },
    async changeWords(change) {
      await changeWords(change);
      void syncSharedWords();
      return null;
    },
    getSecrets: readSecrets,
    updateSecrets: async (patch) => (await updateSecrets(patch), null),
    async syncWords() {
      await syncSharedWords();
      return { on: true, error: sharingError };
    },
    async openOptions() {
      await openSettingsWindow();
      return null;
    },
    // Pinyin is built in; Japanese readings need the extension's pack, which isn't here yet.
    // Reading the picture needs the video's frames; only the extension has them so far.
    pictureReady: async () => false,
    readPicture: async () => [],
    readings: ({ text, lang }) => (baseLanguage(lang) === 'zh' ? Promise.resolve(chineseReadings(text)) : notHere()),
    // The offline voice pack isn't here: Listen uses the system's own voices.
    speak: async () => ({ spoken: false, pack: false }),
    keepVoice: async () => null,
    // The overlay asks the app itself (translator.ts).
    font: notHere,
    translatorStatus: notHere,
    translatorTranslate: notHere,
    onDeviceStatus: notHere,
    onDeviceDownload: notHere,
    onDeviceDelete: notHere,
    asrStart: notHere,
    asrStop: async () => null,
    asrAuto: async () => 'off',
    asrHold: async () => null,
    companionPing: notHere,
    companionTranscribe: notHere,
    asrStatus: async () => ({ tabId: null }),
    reopenTab: async () => null,
  });
}
