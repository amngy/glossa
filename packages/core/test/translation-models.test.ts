import { describe, expect, it } from 'vitest';
import { translationModelFiles, translationRoute, type TranslationModelList } from '../src';
import list from '../../translator/models.json';

const models = list.models as unknown as TranslationModelList;

describe('translation models', () => {
  it('goes by way of English unless one side is English', () => {
    expect(translationRoute(models, 'de', 'en')).toEqual(['de-en']);
    expect(translationRoute(models, 'en', 'hu')).toEqual(['en-hu']);
    expect(translationRoute(models, 'ja', 'de')).toEqual(['ja-en', 'en-de']);
  });

  it('knows Traditional Chinese and the languages that share a model', () => {
    expect(translationRoute(models, 'zh-Hant', 'en')).toEqual(['zh_hant-en']);
    expect(translationRoute(models, 'en', 'zh-Hant')).toEqual(['en-zh_hant']);
    expect(translationRoute(models, 'sr', 'en')).toEqual(['hbs-en']);
    expect(translationRoute(models, 'en', 'sr')).toEqual(['en-sr']);
  });

  it('has nothing for the same or an unknown language', () => {
    expect(translationRoute(models, 'de', 'de')).toBeNull();
    expect(translationRoute(models, 'hr', 'sr')).toBeNull();
    expect(translationRoute(models, 'tlh', 'en')).toBeNull();
  });

  it('names files as the copies on GitHub are named', () => {
    const files = translationModelFiles(models, 'ja-en');
    expect(files.map((file) => file.part).sort()).toEqual(['model', 'shortlist', 'vocab']);
    for (const file of files) expect(file.name).toBe(`ja-en-${file.part}-${file.sha256.slice(0, 8)}.gz`);
    expect(translationModelFiles(models, 'en-ja').map((file) => file.part).sort()).toEqual(['model', 'shortlist', 'srcVocab', 'trgVocab']);
  });
});
