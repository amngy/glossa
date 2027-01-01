import type { ChatModel } from '@glossa/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAi, type AiPlatform } from '@/lib/ai';
import { DEFAULT_SETTINGS, updateSettings } from '@/lib/settings';

/** The requests that the extension, this app and the web player answer with the same code. */
const stored = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
});

const complete = vi.fn<ChatModel['complete']>();
const spend = vi.fn();
const start = (platform: Partial<AiPlatform> = {}) =>
  createAi({
    builtInModel: () => ({ name: 'Built-in', complete }),
    onDeviceModel: () => ({ name: 'On device', complete }),
    deepl: () => ({ name: 'DeepL', translate: async () => 'Hi.' }),
    secrets: async () => ({ anthropicApiKey: '', openaiCompatibleApiKey: '', deeplApiKey: '', libreTranslateApiKey: '' }),
    isUnreachable: (error) => error instanceof TypeError,
    unreachableAdvice: 'Check the server.',
    spend,
    ...platform,
  }).handlers;
const choose = (ai: Partial<typeof DEFAULT_SETTINGS.ai>, translator: typeof DEFAULT_SETTINGS.translator = 'ai') =>
  updateSettings({ translator, ai: { ...DEFAULT_SETTINGS.ai, ...ai } });

const line = { text: 'Hola.', from: 'es', to: 'en' };
const word = { kind: 'word', word: 'hola', sentence: 'Hola.', lang: 'es', explainIn: 'en' } as const;

beforeEach(async () => {
  stored.clear();
  vi.clearAllMocks();
  complete.mockReset().mockResolvedValue('Hello.');
  await choose({ provider: 'on-device', onDeviceModel: 'small' });
});

describe('answers', () => {
  it('asks once for the same line and counts its text once', async () => {
    const ai = start();
    expect(await Promise.all([ai.translate(line), ai.translate(line)])).toEqual(['Hello.', 'Hello.']);
    expect(complete).toHaveBeenCalledTimes(1);
    expect(spend.mock.calls).toEqual([[line.text.length]]);
  });

  it('asks again after another model is chosen', async () => {
    const ai = start();
    await ai.explain(word);
    await choose({ provider: 'on-device', onDeviceModel: 'large' });
    await ai.explain(word);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('asks again after a failure, and sends nothing that is too much', async () => {
    const ai = start();
    complete.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(ai.translate(line)).rejects.toThrow('Check the server.');
    expect(await ai.translate(line)).toBe('Hello.');
    complete.mockClear();
    spend.mockImplementationOnce(() => {
      throw new Error('Too much.');
    });
    await expect(ai.translate({ ...line, text: 'Otra.' })).rejects.toThrow('Too much.');
    expect(complete).not.toHaveBeenCalled();
  });

  it('leaves live lines to others while the on-device model is not ready, but still explains', async () => {
    const ai = start({ quickOnDeviceModel: async () => null });
    expect(await ai.translateLines({ lines: ['Hola.', 'Adiós.'], from: 'es', to: 'en' })).toBeNull();
    await expect(ai.gloss({ chunks: ['Hola'], from: 'es', to: 'en' })).rejects.toThrow('No AI model is ready');
    expect(await ai.explain(word)).toBe('Hello.');
  });

  it('uses the platform’s own translator where there is one', async () => {
    const translate = vi.fn(async () => 'Hi.');
    const ai = start({ translator: (settings) => (settings.translator === 'browser' ? Promise.resolve({ name: 'Own', translate }) : undefined) });
    await choose({}, 'browser');
    expect(await ai.translate(line)).toBe('Hi.');
    await choose({ provider: 'built-in' });
    expect(await ai.translate(line)).toBe('Hello.');
  });

  it('says what is missing', async () => {
    const ai = start();
    await choose({ provider: 'none' });
    await expect(ai.explain(word)).rejects.toThrow('Choose an AI model in Glossa’s settings to get explanations.');
    await expect(ai.translate(line)).rejects.toThrow('to translate with AI');
    await choose({ provider: 'anthropic' });
    await expect(ai.testAi(null)).rejects.toThrow('Add your Anthropic API key');
    await choose({}, 'deepl');
    await expect(ai.testTranslator(null)).rejects.toThrow('Add your DeepL API key');
    await expect(start({ deepl: undefined }).translate(line)).rejects.toThrow('DeepL doesn’t accept requests from web pages');
  });

  it('does not blame a server in the settings when Wiktionary is out of reach', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(start().lookup({ word: 'hola', lang: 'es', to: 'en' })).rejects.toThrow('couldn’t reach Wiktionary');
  });
});
