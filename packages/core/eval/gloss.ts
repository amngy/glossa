/**
 * Source-order gloss check (#46) against a real model server, like translate.ts. Not part of `pnpm test`.
 *
 *   pnpm --filter @glossa/core eval:gloss qwen3:8b gemma3:4b
 *
 * Each case is a sentence cut into pieces with `glossChunks`; `expect` lists, piece by piece, patterns
 * one of which that piece's gloss should match. A gloss that matches a later piece's pattern instead
 * means the model reordered. Read the outputs too: the check is rough.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { glossChunks, LlmGlosser, OpenAICompatibleChatModel } from '../src';
import { errorMessage } from '../src/error-message';

interface Case {
  id: string;
  from: string;
  text: string;
  before?: string;
  expect: string[][];
}

const suite = JSON.parse(readFileSync(new URL(process.env.EVAL_SUITE ?? 'gloss.json', import.meta.url), 'utf8')) as { to: string; cases: Case[] };
const baseUrl = process.env.EVAL_BASE_URL ?? 'http://localhost:11434/v1';
const apiKey = process.env.EVAL_API_KEY;
const models = process.argv.slice(2);
if (models.length === 0) throw new Error('Name at least one model.');

const matches = (text: string, patterns: string[]) => patterns.some((p) => new RegExp(p, 'i').test(text));

const results: Record<string, unknown[]> = {};
for (const model of models) {
  const glosser = new LlmGlosser(new OpenAICompatibleChatModel({ baseUrl, apiKey, model }));
  const rows: { id: string; pieces: string[]; glosses: string[]; passed: number; total: number; ms: number }[] = [];
  await glosser.gloss({ chunks: ['テスト'], from: 'ja', to: suite.to }).catch(() => {});

  for (const c of suite.cases) {
    const pieces = glossChunks(c.text, c.from);
    if (pieces.length !== c.expect.length) console.warn(`${c.id}: ${pieces.length} pieces (${pieces.join(' | ')}) but ${c.expect.length} expectations`);
    const started = performance.now();
    let glosses: string[];
    try {
      glosses = await glosser.gloss({ chunks: pieces, from: c.from, to: suite.to, before: c.before }, AbortSignal.timeout(120_000));
    } catch (error) {
      glosses = pieces.map(() => `ERROR: ${errorMessage(error)}`);
    }
    const ms = Math.round(performance.now() - started);
    const passed = c.expect.filter((patterns, i) => matches(glosses[i] ?? '', patterns)).length;
    rows.push({ id: c.id, pieces, glosses, passed, total: c.expect.length, ms });
    const shown = pieces.map((piece, i) => `${piece}=${glosses[i] || '∅'}`).join(' · ');
    console.log(`${passed === c.expect.length ? 'ok  ' : 'FAIL'} ${model} ${c.id} ${passed}/${c.expect.length} (${ms} ms): ${shown}`);
  }
  results[model] = rows;
  const passed = rows.reduce((sum, r) => sum + r.passed, 0);
  const total = rows.reduce((sum, r) => sum + r.total, 0);
  const median = rows.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
  console.log(`\n== ${model}: ${passed}/${total} pieces, ${rows.filter((r) => r.passed === r.total).length}/${rows.length} sentences, median ${median} ms\n`);
}

const out = process.env.EVAL_OUT ?? `eval-gloss-results-${Date.now()}.json`;
writeFileSync(out, JSON.stringify(results, null, 2));
console.log(`Wrote ${out}`);
