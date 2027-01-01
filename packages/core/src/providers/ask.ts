import { errorMessage } from '../error-message';
import type { Cue } from '../subtitles/types';
import { stripThinking } from './llm';
import { languageName } from '../text/language';
import { DEFAULT_ANTHROPIC_MODEL } from './defaults';
import { normalizeOpenAIBaseUrl } from './openai-compatible';
import type { ChatModel } from './types';

/**
 * Ask the video (#240): the model says which lines answer a question, and the viewer is shown those lines. A small
 * model on the viewer's computer only does that: it finds the right lines far more reliably than it explains them.
 * Claude and servers of the viewer's choice also write a short answer above them (#254).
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

/** Online services that hold far more than a film's lines, and say so when they don't. */
const LARGE_SERVICES = new Set(['api.anthropic.com', 'api.openai.com', 'generativelanguage.googleapis.com', 'api.deepseek.com', 'api.mistral.ai', 'api.groq.com', 'openrouter.ai']);

/**
 * How many tokens of lines a written answer may be asked about, or 0 if this AI only points at lines. A server of the
 * viewer's own may run with a context of 4,096 tokens, as Ollama does (openai-compatible.ts), and drop what's over
 * without saying, so it gets no more than fits that with the instructions and the reply.
 */
export function answerRoom({ provider, baseUrl }: { provider: string; baseUrl: string }): number {
  if (provider === 'anthropic') return 150_000;
  if (provider !== 'openai-compatible') return 0;
  const url = normalizeOpenAIBaseUrl(baseUrl);
  return URL.canParse(url) && LARGE_SERVICES.has(new URL(url).hostname) ? 100_000 : 2600;
}

const answerPrompt = (answerIn: string, titled: boolean) =>
  "You are the viewer's friend who has been watching the same video and paid attention. They lost track and ask you about it. " +
  'You only have the subtitles up to the moment they are at: one line per subtitle, several people talking, with no speaker names. ' +
  'A name inside a line is usually the person being spoken to or spoken about, not the one speaking. ' +
  'Use the whole conversation around a line to work out who is who. ' +
  `Answer in ${languageName(answerIn)}, in one or two short, plain sentences. If the lines do not tell, say that the video hasn't said yet. ` +
  `Never guess and never use anything that is not in the lines${titled ? " or the video's title" : ''}. ` +
  'If they ask what the video is about, say what there is to go on so far.';

export interface AnswerRequest extends MomentsRequest {
  /** The video's title, which the viewer can see too. */
  title?: string;
  /** Language to write the answer in. */
  answerIn: string;
  /** A written answer is about the lines from this place in `cues` on: what came before was something else. */
  writeFrom?: number;
}

export interface VideoAnswer {
  /** As `findMoments` gives them. */
  found: number[];
  /** Written by the AI, where it writes answers. */
  answer?: string;
  /** Why nothing was written, where something should have been. */
  unwritten?: string;
}

const TOO_LONG = 'There are too many lines for this AI to write an answer from.';

async function writeAnswer(model: ChatModel, request: AnswerRequest, room: number, signal?: AbortSignal): Promise<Omit<VideoAnswer, 'found'>> {
  const { cues, now, lang, answerIn, writeFrom = 0 } = request;
  const question = request.question.trim().slice(0, LONGEST_QUESTION);
  const lines = cues.slice(writeFrom).filter((cue) => cue.start <= now).map((cue) => cue.text.replace(/\s+/g, ' '));
  if (lines.length === 0 || !question) return {};
  // Never a part of them: the answer would say "not yet" about something that was said.
  if (lines.reduce((sum, line) => sum + tokens(line), 0) > room) return { unwritten: TOO_LONG };
  const title = request.title?.trim().slice(0, 200);
  const before = `${title ? `Video title: ${title}\n\n` : ''}Subtitles so far:\n${lines.join('\n')}`;
  try {
    const reply = await model.complete(answerPrompt(answerIn, !!title), `${before}\n\nQuestion: ${question}`, {
      signal,
      languages: { input: [lang], output: answerIn },
      temperature: 0,
      cacheUpTo: before.length,
    });
    const answer = stripThinking(reply).trim();
    return answer ? { answer } : { unwritten: 'The AI wrote no answer.' };
  } catch (error) {
    if (signal?.aborted) throw error;
    // The lines are still worth showing: a request this long can be over a limit that a short one is under.
    const why = errorMessage(error);
    return { unwritten: /context|too long|too large|too many tokens/i.test(why) ? TOO_LONG : `No answer was written. ${why}` };
  }
}

/** The lines that may answer the question, and a written answer if there's `room` for this AI to give one. */
export async function askVideo(model: ChatModel, request: AnswerRequest, room: number, signal?: AbortSignal): Promise<VideoAnswer> {
  const [found, written] = await Promise.all([findMoments(model, request, signal), room ? writeAnswer(model, request, room, signal) : {}]);
  return { found, ...written };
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
  if (provider === 'built-in' || provider === 'on-device' || provider === 'app') return '';
  if (provider !== 'openai-compatible' || !model) return null;
  const url = normalizeOpenAIBaseUrl(baseUrl);
  // Without "http://" an address doesn't say which server it means.
  if (!/^https?:/i.test(url) || !URL.canParse(url)) return null;
  // Ollama passes the lines of its cloud models on to its own servers.
  return `${new URL(url).host} (${model})${/[:-]cloud$/.test(model) ? ', which sends them on to Ollama’s servers' : ''}`;
}
