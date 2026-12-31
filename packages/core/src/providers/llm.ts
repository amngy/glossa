import { cut } from '../subtitles/clean';
import { glossSystemPrompt, buildGlossPrompt, tutorSystemPrompt, buildExplainPrompt, linesPrompt, takesLines, translationPrompt } from './prompts';
import type { ChatModel, ExplainRequest, Explainer, GlossRequest, LinesRequest, TranslationRequest, Translator } from './types';

/**
 * Removes a reasoning block (`<think>…</think>`) from a reply. Some models and servers include one
 * even when asked not to think.
 */
export function stripThinking(text: string): string {
  return cut(text, /<think>/g, /<\/think>/g).trim();
}

/** A reply's lead-in like "Translation:", "Here's the translation:" or "The translation of … is:", which small models sometimes add. */
const LEAD_IN = /^(?:here(?:'s| is) (?:the|my|a) (?:\w+ )?translation|(?:the )?translation)\b[^\n:]*:\s*/i;
/** Quotes wrapped around the whole reply. */
const WRAPPING_QUOTES = /^(["“「『'])([\s\S]*)(["”」』'])$/;

/** Removes what a model adds around a translation despite being asked not to. */
export function cleanTranslation(text: string): string {
  let result = stripThinking(text).replace(LEAD_IN, '').trim();
  const quoted = WRAPPING_QUOTES.exec(result);
  if (quoted && !/["“”「」『』]/.test(quoted[2]!)) result = quoted[2]!.trim();
  return result;
}

/** Translations should stick to the source; explanations can be a little freer. */
const TRANSLATION_TEMPERATURE = 0.2;
const EXPLANATION_TEMPERATURE = 0.4;

export class LlmExplainer implements Explainer {
  constructor(private readonly model: ChatModel) {}

  get name(): string {
    return this.model.name;
  }

  async explain(request: ExplainRequest, signal?: AbortSignal): Promise<string> {
    const reply = await this.model.complete(tutorSystemPrompt(request.explainIn), buildExplainPrompt(request), {
      signal,
      languages: { input: [request.lang], output: request.explainIn },
      temperature: EXPLANATION_TEMPERATURE,
    });
    return stripThinking(reply);
  }
}

export class LlmTranslator implements Translator {
  constructor(private readonly model: ChatModel) {}

  get name(): string {
    return this.model.name;
  }

  async translate(request: TranslationRequest, signal?: AbortSignal): Promise<string> {
    const { system, prompt } = translationPrompt(this.model.name, request);
    const reply = await this.model.complete(system, prompt, {
      signal,
      languages: { input: [request.from], output: request.to },
      temperature: TRANSLATION_TEMPERATURE,
    });
    return cleanTranslation(reply);
  }

  /**
   * Translates lines that follow each other in one request, in their order. Null if the model doesn't number exactly the
   * lines it got, or is known not to: one too many or too few, and translations would show under the wrong lines.
   */
  async translateLines(request: LinesRequest, signal?: AbortSignal): Promise<string[] | null> {
    const missed = misnumbered.get(this.name) ?? 0;
    if (!takesLines(this.name) || missed >= MOST_MISNUMBERED) return null;
    const { system, prompt } = linesPrompt(request);
    const reply = await this.model.complete(system, prompt, {
      signal,
      languages: { input: [request.from], output: request.to },
      temperature: TRANSLATION_TEMPERATURE,
    });
    const translations = parseLinesReply(reply, request.lines.length);
    misnumbered.set(this.name, translations ? 0 : missed + 1);
    return translations;
  }
}

/** How often in a row each model got the numbers wrong. After a few times it isn't asked for several lines any more. */
const misnumbered = new Map<string, number>();
const MOST_MISNUMBERED = 3;

/**
 * The translations in a numbered reply, or null unless it has each of 1 to `count` once, in order. Small models
 * sometimes leave all the numbers out; that's fine if there's exactly one row per line.
 */
export function parseLinesReply(reply: string, count: number): string[] | null {
  const rows = stripThinking(reply).split('\n').filter((row) => row.trim());
  const lines = rows.map((row) => NUMBERED.exec(row)).filter((match) => match !== null);
  if (lines.length === 0 && rows.length === count) return rows.map(cleanTranslation);
  if (lines.length !== count || !lines.every((match, i) => Number(match[1]) === i + 1)) return null;
  const translations = lines.map((match) => cleanTranslation(match[2]!));
  return translations.every(Boolean) ? translations : null;
}

const NUMBERED = /^\s*(\d+)\s*[.):：、]\s*(.*)$/s;

const GLOSS_LABEL = /^gloss(?:es)?\s*[:：]\s*/i;

/** Small models add grammar notes, often in English: "friend (object)", "Video (Akk.)". */
const withoutNote = (gloss: string) => gloss.replace(/(\S)\s*[(（][^()（）]*[)）]$/, '$1');

/**
 * The gloss of each piece from a numbered reply, in the pieces' order; '' where the reply has no line
 * for a piece. A reply for a single piece may leave out the number.
 */
export function parseGlossReply(reply: string, chunks: readonly string[]): string[] {
  const count = chunks.length;
  const glosses: string[] = Array.from({ length: count }, () => '');
  const lines = stripThinking(reply).split('\n').map((line) => line.trim()).filter(Boolean);
  let numbered = false;
  for (const line of lines) {
    const match = NUMBERED.exec(line);
    if (!match) continue;
    numbered = true;
    const index = Number(match[1]) - 1;
    if (index < 0 || index >= count || glosses[index]) continue;
    // The model sometimes repeats the piece: "1. 駅で → at the station" or "1. 駅で (at the station)".
    // A small model may put the prompt's own word in front: "1. gloss: at the station".
    let text = match[2]!.replace(GLOSS_LABEL, '');
    const chunk = chunks[index]!;
    if (text.startsWith(chunk)) text = text.slice(chunk.length).replace(/^\s*(?:→|->|=|:|-|–)?\s*/, '').replace(/^\((.*)\)$/, '$1');
    glosses[index] = withoutNote(cleanTranslation(text));
  }
  if (!numbered && count === 1 && lines.length > 0) glosses[0] = withoutNote(cleanTranslation(lines.join(' ').replace(GLOSS_LABEL, '')));
  return glosses;
}

/** Glosses pieces of a sentence being spoken in the speaker's order, for verb-final languages (#46). */
export class LlmGlosser {
  constructor(private readonly model: ChatModel) {}

  get name(): string {
    return this.model.name;
  }

  async gloss(request: GlossRequest, signal?: AbortSignal): Promise<string[]> {
    if (request.chunks.length === 0) return [];
    const reply = await this.model.complete(glossSystemPrompt(request.to), buildGlossPrompt(request), {
      signal,
      languages: { input: [request.from], output: request.to },
      temperature: TRANSLATION_TEMPERATURE,
    });
    return parseGlossReply(reply, request.chunks);
  }
}
