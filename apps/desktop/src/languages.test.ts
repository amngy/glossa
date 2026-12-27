import { describe, expect, it } from 'vitest';
import { findLanguages, languageOptions, likelyLanguages } from '@/lib/languages';

describe('findLanguages', () => {
  const find = (query: string) => findLanguages(languageOptions(), query).map((option) => option.code);

  it('finds a language by its English or its own name, without accents', () => {
    expect(find('hung')).toEqual(['hu']);
    expect(find('Magy')).toEqual(['hu']);
    expect(find('espanol')).toEqual(['es']);
    expect(find('日本')).toEqual(['ja']);
  });

  it('puts names that start like the search first', () => {
    // German before the many that only contain it, such as Bulgarian.
    expect(find('ger')[0]).toBe('de');
    expect(find('an').length).toBeGreaterThan(3);
    expect(find('xyz')).toEqual([]);
    expect(find(' ')).toHaveLength(languageOptions().length);
  });
});

describe('likelyLanguages', () => {
  it('starts with the picked language, then the last ones and the browser’s, each once', () => {
    expect(likelyLanguages('en', ['de', 'en'], ['hu-HU', 'hu', 'xx', 'en-US'])).toEqual(['en', 'de', 'hu']);
    expect(likelyLanguages('', [], ['de'])).toEqual(['de']);
  });
});
