import { describe, expect, it } from 'vitest';
import { lineLength, liveGuess, splitCue, splitLine } from '../src';

// What Chrome's recogniser gave for 12 s of nonstop talk: no full stop, no comma.
const TALK =
  "in the next five days we're going to be taking my currently engineless RAV4 and not only making it run but adding a turbo and more than doubling the horsepower in the process but you might be thinking uh wow that sure sounds like a lot of work for the next five days well it's going to be fine";

describe('splitLine', () => {
  it('cuts unpunctuated speech into lines of two rows at most, without losing words', () => {
    const lines = splitLine(TALK, 'en');
    expect(lines.join(' ')).toBe(TALK);
    for (const line of lines) expect(lineLength(line)).toBeLessThanOrEqual(110);
    expect(lines.slice(1).filter((line) => /^(and|but|that|than|for|like) /.test(line)).length).toBeGreaterThan(0);
  });

  it('prefers a sentence end, then a comma', () => {
    const text = `${'word '.repeat(12)}done. ${'more '.repeat(8)}and then, ${'tail '.repeat(8)}end`;
    expect(splitLine(text, 'en')[0]).toBe(`${'word '.repeat(12)}done.`);
  });

  it('leaves a short line alone', () => {
    expect(splitLine('this is a piece of cake', 'en')).toEqual(['this is a piece of cake']);
  });

  it('cuts Japanese between its words', () => {
    const text = '今日は本当にいい天気なので公園まで歩いて行ってから友達と一緒にお弁当を食べようと思っていますけれども雨が降ったらやめます';
    const lines = splitLine(text, 'ja');
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe(text);
    for (const line of lines) expect(lineLength(line)).toBeLessThanOrEqual(80);
  });

  it('shares a timed line’s time between its parts', () => {
    const parts = splitCue({ start: 10, end: 30, text: TALK }, 'en');
    expect(parts[0]!.start).toBe(10);
    expect(parts.at(-1)!.end).toBeCloseTo(30);
    parts.slice(1).forEach((part, i) => expect(part.start).toBe(parts[i]!.end));
  });
});

describe('liveGuess', () => {
  it('shows the newest line of speech that goes on without a pause', () => {
    const shown = liveGuess([{ start: 0, end: 8, text: TALK }], 'en');
    expect(shown).toBe(splitLine(TALK, 'en').at(-1));
    expect(TALK.endsWith(shown)).toBe(true);
    expect(lineLength(shown)).toBeLessThanOrEqual(110);
  });

  it('joins a short guess and shows all of it', () => {
    expect(liveGuess([{ start: 0, end: 1, text: 'this is' }, { start: 1, end: 2, text: 'fine' }], 'en')).toBe('this is fine');
    expect(liveGuess([], 'en')).toBe('');
  });
});
