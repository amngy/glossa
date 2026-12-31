/**
 * Subtitle lines around the one being translated or explained. AI models use them to work out who
 * "he" is, what "it" refers to, or which meaning of an ambiguous word fits. They aren't translated.
 */
export interface SubtitleContext {
  /** Lines shown just before, oldest first. */
  before: string[];
  /** Lines shown just after. */
  after: string[];
}

export interface TranslationRequest {
  text: string;
  /** BCP 47 tag of the source text. */
  from: string;
  /** BCP 47 tag to translate into. */
  to: string;
  /** When `text` is a single word: the subtitle line it appears in, so its meaning there is used. */
  sentence?: string;
  /** Nearby lines, for translators that can use context (AI models, DeepL). */
  context?: SubtitleContext;
}

/** Subtitle lines that follow each other, translated in one go. */
export interface LinesRequest {
  lines: string[];
  /** BCP 47 tag of the source text. */
  from: string;
  /** BCP 47 tag to translate into. */
  to: string;
  context?: SubtitleContext;
}

/** Pieces of a sentence being spoken, to gloss one by one in the speaker's order (see glossChunks). */
export interface GlossRequest {
  chunks: string[];
  /** BCP 47 tag of the source text. */
  from: string;
  /** BCP 47 tag to gloss into. */
  to: string;
  /** The part of the sentence before `chunks`, already glossed: context only. */
  before?: string;
}

export interface Translator {
  readonly name: string;
  translate(request: TranslationRequest, signal?: AbortSignal): Promise<string>;
}

export interface DictionarySense {
  definition: string;
  examples: string[];
  /** The word this sense is a form of, if that's all it says ("past tense of gehen"). */
  base?: string;
}

export interface DictionaryEntry {
  /** Language name as reported by the dictionary, e.g. "Spanish". */
  language: string;
  partOfSpeech: string;
  senses: DictionarySense[];
  /** Language the definitions are written in (BCP 47). Not always the one asked for. */
  definitionLanguage: string;
  /** Where the entry came from, for credit and a link to read more. */
  source: { name: string; url?: string };
}

export interface Dictionary {
  readonly name: string;
  /** Definitions are in `definitionLanguage` where the dictionary has them. */
  lookup(word: string, lang: string, definitionLanguage: string, signal?: AbortSignal): Promise<DictionaryEntry[]>;
}

export type ExplainRequest =
  | {
      kind: 'word';
      word: string;
      /** The subtitle line the word appeared in. */
      sentence: string;
      /** Language of the word and sentence. */
      lang: string;
      /** Language to write the explanation in. */
      explainIn: string;
      context?: SubtitleContext;
    }
  | {
      kind: 'sentence';
      sentence: string;
      lang: string;
      explainIn: string;
      context?: SubtitleContext;
    };

export interface Explainer {
  readonly name: string;
  explain(request: ExplainRequest, signal?: AbortSignal): Promise<string>;
}

/** Languages a request reads and writes, for models that support only some languages. */
export interface ChatLanguages {
  input: string[];
  output: string;
}

export interface ChatOptions {
  signal?: AbortSignal;
  languages?: ChatLanguages;
  /** Sampling temperature, for backends that take one. Low values keep translations faithful. */
  temperature?: number;
  /**
   * The first so many characters of the prompt are sent again with the next request. Services that charge less for
   * text they've seen (Claude) are told to keep it.
   */
  cacheUpTo?: number;
}

/** Minimal text-in/text-out interface implemented by each LLM backend. */
export interface ChatModel {
  readonly name: string;
  complete(system: string, prompt: string, options?: ChatOptions): Promise<string>;
}

/** One recognised stretch of speech. Times are seconds from the start of the audio given. */
export interface SpeechSegment {
  start: number;
  end: number;
  text: string;
}

export interface SpeechOptions {
  signal?: AbortSignal;
  /** BCP 47 tag of the spoken language. Leave out to let the model detect it. */
  language?: string;
}

/** Audio-in/text-out interface implemented by each speech recognition engine. */
export interface SpeechModel {
  readonly name: string;
  /** `pcm` is 16 kHz mono samples in -1..1. Resolves with the language heard and the segments in order. */
  transcribe(
    pcm: Float32Array,
    options?: SpeechOptions,
  ): Promise<{ language: string; segments: SpeechSegment[] }>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}
