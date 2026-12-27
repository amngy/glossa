import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseWiktionaryPage, WiktionaryDictionary } from '../src';

/** Cut down from the real pages, 2026-12-27. */
const PAGES = {
  deCasa:
    '<div class="mw-heading mw-heading2"><h2 id="x">casa (<a href="/wiki/Italienisch">Italienisch</a>)</h2></div><h3>Substantiv, <em>f</em></h3><p>Bedeutungen:</p><dl><dd>[1] Heim</dd></dl>' +
    '<h2>casa (Spanisch)</h2><h3>Substantiv, <em>f</em></h3><table><tbody><tr><td><p>Bedeutungen:</p></td></tr></tbody></table><p>Aussprache:</p><dl><dd>IPA: [ˈkasa]</dd></dl>' +
    '<p style="x">Bedeutungen:</p><dl><dd>[1] das <a href="/wiki/Haus">Haus</a></dd><dd>[2] die Wohnung</dd></dl><p>Beispiele:</p><dl><dd>[1] Mi casa.</dd></dl>',
  deDijeron:
    '<h2>dijeron (Spanisch)</h2><h3>Konjugierte Form</h3><p>Worttrennung:</p><dl><dd>di·je·ron</dd></dl><p>Grammatische Merkmale:</p>' +
    '<ul><li>3. Person Plural Indikativ historisches Perfekt Aktiv des Verbs <b><a href="/wiki/decir">decir</a></b></li></ul>',
  huMachen:
    '<h2>Német</h2><h3>Kiejtés</h3><ul><li>IPA:&#32;/maχɛn/</li></ul><h3>Ige</h3><p><strong>machen</strong> (gyenge)</p><ol><li><a>csinál</a>, <a>tesz</a></li></ol><h4>Etimológia</h4><p>Lásd</p>',
  frMachst:
    '<h2>Allemand</h2><h3>Forme de verbe</h3><p>machst</p><ol><li>Deuxième personne du singulier du présent de <i>machen</i> («&#160;faire&#160;»).<ul><li><q>Was machst du?</q></li></ul></li></ol>' +
    '<h3>Références</h3><ol class="references"><li>Duden</li></ol>',
  csMachen:
    '<h2>němčina</h2><h3>sloveso</h3><ul><li>pravidelné</li></ul><h4>význam</h4><ol><li>dělat, činit</li><li>vyrobit</li></ol><h4>synonyma</h4><ol><li>tun</li></ol>',
  ruMachen: '<h1>Немецкий</h1><h3>Семантические свойства</h3><h4>Значение</h4><ol><li>делать &#9670;&#160;Was machst du da?</li><li>—</li></ol><h4>Синонимы</h4><ol><li>tun</li></ol>',
  esHaus: '<h2>Alemán</h2><h3>Sustantivo neutro</h3><dl><dt>1 Vivienda</dt><dd>Casa.</dd><dt>2</dt><dd>Sala.</dd><dt>4</dt><dd>Sala.</dd></dl><h2>Referencias y notas</h2>',
  plCasa:
    '<h2>casa (język galicyjski)</h2><dl><dt>znaczenia:</dt></dl><dl><dd>(1.1) nie</dd></dl><h2>casa (<span>język hiszpański</span>)</h2><dl><dt>wymowa&#58;</dt></dl><dl><dt>znaczenia&#58;</dt><dd></dd></dl>' +
    '<p>rzeczownik, rodzaj żeński</p><dl><dd>(1.1) dom</dd><dd>(1.2) mieszkanie</dd></dl><p>czasownik</p><dl><dd>(2.1) 3. os. lp od casar(se)</dd></dl><dl><dt>odmiana&#58;</dt><dd>(1) lm casas</dd></dl>',
  zhCasa: '<h2>葡萄牙语</h2><ol><li>別的</li></ol><h2>西班牙語</h2><h3>名詞</h3><ol><li>房子</li></ol>',
};

const read = (html: string, edition: string, lang: string, word: string, title = word) =>
  parseWiktionaryPage(html, { edition, lang, word, title }).map((e) => [e.partOfSpeech, e.senses.map((s) => s.definition)]);

describe('parseWiktionaryPage', () => {
  it('reads each kind of layout, for the requested language only', () => {
    expect(read(PAGES.deCasa, 'de', 'es-MX', 'casa')).toEqual([['Substantiv, f', ['das Haus', 'die Wohnung']]]);
    expect(read(PAGES.deDijeron, 'de', 'es', 'dijeron')).toEqual([
      ['Konjugierte Form', ['3. Person Plural Indikativ historisches Perfekt Aktiv des Verbs decir']],
    ]);
    expect(read(PAGES.huMachen, 'hu', 'de', 'machen')).toEqual([['Ige', ['csinál, tesz']]]);
    expect(read(PAGES.esHaus, 'es', 'de', 'Haus')).toEqual([['Sustantivo neutro', ['(Vivienda) Casa.', 'Sala.']]]);
    expect(read(PAGES.plCasa, 'pl', 'es', 'casa')).toEqual([
      ['rzeczownik, rodzaj żeński', ['dom', 'mieszkanie']],
      ['czasownik', ['3. os. lp od casar(se)']],
    ]);
    expect(read(PAGES.zhCasa, 'zh', 'es', 'casa')).toEqual([['名詞', ['房子']]]);
  });

  it('leaves out examples, synonyms and footnotes', () => {
    expect(read(PAGES.frMachst, 'fr', 'de', 'machst')).toEqual([
      ['Forme de verbe', ['Deuxième personne du singulier du présent de machen (« faire »).']],
    ]);
    expect(read(PAGES.csMachen, 'cs', 'de', 'machen')).toEqual([['sloveso', ['dělat, činit', 'vyrobit']]]);
    expect(read(PAGES.ruMachen, 'ru', 'de', 'machen')).toEqual([['', ['делать']]]);
  });

  it('names the page an inflected form led to, and credits it', () => {
    const [entry] = parseWiktionaryPage(PAGES.huMachen, { edition: 'hu', lang: 'de', word: 'machst', title: 'machen' });
    expect(entry).toMatchObject({
      partOfSpeech: 'machen · Ige',
      definitionLanguage: 'hu',
      source: { name: 'Wiktionary · CC BY-SA', url: 'https://hu.wiktionary.org/wiki/machen' },
    });
  });

  it('returns nothing for another language, or a meaning nobody has written yet', () => {
    expect(read(PAGES.huMachen, 'hu', 'es', 'machen')).toEqual([]);
    expect(read('<h2>Német</h2><h3>Ige</h3><ol><li>[[?]]</li></ol>', 'hu', 'de', 'schönen')).toEqual([]);
  });
});

describe('WiktionaryDictionary in the learner’s language', () => {
  afterEach(() => vi.unstubAllGlobals());
  const english = { de: [{ partOfSpeech: 'Verb', definitions: [{ definition: 'to do' }] }] };
  const stub = (own: () => Response) => {
    const fetch = vi.fn(async (url: string) => (url.startsWith('https://en.') ? Response.json(english) : own()));
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };
  const lookup = async (to: string) => {
    const [entry] = await new WiktionaryDictionary().lookup('machen', 'de', to);
    return [entry?.definitionLanguage, entry?.senses[0]?.definition];
  };

  it('asks only the edition in that language when it has the word', async () => {
    const fetch = stub(() => Response.json({ parse: { title: 'machen', text: PAGES.huMachen } }));
    expect(await lookup('hu')).toEqual(['hu', 'csinál, tesz']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('finds Norwegian Bokmål under “no”', async () => {
    const fetch = stub(() => Response.json({ parse: { title: 'machen', text: '<h2>Tysk</h2><h3>Verb</h3><ol><li>gjøre</li></ol>' } }));
    expect(await lookup('nb')).toEqual(['nb', 'gjøre']);
    expect(fetch.mock.calls[0]?.[0]).toMatch('https://no.wiktionary.org/');
  });

  it('falls back to English when the page is missing or the edition fails', async () => {
    stub(() => Response.json({ error: { code: 'missingtitle' } }));
    expect(await lookup('hu')).toEqual(['en', 'to do']);
    stub(() => new Response('', { status: 429 }));
    expect(await lookup('hu')).toEqual(['en', 'to do']);
  });

  it('asks only the English one for English, and for languages whose edition it can’t read', async () => {
    const fetch = stub(() => Response.json({}));
    expect(await lookup('en-GB')).toEqual(['en', 'to do']);
    expect(await lookup('sw')).toEqual(['en', 'to do']);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
