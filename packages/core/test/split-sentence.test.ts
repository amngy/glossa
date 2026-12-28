import { describe, expect, it } from 'vitest';
import { isPartOfSentence, type Cue } from '../src';

const cues = (...texts: string[]): Cue[] => texts.map((text, i) => ({ start: i * 3, end: i * 3 + 2.8, text }));

describe('isPartOfSentence', () => {
  it('is true for each line of a split sentence, and where no full stop tells', () => {
    const track = cues('今日のエピソードでは、', '皆さんと一緒に考えたいと思います。', 'こんにちは。', '俺がついてる', 'もう帰ろう');
    expect(track.map((_, i) => isPartOfSentence(track, i))).toEqual([true, true, false, true, true]);
  });

  it('is false across a pause and before another speaker', () => {
    expect(isPartOfSentence([{ start: 0, end: 1, text: 'And then' }, { start: 4, end: 5, text: 'nothing.' }], 0)).toBe(false);
    expect(isPartOfSentence(cues('And then', '- What?'), 0)).toBe(false);
  });
});
