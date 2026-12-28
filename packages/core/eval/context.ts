/**
 * Compares what a translator is told besides the line itself, on scenes where one line isn't enough: who "he"
 * is, a formal or informal "you", names, split sentences. Each scene in context.json is translated line by line,
 * the way it's watched. Not part of `pnpm test`: it needs a model server (Ollama by default) and takes minutes.
 *
 *   pnpm --filter @glossa/core eval:context gemma4:e4b
 *   EVAL_WAYS=now,said EVAL_RUNS=1 pnpm --filter @glossa/core eval:context gemma4:e4b
 *
 * A model named claude-… calls the Anthropic API and costs money: it asks for the key, which isn't shown or saved,
 * and stops at EVAL_MAX_USD (default 1).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import {
  AnthropicChatModel, cleanTranslation, isPartOfSentence, OpenAICompatibleChatModel, parseLinesReply, subtitleContext,
  type ChatModel, type SubtitleContextOptions,
} from '../src';
import { linesPrompt, translationPrompt } from '../src/providers/prompts';

interface Line {
  text: string;
  /** Any of these is in a right translation. Lines without it are only there for the scene. */
  good?: string[];
  bad?: string[];
  /** A name that should be spelled the same way each time in the scene. */
  same?: string;
}
interface Scene {
  id: string;
  from: string;
  to: string;
  title: string;
  lines: Line[];
}
interface Way {
  options?: SubtitleContextOptions;
  title?: boolean;
  /** Each earlier line comes with the translation the viewer saw. */
  said?: boolean;
  /** This many lines in one request, as Glossa does ahead of the playhead. */
  together?: number;
  /** Also lines that are only part of a sentence, which Glossa sends one by one. */
  parts?: boolean;
}

const WAYS: Record<string, Way> = {
  none: { options: { before: 0, after: 0 } },
  few: { options: { before: 3, after: 2, maxChars: 400 } },
  now: {},
  more: { options: { before: 14, after: 3, maxChars: 1600 } },
  'one-later': { options: { after: 1 } },
  title: { title: true },
  said: { said: true },
  together: { together: 8 },
  'together-parts': { together: 8, parts: true },
  'together-said': { together: 8, said: true },
  'live-few': { options: { before: 3, after: 0, maxChars: 400 } },
  live: { options: { after: 0 } },
  'live-said': { options: { after: 0 }, said: true },
};

const { scenes } = JSON.parse(readFileSync(process.env.EVAL_SUITE ?? new URL('context.json', import.meta.url), 'utf8')) as { scenes: Scene[] };
const names = (process.env.EVAL_WAYS ?? Object.keys(WAYS).join(',')).split(',');
for (const name of names) if (!WAYS[name]) throw new Error(`No such way: ${name}. There are ${Object.keys(WAYS).join(', ')}.`);
const runs = Number(process.env.EVAL_RUNS ?? 3);
const maxUsd = Number(process.env.EVAL_MAX_USD ?? 1);
const models = process.argv.slice(2);
if (models.length === 0) throw new Error('Name at least one model.');

/** `\b` that also knows letters like ö, which JavaScript's own doesn't count as letters. */
const EDGE = String.raw`(?:(?<=[\p{L}\p{N}])(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])(?=[\p{L}\p{N}]))`;
/** German Sie and sie differ by the capital letter only, so German patterns are matched as written. */
const matchesFor = (to: string) => (text: string, patterns: string[] = []) =>
  patterns.some((p) => new RegExp(p.replaceAll('\\b', EDGE), to === 'de' ? 'u' : 'iu').test(text));

const results: unknown[] = [];
function save(): void {
  const out = process.env.EVAL_OUT ?? `eval-results-context-${Date.now()}.json`;
  writeFileSync(out, JSON.stringify(results, null, 1));
  console.log(`Wrote ${out}`);
}
function stop(reason: string): never {
  console.error(reason);
  save();
  process.exit(1);
}

async function askForKey(): Promise<string> {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  if (!process.stdin.isTTY) throw new Error('Set ANTHROPIC_API_KEY or run this in a terminal.');
  process.stdout.write('Anthropic API key (not shown): ');
  process.stdin.setRawMode(true);
  let key = '';
  for await (const chunk of process.stdin) {
    for (const char of String(chunk)) {
      if (char === '\u0003') process.exit(1);
      if (char === '\r' || char === '\n') {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        console.log();
        return key.trim();
      }
      key = char === '\u007f' || char === '\b' ? key.slice(0, -1) : key + char;
    }
  }
  return key.trim();
}

/** Dollars per million tokens, December 2026. A model that isn't listed counts as the dearest. */
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-6': { input: 2, output: 10 },
  'claude-opus-5-6': { input: 4, output: 20 },
};
const DEAREST = { input: 8, output: 40 };
let spent = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url instanceof Request ? url.url : url).includes('api.anthropic.com')) return realFetch(url, init);
  if (spent >= maxUsd) stop(`The spending limit of $${maxUsd} was reached.`);
  const response = await realFetch(url, init);
  const data = (await response.clone().json().catch(() => null)) as { model?: string; usage?: { input_tokens: number; output_tokens: number } } | null;
  // A wrong key or an empty account would fail every line in turn.
  if ([400, 401, 402, 403, 404].includes(response.status)) stop(`Anthropic answered ${response.status}: ${JSON.stringify(data)}`);
  const price = PRICES[data?.model ?? ''] ?? DEAREST;
  if (data?.usage) spent += (data.usage.input_tokens * price.input + data.usage.output_tokens * price.output) / 1e6;
  return response;
};

const SAID = 'Earlier lines with their translations, for context only. Keep names, "you" (formal or informal) and he/she consistent with them:';

/** A line every 2.5 seconds, as in a conversation. */
const cuesOf = (scene: Scene) => scene.lines.map(({ text }, i) => ({ start: i * 2.5, end: i * 2.5 + 2, text }));

/** How many lines from `index` go in one request. */
function groupSize(scene: Scene, index: number, { together = 1, parts }: Way): number {
  const cues = cuesOf(scene);
  let size = 1;
  const fits = (i: number) => i < cues.length && (parts || !isPartOfSentence(cues, i));
  while (size < together && fits(index) && fits(index + size)) size++;
  return size;
}

function prompt(model: string, scene: Scene, index: number, way: Way, translations: string[]): { system: string; prompt: string } {
  const cues = cuesOf(scene);
  const lines = cues.slice(index, index + (way.together ?? 1)).map((cue) => cue.text);
  const context = subtitleContext(cues, index, way.together ? { after: 0 } : way.options);
  if (way.together) context.after = cues.slice(index + lines.length, index + lines.length + 2).map((cue) => cue.text);
  const languages = { from: scene.from, to: scene.to };
  const built = way.together ? linesPrompt({ lines, ...languages, context }) : translationPrompt(model, { text: lines[0]!, ...languages, context });
  let text = built.prompt;
  if (way.said) {
    for (const line of context.before) {
      const at = scene.lines.findIndex((other) => other.text === line);
      if (translations[at]) text = text.replace(`"${line}"`, `"${line}" → "${translations[at]}"`);
    }
    text = text.replace('Earlier lines, for context only:', SAID);
  }
  if (way.title) text = `Video title: "${scene.title}"\n${text}`;
  return { system: built.system, prompt: text };
}

let key: string | undefined;
for (const name of models) {
  const model: ChatModel = name.startsWith('claude-')
    ? new AnthropicChatModel({ apiKey: (key ??= await askForKey()), model: name })
    : new OpenAICompatibleChatModel({ baseUrl: process.env.EVAL_BASE_URL ?? 'http://localhost:11434/v1', apiKey: process.env.EVAL_API_KEY, model: name });
  // So loading the model doesn't count as waiting.
  if (!name.startsWith('claude-')) await model.complete('', 'Hi').catch(() => {});
  for (const wayName of names) {
    const way = WAYS[wayName]!;
    const passes: number[] = [];
    const times: number[] = [];
    const byScene: Record<string, number> = {};
    let checks = 0;
    let characters = 0;
    let misnumbered = 0;
    let lineCount = 0;
    for (let run = 0; run < runs; run++) {
      let passed = 0;
      checks = 0;
      for (const scene of scenes) {
        const has = matchesFor(scene.to);
        const translations: string[] = [];
        const spelled: Record<string, string> = {};
        for (const [i, line] of scene.lines.entries()) {
          if (translations[i] === undefined) {
            const started = performance.now();
            const count = groupSize(scene, i, way);
            const ask = async (index: number, how: Way): Promise<string> => {
              const { system, prompt: text } = prompt(name, scene, index, how, translations);
              characters += system.length + text.length;
              return model.complete(system, text, { temperature: 0.2, languages: { input: [scene.from], output: scene.to }, signal: AbortSignal.timeout(120_000) });
            };
            // A failed request counts as wrong, whatever its message says.
            const alone = (index: number, how: Way) => ask(index, how).then(cleanTranslation, (error: unknown) => (console.error(String(error)), ''));
            const together = count > 1 ? parseLinesReply(await ask(i, { ...way, together: count }).catch(() => ''), count) : null;
            if (together) translations.push(...together);
            else {
              if (count > 1) misnumbered++;
              // As Glossa does: one by one instead.
              for (let j = 0; j < count; j++) translations.push(await alone(i + j, { ...way, together: undefined }));
            }
            times.push(performance.now() - started);
          }
          const output = translations[i]!;
          lineCount++;
          let pass: boolean | undefined;
          if (line.same) {
            const spelling = new RegExp(line.same, 'i').exec(output)?.[0].toLowerCase();
            // The first time sets the spelling.
            if (spelled[line.same]) pass = spelling === spelled[line.same];
            else if (spelling) spelled[line.same] = spelling;
          } else if (line.good) pass = output !== '' && has(output, line.good) && !has(output, line.bad);
          if (pass !== undefined) {
            checks++;
            if (pass) {
              passed++;
              byScene[scene.id] = (byScene[scene.id] ?? 0) + 1;
            }
          }
          results.push({ model: name, way: wayName, run, scene: scene.id, line: i, text: line.text, output, pass });
        }
      }
      passes.push(passed);
    }
    times.sort((a, b) => a - b);
    const calls = times.length;
    console.log(
      `${name} ${wayName.padEnd(10)} right ${passes.join(' / ')} of ${checks}, median ${Math.round(times[Math.floor(calls / 2)]!)} ms, slowest tenth ${Math.round(times[Math.floor(calls * 0.9)]!)} ms, ${Math.round(characters / lineCount)} characters sent per line${misnumbered ? `, ${misnumbered} groups asked again one by one` : ''}` +
        (spent ? `, $${spent.toFixed(3)} so far` : ''),
    );
    console.log(`    ${Object.entries(byScene).map(([scene, count]) => `${scene} ${count}`).join(', ')}`);
  }
}
save();
