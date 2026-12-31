import { describe, expect, it } from 'vitest';
import { answerRoom, askDestination, askVideo, findMoments, linesForQuestion, parseLineNumbers } from './ask';
import { ASK_SYSTEM_PROMPT } from './ask';
import { ProviderError, type ChatModel } from './types';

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

describe('askVideo', () => {
  const cues = [
    { start: 0, end: 2, text: 'My sister is called Marta.' },
    { start: 3, end: 5, text: 'She left in the summer.' },
    { start: 60, end: 62, text: 'Marta was never my sister.' },
  ];
  const request = { question: 'Who is Marta?', cues, now: 10, lang: 'en', answerIn: 'de', title: 'Home' };
  const fake = (answer: () => string) => {
    const prompts: { system: string; prompt: string; cached: string }[] = [];
    const model: ChatModel = {
      name: 'fake',
      async complete(system, prompt, options) {
        prompts.push({ system, prompt, cached: prompt.slice(0, options?.cacheUpTo ?? 0) });
        return system === ASK_SYSTEM_PROMPT ? '1' : answer();
      },
    };
    return { model, prompts };
  };

  it('writes an answer from the lines so far and the title, and marks them to be cached', async () => {
    const { model, prompts } = fake(() => ' Die Schwester. ');
    expect(await askVideo(model, request, 1000)).toEqual({ found: [0], answer: 'Die Schwester.' });
    const written = prompts.find(({ system }) => system !== ASK_SYSTEM_PROMPT)!;
    expect(written.system).toContain('German');
    expect(written.cached).toContain('Video title: Home');
    expect(written.cached).toContain('She left');
    expect(written.cached).not.toContain('Question');
    expect(written.prompt).not.toContain('never my sister');
  });
  it('only finds lines where this AI writes nothing', async () => {
    const { model, prompts } = fake(() => 'no');
    expect(await askVideo(model, request, 0)).toEqual({ found: [0] });
    expect(prompts).toHaveLength(1);
  });
  it('writes nothing rather than answer from a part of the lines', async () => {
    const { model } = fake(() => 'no');
    expect(await askVideo(model, request, 5)).toEqual({ found: [0], unwritten: expect.stringContaining('too many lines') });
  });
  it('keeps the lines when the answer fails', async () => {
    const limited = fake(() => {
      throw new ProviderError('Claude: rate limited, try again in a moment.', 429);
    });
    expect(await askVideo(limited.model, request, 1000)).toEqual({ found: [0], unwritten: expect.stringContaining('rate limited') });
  });
  it('writes from where the current stretch began', async () => {
    const { model, prompts } = fake(() => 'ok');
    await askVideo(model, { ...request, writeFrom: 1 }, 1000);
    expect(prompts.find(({ system }) => system !== ASK_SYSTEM_PROMPT)!.prompt).not.toContain('is called Marta');
  });
  it('gives a server of the viewer’s own little, a large service much, and on-device models nothing to write', () => {
    for (const baseUrl of ['http://localhost:11434/v1', 'https://ollama.example.com/v1', 'http://localhost:1234/v1'])
      expect(answerRoom({ provider: 'openai-compatible', baseUrl })).toBeLessThan(3000);
    expect(answerRoom({ provider: 'openai-compatible', baseUrl: 'https://api.openai.com/v1' })).toBeGreaterThan(50_000);
    expect(answerRoom({ provider: 'anthropic', baseUrl: '' })).toBeGreaterThan(100_000);
    expect(answerRoom({ provider: 'on-device', baseUrl: '' })).toBe(0);
  });
});
