import { describe, expect, it } from 'vitest';
import { findText } from '../src/index';

const found = (text: string, query: string) => findText(text, query).map(({ start, end }) => text.slice(start, end));

describe('findText', () => {
  it('ignores case, accents and width', () => {
    expect(found('Où est le CAFÉ, le café ?', 'cafe')).toEqual(['CAFÉ', 'café']);
    expect(found('Straße', 'STRASSE')).toEqual([]);
    expect(found('ＡＢＣ商事', 'abc')).toEqual(['ＡＢＣ']);
    expect(found('ﾃﾚﾋﾞを見る', 'テレ')).toEqual(['ﾃﾚ']);
  });

  it('keeps sounds apart that differ by a mark', () => {
    expect(found('がっこう', 'か')).toEqual([]);
    expect(found('かっこう', 'が')).toEqual([]);
  });

  it('finds text across a line break', () => {
    expect(found('We have to\ngo now', 'to  go')).toEqual(['to\ngo']);
  });

  it('gives places in the original text after characters that fold to more or fewer', () => {
    expect(found('½ 𝐀 e\u0301t\u00e9', 'ete')).toEqual(['e\u0301t\u00e9']);
  });

  it('finds nothing without something to search for', () => {
    expect(findText('Hello', '')).toEqual([]);
    expect(findText('Hello', '  ')).toEqual([]);
  });
});
