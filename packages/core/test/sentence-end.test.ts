/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { piecesToSegments, SentenceEnds } from '../src';

/** With the file that the extension ships. */
describe('SentenceEnds', () => {
  const file = readFileSync(new URL('../../../apps/extension/public/speech/japanese-ends.bin', import.meta.url));
  const sentences = new SentenceEnds(new Uint8Array(file).buffer);

  /** One token per character, 0.1 s each; a number is a pause in seconds. */
  const lines = (...said: (string | number)[]) => {
    const tokens: string[] = [];
    const pieces: { token: number; start: number; end: number }[] = [];
    let at = 0;
    for (const part of said) {
      if (typeof part === 'number') at += part;
      else for (const char of part) pieces.push({ token: tokens.push(char) - 1, start: at, end: (at += 0.1) });
    }
    return piecesToSegments(pieces, tokens, sentences.after(pieces, tokens)).map((line) => line.text);
  };

  it('ends a sentence where the next speaker begins, without a mark or a long pause', () => {
    expect(lines('俺は勇者を暗殺しなければいけない', 0.3, '入学式まで太れないよ')).toEqual(['俺は勇者を暗殺しなければいけない。', '入学式まで太れないよ']);
    expect(lines('僕達でこの腐った国を変えよう', 0.3, '2年後ここへ来てよかったと言えるよう')).toEqual(['僕達でこの腐った国を変えよう。', '2年後ここへ来てよかったと言えるよう']);
    expect(lines('3人とも同じSクラス合格', 0.3, '君も新入生かな')).toEqual(['3人とも同じSクラス合格。', '君も新入生かな']);
  });

  it('keeps a sentence together where the same words go on', () => {
    for (const line of ['暗殺しなければいけない勇者がいる', '昨日買った本を読んでいる', '合格した人から帰っていい']) expect(lines(line)).toEqual([line]);
    expect(lines('昨日', 0.3, '買った本を', 0.3, '読んでいる')).toHaveLength(1);
  });

  it('says nothing about a single word or none', () => {
    expect(sentences.after([], [])).toEqual([]);
    expect(sentences.after([{ token: 0, start: 0, end: 1 }], ['はい'])).toEqual([false]);
  });
});
