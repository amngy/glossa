import { describe, expect, it } from 'vitest';
import { LanguageFinder, likeliestLanguage } from '../src';

/** The places of a few languages in the model's output. */
const PLACE: Record<string, number> = { ca: 13, de: 18, en: 20, ja: 45, nb: 70, zh: 106, yo: 105 };

/** The model's output with these odds; what's left goes to a language Glossa doesn't offer. */
function output(odds: Record<string, number>): Float32Array {
  const out = new Float32Array(107).fill(-30);
  for (const [code, value] of Object.entries(odds)) out[PLACE[code]!] = Math.log(value);
  return out;
}

/** Plays `minutes` of speech in which each look gets the next answer, and returns what was settled on and when. */
function run(finder: LanguageFinder, answers: Record<string, number>[], seconds = 200): [number, string][] {
  const settled: [number, string][] = [];
  for (let heard = 1; heard <= seconds; heard++) {
    while (finder.next(heard)) {
      const found = finder.hear(output(answers.length > 1 ? answers.shift()! : answers[0]!));
      if (found) settled.push([heard, found]);
    }
  }
  return settled;
}

describe('likeliestLanguage', () => {
  it('reads the languages from the model’s order', () => {
    for (const code of ['ca', 'de', 'en', 'ja', 'nb', 'zh']) expect(likeliestLanguage(output({ [code]: 0.9 })).language).toBe(code);
  });

  it('shares out what went to languages Glossa doesn’t offer', () => {
    const { language, odds } = likeliestLanguage(output({ ja: 0.3, yo: 0.6, en: 0.1 }));
    expect(language).toBe('ja');
    expect(odds).toBeCloseTo(0.75);
  });

  it('refuses the output of another model', () => {
    expect(() => likeliestLanguage(new Float32Array(99))).toThrow();
  });
});

describe('LanguageFinder', () => {
  it('settles at the first sure answer, after three seconds of speech', () => {
    expect(run(new LanguageFinder(), [{ ja: 0.95, en: 0.05 }])).toEqual([[3, 'ja']]);
  });

  it('listens on while unsure', () => {
    expect(run(new LanguageFinder(), [{ ja: 0.5, en: 0.5 }, { ja: 0.7, en: 0.3 }, { ja: 0.95, en: 0.05 }])).toEqual([[7, 'ja']]);
  });

  it('takes the best guess in the end, or gives up', () => {
    expect(run(new LanguageFinder(), [{ ja: 0.6, en: 0.4 }])).toEqual([[30, 'ja']]);
    const finder = new LanguageFinder();
    expect(run(finder, [{ ja: 0.4, en: 0.3, de: 0.3 }])).toEqual([]);
    expect(finder.gaveUp).toBe(true);
    expect(finder.done).toBe(true);
  });

  it('notices that an intro was in another language, but not one odd stretch', () => {
    const en = { en: 0.99, ja: 0.01 };
    const ja = { ja: 0.99, en: 0.01 };
    expect(run(new LanguageFinder(), [en, en, ja, en, ja, ja])).toEqual([[3, 'en'], [28, 'ja']]);
  });

  it('stops looking after two minutes of speech', () => {
    const finder = new LanguageFinder();
    run(finder, [{ en: 0.99, ja: 0.01 }]);
    expect(finder.done).toBe(true);
    expect(finder.next(500)).toBeNull();
  });

  it('goes through speech that arrived at once step by step', () => {
    const finder = new LanguageFinder();
    expect(finder.next(60)).toEqual({ from: 0, to: 3 });
    finder.hear(output({ ja: 0.5, en: 0.5 }));
    expect(finder.next(60)).toEqual({ from: 0, to: 5 });
    finder.hear(output({ ja: 0.99, en: 0.01 }));
    expect(finder.next(60)).toEqual({ from: 5, to: 10 });
  });

  it('listens on for something else than the unwanted language', () => {
    const en = { en: 0.99, ja: 0.01 };
    expect(run(new LanguageFinder('en'), [en, en, { ja: 0.95, en: 0.05 }])).toEqual([[7, 'ja']]);
    expect(run(new LanguageFinder('en'), [en])).toEqual([[30, 'en']]);
  });
});
