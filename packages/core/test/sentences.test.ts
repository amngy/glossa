import { describe, expect, it } from 'vitest';
import { endsSentence, joinRows, joinSentences, joinText, lineLength, lineLimits } from '../src';

describe('joinSentences', () => {
  it('joins fragments split by short pauses, up to the sentence end', () => {
    const cues = [
      { start: 0, end: 1.5, text: 'So when I got' },
      { start: 2, end: 3, text: 'home, the door was open.' },
      { start: 3.4, end: 4.5, text: 'Weird, right?' },
      { start: 4.8, end: 6, text: 'And then' },
      { start: 8, end: 9, text: 'nothing.' },
    ];
    expect(joinSentences(cues).map((cue) => cue.text)).toEqual([
      'So when I got home, the door was open.',
      'Weird, right?',
      'And then',
      'nothing.',
    ]);
    expect(joinSentences(cues)[0]).toMatchObject({ start: 0, end: 3 });
  });

  it('keeps someone else’s line apart', () => {
    const cues = [
      { start: 0, end: 1, text: 'are you coming' },
      { start: 1.1, end: 2, text: '- no I stay here' },
    ];
    expect(joinSentences(cues)).toHaveLength(2);
  });

  it('joins unpunctuated Japanese without spaces, but not forever', () => {
    const cues = Array.from({ length: 8 }, (_, i) => ({ start: i * 2, end: i * 2 + 1.6, text: 'このケーキ' }));
    const joined = joinSentences(cues);
    expect(joined[0]!.text).toBe('このケーキこのケーキこのケーキこのケーキこのケーキ');
    expect(joined.every((cue) => cue.end - cue.start <= 10)).toBe(true);
  });

  it('leaves lines apart that would fill more than two rows together', () => {
    const cues = Array.from({ length: 4 }, (_, i) => ({ start: i * 2, end: i * 2 + 1.8, text: 'and then they told me to clean the bolts' }));
    expect(joinSentences(cues).map((cue) => cue.text.length)).toEqual([81, 81]);
  });

  it('joins nothing to a line that is already long, if asked', () => {
    const cues = [
      { start: 0, end: 1.5, text: 'So when I got' },
      { start: 2, end: 3, text: 'home the door' },
      { start: 3.4, end: 4.5, text: 'was open' },
    ];
    expect(joinSentences(cues, { maxFirst: 20 }).map((cue) => cue.text)).toEqual(['So when I got home the door', 'was open']);
  });

  it('counts wide characters twice', () => {
    expect(lineLength('今日は good')).toBe(11);
  });

  it('knows sentence ends and seams', () => {
    expect(endsSentence('誰が作ったんですか？')).toBe(true);
    expect(endsSentence('He said "stop."')).toBe(true);
    expect(endsSentence('and then')).toBe(false);
    expect(joinText('I went', 'home')).toBe('I went home');
    expect(joinText('明日は', '日曜日です')).toBe('明日は日曜日です');
  });
});

describe('joinRows', () => {
  it('makes one sentence of rows that only wrap it', () => {
    expect(joinRows("She's the one who told me\nnot to trust you.")).toBe("She's the one who told me not to trust you.");
    expect(joinRows('彼女がそんなことを\n言うとは思わなかった')).toBe('彼女がそんなことを言うとは思わなかった');
    expect(joinRows('One\ntwo\nthree.')).toBe('One two three.');
    expect(joinRows('Hola')).toBe('Hola');
    expect(joinRows('')).toBe('');
  });

  it('keeps speakers apart', () => {
    expect(joinRows('- Hola & adiós\n- ¡Ciao!')).toBe('- Hola & adiós\n- ¡Ciao!');
    expect(joinRows("- I don't know\nwhere he is.\n– Really?")).toBe("- I don't know where he is.\n– Really?");
    expect(joinRows('（父）どこだ\n（母）ここよ')).toBe('（父）どこだ\n（母）ここよ');
  });
});

describe('lineLimits', () => {
  it('moves a Japanese clause up sooner than a line with spaces', () => {
    expect(lineLimits('ja-JP').start('仕事ですが、')).toBeLessThan(lineLimits('de').start('Arbeit,'));
    // A piece cut at a comma, 12 characters or more, gets nothing joined to it.
    const clause = '今日は日本の仕事ですが、';
    expect(lineLength(clause)).toBeGreaterThan(lineLimits('ja').start(clause));
  });

  it('gives a Japanese line that stops in the middle of a clause the rest', () => {
    const { start, line } = lineLimits('ja');
    const cues = [
      { start: 0, end: 2, text: '今日は日本の仕事ですが、' },
      { start: 2.1, end: 4, text: '市民や国家のほとんどに広まっていた' },
      { start: 4.1, end: 5, text: '思想です' },
    ];
    expect(joinSentences(cues, { maxFirst: start, maxLength: line }).map((cue) => cue.text)).toEqual(['今日は日本の仕事ですが、', '市民や国家のほとんどに広まっていた思想です']);
  });
});
