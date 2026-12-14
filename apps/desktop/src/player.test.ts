import { describe, expect, it } from 'vitest';
import { MpvClient } from './mpv';
import { MpvPlayer, ShownLines } from './player';

function player() {
  let now = 0;
  const sent: unknown[] = [];
  const mpv = new MpvClient({ send: async (line) => void sent.push((JSON.parse(line) as { command: unknown }).command) });
  const p = new MpvPlayer(mpv, () => now);
  return { p, sent, advance: (ms: number) => (now += ms) };
}

describe('MpvPlayer', () => {
  it('runs the clock on between mpv’s reports while playing, at the playback speed', () => {
    const { p, advance } = player();
    p.reportPaused(false);
    p.reportPosition(10);
    advance(100);
    expect(p.currentTime).toBeCloseTo(10.1);
    p.reportSpeed(2);
    advance(100);
    expect(p.currentTime).toBeCloseTo(10.3);
  });

  it('stops the clock while paused, and caps the guess if mpv goes quiet', () => {
    const { p, advance } = player();
    p.reportPaused(false);
    p.reportPosition(5);
    advance(5000);
    expect(p.currentTime).toBe(6);
    p.reportPosition(7);
    p.reportPaused(true);
    advance(1000);
    expect(p.currentTime).toBe(7);
  });

  it('seeks, pauses and plays through mpv', async () => {
    const { p, sent } = player();
    p.currentTime = 42;
    p.pause();
    void p.play();
    await Promise.resolve();
    expect(p.currentTime).toBe(42);
    expect(sent).toEqual([
      ['seek', 42, 'absolute+exact'],
      ['set_property', 'pause', true],
      ['set_property', 'pause', false],
    ]);
  });
});

describe('ShownLines', () => {
  const show = (lines: ShownLines, text: string, start: number | null, end: number | null) => {
    lines.report('sub-text', text);
    lines.report('sub-start', start);
    lines.report('sub-end', end);
    return lines.settle();
  };

  it('collects each line once, in time order', () => {
    const lines = new ShownLines();
    expect(show(lines, 'Second', 5, 7)).toBe(true);
    expect(show(lines, 'Second', 5, 7)).toBe(false);
    expect(show(lines, 'First', 1, 3)).toBe(true);
    expect(lines.all).toEqual([
      { start: 1, end: 3, text: 'First' },
      { start: 5, end: 7, text: 'Second' },
    ]);
  });

  it('waits for the times of a new line before taking it', () => {
    const lines = new ShownLines();
    show(lines, 'One', 1, 2);
    // The text changes first; until the times follow, it would look like an edit of the old line.
    lines.report('sub-text', 'Two');
    lines.report('sub-start', 3);
    lines.report('sub-end', 4);
    expect(lines.settle()).toBe(true);
    expect(lines.all.map((cue) => cue.text)).toEqual(['One', 'Two']);
  });

  it('ignores gaps without a line, and cleans markup', () => {
    const lines = new ShownLines();
    expect(show(lines, '', null, null)).toBe(false);
    expect(show(lines, '<i>Hola</i>', 1, 2)).toBe(true);
    expect(lines.all[0]?.text).toBe('Hola');
  });
});
