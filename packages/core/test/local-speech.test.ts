import { describe, expect, it, vi } from 'vitest';
import { localSpeechTag, speechPhrases, spokenText, startLocalOnly, videoTitle } from '../src';

describe('speechPhrases', () => {
  const saved = [
    { word: '気', lang: 'ja' },
    { word: 'hola', lang: 'es' },
    { word: '帰る', lang: 'ja-JP' },
    { word: '気', lang: 'ja' },
  ];
  it('puts the title first, then saved words of that language, newest first, without duplicates', () => {
    expect(speechPhrases(' 進撃の巨人 ', saved, 'ja')).toEqual(['進撃の巨人', '気', '帰る']);
  });
  it('caps the list and skips an empty title', () => {
    expect(speechPhrases(undefined, saved, 'ja', 1)).toEqual(['気']);
  });
  it('uses the video title without the site name or unread count', () => {
    expect(speechPhrases('(3) 進撃の巨人 - YouTube', [], 'ja')).toEqual(['進撃の巨人']);
  });
});

describe('videoTitle', () => {
  it('strips site names but keeps dashes inside the title', () => {
    expect(videoTitle('Spirited Away - Trailer - YouTube')).toBe('Spirited Away - Trailer');
    expect(videoTitle('Dark | Netflix')).toBe('Dark');
    expect(videoTitle('YouTube')).toBe('YouTube');
    expect(videoTitle(undefined)).toBe('');
  });
});

describe('spokenText', () => {
  it('drops the spaces Chrome puts between Japanese and Chinese words', () => {
    expect(spokenText(' 当初 の 装い は 東方 の ', 'ja-JP')).toBe('当初の装いは東方の');
    expect(spokenText('我 今天 很 忙', 'zh')).toBe('我今天很忙');
  });
  it('keeps them between Latin words, and in every other language', () => {
    expect(spokenText('昨日 New York で 3 月', 'ja')).toBe('昨日New Yorkで3月');
    expect(spokenText('오늘은 비가 와요', 'ko')).toBe('오늘은 비가 와요');
    expect(spokenText(' it rains ', 'en')).toBe('it rains');
  });
});

const track = {} as MediaStreamTrack;

describe('startLocalOnly', () => {
  it('turns processLocally on before starting', () => {
    const recognizer = { processLocally: false, start: vi.fn(() => expect(recognizer.processLocally).toBe(true)) };
    startLocalOnly(recognizer, track);
    expect(recognizer.start).toHaveBeenCalledWith(track);
  });

  it('never starts a recognizer that has no processLocally', () => {
    const start = vi.fn();
    expect(() => startLocalOnly({ start }, track)).toThrow(/never uses the cloud/);
    expect(start).not.toHaveBeenCalled();
  });

  it('never starts one that refuses to stay local', () => {
    const start = vi.fn();
    const stubborn = { get processLocally() { return false; }, set processLocally(_: boolean | undefined) {}, start };
    expect(() => startLocalOnly(stubborn, track)).toThrow();
    expect(start).not.toHaveBeenCalled();
  });
});

describe('localSpeechTag', () => {
  it('maps base languages and rejects Arabic', () => {
    expect(localSpeechTag('ja')).toBe('ja-JP');
    expect(localSpeechTag('pt-PT')).toBe('pt-BR');
    expect(localSpeechTag('ar')).toBeUndefined();
  });
});
