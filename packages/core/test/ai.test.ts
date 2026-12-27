import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserLanguageModel,
  buildExplainPrompt,
  buildTranslatePrompt,
  LlmTranslator,
  parseLinesReply,
  stripThinking,
  subtitleContext,
  type ChatModel,
} from '../src';

const context = { before: ['¿Viste a Pedro?', 'Sí, estaba en el banco.'], after: ['¿Sentado o sacando dinero?'] };

describe('prompts with nearby lines', () => {
  it('frames the explained line with the lines around it', () => {
    const prompt = buildExplainPrompt({ kind: 'word', word: 'banco', sentence: 'Lo vi en el banco.', lang: 'es', explainIn: 'en', context });
    const lines = prompt.split('\n');
    expect(lines.indexOf('Lines before:')).toBeLessThan(lines.indexOf('Subtitle line: "Lo vi en el banco."'));
    expect(lines.indexOf('Lines after:')).toBeGreaterThan(lines.indexOf('Subtitle line: "Lo vi en el banco."'));
    expect(prompt).toContain('"¿Sentado o sacando dinero?"');
    expect(prompt).toContain('only there so you understand the situation');
  });

  it('asks for the answer language in that language too', () => {
    const request = { kind: 'sentence', sentence: 'Hola.', lang: 'es' } as const;
    expect(buildExplainPrompt({ ...request, explainIn: 'de' }).endsWith('Write the explanation in German. Antworte auf Deutsch.')).toBe(true);
    expect(buildExplainPrompt({ ...request, explainIn: 'en' }).endsWith('Write the explanation in English.')).toBe(true);
  });

  it('never asks for a translation of the line, which Glossa already shows', () => {
    expect(buildExplainPrompt({ kind: 'sentence', sentence: 'Hola.', lang: 'es', explainIn: 'en' })).toContain("so don't translate it");
    expect(buildExplainPrompt({ kind: 'sentence', sentence: 'Hi there.', lang: 'en-US', explainIn: 'en' })).toContain("Don't restate");
    const line = buildExplainPrompt({ kind: 'sentence', sentence: 'Hola.', lang: 'es', explainIn: 'en', context });
    expect(line).toContain('One to three points');
    expect(line).toContain("Don't explain or correct them.");
  });

  it('keeps word explanations to what applies', () => {
    const prompt = buildExplainPrompt({ kind: 'word', word: 'banco', sentence: 'Lo vi en el banco.', lang: 'es', explainIn: 'en' });
    expect(prompt).toContain('under 45 words');
    expect(prompt).toContain("Leave out a point that doesn't apply");
  });

  it('leaves context out when there is none', () => {
    const prompt = buildExplainPrompt({ kind: 'sentence', sentence: 'Hola.', lang: 'es', explainIn: 'en' });
    expect(prompt).not.toContain('Lines before');
    expect(prompt).not.toContain('situation');
  });

  it('puts the line to translate last, after the context', () => {
    const prompt = buildTranslatePrompt({ text: 'Lo vi en el banco.', from: 'es', to: 'de', context });
    expect(
      prompt.endsWith(
        'Translate only this Spanish subtitle line into German, even if its sentence goes on in the later lines:\nLo vi en el banco.',
      ),
    ).toBe(true);
    expect(prompt).toContain('Earlier lines, for context only:\n"¿Viste a Pedro?"');
  });

  it('asks for a word in the sense it has in its line', () => {
    const prompt = buildTranslatePrompt({ text: 'banco', from: 'es', to: 'en', sentence: 'Lo vi en el banco.' });
    expect(prompt).toContain('Subtitle line: "Lo vi en el banco."');
    expect(prompt).toContain('Translate the Spanish word "banco" into English, with the meaning it has in this line and situation.');
    expect(prompt).toContain('Reply with a short English translation of "banco" only');
  });

  it("uses HY-MT's own format, with no system prompt, for HY-MT models", async () => {
    const complete = vi.fn<ChatModel['complete']>().mockResolvedValue('Goal!');
    const translator = new LlmTranslator({ name: 'demonbyron/HY-MT1.5-7B', complete });
    await translator.translate({ text: '¡Gol!', from: 'es', to: 'en', context: { before: ['Tira…'], after: [] } });
    expect(complete.mock.calls[0]?.[0]).toBe('');
    expect(complete.mock.calls[0]?.[1]).toBe('Tira…\n参考上面的信息，把下面的文本翻译成英语，注意不需要翻译上文，也不要额外解释：\n¡Gol!');

    await translator.translate({ text: '¡Gol!', from: 'es', to: 'en' });
    expect(complete.mock.calls[1]?.[1]).toBe('Translate the following segment into English, without additional explanation.\n\n¡Gol!');

    await new LlmTranslator({ name: 'gemma4:e4b', complete }).translate({ text: '¡Gol!', from: 'es', to: 'en' });
    expect(complete.mock.calls[2]?.[0]).toContain('professional subtitle translator');
  });

  it('uses the newer format of Hy-MT 2 and 3 for them', async () => {
    const complete = vi.fn<ChatModel['complete']>().mockResolvedValue('Goal!');
    const translator = new LlmTranslator({ name: 'hf.co/tencent/Hy-MT3-1.8B-GGUF:Q4_K_M', complete });
    await translator.translate({ text: '¡Gol!', from: 'es', to: 'en', context: { before: ['Tira…'], after: [] } });
    expect(complete.mock.calls[0]?.slice(0, 2)).toEqual(['', expect.stringMatching(/^\[Background Information\]\nTira…\n[^]*\[Source Text\]\n¡Gol!$/)]);
  });

  it('removes a reasoning block from the reply', async () => {
    const complete = vi.fn<ChatModel['complete']>().mockResolvedValue('<think>\n\n</think>\n\nBank');
    expect(await new LlmTranslator({ name: 'fake', complete }).translate({ text: 'banco', from: 'es', to: 'en' })).toBe('Bank');
    expect(stripThinking('<think>hmm</think> Hallo <think>x</think>')).toBe('Hallo');
  });

  it('tells the model which languages it reads and writes', async () => {
    const complete = vi.fn<ChatModel['complete']>().mockResolvedValue('Bank');
    await new LlmTranslator({ name: 'fake', complete }).translate({ text: 'banco', from: 'es-MX', to: 'en' });
    expect(complete.mock.calls[0]![2]?.languages).toEqual({ input: ['es-MX'], output: 'en' });
  });
});

describe('BrowserLanguageModel', () => {
  afterEach(() => vi.unstubAllGlobals());

  function fakeApi(supported: string[]) {
    const prompts: string[] = [];
    const created: unknown[] = [];
    const session = {
      prompt: vi.fn(async (input: string) => {
        prompts.push(input);
        return ' answer ';
      }),
      clone: vi.fn(async () => session),
      destroy: vi.fn(),
    };
    const api = {
      availability: vi.fn(async (options: { expectedInputs: { languages: string[] }[]; expectedOutputs: { languages: string[] }[] }) =>
        [...options.expectedInputs[0]!.languages, ...options.expectedOutputs[0]!.languages].every((l) => supported.includes(l))
          ? 'available'
          : 'unavailable',
      ),
      create: vi.fn(async (options: unknown) => {
        created.push(options);
        return session;
      }),
    };
    vi.stubGlobal('LanguageModel', api);
    return { api, session, prompts, created };
  }

  it('runs each request in a clone of one session per system prompt', async () => {
    const { api, session, prompts } = fakeApi(['en', 'es', 'de']);
    const model = new BrowserLanguageModel();
    const languages = { input: ['es'], output: 'de' };
    expect(await model.complete('system', 'first', { languages })).toBe('answer');
    expect(await model.complete('system', 'second', { languages })).toBe('answer');
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(session.clone).toHaveBeenCalledTimes(2);
    expect(session.destroy).toHaveBeenCalledTimes(2);
    expect(prompts).toEqual(['first', 'second']);
  });

  it('still reads a subtitle language the model does not list', async () => {
    const { created } = fakeApi(['en', 'de']);
    await new BrowserLanguageModel().complete('system', 'hi', { languages: { input: ['hu'], output: 'de' } });
    expect(created[0]).toMatchObject({ expectedInputs: [{ languages: ['en'] }], expectedOutputs: [{ languages: ['de'] }] });
  });

  it('explains when it cannot write the language', async () => {
    fakeApi(['en']);
    await expect(new BrowserLanguageModel().complete('system', 'hi', { languages: { input: ['es'], output: 'hu' } })).rejects.toThrow(
      'can’t write Hungarian',
    );
  });
});

describe('subtitleContext', () => {
  const cue = (start: number, text: string) => ({ start, end: start + 2, text });
  const cues = [cue(0, 'uno'), cue(3, 'dos'), cue(6, 'tres'), cue(9, 'cuatro'), cue(12, 'cinco'), cue(15, 'seis'), cue(18, 'siete')];

  it('takes the lines around, as many as asked for', () => {
    expect(subtitleContext(cues, 4, { before: 3, after: 2 })).toEqual({ before: ['dos', 'tres', 'cuatro'], after: ['seis', 'siete'] });
    expect(subtitleContext(cues, 0, { after: 2 })).toEqual({ before: [], after: ['dos', 'tres'] });
  });

  it('stops at a long pause', () => {
    const scenes = [cue(0, 'old scene'), cue(40, 'hola'), cue(43, 'adiós'), cue(90, 'next scene')];
    expect(subtitleContext(scenes, 1)).toEqual({ before: [], after: ['adiós'] });
  });

  it('skips repeated lines and joins multi-line cues', () => {
    const repeated = [cue(0, 'hola'), cue(2, 'hola'), cue(4, 'qué\ntal'), cue(6, 'hola')];
    expect(subtitleContext(repeated, 3)).toEqual({ before: ['qué tal'], after: [] });
  });

  it('keeps the closest lines when there is little room', () => {
    expect(subtitleContext(cues, 3, { maxChars: 10 })).toEqual({ before: ['tres'], after: ['cinco'] });
  });

  it('returns nothing for a missing line', () => {
    expect(subtitleContext(cues, 99)).toEqual({ before: [], after: [] });
  });
});

describe('translating several lines at once', () => {
  const request = { lines: ['¿Dónde estabas?', 'En el\nbanco.'], from: 'es', to: 'en', context: { before: ['Hola.'], after: [] } };

  it('numbers the lines and reads the numbered reply', async () => {
    const complete = vi.fn<ChatModel['complete']>().mockResolvedValue('1. Where were you?\n2. "At the bank."');
    expect(await new LlmTranslator({ name: 'fake', complete }).translateLines(request)).toEqual(['Where were you?', 'At the bank.']);
    const [system, prompt] = complete.mock.calls[0]!;
    expect(system).toContain('one numbered line for each line');
    expect(system).not.toContain('translate only that part');
    expect(system).not.toContain('Reply with the translation only');
    expect(prompt.endsWith('Translate these 2 Spanish subtitle lines into English:\n1. ¿Dónde estabas?\n2. En el banco.')).toBe(true);
    expect(prompt).toContain('Earlier lines, for context only:\n"Hola."');
  });

  it('takes no reply with a line missing, doubled or empty, so none shows under the wrong line', () => {
    for (const reply of ['1. Where were you? At the bank.', '1. a\n1. b', '1. a\n2. b\n3. c', '1. a\n2.', 'Where were you? At the bank.', 'Here you go:\na\nb', '1. a\nb']) {
      expect(parseLinesReply(reply, 2)).toBeNull();
    }
    expect(parseLinesReply('<think>1. x</think>1. a\n\n2) b', 2)).toEqual(['a', 'b']);
    // Without any numbers, one row per line is clear enough.
    expect(parseLinesReply('Where were you?\n\nAt the bank.', 2)).toEqual(['Where were you?', 'At the bank.']);
  });

  it('stops asking a model that keeps getting the numbers wrong, or only knows single lines', async () => {
    const complete = vi.fn<ChatModel['complete']>().mockResolvedValue('Where were you? At the bank.');
    for (let i = 0; i < 5; i++) expect(await new LlmTranslator({ name: 'sloppy', complete }).translateLines(request)).toBeNull();
    expect(complete).toHaveBeenCalledTimes(3);
    expect(await new LlmTranslator({ name: 'demonbyron/HY-MT1.5-7B', complete }).translateLines(request)).toBeNull();
    expect(complete).toHaveBeenCalledTimes(3);
  });
});
