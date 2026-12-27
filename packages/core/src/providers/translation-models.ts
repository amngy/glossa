/**
 * Which of Firefox's translation models translate a pair of languages, for the built-in translator of the Firefox
 * extension. The list is packages/translator/models.json; the desktop app reads it the same way (models.rs).
 */

/** For each part of a model: its path in Mozilla's storage, the bytes to download, and the SHA-256 of the download. */
export type TranslationModelList = Record<string, Record<string, [path: string, bytes: number, sha256: string]>>;

export interface TranslationModelFile {
  /** `model`, `shortlist`, and `vocab` or `srcVocab` and `trgVocab`. */
  part: string;
  /** Its name among Glossa's copies. A new version of a file gets a new name, so older versions of Glossa still find theirs. */
  name: string;
  bytes: number;
  sha256: string;
}

/** Croatian, Serbian and Bosnian share the model that reads them, in both alphabets. */
const READ_TOGETHER = new Set(['hr', 'sr', 'bs']);

const listed = (tag: string): string => tag.replace('-', '_').toLowerCase();

/**
 * The models from one language to another: one, or two by way of English. Null if there are none.
 * Languages are tags like "hu" and "zh-Hant".
 */
export function translationRoute(list: TranslationModelList, from: string, to: string): string[] | null {
  const source = READ_TOGETHER.has(listed(from)) ? 'hbs' : listed(from);
  const target = listed(to);
  if (source === target || (source === 'hbs' && READ_TOGETHER.has(target))) return null;
  const route = source === 'en' || target === 'en' ? [`${source}-${target}`] : [`${source}-en`, `en-${target}`];
  return route.every((name) => name in list) ? route : null;
}

export function translationModelFiles(list: TranslationModelList, model: string): TranslationModelFile[] {
  return Object.entries(list[model] ?? {}).map(([part, [, bytes, sha256]]) => ({ part, name: `${model}-${part}-${sha256.slice(0, 8)}.gz`, bytes, sha256 }));
}
