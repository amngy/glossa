import { describe, expect, it } from 'vitest';
import { learnerDelayTarget, LiveLine, translatablePart } from '../src';

describe('learnerDelayTarget', () => {
  it('seeks back from the live edge, but never before the start of the window', () => {
    expect(learnerDelayTarget(1000, 0, 1000, 20)).toBe(980);
    expect(learnerDelayTarget(1000, 995, 1000, 20)).toBe(995);
  });
  it('leaves a viewer who is already far enough behind, and does nothing when off or unseekable', () => {
    expect(learnerDelayTarget(900, 0, 1000, 20)).toBeNull();
    expect(learnerDelayTarget(1000, 0, 1000, 0)).toBeNull();
    expect(learnerDelayTarget(5, 0, Infinity, 20)).toBeNull();
  });
});

describe('LiveLine', () => {
  it('settles words once two updates agree', () => {
    const line = new LiveLine('en');
    expect(line.update('I went to')).toMatchObject({ settled: '' });
    expect(line.update('I went to the market').settled).toBe('I went to');
    expect(line.update('I went to the market today').settled).toBe('I went to the market');
  });

  it('does not settle new words the recogniser changed', () => {
    const line = new LiveLine('en');
    line.update('this weekend we');
    expect(line.update('this week end we go').settled).toBe('this ');
  });

  it('keeps as much settled when a later hypothesis changes a settled word', () => {
    const line = new LiveLine('en');
    line.update('one two three');
    expect(line.update('one two three four').settled).toBe('one two three');
    expect(line.update('one two three five').settled).toBe('one two three ');
    expect(line.update('one too three five').settled).toBe('one too three ');
    expect(line.update('one tooth').settled).toBe('one ');
  });

  it('settles everything when the line is final', () => {
    const line = new LiveLine('en');
    line.update('good morning');
    expect(line.update('good morning everyone', true)).toEqual({
      text: 'good morning everyone',
      settled: 'good morning everyone',
    });
  });

  it('works for text without spaces', () => {
    const line = new LiveLine('ja');
    line.update('今週末は');
    const next = line.update('今週末は買い物に行きます');
    expect(next.settled).toBe('今週末は');
  });
});

describe('translatablePart', () => {
  const part = (settled: string, lang: string) => translatablePart(settled, lang, false);
  it('goes up to the last comma or full stop', () => {
    expect(part('私も今英語の', 'ja')).toBe('');
    expect(part('私も今英語の勉強頑張ってるんだけど、不自然な', 'ja')).toBe('私も今英語の勉強頑張ってるんだけど、');
    expect(part('Ha holnap is esni fog, inkább ', 'hu')).toBe('Ha holnap is esni fog,');
    expect(part('It costs 3.5 euros', 'en')).toBe('');
  });
  it('waits for more than a word or two, unless they are a whole sentence', () => {
    expect(part('えー、間違えるのが', 'ja')).toBe('');
    expect(part('Also, ich glaube ', 'de')).toBe('');
    expect(part('Genau. Das sehe ', 'de')).toBe('Genau.');
  });
  it('translates long speech without punctuation, but not where the verb comes last', () => {
    expect(part('one two three four five six seven eight nine ', 'en')).toBe('');
    expect(part('one two three four five six seven eight nine ten ', 'en')).toBe('one two three four five six seven eight');
    expect(part('今週末は友達と一緒に駅の近くの新しい店へ買い物に行こうと思っていて', 'ja')).toBe('');
  });
  it('holds back only the last two words for an AI model, and for Korean with any translator', () => {
    expect(translatablePart('I went to the ', 'en', true)).toBe('I went');
    expect(translatablePart('I went ', 'en', true)).toBe('');
    expect(part('저는 어제 친구를 만나서 ', 'ko')).toBe('저는 어제');
  });
});
