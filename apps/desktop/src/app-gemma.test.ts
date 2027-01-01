import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppGemma, type AppProgram } from '@/lib/app-gemma';

/**
 * The extension's side of Gemma from this app (its lib/app-gemma.ts, tested here because the extension has no test
 * runner), against a stand-in for the browser and the program it starts. The other side: src-tauri/src/gemma/browser.rs.
 */
type Message = { type: string; id: number; prompt?: string };
const fake = vi.hoisted(() => ({
  consent: 'agreed',
  allowed: true,
  sent: [] as unknown[],
  opened: 0,
  closed: 0,
  answer: (_message: unknown): unknown => undefined,
  end: () => {},
}));
vi.mock('@/lib/consent', () => ({ getConsent: async () => fake.consent }));

const program: AppProgram = {
  mayAsk: async () => fake.allowed,
  connect() {
    fake.opened++;
    let hear = (_: unknown) => {};
    return {
      onMessage: { addListener: (listener) => void (hear = listener) },
      onDisconnect: { addListener: (listener) => void (fake.end = listener) },
      disconnect: () => void fake.closed++,
      postMessage(message) {
        fake.sent.push(message);
        const reply = fake.answer(message);
        if (reply) queueMicrotask(() => hear(reply));
      },
    };
  },
};

let state = 'loaded';
let slow = false;
const answers = (message: unknown) => {
  const { type, id, prompt } = message as Message;
  if (type === 'gemma-ask') return { type: 'answer', id, text: `“${prompt}”` };
  if (type === 'gemma-load') state = 'loaded';
  return { type: 'gemma', id, state, slow, ms: 200, problem: null };
};
const kinds = () => fake.sent.map((message) => (message as Message).type);

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(fake, { consent: 'agreed', allowed: true, sent: [], opened: 0, closed: 0, answer: answers });
  state = 'loaded';
  slow = false;
});

describe('Gemma from the Windows app', () => {
  it('asks nothing before the viewer agrees, or without the browser’s permission', async () => {
    const gemma = new AppGemma(program);
    fake.consent = 'unasked';
    await expect(gemma.status()).rejects.toThrow('Agree');
    await expect(gemma.model.complete('s', 'p')).rejects.toThrow('Agree');
    fake.consent = 'agreed';
    fake.allowed = false;
    expect(await gemma.status()).toEqual({ state: 'no-permission' });
    expect(fake.opened).toBe(0);
  });

  it('answers several questions at once through one program', async () => {
    const gemma = new AppGemma(program);
    expect(await Promise.all([gemma.model.complete('s', 'one'), gemma.model.complete('s', 'two')])).toEqual(['“one”', '“two”']);
    expect(fake.opened).toBe(1);
  });

  it('says what to do when the app is missing, too old or has no Gemma', async () => {
    const gemma = new AppGemma(program);
    fake.answer = () => void queueMicrotask(() => fake.end());
    expect(await gemma.status()).toEqual({ state: 'no-app' });
    await expect(gemma.model.complete('s', 'p')).rejects.toThrow('Install it');
    fake.answer = () => ({ type: 'error', message: 'doesn’t understand' });
    expect(await gemma.status()).toEqual({ state: 'old-app' });
    fake.answer = answers;
    state = 'missing';
    await expect(gemma.quick(true)).rejects.toThrow('download Gemma');
  });

  it('gives lines to the built-in translator while it loads, and loads it', async () => {
    const gemma = new AppGemma(program);
    state = 'ready';
    await expect(gemma.quick(false)).rejects.toThrow('loading');
    await vi.advanceTimersByTimeAsync(1);
    expect(kinds()).toEqual(['gemma-status', 'gemma-load']);
    expect(await (await gemma.quick(false)).complete('s', 'line')).toBe('“line”');
  });

  it('doesn’t try again with every line after it couldn’t be loaded', async () => {
    const gemma = new AppGemma(program);
    fake.answer = (message) => {
      const { type, id } = message as Message;
      return type === 'gemma-load' ? { type: 'failed', id, message: 'no memory' } : { type: 'gemma', id, state: 'ready', problem: 'Close programs.' };
    };
    await expect(gemma.quick(false)).rejects.toThrow('Close programs.');
    await vi.advanceTimersByTimeAsync(1);
    await expect(gemma.quick(false)).rejects.toThrow('Close programs.');
    expect(kinds().filter((kind) => kind === 'gemma-load')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(61_000);
    await expect(gemma.quick(false)).rejects.toThrow('Close programs.');
    await vi.advanceTimersByTimeAsync(1);
    expect(kinds().filter((kind) => kind === 'gemma-load')).toHaveLength(2);
  });

  it('on a slow PC explains words but leaves lines alone', async () => {
    const gemma = new AppGemma(program);
    slow = true;
    await expect(gemma.quick(false)).rejects.toThrow('too slow');
    expect(await gemma.quickForLines()).toBeNull();
    expect(await (await gemma.quick(true)).complete('s', 'word')).toBe('“word”');
  });

  it('leaves lines to the built-in translator for a moment when Gemma is too late', async () => {
    vi.useRealTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => (ms < 15_000 ? AbortSignal.abort(new DOMException('late', 'TimeoutError')) : new AbortController().signal));
    const gemma = new AppGemma(program);
    await expect((await gemma.quick(false)).complete('s', 'line')).rejects.toThrow('busy');
    await expect(gemma.quick(false)).rejects.toThrow('busy');
    expect(await gemma.quickForLines()).toBeNull();
    await gemma.quick(true);
    vi.restoreAllMocks();
  });

  it('ends the program after a while, but not while it answers', async () => {
    const gemma = new AppGemma(program);
    await gemma.status();
    await vi.advanceTimersByTimeAsync(6_000);
    expect(fake.closed).toBe(1);
    await gemma.model.complete('s', 'p');
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    await gemma.status();
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(fake.closed).toBe(1);
    fake.answer = () => undefined;
    void gemma.model.complete('s', 'long').catch(() => {});
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(fake.closed).toBe(1);
    gemma.close();
    expect(fake.closed).toBe(2);
  });
});
