import type { ChatModel, Translator } from '@glossa/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Settings } from '@/lib/settings';
import { gemmaOrBuiltIn, prepareGemma } from './gemma';

const app = vi.hoisted(() => ({ calls: [] as string[], status: {} as Record<string, unknown>, connect: (): unknown => null }));
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (command: string) => {
    app.calls.push(command);
    return command === 'gemma_status' ? app.status : app.connect();
  },
}));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

const line = { text: 'タメ口で話すね', from: 'ja', to: 'de' };
const word = { ...line, text: 'タメ口', sentence: line.text };
let answer = async (): Promise<string> => 'Gemma';
const withModel = (_: ChatModel): Translator => ({ name: 'gemma', translate: () => answer() });
const translate = async (request: typeof line) => (await gemmaOrBuiltIn(request, withModel)).translate(request);
const connection = (slow: boolean) => () => ({ url: 'http://127.0.0.1:5000/v1', key: 'k', slow });
const fails = (message: string) => () => {
  throw message;
};
let languages = 'available';

beforeEach(() => {
  app.calls = [];
  app.status = { loaded: true, missingBytes: 0, hopeless: false };
  app.connect = connection(false);
  answer = async () => 'Gemma';
  languages = 'available';
  vi.stubGlobal('Translator', { availability: async () => languages, create: async () => ({ translate: async () => 'built in' }) });
});

describe('gemmaOrBuiltIn', () => {
  it('lets Gemma translate once it is loaded', async () => {
    expect(await translate(line)).toBe('Gemma');
  });

  it('doesn’t make lines wait while it loads', async () => {
    app.status = { ...app.status, loaded: false };
    expect(await translate(line)).toBe('built in');
    expect(app.calls).not.toContain('gemma_connect');
  });

  it('leaves live lines to the built-in translator on a slow PC, but not words', async () => {
    app.connect = connection(true);
    expect(await translate(line)).toBe('built in');
    expect(await translate(word)).toBe('Gemma');
  });

  it('goes on with the built-in translator when Gemma stops', async () => {
    answer = () => Promise.reject(new Error('connection refused'));
    expect(await translate(line)).toBe('built in');
    app.connect = fails('Windows doesn’t have enough free memory');
    expect(await translate(line)).toBe('built in');
  });

  it('waits for Gemma, or says why not, where the built-in translator lacks the languages', async () => {
    languages = 'downloadable';
    app.status = { ...app.status, loaded: false };
    app.connect = connection(true);
    expect(await translate(line)).toBe('Gemma');
    app.connect = fails('Windows doesn’t have enough free memory');
    await expect(translate(line)).rejects.toThrow('enough free memory');
  });
});

describe('prepareGemma', () => {
  const settings = { translator: 'ai', ai: { provider: 'on-device' } } as Settings;

  it('loads it only if it is to translate, is here and can keep up', async () => {
    expect(await prepareGemma({ ...settings, translator: 'browser' })).toBeNull();
    app.status = { ...app.status, missingBytes: 5 };
    expect(await prepareGemma(settings)).toBeNull();
    app.status = { ...app.status, missingBytes: 0, hopeless: true };
    expect(await prepareGemma(settings)).toBeNull();
    expect(app.calls).not.toContain('gemma_connect');
    app.status = { ...app.status, hopeless: false };
    expect(await prepareGemma(settings)).toBeNull();
    expect(app.calls).toContain('gemma_connect');
  });

  it('says when the built-in translator has to step in', async () => {
    app.connect = connection(true);
    expect(await prepareGemma(settings)).toContain('too slow');
    app.connect = fails('Windows doesn’t have enough free memory for Gemma right now.');
    expect(await prepareGemma(settings)).toBe('The built-in translator does the subtitles. Windows doesn’t have enough free memory for Gemma right now.');
  });
});
