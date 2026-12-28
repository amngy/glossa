import { describe, expect, it } from 'vitest';
import { loopingRound, quietestSplit, withoutLoops } from '../src';

describe('loopingRound', () => {
  it('finds the round that the end keeps repeating', () => {
    expect(loopingRound([5, 6, 3, 3, 3, 3, 3, 3, 3, 3])).toBe(1);
    expect(loopingRound([9, 1, 2, 1, 2, 1, 2, 1, 2])).toBe(2);
    expect(loopingRound([1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 2, 3])).toBe(3);
  });

  it('leaves repeats that people say alone', () => {
    expect(loopingRound([7, 7, 7, 7])).toBe(0);
    expect(loopingRound([1, 2, 1, 2, 1, 2])).toBe(0);
    expect(loopingRound([1, 2, 3, 4, 5, 6, 7, 8, 9])).toBe(0);
    expect(loopingRound([3, 3, 3, 3, 3, 3, 3, 3, 4])).toBe(0);
  });
});

describe('withoutLoops', () => {
  it('keeps one round of a loop', () => {
    expect(withoutLoops('ところで、ピュュュュュュュュュュ')).toBe('ところで、ピュ');
    expect(withoutLoops('Yes. I am sorry. I am sorry. I am sorry. I am sorry.')).toBe('Yes. I am sorry.');
  });

  it('leaves normal text alone', () => {
    for (const text of ['No, no, no, no!', 'はははは', 'It took 1000 years.']) expect(withoutLoops(text)).toBe(text);
  });
});

describe('quietestSplit', () => {
  it('finds the pause near the middle', () => {
    const samples = new Float32Array(160_000).fill(0.2);
    samples.fill(0, 60_000, 66_000);
    expect(quietestSplit(samples)).toBeGreaterThan(60_000);
    expect(quietestSplit(samples)).toBeLessThan(66_000);
  });
});
