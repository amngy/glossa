import type { ContentScriptContext } from '#imports';
import {
  baseLanguage,
  errorMessage,
  isBrowserTranslatorSupported,
  languageName,
  noVoice,
  subtitleContext,
  type ExplainRequest,
} from '@glossa/core';
import { downloadPage, downloadsInSettings } from '@/lib/local-translator';
import { sendMessage } from '@/lib/messages';
import { speak as speakAloud } from '@/lib/speech';
import type { Store } from '@/lib/store';
import { saveWord, setKnown, vocabKey } from '@/lib/vocab-store';
import type { LineTranslations } from './line-translations';
import type { SpokenLine } from './spoken-line';
import { LIVE_INDEX, PAGE_INDEX, type CardAnchor, type CardState, type OverlayState } from './state';

/** For words and explanations, which have the line itself, a few lines around it do. */
const CARD_CONTEXT = { before: 3, after: 2, maxChars: 400 };

/** What cards use of SubtitleController. */
interface CardHost {
  ctx: ContentScriptContext;
  store: Store<OverlayState>;
  translations: LineTranslations;
  spokenLine: SpokenLine;
  /** Where the video is, in the lines' time. */
  now(): number;
  /** Link and title saved with a word. */
  source(time: number): { url: string; title: string };
}

/** What a card about a word or a line shows, and what its buttons do. Pausing for it is up to SubtitleController. */
export class Cards {
  private readonly store: Store<OverlayState>;
  private sequence = 0;
  /** The latest press of a Listen button; an earlier one's answer no longer counts. */
  private speakRequest = 0;
  private voiceTimer: number | undefined;

  constructor(private readonly host: CardHost) {
    this.store = host.store;
  }

  private update(id: number, patch: Partial<CardState>): void {
    const card = this.store.get().card;
    if (card?.id === id) this.store.set({ card: { ...card, ...patch } });
  }

  openWord(word: string, cueIndex: number, sentence: string, anchor: CardAnchor, wordStart?: number): void {
    const { track, settings, picturePageLang } = this.store.get();
    if (!track) return;
    const id = ++this.sequence;
    const lang = (cueIndex <= PAGE_INDEX ? picturePageLang : undefined) ?? track.lang;
    const needsTranslation = baseLanguage(lang) !== baseLanguage(settings.nativeLanguage);
    this.store.set({
      askOpen: false,
      card: {
        id,
        kind: 'word',
        word,
        wordStart,
        cueIndex,
        sentence,
        lang,
        anchor,
        translation: needsTranslation ? { state: 'loading' } : { state: 'idle' },
        entries: { state: 'loading' },
        explanation: { state: 'idle' },
      },
    });

    if (needsTranslation) {
      if (settings.translator === 'browser' && !isBrowserTranslatorSupported()) {
        this.update(id, {
          translation: {
            state: 'error',
            message: 'This browser has no built-in translator. Choose another translator in Glossa’s settings.',
          },
        });
      } else {
        this.host.translations.translate(word, lang, { sentence, context: this.contextOf({ cueIndex, sentence }) }).then(
          (value) => this.update(id, { translation: { state: 'done', value } }),
          (error: unknown) => {
            // Without the download, the check below says what to do.
            const current = this.store.get().card?.translation;
            if (!(current?.state === 'error' && current.page)) this.update(id, { translation: { state: 'error', message: errorMessage(error) } });
          },
        );
        if (settings.translator === 'browser') {
          void this.host.translations.availability(lang).then((availability) => {
            const current = this.store.get().card;
            if (current?.id !== id || current.translation.state === 'done') return;
            if (availability === 'downloadable' || availability === 'downloading') {
              this.update(id, {
                translation: downloadsInSettings()
                  ? { state: 'error', message: `${languageName(lang)} isn’t downloaded for the built-in translator yet.`, page: downloadPage(lang) }
                  : { state: 'loading', message: 'Downloading the language pack (only needed once)…' },
              });
            }
          });
        }
      }
    }

    sendMessage('lookup', { word, lang, to: settings.nativeLanguage }).then(
      (value) => this.update(id, { entries: { state: 'done', value } }),
      (error: unknown) => this.update(id, { entries: { state: 'error', message: errorMessage(error) } }),
    );
  }

  /** Defines the card's word with the AI model, when the dictionary had no entry or failed. */
  lookupWithAi(): void {
    const { card } = this.store.get();
    if (!card) return;
    const id = card.id;
    this.update(id, { aiLookup: true, entries: { state: 'loading' } });
    sendMessage('lookupAi', { word: card.word, lang: card.lang }).then(
      (value) => this.update(id, { entries: { state: 'done', value } }),
      (error: unknown) => this.update(id, { entries: { state: 'error', message: errorMessage(error) } }),
    );
  }

  /** Opens a card explaining the whole line with AI, or as much as was understood of the line being recognised. */
  openLine(cueIndex: number, sentence: string, anchor: CardAnchor): void {
    const { track } = this.store.get();
    if (!track) return;
    const id = ++this.sequence;
    const translation = this.host.translations.of(cueIndex);
    this.store.set({
      askOpen: false,
      card: {
        id,
        kind: 'sentence',
        word: '',
        cueIndex,
        sentence,
        lang: track.lang,
        anchor,
        translation: translation ? { state: 'done', value: translation } : { state: 'idle' },
        entries: { state: 'idle' },
        explanation: { state: 'idle' },
      },
    });
    this.explain();
  }

  explain(): void {
    const { card, settings } = this.store.get();
    if (!card) return;
    const shared = {
      sentence: card.sentence,
      lang: card.lang,
      explainIn: settings.nativeLanguage,
      context: this.contextOf(card),
    };
    const request: ExplainRequest =
      card.kind === 'word' ? { kind: 'word', word: card.word, ...shared } : { kind: 'sentence', ...shared };
    const id = card.id;
    this.update(id, { explanation: { state: 'loading' } });
    sendMessage('explain', request).then(
      (value) => this.update(id, { explanation: { state: 'done', value } }),
      (error: unknown) => this.update(id, { explanation: { state: 'error', message: errorMessage(error) } }),
    );
  }

  /** The lines around a card's line. */
  private contextOf({ cueIndex, sentence }: { cueIndex: number; sentence: string }): ReturnType<typeof subtitleContext> | undefined {
    const cues = this.store.get().track?.cues;
    // Text somewhere in a picture has no lines before and after it.
    if (cueIndex <= PAGE_INDEX) return undefined;
    return cueIndex === LIVE_INDEX ? this.host.spokenLine.contextOf(sentence, CARD_CONTEXT) : cues && subtitleContext(cues, cueIndex, CARD_CONTEXT);
  }

  async save(): Promise<void> {
    const { card, track } = this.store.get();
    if (!card || card.kind !== 'word') return;
    const time = track?.cues[card.cueIndex]?.start ?? this.host.now();
    await saveWord({
      word: card.word,
      lang: card.lang,
      translation: card.translation.state === 'done' ? card.translation.value : undefined,
      definition:
        card.entries.state === 'done' ? card.entries.value[0]?.senses[0]?.definition : undefined,
      sentence: card.sentence,
      sentenceTranslation: this.host.translations.of(card.cueIndex),
      source: { ...this.host.source(time), time },
    });
  }

  async toggleKnown(): Promise<void> {
    const { card, knownKeys } = this.store.get();
    if (!card || card.kind !== 'word') return;
    await setKnown(card.word, card.lang, !knownKeys.has(vocabKey(card.word, card.lang)));
  }

  async speak(text: string, lang: string, slow = false): Promise<void> {
    const id = this.store.get().card?.id;
    if (id === undefined) return;
    const request = ++this.speakRequest;
    // Shown until the sound starts: the offline voice takes many seconds to load.
    this.update(id, { speaking: slow ? 'slow' : 'normal', speechError: undefined });
    let speechError: { message: string; page?: string } | undefined;
    try {
      // Firefox can hide the voices from pages (LibreWolf does), but not from Glossa's background page, so that speaks there.
      if (import.meta.env.FIREFOX || !(await speakAloud(text, lang, slow))) {
        // No system voice: the offline voice pack, if the viewer installed it.
        const { spoken, pack, offline } = await sendMessage('speak', { text, lang, slow });
        if (!spoken) speechError = noVoice(lang, pack, navigator.userAgent);
        else if (offline && import.meta.env.FIREFOX) this.keepVoiceLoaded();
      }
    } catch (error) {
      speechError = { message: errorMessage(error) };
    }
    if (request === this.speakRequest) this.update(id, { speaking: undefined, speechError });
  }

  /** Keeps Firefox's background page, which holds the loaded voice, for five minutes after the last Listen. */
  private keepVoiceLoaded(): void {
    clearInterval(this.voiceTimer);
    const until = Date.now() + 5 * 60_000;
    this.voiceTimer = this.host.ctx.setInterval(() => {
      if (Date.now() > until) clearInterval(this.voiceTimer);
      else void sendMessage('keepVoice', {}).catch(() => {});
    }, 20_000);
  }
}
