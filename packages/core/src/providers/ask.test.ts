import { describe, expect, it } from 'vitest';
import { askDestination, findMoments, linesForQuestion, parseLineNumbers } from './ask';
import type { ChatModel } from './types';

const filler = Array.from({ length: 300 }, (_, i) => `Nothing much happens on this quiet day number ${i}.`);

describe('linesForQuestion', () => {
  it('sends everything that fits', () => {
    expect(linesForQuestion('Who is Ines?', ['a', 'b'], 'en')).toEqual([0, 1]);
  });

  it('keeps the passage that names someone, however long ago, and the latest lines', () => {
    const lines = [...filler];
    lines[20] = 'She was called Ines.';
    const sent = linesForQuestion('Who is Inez?', lines, 'en', [], 400);
    expect(sent).toContain(20);
    expect(sent).toContain(21);
    expect(sent.at(-1)).toBe(299);
    expect(sent).toEqual([...sent].sort((a, b) => a - b));
    expect(sent.length).toBeLessThan(40);
  });
});

describe('linesForQuestion with translations', () => {
  it('finds a name the question has from the translation', () => {
    const also = filler.map(() => '');
    also[10] = 'Sie hieß Ines.';
    expect(linesForQuestion('Wer ist Ines?', filler, 'en', also, 400)).toContain(10);
  });
});

describe('parseLineNumbers', () => {
  it('reads numbers and drops those that were not asked about', () => {
    expect(parseLineNumbers('7, 3, 3, 99', 10)).toEqual([3, 7]);
    expect(parseLineNumbers('none', 10)).toEqual([]);
  });
});

describe('findMoments', () => {
  const cues = ['Hello.', 'I am Ines.', 'Ines is my mother.'].map((text, i) => ({ start: i * 10, end: i * 10 + 5, text }));

  it('never shows the model what comes later', async () => {
    let asked = '';
    const model: ChatModel = { name: 'test', complete: async (_system, prompt) => ((asked = prompt), '2, 3') };
    await expect(findMoments(model, { question: 'Who is Ines?', cues, now: 12, lang: 'en' })).resolves.toEqual([1]);
    expect(asked).not.toContain('mother');
  });
});

describe('askDestination', () => {
  const ai = { provider: 'openai-compatible', model: 'gemma4:e4b', baseUrl: 'http://localhost:11434/v1' };

  it('names Claude and its default model when no model was typed', () => {
    expect(askDestination({ ...ai, provider: 'anthropic', model: '' })).toBe('Claude at Anthropic (claude-sonnet-5-6)');
  });
  it('names the server as well as the model', () => {
    expect(askDestination(ai)).toBe('localhost:11434 (gemma4:e4b)');
    expect(askDestination({ ...ai, model: 'gpt-oss:120b-cloud' })).toContain('Ollama’s servers');
  });
  it('is empty for models on this computer', () => {
    expect(askDestination({ ...ai, provider: 'on-device' })).toBe('');
    expect(askDestination({ ...ai, provider: 'built-in' })).toBe('');
  });
  it('is null when there is nowhere to name', () => {
    for (const settings of [{ provider: 'none' }, { model: '' }, { baseUrl: '' }, { baseUrl: 'localhost:11434/v1' }, { baseUrl: 'example.com/v1' }])
      expect(askDestination({ ...ai, ...settings })).toBeNull();
  });
});
