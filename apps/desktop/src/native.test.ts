import { describe, expect, it, vi } from 'vitest';
import { followMedia, isExternal, routeFetchThroughApp } from './native';

const app = vi.hoisted(() => ({ calls: [] as unknown[], send: (_payload: unknown) => {} }));
const sent = vi.hoisted(() => vi.fn(async (_input: unknown, _init?: RequestInit) => new Response()));
vi.mock('@tauri-apps/plugin-http', () => ({ fetch: sent }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: async (...call: unknown[]) => (app.calls.push(call), true) }));
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_name: string, listener: (event: { payload: unknown }) => void) => void (app.send = (payload) => listener({ payload })),
}));

describe('followMedia', () => {
  it('keeps the last news, but takes "plays again" only from after the last pause', async () => {
    const changed = vi.fn();
    const media = await followMedia(changed);
    media.watch(true);
    expect(media.news()).toBeNull();
    await media.pause();
    const news = { state: 'playing', resumed: true, turn: 1, inFront: '1 Video' };
    app.send(news);
    expect(changed).toHaveBeenCalledOnce();
    expect(media.news()?.resumed).toBe(true);
    await media.pause();
    expect(media.news()?.resumed).toBe(false);
    app.send({ ...news, turn: 2 });
    expect(media.news()?.resumed).toBe(true);
    media.watch(true);
    expect(media.news()).toBeNull();
    expect(app.calls).toEqual([['media_watch', { on: true }], ['media_pause', { turn: 1 }], ['media_pause', { turn: 2 }], ['media_watch', { on: true }]]);
  });
});

describe('isExternal', () => {
  it('sends other servers through the app, but never the app’s own calls', () => {
    const origin = 'http://tauri.localhost';
    expect(isExternal('https://en.wiktionary.org/api', origin)).toBe(true);
    expect(isExternal('http://localhost:11434/v1/chat/completions', origin)).toBe(true);
    expect(isExternal('http://ipc.localhost/speech_status', origin)).toBe(false);
    expect(isExternal('http://tauri.localhost/assets/a.js', origin)).toBe(false);
    expect(isExternal('/assets/a.js', origin)).toBe(false);
  });
});

describe('routeFetchThroughApp', () => {
  it('sends other servers no origin: Ollama refuses the app’s own', async () => {
    const pageFetch = globalThis.fetch;
    vi.stubGlobal('location', { origin: 'http://tauri.localhost' });
    try {
      routeFetchThroughApp();
      await fetch('http://localhost:11434/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const init = sent.mock.lastCall![1]!;
      expect(init.method).toBe('POST');
      expect([...new Headers(init.headers)]).toEqual([['content-type', 'application/json'], ['origin', '']]);
      // To this PC, past any proxy; to others, as Windows is set up.
      expect(init).toHaveProperty('proxy.all.noProxy', 'localhost,127.0.0.0/8,::1');
      await fetch('https://en.wiktionary.org/api');
      expect(sent.mock.lastCall![1]).not.toHaveProperty('proxy');
    } finally {
      vi.unstubAllGlobals();
      globalThis.fetch = pageFetch;
    }
  });
});
