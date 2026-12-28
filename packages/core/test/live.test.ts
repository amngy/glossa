import { describe, expect, it } from 'vitest';
import { finishedClauses, learnerDelayTarget, LiveLine } from '../src';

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

describe('finishedClauses', () => {
  it('goes up to the last comma or full stop', () => {
    expect(finishedClauses('私も今英語の', 'ja')).toBe('');
    expect(finishedClauses('私も今英語の勉強頑張ってるんだけど、不自然な', 'ja')).toBe('私も今英語の勉強頑張ってるんだけど、');
    expect(finishedClauses('Ha holnap is esni fog, inkább ', 'hu')).toBe('Ha holnap is esni fog,');
    expect(finishedClauses('제가 말씀드린 자료는, 내일', 'ko')).toBe('제가 말씀드린 자료는,');
    expect(finishedClauses('It costs 3.5 euros', 'en')).toBe('');
  });
  it('waits for more than a word or two, unless they are a whole sentence', () => {
    expect(finishedClauses('えー、間違えるのが', 'ja')).toBe('');
    expect(finishedClauses('Also, ich glaube ', 'de')).toBe('');
    expect(finishedClauses('Genau. Das sehe ', 'de')).toBe('Genau.');
  });
  it('translates long speech without punctuation, but not where the verb comes last', () => {
    expect(finishedClauses('one two three four five six seven eight nine ', 'en')).toBe('');
    expect(finishedClauses('one two three four five six seven eight nine ten ', 'en')).toBe('one two three four five six seven eight');
    expect(finishedClauses('어제 회사에서 일이 너무 많아서 저녁도 못 먹고 집에 늦게 왔는데 오늘도 ', 'ko')).toBe('');
  });
});
