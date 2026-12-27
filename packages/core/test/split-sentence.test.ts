import { describe, expect, it } from 'vitest';
import { divideTranslation, joinLines, sentenceLines, type Cue } from '../src';

const cues = (...texts: string[]): Cue[] => texts.map((text, i) => ({ start: i * 3, end: i * 3 + 2.8, text }));

describe('sentenceLines', () => {
  const track = cues('Haben Sie den Mann erkannt?', 'Ich habe den Mann, der gestern', 'vor unserem Haus stand,', 'noch nie gesehen.', 'Und Ihre Frau?');

  it('finds the lines a sentence runs over, from any of them', () => {
    for (const i of [1, 2, 3]) expect(sentenceLines(track, i)).toEqual([1, 3]);
    expect(sentenceLines(track, 0)).toEqual([0, 0]);
    expect(sentenceLines(track, 4)).toEqual([4, 4]);
    expect(joinLines(track.slice(1, 4))).toBe('Ich habe den Mann, der gestern vor unserem Haus stand, noch nie gesehen.');
  });

  it('stops at a pause and at another speaker', () => {
    expect(sentenceLines([{ start: 0, end: 1, text: 'And then' }, { start: 4, end: 5, text: 'nothing.' }], 0)).toEqual([0, 0]);
    expect(sentenceLines(cues('And then', '- What?'), 0)).toEqual([0, 0]);
    expect(sentenceLines(cues('- Where?\n- I think', 'at home.'), 1)).toEqual([1, 1]);
  });

  it('leaves tracks without full stops alone', () => {
    expect(sentenceLines(cues('大丈夫だよ', '俺がついてる', 'もう帰ろう', '雨が降ってきた'), 1)).toEqual([1, 1]);
  });

  it('cuts a very long sentence at the same places from any line', () => {
    const long = cues('Yes.', 'one', 'two', 'three', 'four', 'five.', 'No.', 'Oh.');
    expect([1, 2, 3, 4, 5].map((i) => sentenceLines(long, i))).toEqual([[1, 3], [1, 3], [1, 3], [4, 5], [4, 5]]);
  });
});

describe('divideTranslation', () => {
  it('divides at a comma or the start of a clause near the original place', () => {
    expect(divideTranslation('If you had told me he was coming, I would have stayed home.', ['Wenn du mir gesagt hättest, dass er kommt,', 'wäre ich zu Hause geblieben.'], 'en')).toEqual([
      'If you had told me he was coming,',
      'I would have stayed home.',
    ]);
    expect(divideTranslation('Yesterday I found a letter that my mother had been hiding.', ['昨日、母さんがずっと隠していた手紙を', '見つけてしまったんだ。'], 'en')).toEqual([
      'Yesterday I found a letter',
      'that my mother had been hiding.',
    ]);
  });

  it('gives every line something and loses nothing', () => {
    const text = "I've never seen the man who stood outside our house yesterday before.";
    const parts = divideTranslation(text, ['Ich habe den Mann, der gestern', 'vor unserem Haus stand,', 'noch nie vorher gesehen.'], 'en');
    expect(parts).toHaveLength(3);
    expect(parts.every(Boolean)).toBe(true);
    expect(parts.join(' ')).toBe(text);
    expect(divideTranslation('One two three', ['a very long first line', 'b', 'c'], 'en')).toEqual(['One', 'two', 'three']);
    expect(divideTranslation('No.', ['a', 'b'], 'en')).toEqual(['No.', 'No.']);
  });

  it('divides languages written without spaces', () => {
    const text = 'もし彼が来ると言ってくれたら、家にいたのに。';
    const parts = divideTranslation(text, ['If you had told me he was coming,', 'I would have stayed home.'], 'ja');
    expect(parts).toEqual(['もし彼が来ると言ってくれたら、', '家にいたのに。']);
  });
});
