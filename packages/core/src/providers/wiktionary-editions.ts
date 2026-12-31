import { decodeEntities } from '../subtitles/clean';
import { baseLanguage, languageName } from '../text/language';
import type { DictionaryEntry } from './types';

/**
 * Reads entries from the Wiktionaries written in other languages than English, so that definitions are in
 * the learner's own language. They have no API for definitions, only the page as HTML, and each has its own
 * layout. Most put the meanings of a word in a numbered list; the others have a rule below. The HTML is read
 * without a DOM because the extension's background worker has none.
 *
 * Only editions checked against real pages are listed. Anything that doesn't look as expected gives no
 * entries, and the English Wiktionary is used instead.
 */

type Layout = (blocks: Block[]) => Meanings[];

interface Meanings {
  partOfSpeech: string;
  definitions: string[];
}

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  /** An item of a list that isn't inside another list, without the lists inside it (examples, synonyms). */
  | { type: 'item'; tag: 'ol' | 'ul' | 'dt' | 'dd'; text: string };

const TAG = /<!--[\s\S]*?-->|<(\/?)([a-z][a-z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
/** Left out with everything in them: inflection tables, footnote numbers and lists of sources, pictures. */
const SKIPPED_TAG = /^(style|script|table|figure|audio|video)$/;
const SKIPPED_CLASS = /\bclass="[^"]*\b(reference|references|mw-editsection|noprint)\b/;

function clean(html: string): string {
  return decodeEntities(html).replace(/[\u200b\u2060\ufeffⓘ]/g, '').replace(/\s+/g, ' ').trim();
}

/** The page's headings, paragraphs and lists, in order. */
function readBlocks(html: string): Block[] {
  const blocks: Block[] = [];
  const lists: string[] = [];
  let open: { block: Block; end: string } | null = null;
  let text = '';
  let skipping: { tag: string; depth: number } | null = null;
  let last = 0;

  const close = () => {
    if (open) blocks.push({ ...open.block, text: clean(text) });
    open = null;
    text = '';
  };
  const start = (block: Block, end: string) => {
    close();
    open = { block, end };
  };

  for (const match of html.matchAll(TAG)) {
    const inOuterList = lists.length <= 1;
    if (!skipping && open && inOuterList) text += html.slice(last, match.index);
    last = match.index + match[0].length;
    const tag = match[2]?.toLowerCase();
    if (!tag) continue; // a comment
    const closing = match[1] === '/';
    const attributes = match[3] ?? '';

    if (skipping) {
      if (tag === skipping.tag) skipping.depth += closing ? -1 : 1;
      if (skipping.depth === 0) skipping = null;
      continue;
    }
    if (!closing && !attributes.endsWith('/') && tag !== 'link' && tag !== 'img' && tag !== 'br') {
      if (SKIPPED_TAG.test(tag) || SKIPPED_CLASS.test(attributes)) {
        skipping = { tag, depth: 1 };
        continue;
      }
    }

    if (tag === 'ol' || tag === 'ul' || tag === 'dl') {
      if (closing) {
        lists.pop();
        if (lists.length === 0) close();
      } else {
        if (lists.length === 0) close();
        lists.push(tag);
      }
    } else if (tag === 'li' || tag === 'dt' || tag === 'dd') {
      if (lists.length !== 1) continue;
      if (closing) close();
      else start({ type: 'item', tag: tag === 'li' ? (lists[0] as 'ol' | 'ul') : tag, text: '' }, tag);
    } else if (/^h[1-6]$/.test(tag) && lists.length === 0) {
      if (closing) close();
      else start({ type: 'heading', level: Number(tag[1]), text: '' }, tag);
    } else if (tag === 'p' && lists.length === 0) {
      if (closing) close();
      else start({ type: 'paragraph', text: '' }, tag);
    } else if (tag === 'br') text += ' ';
  }
  close();
  return blocks;
}

/** Far more than any word has, so that a page made to be slow to read isn't. */
const MOST_MEANINGS = 500;

/** Collects definitions under one part of speech after another. */
class Collector {
  readonly all: Meanings[] = [];
  private under: unknown;

  /** `under` tells apart two parts of the page with the same part of speech. */
  add(partOfSpeech: string, definition: string, under: unknown = partOfSpeech): void {
    // Left empty by a page nobody has finished: "?", "—" or a request to fill it in.
    if (!/\p{L}/u.test(definition) || /^(Définition manquante|definizione mancante)/i.test(definition)) return;
    if (this.all.length === 0 || this.under !== under) this.all.push({ partOfSpeech, definitions: [] });
    this.under = under;
    const { definitions } = this.all.at(-1)!;
    if (definitions.length < MOST_MEANINGS && !definitions.includes(definition)) definitions.push(definition);
  }
}

/** A heading with the part of speech, then a numbered list of meanings. */
const numberedList: Layout = (blocks) => {
  const found = new Collector();
  let heading: Block & { type: 'heading' } = { type: 'heading', level: 0, text: '' };
  let level: number | undefined;
  for (const block of blocks) {
    if (block.type === 'heading') heading = block;
    // Lists under smaller headings than the first one's are synonyms, sayings and the like.
    else if (block.type === 'item' && block.tag === 'ol' && heading.level <= (level ?? heading.level)) {
      level ??= heading.level;
      found.add(heading.text, block.text, heading);
    }
  }
  return found.all;
};

/** The meanings have a heading of their own, below the one with the part of speech. */
const underHeading =
  (meaning: string, partOfSpeechAbove: boolean): Layout =>
  (blocks) => {
    const found = new Collector();
    let above = '';
    let under: Block | null = null;
    for (const block of blocks) {
      if (block.type === 'heading') {
        const isMeaning = block.text.toLowerCase() === meaning;
        under = isMeaning ? block : null;
        if (!isMeaning && block.level <= 3) above = block.text;
      } else if (under && block.type === 'item' && block.tag === 'ol') {
        // Russian and Ukrainian examples follow the meaning after a diamond.
        found.add(partOfSpeechAbove ? above : '', block.text.split('◆')[0]!.trim(), under);
      }
    }
    return found.all;
  };

/** "Bedeutungen:", then "[1] das Haus"; inflected forms have "Grammatische Merkmale:" and a list instead. */
const german: Layout = (blocks) => {
  const found = new Collector();
  let partOfSpeech: Block = { type: 'heading', level: 0, text: '' };
  let label = '';
  for (const block of blocks) {
    if (block.type === 'heading') {
      partOfSpeech = block;
      label = '';
    } else if (block.type === 'paragraph') label = block.text;
    else if (label === 'Bedeutungen:' && block.tag === 'dd' && block.text.startsWith('[')) {
      found.add(partOfSpeech.text, block.text.replace(/^\[[^\]]*\]\s*/, ''), partOfSpeech);
    } else if (label === 'Grammatische Merkmale:' && block.tag === 'ul') found.add(partOfSpeech.text, block.text, partOfSpeech);
  }
  return found.all;
};

/** "1 Vivienda" (a number and perhaps a topic), then the meaning. */
const spanish: Layout = (blocks) => {
  const found = new Collector();
  let heading: Block = { type: 'heading', level: 0, text: '' };
  /** The topic of the numbered meaning that comes next. */
  let topic: string | null = null;
  for (const block of blocks) {
    if (block.type === 'heading') heading = block;
    if (block.type === 'item' && block.tag === 'dd' && topic !== null) {
      found.add(heading.text, topic ? `(${topic}) ${block.text}` : block.text, heading);
    }
    topic = block.type === 'item' && block.tag === 'dt' && /^\d/.test(block.text) ? block.text.replace(/^\d+\s*|\.$/g, '') : null;
  }
  return found.all;
};

/** "znaczenia:", then for each part of speech a line naming it and "(1.1) dom". */
const polish: Layout = (blocks) => {
  const found = new Collector();
  let partOfSpeech: Block = { type: 'paragraph', text: '' };
  let inMeanings = false;
  for (const block of blocks) {
    if (block.type === 'item' && block.tag === 'dt') inMeanings = block.text === 'znaczenia:';
    else if (!inMeanings) continue;
    else if (block.type === 'paragraph') partOfSpeech = block;
    else if (block.type === 'item' && /^\(\d/.test(block.text)) {
      found.add(partOfSpeech.text, block.text.replace(/^\([^)]*\)\s*/, ''), partOfSpeech);
    }
  }
  return found.all;
};

const EDITIONS: Record<string, Layout> = {
  bg: numberedList,
  ca: numberedList,
  cs: underHeading('význam', true),
  da: numberedList,
  de: german,
  es: spanish,
  fa: numberedList,
  fi: numberedList,
  fr: numberedList,
  hu: numberedList,
  it: numberedList,
  ja: numberedList,
  ko: numberedList,
  nl: numberedList,
  no: numberedList,
  pl: polish,
  pt: numberedList,
  ro: numberedList,
  ru: underHeading('значение', false),
  sv: numberedList,
  tr: numberedList,
  uk: underHeading('значення', false),
  vi: numberedList,
  zh: numberedList,
};

/** The Wiktionary written in this language, if Glossa can read it: "hu" for Hungarian. */
export function wiktionaryEdition(lang: string): string | null {
  const base = baseLanguage(lang) === 'nb' ? 'no' : baseLanguage(lang);
  return base in EDITIONS ? base : null;
}

/** What the edition may call the word's language. Its Chinese pages use either script. */
function namesOf(lang: string, edition: string): string[] {
  const base = baseLanguage(lang);
  const codes = base === 'nb' || base === 'no' ? ['nb', 'no'] : [base];
  const locales = edition === 'zh' ? ['zh-Hans', 'zh-Hant'] : [edition];
  const names = locales.flatMap((locale) => codes.map((code) => languageName(code, locale).toLocaleLowerCase(edition)));
  // Browsers say 西班牙文, the pages 西班牙語.
  return edition === 'zh' ? names.flatMap((name) => [name, name.replace(/文$/, '語')]) : names;
}

/** The entries for `lang` on a page of a Wiktionary edition, given as HTML. */
export function parseWiktionaryPage(
  html: string,
  { edition, lang, word, title }: { edition: string; lang: string; /** As looked up. */ word: string; /** The page it led to. */ title: string },
): DictionaryEntry[] {
  const layout = EDITIONS[edition];
  if (!layout) return [];
  const names = namesOf(lang, edition);
  const isLanguage = (block: Block) => {
    if (block.type !== 'heading' || block.level > 2) return false;
    const text = block.text.toLocaleLowerCase(edition);
    // "Spanyol", "casa (Spanisch)", "casa (język hiszpański)"
    return names.some((name) => text === name || text.endsWith(`(${name})`) || text.endsWith(`(język ${name})`));
  };

  const blocks = readBlocks(html);
  const meanings: Meanings[] = [];
  // German has one part per homonym, each with the language in its heading.
  for (let i = 0; i < blocks.length; i++) {
    const heading = blocks[i]!;
    if (heading.type !== 'heading' || !isLanguage(heading)) continue;
    let next = i + 1;
    for (let block; (block = blocks[next]) && !(block.type === 'heading' && block.level <= heading.level); ) next++;
    meanings.push(...layout(blocks.slice(i + 1, next)));
  }

  // "went" leads to the page of "go": say so.
  const other = title.toLowerCase() !== word.toLowerCase() ? title : '';
  return meanings.map(({ partOfSpeech, definitions }) => ({
    language: languageName(lang),
    partOfSpeech: [other, partOfSpeech].filter(Boolean).join(' · '),
    senses: definitions.map((definition) => ({ definition, examples: [] })),
    definitionLanguage: edition,
    source: { name: 'Wiktionary · CC BY-SA', url: `https://${edition}.wiktionary.org/wiki/${encodeURIComponent(title)}` },
  }));
}
