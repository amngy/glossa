import type { Cue } from '../subtitles/types';
import { stripThinking } from './llm';
import { DEFAULT_ANTHROPIC_MODEL } from './defaults';
import { normalizeOpenAIBaseUrl } from './openai-compatible';
import type { ChatModel } from './types';

/**
 * Ask the video (#240): the model only says which lines answer a question, and the viewer is shown those lines.
 * A small model finds the right lines far more reliably than it explains them, and this way it can't claim
 * anything the video didn't say.
 */
export const ASK_SYSTEM_PROMPT =
  'You find lines in subtitles. The lines are numbered. Reply only with the numbers of the one to four lines that best help the viewer answer the question themselves, separated by commas. If no line helps, reply: none.';

/** What one request may hold in lines. The app's model has 2,048 tokens a request, instructions and reply included. */
const LINE_TOKENS = 1600;
const MAX_MOMENTS = 4;
const LONGEST_QUESTION = 500;

/** A careful guess without a tokenizer: about 3 letters of Latin script make a token, and 1 of most others. */
function tokens(line: string): number {
  const latin = line.replace(/[^\u0000-\u024f]/g, '').length;
  // The number in front and the line break are about 5.
  return Math.ceil(latin / 3) + (line.length - latin) + 5;
}

/** Not `tokenize`: it brings a Japanese phrase model into the background worker, and names don't need it. */
const words = (text: string, lang: string) =>
  [...new Intl.Segmenter(lang, { granularity: 'word' }).segment(text)].flatMap(({ segment, isWordLike }) => (isWordLike ? [segment.toLowerCase().replace(/['’]s$/, '')] : []));

/** Whether two words are the same but for one letter, as a recognised name often is (Callum, Calum). */
function alike(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let start = 0;
  while (a[start] === b[start]) start++;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return Math.max(a.length, b.length) - start - end <= 1;
}

/**
 * Which lines to send: all, if they fit. Otherwise the passages that name what the question names, rarest word
 * first, in up to half the room, and the latest lines in the rest. In the order they were said.
 */
export function linesForQuestion(question: string, lines: readonly string[], lang: string, also: readonly string[] = [], room = LINE_TOKENS): number[] {
  room -= tokens(question);
  const sizes = lines.map(tokens);
  if (sizes.reduce((sum, size) => sum + size, 0) <= room) return lines.map((_, i) => i);
  const picked = new Set<number>();
  let used = 0;
  const take = (i: number, limit: number) => {
    if (i < 0 || i >= lines.length || picked.has(i) || used + sizes[i]! > limit) return;
    picked.add(i);
    used += sizes[i]!;
  };
  const said = lines.map((line, i) => words(`${line} ${also[i] ?? ''}`, lang));
  const found = words(question, lang)
    .map((word) => said.flatMap((line, i) => (line.some((other) => alike(word, other)) ? [i] : [])))
    // A word in every tenth line is "the" or "she", in whatever language.
    .filter((hits) => hits.length > 0 && hits.length <= Math.max(3, lines.length / 10))
    .sort((a, b) => a.length - b.length);
  // Where a name first came up and where it came up last say the most about it.
  for (const hits of found)
    for (let n = 0; n < Math.ceil(hits.length / 2); n++)
      for (const hit of [hits[n]!, hits[hits.length - 1 - n]!]) for (let i = hit - 1; i <= hit + 2; i++) take(i, room / 2);
  for (let i = lines.length - 1; i >= 0 && used + sizes[i]! <= room; i--) take(i, room);
  return [...picked].sort((a, b) => a - b);
}

/** The line numbers in a reply, without repeats and only those that were asked about. */
export function parseLineNumbers(reply: string, count: number): number[] {
  const numbers = (stripThinking(reply).match(/\d+/g) ?? []).map(Number).filter((n) => n >= 1 && n <= count);
  return [...new Set(numbers)].slice(0, MAX_MOMENTS).sort((a, b) => a - b);
}

export interface MomentsRequest {
  question: string;
  /** The video's lines. Those that start after `now` are never read: they'd give the story away. */
  cues: readonly Cue[];
  /** Where the viewer is, in seconds. */
  now: number;
  /** Language of the lines (BCP 47). */
  lang: string;
  /** Translations of `cues`, where there are some: names in the question are looked for in them too. */
  also?: readonly string[];
}

/** The places in `cues` of the lines that may answer the question, earliest first. None if the model finds none. */
export async function findMoments(model: ChatModel, { question: whole, cues, now, lang, also }: MomentsRequest, signal?: AbortSignal): Promise<number[]> {
  const question = whole.trim().slice(0, LONGEST_QUESTION);
  const seen = cues.flatMap((cue, index) => (cue.start <= now ? [{ text: cue.text.replace(/\s+/g, ' '), index }] : []));
  if (seen.length === 0 || !question) return [];
  const sent = linesForQuestion(question, seen.map((line) => line.text), lang, seen.map(({ index }) => also?.[index] ?? '')).map((i) => seen[i]!);
  const numbered = sent.map((line, i) => `${i + 1} ${line.text}`).join('\n');
  const reply = await model.complete(ASK_SYSTEM_PROMPT, `Subtitles so far:\n${numbered}\n\nQuestion: ${question}`, {
    signal,
    languages: { input: [lang], output: 'en' },
    temperature: 0,
  });
  return parseLineNumbers(reply, sent.length).map((n) => sent[n - 1]!.index);
}

/**
 * Where a question and its lines go: a name to show, '' if they stay on this computer, or null if the settings don't
 * say where. Nothing can be asked then.
 */
export function askDestination({ provider, model, baseUrl }: { provider: string; model: string; baseUrl: string }): string | null {
  if (provider === 'anthropic') return `Claude at Anthropic (${model || DEFAULT_ANTHROPIC_MODEL})`;
  if (provider === 'built-in' || provider === 'on-device') return '';
  if (provider !== 'openai-compatible' || !model) return null;
  const url = normalizeOpenAIBaseUrl(baseUrl);
  // Without "http://" an address doesn't say which server it means.
  if (!/^https?:/i.test(url) || !URL.canParse(url)) return null;
  // Ollama passes the lines of its cloud models on to its own servers.
  return `${new URL(url).host} (${model})${/[:-]cloud$/.test(model) ? ', which sends them on to Ollama’s servers' : ''}`;
}
