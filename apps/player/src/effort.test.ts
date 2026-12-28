import type { Cue } from '@glossa/core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SubtitleController } from '@/components/overlay/controller';
import { initialState } from '@/components/overlay/state';
import { getSettings } from '@/lib/settings';
import { createStore } from '@/lib/store';
import { ContentScriptContext } from './platform';

// How often the overlay looks at the page. Counted instead of timed, so a slow machine can't fail it: a change that
// asks for every frame again (60 a second), or keeps something for each frame, does.

/** A `<video>` as far as the controller reads it. Its time is the test's clock while it plays. */
class FakeVideo {
  paused = true;
  playbackRate = 1;
  duration = 3600;
  get currentTime(): number {
    return this.paused ? 0 : performance.now() / 1000;
  }
}

class Controller extends SubtitleController {
  looks = 0;
  watched: FakeVideo | null = null;
  protected onStart(): void {}
  protected updateFrame(): HTMLVideoElement | null {
    this.looks++;
    return this.watched as unknown as HTMLVideoElement | null;
  }
  selectTrack(): void {}
  protected source(): { url: string; title: string } {
    return { url: '', title: '' };
  }
}

let ctx: ContentScriptContext;
let controller: Controller;
let store: Controller['store'];

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args), clearTimeout: (id: number) => clearTimeout(id) }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible', hidden: false }));
  // A tab in the background gets no frames.
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => (document.hidden ? undefined : callback(performance.now())), 1000 / 60));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  ctx = new ContentScriptContext();
  store = createStore(initialState(await getSettings()));
  controller = new Controller(ctx, store);
  controller.start();
  await vi.advanceTimersByTimeAsync(1000);
});

afterEach(() => {
  ctx.invalidate();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function looksPerSecond(seconds = 20): Promise<number> {
  const before = controller.looks;
  await vi.advanceTimersByTimeAsync(seconds * 1000);
  return (controller.looks - before) / seconds;
}

test('rests on a page without a video, and while one is paused', async () => {
  expect(await looksPerSecond()).toBeLessThan(5);
  controller.watched = new FakeVideo();
  store.set({ active: true, track: { lang: 'en', cues: [{ start: 0, end: 5, text: 'Hi.' }] } });
  expect(await looksPerSecond()).toBeLessThan(5);
});

test('goes on looking while the tab is in the background, so that an ad there is noticed', async () => {
  const show = (hidden: boolean) => {
    Object.assign(document, { hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  controller.watched = Object.assign(new FakeVideo(), { paused: false });
  show(true);
  const hidden = await looksPerSecond();
  expect(hidden).toBeGreaterThan(2);
  expect(hidden).toBeLessThan(15);
  show(false);
  expect(await looksPerSecond()).toBeLessThan(5);
});

test('rests between lines while a video plays, and shows each line on time', async () => {
  const cues: Cue[] = Array.from({ length: 100 }, (_, i) => ({ start: i * 3 + 0.5, end: i * 3 + 2.75, text: `Line ${i}` }));
  controller.watched = Object.assign(new FakeVideo(), { paused: false });
  store.set({ active: true, track: { lang: 'en', cues } });
  const late: number[] = [];
  let shown = store.get().displayIndex;
  store.subscribe(() => {
    const { displayIndex } = store.get();
    if (displayIndex === shown) return;
    if (displayIndex >= 0) late.push(performance.now() / 1000 - cues[displayIndex]!.start);
    shown = displayIndex;
  });
  expect(await looksPerSecond(60)).toBeLessThan(15);
  expect(late.length).toBeGreaterThan(18);
  expect(Math.max(...late.slice(1))).toBeLessThan(0.035);
});

test('keeps nothing for each look, however long the page is open', async () => {
  // In the extension, WXT's context keeps a listener for every frame and timer it was asked for. The player's doesn't.
  const kept = [vi.spyOn(EventTarget.prototype, 'addEventListener'), vi.spyOn(ctx, 'requestAnimationFrame'), vi.spyOn(ctx, 'setTimeout')];
  controller.watched = Object.assign(new FakeVideo(), { paused: false });
  await vi.advanceTimersByTimeAsync(60_000);
  for (const spy of kept) expect(spy).not.toHaveBeenCalled();
});
