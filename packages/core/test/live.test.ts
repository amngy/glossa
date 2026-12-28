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
  const heard = (text: string, settled = '') => ({ text, settled });
  it('takes the newest guess without its last two words, once that is three words', () => {
    expect(translatablePart(heard('I went to the '), 'en', false)).toBe('');
    expect(translatablePart(heard('I went to the market'), 'en', false)).toBe('I went to');
  });
  it('takes a short whole sentence, and any Korean', () => {
    expect(translatablePart(heard('Right. I think '), 'en', false)).toBe('Right.');
    expect(translatablePart(heard('저는 어제 친구를 '), 'ko', false)).toBe('저는');
  });
  it('gives an AI model only settled words', () => {
    expect(translatablePart(heard('I went to the market', 'I went to '), 'en', true)).toBe('I');
  });
});
