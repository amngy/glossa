import { describe, expect, it } from 'vitest';
import {
  changeWordList,
  emptyWordList,
  knownKeys,
  mergeWordLists,
  parseWordList,
  serializeWordList,
  toBackup,
  wordKey,
  type SavedWord,
  type WordList,
} from '../src';

const save = (list: WordList, word: string, at: number, translation?: string) =>
  changeWordList(list, { type: 'save', word: { word, lang: 'es', sentence: `¡${word}!`, translation } }, at);
const remove = (list: WordList, word: string, at: number) => changeWordList(list, { type: 'remove', key: wordKey(word, 'es') }, at);
const names = (list: WordList) => list.words.map((w) => w.word).sort();
const text = serializeWordList;

describe('changing a word list', () => {
  it('stays readable after a backup with the latest date there is', () => {
    const list = save(emptyWordList(), 'hola', 8.64e15);
    const changed = [save(list, 'hola', 5), remove(list, 'hola', 5), changeWordList(list, { type: 'clear' }, 5)];
    for (const one of changed) expect(parseWordList(serializeWordList(one))).not.toBeNull();
  });
});

describe('reading a word list', () => {
  it('takes a word whose time in the video is no number', () => {
    const word = { word: 'hola', lang: 'es', sentence: '¡Hola!', source: { url: 'https://example.com/live', time: Infinity } };
    const list = parseWordList(serializeWordList(changeWordList(emptyWordList(), { type: 'save', word }, 1)));
    expect(list.words[0]!.source).toEqual({ url: 'https://example.com/live', time: undefined });
  });
});

describe('merging word lists', () => {
  it('keeps the words of both sides', () => {
    const a = save(emptyWordList(), 'hola', 1);
    const b = save(emptyWordList(), 'amigo', 2);
    expect(names(mergeWordLists(a, b))).toEqual(['amigo', 'hola']);
  });

  it('keeps one copy of a word: the newest', () => {
    const a = save(emptyWordList(), 'hola', 5, 'hello');
    const b = save(emptyWordList(), 'Hola', 9, 'hi');
    const { words } = mergeWordLists(a, b);
    expect(words).toHaveLength(1);
    expect(words[0]).toMatchObject({ word: 'Hola', translation: 'hi' });
  });

  it('does not bring a removed word back, until it is saved again', () => {
    const both = save(emptyWordList(), 'hola', 1);
    const gone = remove(both, 'hola', 5);
    expect(names(mergeWordLists(both, gone))).toEqual([]);
    expect(names(mergeWordLists(save(both, 'hola', 9), gone))).toEqual(['hola']);
  });

  it('removes a word even if the clock went back', () => {
    const list = save(emptyWordList(), 'hola', 1000);
    expect(names(mergeWordLists(list, remove(list, 'hola', 5)))).toEqual([]);
  });

  it('clears words and known marks for both sides', () => {
    let list = save(emptyWordList(), 'hola', 1);
    list = changeWordList(list, { type: 'set-known', key: 'es|gato', known: true }, 1);
    const cleared = changeWordList(changeWordList(list, { type: 'clear' }, 5), { type: 'clear-known' }, 5);
    const merged = mergeWordLists(list, cleared);
    expect(names(merged)).toEqual([]);
    expect(knownKeys(merged)).toEqual([]);
  });

  it('gives the same result in any order, any number of times', () => {
    // Small numbers, so that equal times and conflicts are common.
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const make = () => {
      let list = emptyWordList();
      for (let i = 0; i < 12; i++) {
        const word = ['uno', 'dos', 'tres', 'gato'][random(4)]!;
        const at = random(6) + 1;
        const kind = random(4);
        if (kind < 2) list = save(list, word, at, String(random(3)));
        else if (kind === 2) list = remove(list, word, at);
        else list = changeWordList(list, { type: 'set-known', key: wordKey(word, 'es'), known: random(2) === 0 }, at);
      }
      return list;
    };
    for (let round = 0; round < 300; round++) {
      const [a, b, c] = [make(), make(), make()];
      const all = text(mergeWordLists(mergeWordLists(a, b), c));
      expect(text(mergeWordLists(a, mergeWordLists(b, c)))).toBe(all);
      expect(text(mergeWordLists(mergeWordLists(c, a), b))).toBe(all);
      expect(text(mergeWordLists(parseWordList(all), b))).toBe(all);
    }
  });
});

describe('backups', () => {
  it('bring back what was deleted since, and remove nothing', () => {
    let list = save(save(emptyWordList(), 'hola', 1, 'hello'), 'adiós', 2);
    list = changeWordList(list, { type: 'set-known', key: 'es|gato', known: true }, 3);
    const backup = parseWordList(text(toBackup(list)));
    const other = list;
    list = changeWordList(changeWordList(list, { type: 'clear' }, 10), { type: 'clear-known' }, 10);
    list = save(list, 'nuevo', 11);
    list = save(list, 'hola', 12, 'hi');
    const restored = changeWordList(list, { type: 'restore', from: backup }, 20);
    expect(names(restored)).toEqual(['adiós', 'hola', 'nuevo']);
    expect(restored.words.find((w) => w.word === 'hola')!.translation).toBe('hi');
    expect(knownKeys(restored)).toEqual(['es|gato']);
    // The other side saw the deletion; it takes the words back as well.
    expect(names(mergeWordLists(mergeWordLists(other, list), restored))).toEqual(['adiós', 'hola', 'nuevo']);
  });

  it('hold no record of removed words', () => {
    const list = remove(save(emptyWordList(), 'secreto', 1), 'secreto', 2);
    expect(text(toBackup(list))).not.toContain('secreto');
  });

  it('keep fields that this version does not know', () => {
    const list = save(emptyWordList(), 'hola', 1);
    (list.words[0] as SavedWord & { review?: unknown }).review = { due: 5 };
    expect(parseWordList(text(list)).words[0]).toMatchObject({ review: { due: 5 } });
  });

  it('drop addresses that are not web pages', () => {
    const list = save(emptyWordList(), 'hola', 1);
    list.words[0]!.source = { url: 'javascript:alert(1)', title: 'x' };
    expect(parseWordList(text(list)).words[0]!.source).toEqual({ url: '', title: 'x' });
  });

  it.each([
    ['', /isn’t a list/],
    ['word,language', /isn’t a list/],
    ['{"format":"glossa-words","version":2}', /newer version/],
    ['{"format":"glossa-words","version":1,"words":[{"word":"hola"}]}', /damaged/],
    ['{"format":"glossa-words","version":1,"words":[],"known":{"es|a":true}}', /damaged/],
  ])('refuses %s', (file, message) => {
    expect(() => parseWordList(file)).toThrow(message);
  });
});
