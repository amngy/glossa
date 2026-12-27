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
  AnthropicChatModel, cleanTranslation, OpenAICompatibleChatModel, subtitleContext,
  type ChatModel, type SubtitleContextOptions,
} from '../src';
import { translationPrompt } from '../src/providers/prompts';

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
}

const WAYS: Record<string, Way> = {
  none: { options: { before: 0, after: 0 } },
  now: {},
  more: { options: { before: 8, after: 3, maxChars: 1000 } },
  title: { title: true },
  said: { said: true },
  'said-more': { options: { before: 8, after: 2, maxChars: 1000 }, said: true },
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

/** Dollars per million tokens of Claude Sonnet 5.6, December 2026. */
const PRICE = { input: 2, output: 10 };
let spent = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url instanceof Request ? url.url : url).includes('api.anthropic.com')) return realFetch(url, init);
  if (spent >= maxUsd) throw new Error('The spending limit was reached.');
  const response = await realFetch(url, init);
  const data = (await response.clone().json().catch(() => null)) as { usage?: { input_tokens: number; output_tokens: number } } | null;
  if (data?.usage) spent += (data.usage.input_tokens * PRICE.input + data.usage.output_tokens * PRICE.output) / 1e6;
  return response;
};

function prompt(model: string, scene: Scene, index: number, way: Way, translations: string[]): { system: string; prompt: string } {
  // A line every 2.5 seconds, as in a conversation.
  const cues = scene.lines.map(({ text }, i) => ({ start: i * 2.5, end: i * 2.5 + 2, text }));
  const context = subtitleContext(cues, index, way.options);
  const built = translationPrompt(model, { text: cues[index]!.text, from: scene.from, to: scene.to, context });
  let text = built.prompt;
  if (way.said) {
    for (const line of context.before) {
      const at = scene.lines.findIndex((other) => other.text === line);
      if (translations[at]) text = text.replace(`"${line}"`, `"${line}" → "${translations[at]}"`);
    }
    text = text.replace('Earlier lines, for context only:', 'Earlier lines with their translations, for context only. Keep names, "you" (formal or informal) and he/she consistent with them:');
  }
  if (way.title) text = `Video title: "${scene.title}"\n${text}`;
  return { system: built.system, prompt: text };
}

const results: unknown[] = [];
for (const name of models) {
  const model: ChatModel = name.startsWith('claude-')
    ? new AnthropicChatModel({ apiKey: await askForKey(), model: name })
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
    for (let run = 0; run < runs; run++) {
      let passed = 0;
      checks = 0;
      for (const scene of scenes) {
        const has = matchesFor(scene.to);
        const translations: string[] = [];
        const spelled: Record<string, string> = {};
        for (const [i, line] of scene.lines.entries()) {
          const { system, prompt: text } = prompt(name, scene, i, way, translations);
          characters += system.length + text.length;
          const started = performance.now();
          let output: string;
          try {
            output = cleanTranslation(await model.complete(system, text, { temperature: 0.2, languages: { input: [scene.from], output: scene.to }, signal: AbortSignal.timeout(120_000) }));
          } catch (error) {
            output = `ERROR: ${error instanceof Error ? error.message : String(error)}`;
          }
          times.push(performance.now() - started);
          translations.push(output);
          let pass: boolean | undefined;
          if (line.same) {
            const spelling = new RegExp(line.same, 'i').exec(output)?.[0].toLowerCase();
            // The first time sets the spelling.
            if (spelled[line.same]) pass = spelling === spelled[line.same];
            else if (spelling) spelled[line.same] = spelling;
          } else if (line.good) pass = has(output, line.good) && !has(output, line.bad);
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
      `${name} ${wayName.padEnd(10)} right ${passes.join(' / ')} of ${checks}, median ${Math.round(times[Math.floor(calls / 2)]!)} ms, slowest tenth ${Math.round(times[Math.floor(calls * 0.9)]!)} ms, ${Math.round(characters / calls)} characters sent` +
        (spent ? `, $${spent.toFixed(3)} so far` : ''),
    );
    console.log(`    ${Object.entries(byScene).map(([scene, count]) => `${scene} ${count}`).join(', ')}`);
  }
}
const out = process.env.EVAL_OUT ?? `eval-results-context-${Date.now()}.json`;
writeFileSync(out, JSON.stringify(results, null, 1));
console.log(`Wrote ${out}`);
