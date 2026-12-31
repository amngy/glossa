import { describe, expect, it } from 'vitest';
import {
  changeWordList,
  cleanCueText,
  emptyWordList,
  parseAssSubtitles,
  parseTextSubtitles,
  parseTtmlSubtitles,
  parseWordList,
  serializeWordList,
  toBackup,
} from '../src';
import { stripThinking } from '../src/providers/llm';
import { parseWiktionaryResponse } from '../src/providers/wiktionary';

/** Half a megabyte of `piece`. */
const much = (piece: string) => piece.repeat(500_000 / piece.length);
const ass = (text: string) => `[Events]\nFormat: Start, End, Text\nDialogue: 0:00:01.00,0:00:02.00,${text}`;
const wiktionary = (definition: string) => parseWiktionaryResponse({ es: [{ partOfSpeech: 'Noun', definitions: [{ definition }] }] }, 'es');

describe('texts made to be slow', () => {
  // Each took from ten seconds to hours with a pattern that searches to the end again and again.
  it.each<[string, () => unknown]>([
    ['tags and brackets', () => cleanCueText(much('<') + much('['))],
    ['ASS tags', () => parseAssSubtitles(ass(much('{')))],
    ['ASS fields', () => parseAssSubtitles(`[Events]\nFormat:${much(',')}\n${much('Dialogue:\n')}`)],
    ['TTML paragraphs', () => parseTtmlSubtitles(`<tt>${much('<p>')}</p>`)],
    ['TTML roots', () => parseTtmlSubtitles(much('<tt '))],
    ['TTML readings', () => parseTtmlSubtitles(`<p begin="1s" end="2s">${much('<span ruby="text"')}</span></p>`)],
    ['TTML spaces', () => parseTtmlSubtitles(`<p begin="1s" end="2s">${much(' ')}</p>`)],
    ['lines that overlap', () => parseTextSubtitles(Array.from({ length: 10_000 }, (_, i) => `00:00:0${i % 9}.${String(i % 1000).padStart(3, '0')} --> 09:00:00.000\n${i}\n`).join('\n'))],
    ['footnotes', () => wiktionary(much('<sup class="'))],
    ['comments', () => wiktionary(much('<!--'))],
    ['thinking', () => stripThinking(much('<think>'))],
  ])('are read in no time: %s', (_, read) => {
    const start = performance.now();
    read();
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('never make one line of a book', () => {
    const row = 'word '.repeat(150);
    const cues = parseTextSubtitles(Array.from({ length: 100 }, () => `00:00:01.000 --> 00:00:05.000\n${row}\n`).join('\n'));
    expect(Math.max(...cues.map((cue) => cue.text.length))).toBeLessThanOrEqual(1000);
  });
});

describe('a TTML file with impossible times', () => {
  it('loses only those lines', () => {
    const p = (begin: string, end: string, text: string) => `<p begin="${begin}" end="${end}">${text}</p>`;
    const file = `<tt ttp:frameRate="-1" ttp:tickRate="0">${p('1s', `${'9'.repeat(400)}s`, 'endless')}${p('10f', '40f', 'fine')}</tt>`;
    expect(parseTtmlSubtitles(file)).toEqual([{ start: 10 / 30, end: 40 / 30, text: 'fine' }]);
  });
});

describe('a backup from somewhere else', () => {
  it('can’t make the word list unreadable or replace what is there', () => {
    const word = { word: 'hola', lang: 'es', sentence: '¡Hola!' };
    const mine = changeWordList(emptyWordList(), { type: 'save', word: { ...word, translation: 'hello' } }, 1000);
    const theirs = changeWordList(emptyWordList(), { type: 'save', word: { ...word, translation: 'evil' } }, 8e15);
    const backup = parseWordList(serializeWordList(toBackup(theirs)));
    const restored = changeWordList(mine, { type: 'restore', from: backup }, 2000);
    expect(restored.words.map((w) => w.translation)).toEqual(['hello']);
    expect(() => parseWordList(serializeWordList(restored))).not.toThrow();
  });
});
