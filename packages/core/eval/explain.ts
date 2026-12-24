/**
 * Compares Claude models on the explanation prompts (word in context, whole line). Not part of `pnpm test`:
 * it calls the Anthropic API and costs money. It stops before spending more than EVAL_MAX_USD (default 1.50).
 *
 *   pnpm --filter @glossa/core eval:explain                      # Haiku, Haiku at medium effort, Sonnet, Opus
 *   pnpm --filter @glossa/core eval:explain claude-haiku-5-5 claude-sonnet-5-6@medium
 *
 * EVAL_ONLY=word or EVAL_ONLY=line runs only those cases. `model@effort` replaces the effort Glossa sends. Without ANTHROPIC_API_KEY it asks for the key; what you
 * type isn't shown or saved. EVAL_DRY_RUN=1 uses canned answers and calls nothing.
 *
 * EVAL_PER_LANGUAGE=4 takes only the first cases of each language, so one language doesn't outweigh the rest.
 *
 * Explanations have no single right answer. Each case in explain.json lists the `facts` a good answer gives and
 * the `traps` that would mislead a learner, written before any model was run. Judge the results file against
 * those, without looking at the model names. Length counts too: the answer is read on a paused video, so it
 * needs three points at most, all of them about that word or line.
 *
 * EVAL_JUDGE=claude-fable-5-2 has a model review the answers as well. It sees them in random order without
 * names. Use one that isn't being compared, and check its verdicts against your own.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { writeFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { AnthropicChatModel, LlmExplainer, type ExplainRequest } from '../src';
import suite from './explain.json';

interface Case {
  id: string;
  lang: string;
  explainIn: string;
  sentence: string;
  word?: string;
  before?: string[];
  after?: string[];
  facts: string[];
  traps?: string[];
}

/** Dollars per million tokens, December 2026. */
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-6': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5-6': { input: 4, output: 20 },
  'claude-fable-5-2': { input: 8, output: 40 },
};
/** Used when a refusal was answered by another model; no fallback costs more. */
const FALLBACK_PRICE = { input: 5, output: 25 };
/** Below what Glossa sends (8000), so less has to be set aside per request. A row's `stopReason` shows if it cut an answer. */
const MAX_OUTPUT_TOKENS = 1500;
const MAX_JUDGE_TOKENS = 3000;
/** Cases run at once, each with all setups. More would hit the request limit of a new account. */
const PARALLEL_CASES = 6;

const only = process.env.EVAL_ONLY;
if (only && only !== 'word' && only !== 'line') throw new Error('EVAL_ONLY must be word or line.');
const perLanguage = Number(process.env.EVAL_PER_LANGUAGE ?? Infinity);
/** A case's place among those of its language. */
const place = new Map<Case, number>();
const seen: Record<string, number> = {};
for (const c of suite.cases as Case[]) {
  if (only && (only === 'word') !== !!c.word) continue;
  place.set(c, (seen[c.lang] = (seen[c.lang] ?? 0) + 1));
}
// One case per language in turn, so if the limit is reached every language has been covered.
const cases = [...place.keys()].filter((c) => place.get(c)! <= perLanguage).sort((a, b) => place.get(a)! - place.get(b)!);
const maxUsd = Number(process.env.EVAL_MAX_USD ?? 1.5);
if (!(maxUsd > 0)) throw new Error('EVAL_MAX_USD must be a number above 0.');
const dryRun = process.env.EVAL_DRY_RUN === '1';
const args = process.argv.slice(2);
const configs = (args.length ? args : ['claude-haiku-5-5', 'claude-haiku-5-5@medium', 'claude-sonnet-5-6', 'claude-opus-5-5']).map((name) => {
  const [model = '', effort] = name.split('@');
  const price = PRICES[model];
  if (!price) throw new Error(`No price for ${model}: add it to PRICES, so the spending limit works.`);
  return { name, model, effort, price };
});

const judge = process.env.EVAL_JUDGE;
if (judge && !PRICES[judge]) throw new Error(`No price for ${judge}: add it to PRICES, so the spending limit works.`);
if (judge && configs.some(({ model }) => model === judge)) throw new Error(`${judge} can't review its own answers.`);

interface Usage {
  input_tokens: number;
  output_tokens: number;
  iterations?: { type: string; input_tokens: number; output_tokens: number }[] | null;
}

interface Call {
  effort?: string;
  maxTokens: number;
  price: { input: number; output: number };
  usage?: Usage;
  stopReason?: string;
  cost: number;
  /** Time spent on requests, without waiting for budget. */
  ms: number;
}

let spent = 0;
/** Set aside for requests that are still running. */
let reserved = 0;
let waiting: (() => void)[] = [];
let stopped = '';
const calls = new AsyncLocalStorage<Call>();

/** The most one request can cost: every token of a full-length answer, twice in case a fallback model answers too. */
function worstCase(price: { input: number; output: number }, bodyLength: number, maxTokens: number): number {
  return (bodyLength * price.input + maxTokens * price.output) / 1e6 + (bodyLength * FALLBACK_PRICE.input + maxTokens * FALLBACK_PRICE.output) / 1e6;
}

/** Sets money aside for a request, waiting for running ones to finish if needed. */
async function reserveBudget(amount: number): Promise<void> {
  while (spent + reserved + amount > maxUsd) {
    if (reserved === 0) {
      stopped = 'the spending limit was reached';
      throw new Error(stopped);
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  reserved += amount;
}

function releaseBudget(amount: number): void {
  // Rounded, because exactly 0 means nothing is running.
  reserved = Math.max(0, Math.round((reserved - amount) * 1e9) / 1e9);
  const resume = waiting;
  waiting = [];
  for (const next of resume) next();
}

const realFetch = globalThis.fetch;
/**
 * Sits between the SDK and the network, so the request is the one Glossa sends, and every attempt
 * (retries too) is checked against the limit and paid for.
 */
globalThis.fetch = async (url, init) => {
  const call = calls.getStore();
  if (!call) throw new Error('Request outside a case.');
  const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
  body.max_tokens = call.maxTokens;
  if (call.effort) body.output_config = { ...(body.output_config as object), effort: call.effort };
  const text = JSON.stringify(body);
  const reserve = Math.ceil(worstCase(call.price, Buffer.byteLength(text), call.maxTokens) * 1e6) / 1e6;
  await reserveBudget(reserve);
  // Until the usage is read, an attempt counts at its worst case: a lost or unreadable answer may still be billed.
  let cost = reserve;
  const sent = performance.now();
  try {
    const response = dryRun ? cannedResponse(String(body.model), text) : await realFetch(url, { ...init, body: text });
    if (!response.ok) {
      cost = 0;
      return response;
    }
    const { usage, stop_reason } = (await response.clone().json()) as { usage: Usage; stop_reason: string };
    const fallback = usage.iterations?.some((entry) => entry.type === 'fallback_message');
    const parts = fallback ? usage.iterations! : [usage];
    const price = fallback ? FALLBACK_PRICE : call.price;
    cost = parts.reduce((sum, part) => sum + (part.input_tokens * price.input + part.output_tokens * price.output) / 1e6, 0);
    call.usage = usage;
    call.stopReason = stop_reason;
    return response;
  } finally {
    spent += cost;
    call.cost += cost;
    call.ms += performance.now() - sent;
    releaseBudget(reserve);
  }
};

function cannedResponse(model: string, body: string): Response {
  const labels = [...new Set(body.match(/Answer [A-Z](?=:)/g))].map((match) => match.slice(-1));
  return Response.json({
    id: 'msg_dry', type: 'message', role: 'assistant', model, stop_reason: 'end_turn', stop_sequence: null,
    content: [{ type: 'text', text: labels.length ? JSON.stringify({ answers: labels.map((label) => ({ label, score: 2, problem: '' })), wrongFacts: '' }) : `Canned answer from ${model}.` }],
    usage: { input_tokens: 450, output_tokens: 500 },
  });
}

/** Asks for the key without showing it. */
function askForKey(): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) throw new Error('Set ANTHROPIC_API_KEY, or run this in a terminal to be asked for it.');
  stdout.write('Paste your Anthropic API key and press Enter (it stays hidden and is not saved): ');
  return new Promise((resolve) => {
    let key = '';
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\u0003') {
          stdin.setRawMode(false);
          stdout.write('\nStopped.\n');
          process.exit(1);
        }
        if (char === '\r' || char === '\n') {
          stdin.setRawMode(false);
          stdin.off('data', onData);
          stdin.pause();
          stdout.write('\n');
          // A terminal can wrap pasted text in control sequences.
          resolve(key.replace(/\u001b\[20[01]~/g, '').trim());
          return;
        }
        if (char === '\u007f' || char === '\b') key = key.slice(0, -1);
        else key += char;
      }
    };
    stdin.on('data', onData);
    stdin.resume();
  });
}

interface Row {
  id: string;
  config: string;
  output?: string;
  error?: string;
  /** Length of the answer; words only mean something for languages written with spaces. */
  words?: number;
  points?: number;
  stopReason?: string;
  ms: number;
  inputTokens?: number;
  outputTokens?: number;
  usd: number;
}

interface Review {
  id: string;
  /** Which setup wrote each answer, in the order the judge saw them. */
  order: string[];
  answers?: { config?: string; score: number; problem: string }[];
  wrongFacts?: string;
  error?: string;
  outputTokens?: number;
  usd: number;
}

const rows: Row[] = [];
const reviews: Review[] = [];
const out = process.env.EVAL_OUT ?? `eval-results-explain-${Date.now()}.json`;
const save = () => writeFileSync(out, JSON.stringify({ dryRun, maxUsd, spentUsd: spent, configs: configs.map((c) => c.name), cases, rows, reviews }, null, 2));
save();

// Tokens per request: answers as measured in December 2026, reviews guessed.
const estimate = cases.length * (configs.reduce((sum, { price }) => sum + 450 * price.input + 250 * price.output, 0) + (judge ? 1200 * PRICES[judge]!.input + 400 * PRICES[judge]!.output : 0)) / 1e6;
console.log(`${cases.length} cases × ${configs.length} setups${judge ? `, reviewed by ${judge}` : ''}. Expected cost about $${estimate.toFixed(2)}; it stops before $${maxUsd.toFixed(2)}.${dryRun ? ' Dry run: nothing is sent.' : ''}`);

const apiKey = dryRun ? 'dry-run' : process.env.ANTHROPIC_API_KEY || (await askForKey());
if (!apiKey) throw new Error('No API key given.');

async function runCase(c: Case, { name, model, effort, price }: (typeof configs)[number]): Promise<void> {
  const context = c.before || c.after ? { before: c.before ?? [], after: c.after ?? [] } : undefined;
  const base = { sentence: c.sentence, lang: c.lang, explainIn: c.explainIn, context };
  const request: ExplainRequest = c.word ? { kind: 'word', word: c.word, ...base } : { kind: 'sentence', ...base };
  const call: Call = { effort, maxTokens: MAX_OUTPUT_TOKENS, price, cost: 0, ms: 0 };
  const row: Row = { id: c.id, config: name, ms: 0, usd: 0 };
  try {
    row.output = await calls.run(call, () => new LlmExplainer(new AnthropicChatModel({ apiKey, model })).explain(request, AbortSignal.timeout(120_000)));
    row.words = row.output.split(/\s+/).length;
    row.points = row.output.split('\n').filter((line) => line.trim()).length;
  } catch (error) {
    row.error = error instanceof Error ? error.message : String(error);
    // A rejected key or an empty account fails every call the same way.
    if (/key was rejected|credit balance/i.test(row.error)) stopped = row.error;
  }
  row.ms = Math.round(call.ms);
  row.stopReason = call.stopReason;
  row.inputTokens = call.usage?.input_tokens;
  row.outputTokens = call.usage?.output_tokens;
  row.usd = call.cost;
  rows.push(row);
  save();
}

const JUDGE_PROMPT = `You review explanations that a subtitle app gives language learners. The learner paused a video and tapped a word or a line. The app asked for short points that help them understand that word or line, in the language given.

You get several answers to the same request. Judge each on its own, against your own knowledge of the language:
2: correct, and gives what matters most for understanding this word or line.
1: helps, but has a small mistake, misses something important, or is padded (more than three points, or explains easy or unrelated things).
0: would mislead the learner, or misses the point (such as an idiom or pun taken literally).

"Key facts" and "traps" are notes by the test's author. They can be incomplete or wrong, so trust the language over the notes, and an answer doesn't need every fact. If a note is wrong, say so in wrongFacts, otherwise leave it empty.
Check details like dictionary forms, grammar terms and which part of the sentence a point is about. Ignore writing style. Don't assume the answers differ in quality. In problem, name the mistake or gap in under 20 words, or leave it empty for a 2.`;

const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: { label: { type: 'string' }, score: { type: 'integer', enum: [0, 1, 2] }, problem: { type: 'string' } },
        required: ['label', 'score', 'problem'],
        additionalProperties: false,
      },
    },
    wrongFacts: { type: 'string' },
  },
  required: ['answers', 'wrongFacts'],
  additionalProperties: false,
};

async function reviewCase(c: Case, model: string): Promise<void> {
  const shuffled = rows
    .filter((row) => row.id === c.id && row.output)
    .map((row) => ({ row, at: Math.random() }))
    .sort((a, b) => a.at - b.at)
    .map(({ row }) => row);
  if (shuffled.length === 0) return;
  const label = (index: number) => String.fromCharCode(65 + index);
  const prompt = [
    `Video language: ${c.lang}. Explanation asked for in: ${c.explainIn}.`,
    ...(c.before ? [`Lines before: ${c.before.join(' / ')}`] : []),
    `Subtitle line: ${c.sentence}`,
    ...(c.after ? [`Lines after: ${c.after.join(' / ')}`] : []),
    c.word ? `Asked about the word: ${c.word}` : 'Asked about the whole line. The learner already sees a translation of it.',
    `Key facts: ${c.facts.join('; ')}`,
    `Traps: ${c.traps?.join('; ') || 'none noted'}`,
    ...shuffled.map((row, index) => `\nAnswer ${label(index)}:\n${row.output}`),
  ].join('\n');
  const call: Call = { maxTokens: MAX_JUDGE_TOKENS, price: PRICES[model]!, cost: 0, ms: 0 };
  const review: Review = { id: c.id, order: shuffled.map((row) => row.config), usd: 0 };
  try {
    const response = await calls.run(call, () =>
      new Anthropic({ apiKey, maxRetries: 2 }).beta.messages.create(
        {
          model,
          max_tokens: MAX_JUDGE_TOKENS,
          system: JUDGE_PROMPT,
          messages: [{ role: 'user', content: prompt }],
          output_config: { effort: 'low', format: { type: 'json_schema', schema: REVIEW_SCHEMA } },
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
        },
        { signal: AbortSignal.timeout(180_000) },
      ),
    );
    if (response.stop_reason !== 'end_turn') throw new Error(`No usable review: ${response.stop_reason}`);
    const text = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
    const parsed = JSON.parse(text) as { answers: { label: string; score: number; problem: string }[]; wrongFacts: string };
    review.answers = parsed.answers.map(({ label: given, score, problem }) => ({ config: review.order[given.trim().slice(-1).charCodeAt(0) - 65], score, problem }));
    review.wrongFacts = parsed.wrongFacts;
  } catch (error) {
    review.error = error instanceof Error ? error.message : String(error);
    // A judge this account can't use would leave every answer unreviewed, so don't pay for more.
    if (error instanceof Anthropic.APIError && [400, 401, 403, 404].includes(error.status ?? 0)) stopped = review.error;
  }
  review.outputTokens = call.usage?.output_tokens;
  review.usd = call.cost;
  reviews.push(review);
  save();
}

// In case order, so if the limit is reached every model has answered nearly the same cases.
const queue = [...cases];
let done = 0;
await Promise.all(
  Array.from({ length: PARALLEL_CASES }, async () => {
    for (let c = queue.shift(); c && !stopped; c = queue.shift()) {
      const next = c;
      await Promise.all(configs.map((config) => runCase(next, config)));
      if (judge && !stopped) await reviewCase(next, judge);
      console.log(`${++done}/${cases.length} ${next.id}: $${spent.toFixed(3)} so far`);
    }
  }),
);

save();
if (stopped) console.log(`\nStopped early: ${stopped}`);
for (const { name } of configs) {
  const mine = rows.filter((r) => r.config === name);
  const answered = mine.filter((r) => r.output);
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? '-';
  const usd = mine.reduce((sum, r) => sum + r.usd, 0);
  console.log(`${name}: ${answered.length}/${cases.length} answered, median ${median(answered.map((r) => r.ms))} ms and ${median(answered.map((r) => r.words ?? 0))} words, $${usd.toFixed(4)}`);
}
if (judge) {
  const usd = reviews.reduce((sum, review) => sum + review.usd, 0);
  const failed = reviews.filter((review) => review.error);
  // No scores here, so whoever judges the answers next isn't influenced by them.
  console.log(`${judge}: reviewed ${reviews.length - failed.length}/${cases.length} cases, $${usd.toFixed(4)}${failed[0] ? `. First problem: ${failed[0].error}` : ''}`);
}
console.log(`Total $${spent.toFixed(3)}. Wrote ${out}`);
