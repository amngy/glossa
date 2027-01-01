import { baseLanguage, romajiSpans, rubySpans, type RubySpan } from '@glossa/core';
import { sendMessage } from '@/lib/messages';

const cache = new Map<string, Promise<RubySpan[]>>();

/** Where readings go in a line (pinyin, furigana or romaji); empty if they can't be had. */
export function readingSpans(text: string, lang: string, japanese: 'kana' | 'romaji'): Promise<RubySpan[]> {
  const romaji = baseLanguage(lang) === 'ja' && japanese === 'romaji';
  const key = `${romaji ? 'romaji' : 'ruby'}|${text}`;
  let spans = cache.get(key);
  if (!spans) {
    spans = sendMessage('readings', { text, lang })
      .then((tokens) => (romaji ? romajiSpans(text, tokens) : rubySpans(text, tokens)))
      .catch(() => {
        cache.delete(key);
        return [];
      });
    cache.set(key, spans);
  }
  return spans;
}
