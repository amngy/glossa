import { describe, expect, it, vi } from 'vitest';
import { SubtitleController, TRANSCRIPT_KEY } from '@/components/overlay/controller';
import { PICTURE_KEY } from '@/components/overlay/picture';
import { initialState } from '@/components/overlay/state';
import { DEFAULT_SETTINGS } from '@/lib/settings';
import { createStore } from '@/lib/store';

/** The shared overlay with a video that the test moves by hand. */
class TestController extends SubtitleController {
  video_ = {
    currentTime: 0,
    paused: false,
    duration: 600,
    playbackRate: 1,
    pause: vi.fn(() => void (this.video_.paused = true)),
    play: vi.fn(async () => void (this.video_.paused = false)),
  };
  protected onStart(): void {}
  protected updateFrame(): HTMLVideoElement {
    return this.video_ as unknown as HTMLVideoElement;
  }
  selectTrack(): void {}
  protected source() {
    return { url: '', title: '' };
  }
  /** Puts the video at `time` and returns the line on screen there, as the next frame would. */
  lineAt(time: number): string | undefined {
    this.video_.currentTime = time;
    this.video = this.updateFrame();
    (this as unknown as { showLineAt(video: HTMLVideoElement, time: number): void }).showLineAt(this.updateFrame(), time);
    const { track, displayIndex } = this.store.get();
    return track?.cues[displayIndex]?.text;
  }
}

// The controller's hover timer is the page's.
vi.stubGlobal('window', globalThis);

function setup() {
  const store = createStore(initialState(DEFAULT_SETTINGS));
  const ctx = { setTimeout: (run: () => void, ms: number) => setTimeout(run, ms) };
  const controller = new TestController(ctx as unknown as ConstructorParameters<typeof SubtitleController>[0], store);
  store.set({
    active: true,
    track: { lang: store.get().settings.nativeLanguage, label: '', cues: [{ start: 1, end: 3, text: 'first' }, { start: 10, end: 12, text: 'second' }] },
  });
  return controller;
}

describe('a pause in the speech', () => {
  it('keeps the line for a moment, then clears it', () => {
    const controller = setup();
    expect(controller.lineAt(2)).toBe('first');
    expect(controller.lineAt(4.9)).toBe('first');
    expect(controller.lineAt(5.1)).toBeUndefined();
    expect(controller.lineAt(10)).toBe('second');
  });

  it('shows the same whether the mouse has paused the video or not', () => {
    for (const time of [4, 7]) {
      const controller = setup();
      const playing = controller.lineAt(time);
      controller.hoverStart();
      expect(controller.video_.paused).toBe(true);
      expect(controller.lineAt(time)).toBe(playing);
    }
  });

  it('clears a line read from the picture when the picture does', () => {
    const controller = setup();
    controller.store.set({ trackKey: PICTURE_KEY });
    expect(controller.lineAt(2)).toBe('first');
    expect(controller.lineAt(3.1)).toBeUndefined();
    controller.hoverStart();
    expect(controller.lineAt(3.1)).toBeUndefined();
  });

  it('still keeps a line heard live for longer', () => {
    const controller = setup();
    controller.store.set({ trackKey: TRANSCRIPT_KEY });
    (controller as unknown as { transcribing: boolean }).transcribing = true;
    expect(controller.lineAt(6.9)).toBe('first');
    expect(controller.lineAt(7.1)).toBeUndefined();
  });
});
