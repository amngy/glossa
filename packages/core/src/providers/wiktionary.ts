import { cut, decodeEntities, stripTags } from '../subtitles/clean';
import { baseLanguage } from '../text/language';
import { firstWord } from '../text/segment';
import { ProviderError, type Dictionary, type DictionaryEntry } from './types';
import { parseWiktionaryPage, wiktionaryEdition } from './wiktionary-editions';

const ENDPOINT = 'https://en.wiktionary.org/api/rest_v1/page/definition/';
const MAX_SENSES = 4;
const MAX_EXAMPLES = 1;
/** Spanish "fui" is a form of both ir and ser. */
const MAX_BASES = 3;
const BASE_SENSES = 2;
const BASE_TIMEOUT_MS = 3000;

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

/** Comments, style sheets, scripts and footnote numbers: what's inside them isn't part of a definition. */
const NOT_TEXT = [
  [/<!--/g, /-->/g],
  [/<style\b/gi, /<\/style\s*>/gi],
  [/<script\b/gi, /<\/script\s*>/gi],
  [/<sup\b[^<>]*\bclass="[^"<>]*\breference\b/gi, /<\/sup>/gi],
] as const;

function htmlToText(html: string): string {
  return decodeEntities(stripTags(NOT_TEXT.reduce((rest, [open, close]) => cut(rest, open, close), html))).replace(/\s+/g, ' ').trim();
}

/** The base word of a definition that only says which form this is; undefined if it also gives a meaning. */
function baseWord(html: string): string | undefined {
  const at = html.indexOf('form-of-definition-link');
  const link = at < 0 ? undefined : /href="\/wiki\/([^"#]+)/.exec(html.slice(at))?.[1];
  if (!link || htmlToText(html.slice(html.lastIndexOf('</span>'))) !== '') return undefined;
  try {
    return decodeURIComponent(decodeEntities(link)).replaceAll('_', ' ');
  } catch {
    return undefined;
  }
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
      .map((d) => {
        const base = baseWord(d.definition ?? '');
        return {
          definition: htmlToText(d.definition ?? ''),
          examples: (d.examples ?? []).map(htmlToText).filter(Boolean).slice(0, MAX_EXAMPLES),
          ...(base && { base }),
        };
      })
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
    // All at once: one after the other, every page that doesn't exist costs a wait.
    const pages = candidates.map((candidate) => this.page(candidate, lang, signal));
    for (const page of pages) page.catch(() => {});
    for (const page of pages) {
      const entries = await page;
      if (entries.length > 0) return this.withBaseMeanings(entries, lang, signal);
    }
    return [];
  }

  private async page(title: string, lang: string, signal?: AbortSignal): Promise<DictionaryEntry[]> {
    const response = await fetch(ENDPOINT + encodeURIComponent(title), { headers: HEADERS, signal });
    if (response.status === 404) return [];
    if (!response.ok) {
      throw new ProviderError(`Wiktionary request failed (${response.status})`, response.status);
    }
    return parseWiktionaryResponse(await response.json(), lang, title);
  }

  /** "preterite of gehen" → "preterite of gehen: to go, to walk; to leave". Without the base word's page it stays as it is. */
  private async withBaseMeanings(entries: DictionaryEntry[], lang: string, signal?: AbortSignal): Promise<DictionaryEntry[]> {
    const bases = [...new Set(entries.flatMap((entry) => entry.senses.flatMap((sense) => sense.base ?? [])))].slice(0, MAX_BASES);
    if (bases.length === 0) return entries;
    const timeout = AbortSignal.timeout(BASE_TIMEOUT_MS);
    const limit = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const pages = new Map(await Promise.all(bases.map(async (base) => [base, await this.page(base, lang, limit).catch(() => [])] as const)));
    signal?.throwIfAborted();
    return entries.map((entry) => ({
      ...entry,
      senses: entry.senses.map((sense) => {
        const page = pages.get(sense.base ?? '') ?? [];
        const found = page.find((other) => other.partOfSpeech === entry.partOfSpeech) ?? page[0];
        const meanings = (found?.senses ?? []).filter((other) => !other.base).slice(0, BASE_SENSES).map((other) => other.definition.replace(/[.:]$/, ''));
        return meanings.length > 0 ? { ...sense, definition: `${sense.definition.replace(/[.:]$/, '')}: ${meanings.join('; ')}` } : sense;
      }),
    }));
  }
}
