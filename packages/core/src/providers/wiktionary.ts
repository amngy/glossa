import { decodeEntities, stripTags } from '../subtitles/clean';
import { baseLanguage } from '../text/language';
import { firstWord } from '../text/segment';
import { ProviderError, type Dictionary, type DictionaryEntry } from './types';
import { parseWiktionaryPage, wiktionaryEdition } from './wiktionary-editions';

const ENDPOINT = 'https://en.wiktionary.org/api/rest_v1/page/definition/';
const MAX_SENSES = 4;
const MAX_EXAMPLES = 1;

/** Wiktionary files some languages under another code (Croatian, Serbian and Bosnian are all "sh"). */
const WIKTIONARY_CODES: Record<string, string> = { hr: 'sh', sr: 'sh', bs: 'sh' };

interface RawDefinition {
  definition?: string;
  examples?: string[];
}

interface RawSection {
  partOfSpeech?: string;
  language?: string;
  definitions?: RawDefinition[];
}

function htmlToText(html: string): string {
  return decodeEntities(stripTags(html)).replace(/\s+/g, ' ').trim();
}

/** Extracts the entries for `lang` from an English Wiktionary REST "definition" response for `page`. */
export function parseWiktionaryResponse(data: unknown, lang: string, page = ''): DictionaryEntry[] {
  const base = baseLanguage(lang);
  const sections = (data as Record<string, unknown> | null)?.[WIKTIONARY_CODES[base] ?? base];
  if (!Array.isArray(sections)) return [];
  const source = {
    name: 'Wiktionary · CC BY-SA',
    url: page ? `https://en.wiktionary.org/wiki/${encodeURIComponent(page)}` : undefined,
  };

  const entries: DictionaryEntry[] = [];
  for (const section of sections as RawSection[]) {
    const senses = (section.definitions ?? [])
      .map((d) => ({
        definition: htmlToText(d.definition ?? ''),
        examples: (d.examples ?? []).map(htmlToText).filter(Boolean).slice(0, MAX_EXAMPLES),
      }))
      // "{{rfdef}}" is Wiktionary's request-for-definition placeholder, not a meaning.
      .filter((s) => s.definition && !s.definition.includes('{{rfdef}}'))
      .slice(0, MAX_SENSES);
    if (senses.length === 0) continue;
    entries.push({
      language: section.language ?? lang,
      partOfSpeech: section.partOfSpeech ?? '',
      senses,
      definitionLanguage: 'en',
      source,
    });
  }
  return entries;
}

const HEADERS = { 'Api-User-Agent': 'Glossa/0.1 (open-source language-learning subtitles)' };
/** The English entry is better than a long wait for one in the learner's language. */
const OWN_LANGUAGE_TIMEOUT_MS = 5000;

/**
 * Free, key-less dictionary backed by Wiktionary. Definitions are in the learner's language when the
 * Wiktionary written in it has the word and Glossa can read its pages, and in English otherwise: machine
 * translation made nonsense of short entries ("Noun" became the Hungarian for "no").
 */
export class WiktionaryDictionary implements Dictionary {
  readonly name = 'Wiktionary';

  async lookup(word: string, lang: string, definitionLanguage = 'en', signal?: AbortSignal): Promise<DictionaryEntry[]> {
    // A Japanese click is a whole phrase (映画を); Wiktionary only has its first word (映画).
    const candidates = [...new Set([word, word.toLocaleLowerCase(), firstWord(word, lang)])];

    const edition = wiktionaryEdition(definitionLanguage);
    if (edition) {
      try {
        const timeout = AbortSignal.timeout(OWN_LANGUAGE_TIMEOUT_MS);
        const own = await this.lookupIn(edition, candidates, lang, signal ? AbortSignal.any([signal, timeout]) : timeout);
        // Norwegian Bokmål's edition is "no".
        if (own.length > 0) return own.map((entry) => ({ ...entry, definitionLanguage }));
      } catch {
        signal?.throwIfAborted();
        // Not reachable or too slow: the English one may still answer.
      }
    }
    return this.lookupInEnglish(candidates, lang, signal);
  }

  /** The page itself, from the edition for `edition`'s readers. `origin=*` lets any page ask, without a permission. */
  private async lookupIn(edition: string, candidates: string[], lang: string, signal: AbortSignal): Promise<DictionaryEntry[]> {
    for (const candidate of candidates) {
      const query = new URLSearchParams({
        action: 'parse', page: candidate, prop: 'text', redirects: '1', disableeditsection: '1', disabletoc: '1',
        format: 'json', formatversion: '2', origin: '*',
      });
      const response = await fetch(`https://${edition}.wiktionary.org/w/api.php?${query}`, { headers: HEADERS, signal });
      if (!response.ok) throw new ProviderError(`Wiktionary request failed (${response.status})`, response.status);
      const { parse } = (await response.json()) as { parse?: { title: string; text: string } };
      if (!parse) continue; // no such page
      const entries = parseWiktionaryPage(parse.text, { edition, lang, word: candidate, title: parse.title });
      if (entries.length > 0) {
        return entries.map((entry) => ({ ...entry, senses: entry.senses.slice(0, MAX_SENSES) }));
      }
    }
    return [];
  }

  private async lookupInEnglish(candidates: string[], lang: string, signal?: AbortSignal): Promise<DictionaryEntry[]> {
    for (const candidate of candidates) {
      const response = await fetch(ENDPOINT + encodeURIComponent(candidate), { headers: HEADERS, signal });
      if (response.status === 404) continue;
      if (!response.ok) {
        throw new ProviderError(`Wiktionary request failed (${response.status})`, response.status);
      }
      const entries = parseWiktionaryResponse(await response.json(), lang, candidate);
      if (entries.length > 0) return entries;
    }
    return [];
  }
}
