import {
  AnthropicChatModel,
  answerRoom,
  askVideo,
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
  type Translator,
} from '@glossa/core';
import type { MessageHandlers, MessageMap } from './messages';
import { getSecrets, getSettings, keyFor, type Secrets, type Settings } from './settings';

/** What differs between the browser extension, the desktop app and the web player. */
export interface AiPlatform {
  /** The browser's own model. */
  builtInModel: () => ChatModel;
  /** The model Glossa runs by itself; `id` is the one picked in the settings. */
  onDeviceModel: (id: string) => ChatModel | Promise<ChatModel>;
  /** The same for live lines, or null while it isn't loaded or is too slow for them. Left out where it's always used. */
  quickOnDeviceModel?: () => Promise<ChatModel | null>;
  /** Gemma in Glossa's Windows app. Only the extension asks it this way. */
  appModel?: ChatModel;
  /** The same for several lines at once, or null while it isn't loaded or is too slow for them. */
  quickAppModel?: () => Promise<ChatModel | null>;
  /** Left out where DeepL can't be asked. Its code then stays out of the build. */
  deepl?: (apiKey: string) => Translator;
  /** A translator to use instead of the usual one for the viewer's choice. */
  translator?: (settings: Settings, request: MessageMap['translate']['request']) => Promise<Translator> | undefined;
  secrets?: () => Promise<Secrets>;
  /** Whether the error means that nothing answered at a server's address. */
  isUnreachable: (error: unknown) => boolean;
  /** What to tell the viewer then. */
  unreachableAdvice: string;
  /** Counts text that's about to be sent, and throws when it's too much. */
  spend?: (characters: number) => void;
}

type AiRequest = 'translate' | 'translateLines' | 'lookup' | 'lookupAi' | 'explain' | 'askVideo' | 'gloss' | 'testAi' | 'testTranslator' | 'aiModels';

/**
 * Answers the overlay's and the settings' requests for translations, dictionary entries and AI answers, with the
 * translator and the AI model the viewer chose. `cached` is for other answers that are worth keeping.
 */
export function createAi(platform: AiPlatform) {
  const secrets = platform.secrets ?? getSecrets;
  const dictionary = new WiktionaryDictionary();
  // Best effort: the browser may stop the extension's worker when idle, which clears the cache.
  const cache = new LruCache<string, Promise<unknown>>(1000);

  function describe(error: unknown): Error {
    if (platform.isUnreachable(error)) return new Error(platform.unreachableAdvice);
    return error instanceof Error ? error : new Error(String(error));
  }
  const described = <T>(answer: Promise<T>): Promise<T> => answer.catch((error: unknown) => Promise.reject(describe(error)));

  /** `characters`: how much text the answer costs, where a page's own subtitles are sent without a click. */
  function cached<T>(key: string, load: () => Promise<T>, characters?: number): Promise<T> {
    const hit = cache.get(key) as Promise<T> | undefined;
    if (hit) return hit;
    if (characters !== undefined) platform.spend?.(characters);
    const pending = described(load()).catch((error: unknown) => {
      cache.delete(key); // don't cache failures
      throw error;
    });
    cache.set(key, pending);
    return pending;
  }

  /** Null if AI is off. */
  async function createModel({ ai }: Settings): Promise<ChatModel | null> {
    const { provider, model, baseUrl } = ai;
    switch (provider) {
      case 'built-in':
        return platform.builtInModel();
      case 'on-device':
        return platform.onDeviceModel(ai.onDeviceModel);
      case 'app':
        if (!platform.appModel) throw new Error('Only the browser extension can use this AI model. Choose another in Settings.');
        return platform.appModel;
      case 'anthropic': {
        const { anthropicApiKey: apiKey } = await secrets();
        if (!apiKey) throw new Error('Add your Anthropic API key in Glossa’s settings.');
        return new AnthropicChatModel({ apiKey, model });
      }
      case 'openai-compatible':
        if (!baseUrl || !model) throw new Error('Set the server URL and model name in Glossa’s settings.');
        return new OpenAICompatibleChatModel({ baseUrl, model, apiKey: keyFor('openaiCompatible', await secrets(), baseUrl) });
      case 'none':
        return null;
    }
  }

  async function chosenModel(settings: Settings, purpose = ''): Promise<ChatModel> {
    const model = await createModel(settings);
    if (!model) throw new Error(`Choose an AI model in Glossa’s settings${purpose}.`);
    return model;
  }

  /** For what comes with every line: null if Glossa's own model can't keep up with that. */
  const quickModel = (settings: Settings, purpose?: string): Promise<ChatModel | null> => {
    const { provider } = settings.ai;
    const quick = provider === 'on-device' ? platform.quickOnDeviceModel : provider === 'app' ? platform.quickAppModel : undefined;
    return quick ? quick() : chosenModel(settings, purpose);
  };

  async function createTranslator(settings: Settings, request: MessageMap['translate']['request']): Promise<Translator> {
    const own = platform.translator?.(settings, request);
    if (own) return own;
    switch (settings.translator) {
      case 'deepl': {
        // Its API doesn't allow requests from web pages (no CORS); the extension and the desktop app aren't web pages.
        if (!platform.deepl) throw new Error('DeepL doesn’t accept requests from web pages. Choose another translator in settings.');
        const { deeplApiKey } = await secrets();
        if (!deeplApiKey) throw new Error('Add your DeepL API key in Glossa’s settings.');
        return platform.deepl(deeplApiKey);
      }
      case 'libretranslate': {
        const url = settings.libreTranslateUrl;
        return new LibreTranslateTranslator({ url, apiKey: keyFor('libreTranslate', await secrets(), url) });
      }
      case 'ai':
        return new LlmTranslator(await chosenModel(settings, ' to translate with AI'));
      case 'browser':
        throw new Error('The built-in browser translator only runs inside web pages.');
    }
  }

  /** Part of each cache key, so another choice in the settings asks anew. */
  const modelKey = ({ ai }: Settings) => `${ai.provider}:${ai.provider === 'on-device' ? ai.onDeviceModel : ai.model}`;

  const handlers: Pick<MessageHandlers, AiRequest> = {
    async translate(request) {
      const settings = await getSettings();
      // AI models and DeepL also read the surrounding lines, so the same word can translate differently.
      const usesContext = settings.translator === 'ai' || settings.translator === 'deepl';
      const context = usesContext ? `|${JSON.stringify([request.sentence ?? '', request.context ?? null])}` : '';
      // Its name is in the key too: the desktop app switches between Gemma and its built-in translator.
      const translator = await described(createTranslator(settings, request));
      const key = `t|${settings.translator}|${modelKey(settings)}|${translator.name}|${request.from}>${request.to}|${request.text}${context}`;
      return cached(key, () => translator.translate(request), request.text.length);
    },

    async translateLines(request) {
      const settings = await getSettings();
      const model = await quickModel(settings, ' to translate with AI');
      // Then they're translated one by one, where another translator can step in.
      if (!model) return null;
      return cached(`tl|${modelKey(settings)}|${JSON.stringify(request)}`, () => new LlmTranslator(model).translateLines(request), request.lines.join('').length);
    },

    lookup({ word, lang, to }) {
      // Wiktionary has no address in the settings, so the advice for servers doesn't fit.
      const load = () =>
        dictionary.lookup(word, lang, to).catch((error: unknown) => {
          const offline = error instanceof TypeError || platform.isUnreachable(error);
          throw offline ? new Error('Glossa couldn’t reach Wiktionary. Check your connection.') : error;
        });
      return cached(`d|${lang}>${to}|${word}`, load);
    },

    // On request only: it sends the word to the viewer's AI model, for what Wiktionary lacks.
    async lookupAi({ word, lang }) {
      const settings = await getSettings();
      const model = await chosenModel(settings);
      const key = `da|${modelKey(settings)}|${settings.nativeLanguage}|${lang}|${word}`;
      return cached(key, () => new LlmDictionary(model).lookup(word, lang, settings.nativeLanguage), word.length);
    },

    async explain(request) {
      const settings = await getSettings();
      const model = await chosenModel(settings, ' to get explanations');
      const asked = JSON.stringify(request);
      return cached(`e|${modelKey(settings)}|${asked}`, () => new LlmExplainer(model).explain(request), asked.length);
    },

    async askVideo(request) {
      const settings = await getSettings();
      const model = await chosenModel(settings, ' to ask questions');
      return described(askVideo(model, { ...request, answerIn: settings.nativeLanguage }, answerRoom(settings.ai)));
    },

    async gloss(request) {
      const settings = await getSettings();
      const model = await quickModel(settings);
      if (!model) throw new Error('No AI model is ready for this.');
      const key = `g|${modelKey(settings)}|${request.from}>${request.to}|${JSON.stringify([request.before ?? '', request.chunks])}`;
      return cached(key, () => new LlmGlosser(model).gloss(request), request.chunks.join('').length);
    },

    async testAi() {
      const settings = await getSettings();
      const model = await chosenModel(settings);
      const request = { kind: 'word', word: 'amigos', sentence: '¡Hola, amigos!', lang: 'es', explainIn: settings.nativeLanguage } as const;
      return described(new LlmExplainer(model).explain(request));
    },

    async testTranslator() {
      const settings = await getSettings();
      const request = { text: 'Where is the library?', from: 'en', to: settings.nativeLanguage };
      const translator = await createTranslator(settings, request);
      return described(translator.translate(request));
    },

    async aiModels({ baseUrl, apiKey }) {
      try {
        return { state: 'found', names: await listOpenAIModels({ baseUrl, apiKey }) };
      } catch (error) {
        return { state: 'failed', status: error instanceof ProviderError ? error.status : undefined };
      }
    },
  };

  return { handlers, cached };
}
