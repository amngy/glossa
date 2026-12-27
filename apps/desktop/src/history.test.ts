import { describe, expect, it } from 'vitest';
import type { Cue } from '@glossa/core';
import type { LineTranslation } from '@/components/overlay/state';
import { applyChange, LineHistory, type HistoryLine } from './history';

const cue = (start: number, text: string): Cue => ({ start, end: start + 1, text });
const track = (cues: Cue[], lang = 'en') => ({ lang, label: '', cues });
const done = (...values: [number, string][]): Map<number, LineTranslation> => new Map(values.map(([index, value]) => [index, { state: 'done', value }]));
const texts = (lines: readonly HistoryLine[]) => lines.map((line) => line.text);

/** A history, and the copy a window keeps from the changes alone. */
function setUp() {
  let time = 100;
  const history = new LineHistory(() => time++);
  let copy: HistoryLine[] = [];
  const update = (...args: Parameters<LineHistory['update']>) => {
    const change = history.update(...args);
    if (change) copy = applyChange(copy, change);
    expect(copy).toEqual(history.lines);
    return change;
  };
  return { history, update };
}

describe('LineHistory', () => {
  it('sends only what changed', () => {
    const { history, update } = setUp();
    update(track([cue(1, 'a'), cue(3, 'b')]), done());
    expect(update(track([cue(1, 'a'), cue(3, 'b'), cue(5, 'c')]), done())).toMatchObject({ from: 2, lines: [{ text: 'c' }] });
    expect(update(track([cue(1, 'a'), cue(3, 'b'), cue(5, 'c')]), done([1, 'B']))).toMatchObject({ from: 1 });
    expect(history.lines.map((line) => line.translation)).toEqual([undefined, 'B', undefined]);
    expect(update(track([cue(1, 'a'), cue(3, 'b'), cue(5, 'c')]), done([1, 'B']))).toBeNull();
  });

  it('has the final text of a line whose sentence went on, without its old translation', () => {
    const { history, update } = setUp();
    update(track([cue(1, 'I went')]), done([0, 'Ich ging']));
    const { heardAt } = history.lines[0]!;
    update(track([cue(1, 'I went home.')]), done());
    expect(history.lines).toMatchObject([{ text: 'I went home.', translation: undefined, heardAt }]);
  });

  it('keeps translations the overlay dropped', () => {
    const { history, update } = setUp();
    const lines = track([cue(1, 'a')]);
    update(lines, done([0, 'A']));
    update(lines, done());
    expect(history.lines[0]!.translation).toBe('A');
  });

  it('keeps earlier lines when another language starts', () => {
    const { history, update } = setUp();
    update(track([cue(1, 'a'), cue(3, 'b')]), done());
    update(track([], 'ja'), done());
    update(track([cue(9, 'c')], 'ja'), done([0, 'C']));
    expect(history.lines).toMatchObject([{ lang: 'en' }, { lang: 'en' }, { lang: 'ja', translation: 'C' }]);
  });

  it('forgets everything when cleared, and goes on', () => {
    const { history } = setUp();
    history.update(track([cue(1, 'a'), cue(3, 'b')]), done());
    history.clear();
    expect(history.snapshot()).toEqual({ from: 0, lines: [] });
    history.update(track([]), done());
    history.update(track([cue(7, 'c')]), done());
    expect(texts(history.lines)).toEqual(['c']);
  });
});
