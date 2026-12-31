import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildExplainPrompt,
  cleanTranslation,
  deeplTargetLanguage,
  parseDictionaryReply,
  noVoice, packVoiceInput, stretch, pickVoice, SPEECH_RATES,
  LruCache,
  normalizeOpenAIBaseUrl,
  listOpenAIModels,
  OpenAICompatibleChatModel,
  parseWiktionaryResponse,
  WiktionaryDictionary,
} from '../src';

describe('parseWiktionaryResponse', () => {
  const response = {
    en: [{ partOfSpeech: 'Noun', language: 'English', definitions: [{ definition: 'house' }] }],
    es: [
      {
        partOfSpeech: 'Noun',
        language: 'Spanish',
        definitions: [
          {
            definition: '<a rel="mw:WikiLink" href="/wiki/house">house</a>, <a href="/wiki/home">home</a>',
            examples: ['Mi <b>casa</b> es tu <b>casa</b>.'],
          },
          { definition: '<span class="mw-empty-elt"></span>' },
        ],
      },
      {
        partOfSpeech: 'Verb',
        language: 'Spanish',
        definitions: [{ definition: 'inflection of <i>casar</i>' }],
      },
    ],
  };

  const source = { name: 'Wiktionary · CC BY-SA', url: 'https://en.wiktionary.org/wiki/casa' };

  it('returns plain-text entries for the requested language only', () => {
    expect(parseWiktionaryResponse(response, 'es-MX', 'casa')).toEqual([
      {
        language: 'Spanish',
        partOfSpeech: 'Noun',
        senses: [{ definition: 'house, home', examples: ['Mi casa es tu casa.'] }],
        definitionLanguage: 'en',
        source,
      },
      {
        language: 'Spanish',
        partOfSpeech: 'Verb',
        senses: [{ definition: 'inflection of casar', examples: [] }],
        definitionLanguage: 'en',
        source,
      },
    ]);
  });

  it('leaves out style sheets, scripts, comments and footnote numbers with what is in them', () => {
    const style = '<style data-mw-deduplicate="TemplateStyles:r1">.mw-parser-output .defdate{font-size:smaller}</style>';
    const [entry] = parseWiktionaryResponse(
      {
        ja: [
          {
            partOfSpeech: 'Noun',
            language: 'Japanese',
            definitions: [
              {
                definition: `${style}theme<!-- a > b -->, <script>if (a > b) c();</script>subject<sup class="mw-ref reference"><a>[1]</a></sup>`,
                examples: [`${style}an example`],
              },
              { definition: style },
            ],
          },
        ],
      },
      'ja',
    );
    expect(entry!.senses).toEqual([{ definition: 'theme, subject', examples: ['an example'] }]);
  });

  it('drops the request-for-definition placeholder and entries left empty by it', () => {
    const placeholder =
      'This term needs a translation to English. Please help out and add a translation, then remove the text {{rfdef}}.';
    const data = {
      ja: [
        { partOfSpeech: 'Noun', language: 'Japanese', definitions: [{ definition: 'spirit' }, { definition: placeholder }] },
        { partOfSpeech: 'Verb', language: 'Japanese', definitions: [{ definition: placeholder }] },
      ],
    };
    expect(parseWiktionaryResponse(data, 'ja')).toEqual([
      {
        language: 'Japanese',
        partOfSpeech: 'Noun',
        senses: [{ definition: 'spirit', examples: [] }],
        definitionLanguage: 'en',
        source: { name: 'Wiktionary · CC BY-SA' },
      },
    ]);
  });

  it('finds Croatian and Serbian under Wiktionary’s Serbo-Croatian code', () => {
    const sh = { sh: [{ partOfSpeech: 'Noun', language: 'Serbo-Croatian', definitions: [{ definition: 'house' }] }] };
    expect(parseWiktionaryResponse(sh, 'hr', 'kuća')[0]?.senses[0]?.definition).toBe('house');
    expect(parseWiktionaryResponse(sh, 'sr-Latn')).toHaveLength(1);
  });

  it('returns nothing for a language without entries', () => {
    expect(parseWiktionaryResponse(response, 'de')).toEqual([]);
    expect(parseWiktionaryResponse(null, 'es')).toEqual([]);
  });
});

describe('WiktionaryDictionary', () => {
  afterEach(() => vi.unstubAllGlobals());

  it("falls back to a Japanese phrase's first word", async () => {
    const fetch = vi.fn(async (url: string) =>
      url.endsWith(encodeURIComponent('映画'))
        ? new Response(JSON.stringify({ ja: [{ partOfSpeech: 'Noun', definitions: [{ definition: 'movie' }] }] }))
        : new Response('', { status: 404 }),
    );
    vi.stubGlobal('fetch', fetch);
    const entries = await new WiktionaryDictionary().lookup('映画を', 'ja');
    expect(entries[0]?.senses[0]?.definition).toBe('movie');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('falls back when a later word in the phrase has kanji (映画を見た → 映画)', async () => {
    const fetch = vi.fn(async (url: string) =>
      url.endsWith(encodeURIComponent('映画'))
        ? new Response(JSON.stringify({ ja: [{ partOfSpeech: 'Noun', definitions: [{ definition: 'movie' }] }] }))
        : new Response('', { status: 404 }),
    );
    vi.stubGlobal('fetch', fetch);
    const entries = await new WiktionaryDictionary().lookup('映画を見た', 'ja');
    expect(entries[0]?.senses[0]?.definition).toBe('movie');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  /** As Wiktionary writes it, with the grammar links left out. */
  const formOf = (text: string, base: string, after = '') =>
    `<span class="form-of-definition use-with-mention">${text} of <span class="form-of-definition-link"><i class="Latn mention"><a rel="mw:WikiLink" href="/wiki/${base}#X" title="${base}">${base}</a></i></span></span>${after}`;
  const serve = (pages: Record<string, unknown>) =>
    vi.fn(async (url: string) => {
      const page = pages[decodeURIComponent(url.split('/').at(-1)!)];
      return page ? new Response(JSON.stringify(page)) : new Response('', { status: 404 });
    });

  it('adds what the base word means to an inflected form', async () => {
    vi.stubGlobal('fetch', serve({
      fui: { es: [{ partOfSpeech: 'Verb', definitions: [{ definition: formOf('preterite', 'ir') }, { definition: formOf('preterite', 'ser') }] }] },
      ir: { es: [{ partOfSpeech: 'Noun', definitions: [{ definition: 'x' }] }, { partOfSpeech: 'Verb', definitions: [{ definition: 'to go' }, { definition: 'to leave.' }, { definition: 'to be going to' }] }] },
    }));
    const [entry] = await new WiktionaryDictionary().lookup('Fui', 'es');
    expect(entry?.senses.map((sense) => sense.definition)).toEqual(['preterite of ir: to go; to leave', 'preterite of ser']);
  });

  it('asks for no base word when the form comes with its meaning', async () => {
    const fetch = serve({ 食べた: { ja: [{ partOfSpeech: 'Verb', definitions: [{ definition: formOf('past tense form', '食べる', '<link rel="mw:PageProp/Category">; ate') }] }] } });
    vi.stubGlobal('fetch', fetch);
    const [entry] = await new WiktionaryDictionary().lookup('食べた', 'ja');
    expect(entry?.senses[0]?.definition).toBe('past tense form of 食べる; ate');
    expect(fetch.mock.calls.some(([url]) => url.endsWith(encodeURIComponent('食べる')))).toBe(false);
  });

  it("doesn't show a compound's first kanji as the compound", async () => {
    const fetch = vi.fn(async (url: string) =>
      url.endsWith(encodeURIComponent('異'))
        ? new Response(JSON.stringify({ ja: [{ partOfSpeech: 'Noun', definitions: [{ definition: 'difference' }] }] }))
        : new Response('', { status: 404 }),
    );
    vi.stubGlobal('fetch', fetch);
    expect(await new WiktionaryDictionary().lookup('異空間', 'ja')).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('parseDictionaryReply', () => {
  it('groups lines by part of speech and ignores lines without a definition', () => {
    const reply = '<think>hm</think>Sure!\n1. **noun** | form of kutya: dog\n- noun | pet\nverb | to walk a dog';
    const entries = parseDictionaryReply(reply, 'hu', 'en', 'AI · test');
    expect(entries.map((e) => [e.partOfSpeech, e.senses.map((s) => s.definition)])).toEqual([
      ['noun', ['form of kutya: dog', 'pet']],
      ['verb', ['to walk a dog']],
    ]);
    expect(entries[0]?.language).toBe('Hungarian');
    expect(entries[0]?.source.name).toBe('AI · test');
  });

  it('keeps an inflected form that has no part of speech', () => {
    const entries = parseDictionaryReply('Form of szeretni: to love', 'hu', 'en', 'AI');
    expect(entries).toMatchObject([{ partOfSpeech: '', senses: [{ definition: 'Form of szeretni: to love' }] }]);
  });

  it('returns nothing for "unknown"', () => {
    expect(parseDictionaryReply('unknown', 'hu', 'en', 'AI')).toEqual([]);
  });
});

describe('pickVoice', () => {
  const voice = (name: string, lang: string, localService = true, isDefault = false) => ({
    name,
    lang,
    localService,
    default: isDefault,
  });
  const voices = [
    voice('Microsoft David', 'en-US', true, true),
    voice('Microsoft Maria', 'pt-PT'),
    voice('Google português do Brasil', 'pt-BR', false),
    voice('Microsoft Tamas Online (Natural)', 'hu-HU', false),
  ];

  it('never falls back to an unrelated voice', () => {
    expect(pickVoice(voices, 'ja')).toBeUndefined();
    expect(pickVoice([voice('Microsoft David', 'en-US', true, true)], 'hu')).toBeUndefined();
  });

  it('never picks a voice that sends the text to a remote service', () => {
    expect(pickVoice(voices, 'hu')).toBeUndefined();
    expect(pickVoice(voices, 'pt-BR')?.name).toBe('Microsoft Maria');
  });

  it('matches the base language and prefers the exact region', () => {
    const local = [voice('Microsoft Maria', 'pt-PT'), voice('Microsoft Francisca', 'pt-BR')];
    expect(pickVoice(local, 'pt-BR')?.name).toBe('Microsoft Francisca');
    expect(pickVoice(local, 'pt')).toBeDefined();
    expect(pickVoice([voice('Android hu', 'hu_HU')], 'hu-HU')).toBeDefined();
  });
});

describe('deeplTargetLanguage', () => {
  it('maps tags to the variants DeepL requires', () => {
    expect(deeplTargetLanguage('en')).toBe('EN-US');
    expect(deeplTargetLanguage('en-GB')).toBe('EN-GB');
    expect(deeplTargetLanguage('pt')).toBe('PT-BR');
    expect(deeplTargetLanguage('zh-TW')).toBe('ZH-HANT');
    expect(deeplTargetLanguage('hu')).toBe('HU');
  });
});

describe('buildExplainPrompt', () => {
  it('names both languages and includes the context line', () => {
    const prompt = buildExplainPrompt({
      kind: 'word',
      word: 'está',
      sentence: '¿Dónde está la biblioteca?',
      lang: 'es',
      explainIn: 'de',
    });
    expect(prompt).toContain('Video language: Spanish');
    expect(prompt).toContain('In German, explain:');
    expect(prompt).toContain('"¿Dónde está la biblioteca?"');
  });
});

describe('normalizeOpenAIBaseUrl', () => {
  it('adds /v1 to a bare server address', () => {
    expect(normalizeOpenAIBaseUrl('http://localhost:11434/')).toBe('http://localhost:11434/v1');
    expect(normalizeOpenAIBaseUrl(' http://localhost:1234 ')).toBe('http://localhost:1234/v1');
  });

  it('keeps URLs that already have a path', () => {
    expect(normalizeOpenAIBaseUrl('http://localhost:11434/v1/')).toBe('http://localhost:11434/v1');
    expect(normalizeOpenAIBaseUrl('https://openrouter.ai/api/v1')).toBe('https://openrouter.ai/api/v1');
  });
});

describe('cleanTranslation', () => {
  it('removes lead-ins and quotes a model adds', () => {
    expect(cleanTranslation("Here's the translation:\n\nThank you!")).toBe('Thank you!');
    expect(cleanTranslation('Translation: "No way…"')).toBe('No way…');
    expect(cleanTranslation('「了解」')).toBe('了解');
    expect(cleanTranslation('The translation of the Turkish line "Kolay gelsin" into English is: Good luck!')).toBe('Good luck!');
  });

  it('keeps quotes that are part of the line', () => {
    expect(cleanTranslation('"Run," he said. "Now."')).toBe('"Run," he said. "Now."');
    expect(cleanTranslation('Translating is hard.')).toBe('Translating is hard.');
  });
});

describe('OpenAICompatibleChatModel', () => {
  afterEach(() => vi.unstubAllGlobals());

  const reply = (body: object, status = 200) => new Response(JSON.stringify(body), { status });

  it("uses Ollama's own API, with a small context and thinking off", async () => {
    const fetch = vi.fn().mockResolvedValue(reply({ message: { content: 'Hi' } }));
    vi.stubGlobal('fetch', fetch);
    const model = new OpenAICompatibleChatModel({ baseUrl: 'http://localhost:11434/v1', model: 'qwen3:8b' });
    expect(await model.complete('system', 'prompt', { temperature: 0.2 })).toBe('Hi');
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('http://localhost:11434/api/chat');
    expect(JSON.parse(init.body)).toMatchObject({ think: false, options: { num_ctx: 4096, temperature: 0.2 } });
  });

  it('asks hosted reasoning models for a quick reply, and remembers what a model refuses', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reply({ error: { message: "Unsupported parameter: 'reasoning_effort'" } }, 400))
      .mockImplementation(async () => reply({ choices: [{ message: { content: 'Hi' } }] }));
    vi.stubGlobal('fetch', fetch);
    const config = { baseUrl: 'https://api.openai.com/v1', model: 'old-model' };
    expect(await new OpenAICompatibleChatModel(config).complete('', 'prompt')).toBe('Hi');
    expect(await new OpenAICompatibleChatModel(config).complete('', 'prompt')).toBe('Hi');
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body).reasoning_effort)).toEqual(['none', undefined, undefined]);
  });

  it('lists the models of a server', async () => {
    const fetch = vi.fn().mockResolvedValue(reply({ data: [{ id: 'models/gemini-b' }, { id: 'a' }] }));
    vi.stubGlobal('fetch', fetch);
    expect(await listOpenAIModels({ baseUrl: 'http://localhost:11434', apiKey: 'k' })).toEqual(['a', 'gemini-b']);
    expect(fetch).toHaveBeenCalledWith('http://localhost:11434/v1/models', { headers: { Authorization: 'Bearer k' } });
  });

  it('retries without temperature when a server rejects it', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reply({ error: { message: "Unsupported value: 'temperature'" } }, 400))
      .mockResolvedValue(reply({ choices: [{ message: { content: 'Hola' } }] }));
    vi.stubGlobal('fetch', fetch);
    const model = new OpenAICompatibleChatModel({ baseUrl: 'https://api.example.com/v1', model: 'm' });
    expect(await model.complete('system', 'prompt', { temperature: 0.2 })).toBe('Hola');
    expect(fetch.mock.calls[0]![0]).toBe('https://api.example.com/v1/chat/completions');
    expect(JSON.parse(fetch.mock.calls[1]![1].body).temperature).toBeUndefined();
  });
});

describe('LruCache', () => {
  it('evicts the least recently used entry', () => {
    const cache = new LruCache<string, number>(2);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.get('a');
    cache.set('c', 3);
    expect(cache.get('a')).toBe(1);
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('c')).toBe(3);
  });
});

describe('packVoiceInput', () => {
  it('tags the language and refuses ones the model lacks', () => {
    expect(packVoiceInput('猫', 'ja-JP')).toEqual(['<ja>猫</ja>']);
    expect(packVoiceInput('<b>hi', 'en')).toEqual(['<en>b hi</en>']);
    expect(packVoiceInput('猫', 'zh-CN')).toBeUndefined();
  });

  it('splits long text at sentence ends', () => {
    const sentence = `${'あ'.repeat(70)}。`;
    expect(packVoiceInput(sentence + sentence, 'ja')).toEqual([`<ja>${sentence}</ja>`, `<ja>${sentence}</ja>`]);
    expect(packVoiceInput('a'.repeat(301), 'en')?.map((piece) => piece.length)).toEqual([309, 10]);
  });
});

describe('Ollama’s errors', () => {
  afterEach(() => vi.unstubAllGlobals());
  const complete = (status: number, error: string, baseUrl = 'http://localhost:11434/v1') => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error }), { status }));
    return new OpenAICompatibleChatModel({ baseUrl, model: 'gemma4:4b' }).complete('', 'hi');
  };

  it('say what to do', async () => {
    await expect(complete(404, "model 'gemma4:4b' not found")).rejects.toThrow('Ollama has no model called “gemma4:4b”. Choose one it has in Settings');
    await expect(complete(500, 'llama-server process has terminated: exit status 0xc0000409: CUDA error')).rejects.toThrow(
      /Quit Ollama and start it again.*Ollama said: llama-server process/s,
    );
  });

  it('are left alone when they’re something else, or another server’s', async () => {
    await expect(complete(500, 'something odd')).rejects.toThrow('gemma4:4b: something odd');
    await expect(complete(500, 'CUDA error', 'http://localhost:1234/v1')).rejects.toThrow('gemma4:4b: CUDA error');
  });
});

describe('Listen', () => {
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0';

  it('says how to get a voice when there is none', () => {
    const missing = noVoice('ja', false, windows);
    expect(missing.message).toContain('no Japanese voice');
    expect(missing.message).toContain('Settings → Time & language → Speech → Add voices → Japanese');
    expect(missing.page).toBeUndefined();
  });

  it('offers the extra voice where it speaks the language', () => {
    const missing = noVoice('ja', true, windows);
    expect(missing.message).toContain('Install Glossa’s extra voice');
    expect(missing.page).toBe('watching');
  });

  it('reads slowly slower than normally, with either voice', () => {
    expect(SPEECH_RATES.system.slow).toBeLessThan(SPEECH_RATES.system.normal);
    expect(SPEECH_RATES.pack.slowPlayback).toBeLessThan(1);
    // The offline voice's own pace of 1 is too fast to learn from.
    expect(SPEECH_RATES.pack.speed).toBeLessThan(1);
  });
});

describe('stretch', () => {
  const rate = 16_000;
  // Two 200 ms "words" of a 200 Hz tone with a 100 ms pause.
  const tone = (ms: number) => Float32Array.from({ length: (rate * ms) / 1000 }, (_, i) => Math.sin((2 * Math.PI * 200 * i) / rate));
  const sound = Float32Array.from([...tone(200), ...new Float32Array(rate / 10), ...tone(200)]);

  /** Seconds of sound and of silence, and how often a second the wave goes up through zero while there is sound. */
  function measure(samples: Float32Array) {
    let voiced = 0;
    for (let at = 0; at + 160 <= samples.length; at += 160) {
      if (samples.subarray(at, at + 160).some((sample) => Math.abs(sample) > 0.1)) voiced += 0.01;
    }
    const waves = samples.filter((sample, i) => i > 0 && sample > 0.01 && samples[i - 1]! <= 0.01).length;
    return { voiced, silent: samples.length / rate - voiced, pitch: waves / voiced };
  }

  it('makes the words longer, not only the pauses, at the same pitch', () => {
    const before = measure(sound);
    const after = measure(stretch(sound, rate, 0.7));
    expect(after.voiced / before.voiced).toBeGreaterThan(1.35);
    expect(after.voiced / before.voiced).toBeLessThan(1.5);
    expect(after.pitch / before.pitch).toBeGreaterThan(0.95);
    expect(after.pitch / before.pitch).toBeLessThan(1.05);
  });

  it('keeps the loudness', () => {
    const slow = stretch(tone(300), rate, 0.7).subarray(400, -800);
    expect(Math.max(...slow.map(Math.abs))).toBeLessThan(1.05);
    expect(Math.sqrt(slow.reduce((sum, sample) => sum + sample * sample, 0) / slow.length)).toBeGreaterThan(0.65);
  });
});
