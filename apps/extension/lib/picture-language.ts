/**
 * The language of text read from the picture, from the letters it has so far. Kana settles on Japanese;
 * Chinese characters alone may still turn out to be.
 */
export function languageOfPicture(known: string, text: string | undefined): string {
  if (!text) return known;
  if (/[\u3040-\u30ff]/.test(text)) return 'ja';
  if (known === 'und' && /[\u4e00-\u9fff]/.test(text)) return 'zh';
  return known;
}
