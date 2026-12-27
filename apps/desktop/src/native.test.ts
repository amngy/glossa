import { describe, expect, it, vi } from 'vitest';
import { followMedia, isExternal } from './native';

const app = vi.hoisted(() => ({ calls: [] as unknown[], send: (_payload: unknown) => {} }));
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
