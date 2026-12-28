import { describe, expect, it } from 'vitest';
import { lineLength, liveGuess, LongLine, splitCue, splitLine } from '../src';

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

describe('LongLine', () => {
  /** Feeds the words one at a time, as they're recognised, two a second. */
  function listen(text: string, reword = (guess: string) => guess) {
    const long = new LongLine('en');
    const words = text.split(' ');
    const lines: { startWall: number; endWall: number; text: string }[] = [];
    let longest = 0;
    words.forEach((_, i) => {
      const step = long.feed(reword(words.slice(0, i + 1).join(' ')), { now: 500 * (i + 1), started: 500 });
      lines.push(...step.lines);
      longest = Math.max(longest, lineLength(step.rest));
    });
    const last = long.feed(reword(text), { now: 500 * words.length + 500, final: true });
    return { lines: [...lines, ...last.lines], longest };
  }

  it('hands out lines while the speech goes on, each word once', () => {
    const { lines, longest } = listen(TALK);
    expect(lines.map((line) => line.text).join(' ')).toBe(TALK);
    for (const line of lines) expect(lineLength(line.text)).toBeLessThanOrEqual(110);
    // The open part never grows much past two rows.
    expect(longest).toBeLessThanOrEqual(130);
    lines.slice(1).forEach((line, i) => {
      expect(line.startWall).toBe(lines[i]!.endWall);
      expect(line.endWall).toBeGreaterThan(line.startWall);
    });
  });

  it('keeps its place when the engine rewords what was already cut off', () => {
    // Once enough has been said, an early word turns into two.
    const { lines } = listen(TALK, (guess) => (guess.length > 160 ? guess.replace('five days', '5 whole days') : guess));
    const text = lines.map((line) => line.text).join(' ');
    expect(text.match(/turbo/g)).toHaveLength(1);
    expect(text.match(/horsepower/g)).toHaveLength(1);
    expect(text.endsWith("well it's going to be fine")).toBe(true);
  });
});
