import { describe, expect, it, vi } from 'vitest';
import { browser, ContentScriptContext, createStorage, memoryBackend } from './platform';

describe('storage', () => {
  it('returns the fallback until a value is set, and a copy after', async () => {
    const storage = createStorage(memoryBackend());
    const item = storage.defineItem<string[]>('local:words', { fallback: [] });
    expect(await item.getValue()).toEqual([]);
    const words = ['hola'];
    await item.setValue(words);
    words.push('adiós');
    expect(await item.getValue()).toEqual(['hola']);
    expect(await storage.getItem('local:words')).toEqual(['hola']);
    expect(await storage.getItem('local:missing')).toBeNull();
  });

  it('tells watchers about changes, with the old value, and stops when asked', async () => {
    const storage = createStorage(memoryBackend());
    const item = storage.defineItem<{ n: number }>('local:settings', { fallback: { n: 0 } });
    const callback = vi.fn();
    const stop = item.watch(callback);
    await item.setValue({ n: 1 });
    expect(callback).toHaveBeenLastCalledWith({ n: 1 }, { n: 0 });
    await item.setValue({ n: 1 });
    expect(callback).toHaveBeenCalledTimes(1);
    await storage.removeItem('local:settings');
    expect(callback).toHaveBeenLastCalledWith({ n: 0 }, { n: 1 });
    stop();
    await item.setValue({ n: 2 });
    expect(callback).toHaveBeenCalledTimes(2);
  });
});

describe('runtime messaging', () => {
  it('answers from the listener that replies, with a copy', async () => {
    const answer = { list: [1, 2] };
    const ignore = vi.fn(() => undefined);
    const reply = (message: unknown, _sender: unknown, sendResponse: (response: unknown) => void) => {
      if ((message as { type?: string }).type !== 'ping') return;
      setTimeout(() => sendResponse(answer), 0);
      return true;
    };
    browser.runtime.onMessage.addListener(ignore);
    browser.runtime.onMessage.addListener(reply);
    const response = await browser.runtime.sendMessage({ type: 'ping' });
    expect(response).toEqual(answer);
    expect(response).not.toBe(answer);
    expect(ignore).toHaveBeenCalledWith({ type: 'ping' }, { id: browser.runtime.id }, expect.any(Function));
    browser.runtime.onMessage.removeListener(reply);
    expect(await browser.runtime.sendMessage({ type: 'ping' })).toBeUndefined();
    browser.runtime.onMessage.removeListener(ignore);
  });
});

describe('ContentScriptContext', () => {
  it('removes listeners and runs cleanups when invalidated', () => {
    const ctx = new ContentScriptContext();
    const target = new EventTarget();
    const handler = vi.fn();
    const cleanup = vi.fn();
    ctx.addEventListener(target, 'ping', handler);
    ctx.onInvalidated(cleanup);
    target.dispatchEvent(new Event('ping'));
    ctx.invalidate();
    target.dispatchEvent(new Event('ping'));
    expect(handler).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(ctx.isInvalid).toBe(true);
  });
});
