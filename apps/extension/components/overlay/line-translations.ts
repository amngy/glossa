import {
  baseLanguage,
  BrowserTranslator,
  errorMessage,
  findBestOverlap,
  findCueIndexAtOrBefore,
  isBrowserTranslatorSupported,
  isPartOfSentence,
  joinRows,
  LineQueue,
  overlappingText,
  subtitleContext,
  type Cue,
  type SubtitleTrack,
  type TranslationRequest,
} from '@glossa/core';
import { downloadsInSettings } from '@/lib/local-translator';
import { sendMessage } from '@/lib/messages';
import type { Store } from '@/lib/store';
import { TRANSCRIPT_KEY, type LineTranslation, type OverlayState } from './state';

/** Transcribed lines up to this far ahead of the playhead are translated as soon as they arrive. */
const TRANSLATE_AHEAD_SECONDS = 60;
/** Lines of a subtitle track that start this soon are translated while the video plays, so they're there on time. */
const NEXT_LINES_SECONDS = 20;
/** An AI model gets the lines up to this far ahead in one go, once the first of them starts within NEXT_LINES_SECONDS. */
const TOGETHER_SECONDS = 60;
const LINES_TOGETHER = 8;
/** After a failure, how long lines ahead wait before they're tried again. */
const AHEAD_RETRY_MS = 10_000;

/** What translating uses of SubtitleController. */
interface TranslationsHost {
  /** Where the video is, in the lines' time. */
  now(): number;
  /** A translated track is loading, so lines aren't translated one by one meanwhile. */
  trackPending(): boolean;
  /** Says something in the toolbar for a few seconds. */
  tell(message: string): void;
}

/** The translations of a track's lines: asks for the ones needed now and soon, and knows the site's own. */
export class LineTranslations {
  private readonly browserTranslator = new BrowserTranslator();
  /** Shown while a line's own translation loads, by cue index. */
  readonly drafts = new Map<number, { draft: string; covers?: string }>();
  /** Lines waiting for the AI model. */
  private readonly lineQueue = new LineQueue(
    { together: LINES_TOGETHER, parallel: 2 },
    () => this.currentLine(),
    (lines) => this.translateTogether(lines),
    (line) => !isPartOfSentence(this.store.get().track?.cues ?? [], line),
  );
  /** Where the video was when the lines ahead were last looked at. */
  private lookedAheadAt = -Infinity;
  private aheadRetryAt = 0;
  /** Goes up when the translations so far no longer count: another track, language or translator. */
  private generation = 0;
  /**
   * Goes up with another track, so late answers for the old one are dropped. Not when lines are added to it, since
   * those translated so far stay where they are.
   */
  trackGeneration = 0;

  constructor(
    private readonly store: Store<OverlayState>,
    private readonly host: TranslationsHost,
  ) {}

  /** For another track. */
  newTrack(): void {
    this.trackGeneration++;
    this.drafts.clear();
    this.forgetRequests();
  }

  /** Whether the built-in translator can translate from `lang`, or must download something first. */
  availability(lang: string): ReturnType<BrowserTranslator['availability']> {
    return this.browserTranslator.availability(lang, this.store.get().settings.nativeLanguage);
  }

  /** Whether there's a translator to ask at all: some browsers have none built in. */
  hasTranslator(): boolean {
    return this.store.get().settings.translator !== 'browser' || isBrowserTranslatorSupported();
  }

  /** The built-in translator lacks `lang`: the browser downloads it at a click, or the viewer in Glossa's settings. */
  needsPack(lang: string): LineTranslation {
    return downloadsInSettings() ? { state: 'needs-download', lang } : { state: 'needs-click' };
  }

  /** Back from another tab, maybe from Glossa's settings: lines that waited for a download may have a translator now. */
  retryDownloaded(): void {
    const { lineTranslations, displayIndex } = this.store.get();
    const kept = new Map([...lineTranslations].filter(([, line]) => line.state !== 'needs-download'));
    if (kept.size === lineTranslations.size) return;
    this.store.set({ lineTranslations: kept });
    if (displayIndex >= 0) this.ensure(displayIndex);
  }

  /**
   * `extra` carries the line a word is in and the lines around it; AI models and DeepL use them
   * to pick the meaning that fits.
   */
  translate(text: string, from: string, extra?: Pick<TranslationRequest, 'sentence' | 'context'>): Promise<string> {
    const { settings } = this.store.get();
    const request: TranslationRequest = {
      ...extra,
      text: joinRows(text),
      from,
      to: settings.nativeLanguage,
      ...(extra?.sentence ? { sentence: joinRows(extra.sentence) } : {}),
    };
    // Called synchronously from click handlers so the built-in translator
    // still sees the user gesture it needs to download a language pack.
    if (settings.translator === 'browser') return this.browserTranslator.translate(request);
    if (settings.translator === 'ai' && settings.ai.provider === 'app') return this.withStandIn(request);
    return sendMessage('translate', request);
  }

  /** What the viewer was told about Gemma on this page. */
  private readonly told = new Set<string>();

  /** With Gemma from Glossa's Windows app. While it can't, the built-in translator translates, if it has the languages. */
  private async withStandIn(request: TranslationRequest): Promise<string> {
    const standIn = (await this.browserTranslator.availability(request.from, request.to)) === 'available';
    try {
      return await sendMessage('translate', { ...request, standIn });
    } catch (error) {
      if (!standIn) throw error;
      const message = errorMessage(error);
      if (!request.sentence && !this.told.has(message)) this.host.tell(message);
      this.told.add(message);
      return this.browserTranslator.translate(request);
    }
  }

  set(index: number, value: LineTranslation): void {
    this.store.set((state) => {
      const next = new Map(state.lineTranslations);
      next.set(index, value);
      return { lineTranslations: next };
    });
  }

  /**
   * Whether lines go to the viewer's own translator even when the site has a translated track.
   * YouTube's machine translation is free and instant but often misses the point (Japanese especially),
   * so someone who chose an AI model or DeepL gets that instead, with the track shown while it loads.
   */
  prefersOwn(): boolean {
    // Under transcribed lines, the video's own subtitles are what a person wrote for this sound.
    if (this.subtitlesUnderTranscript()) return false;
    const { translator } = this.store.get().settings;
    return translator === 'ai' || translator === 'deepl';
  }

  subtitlesUnderTranscript(): SubtitleTrack | undefined {
    const { trackKey, translationTrack } = this.store.get();
    return trackKey === TRANSCRIPT_KEY ? translationTrack : undefined;
  }

  /** Translation of a line from the translated track, if there is one. */
  fromTrack(index: number): string | undefined {
    const { track, translationTrack } = this.store.get();
    const cue = track?.cues[index];
    if (!cue || !translationTrack) return undefined;
    if (this.subtitlesUnderTranscript()) return overlappingText(translationTrack.cues, cue.start, cue.end);
    return findBestOverlap(translationTrack.cues, cue.start, cue.end)?.text;
  }

  /** A line's translation, as far as there is one; asks for nothing. */
  of(index: number): string | undefined {
    const line = this.store.get().lineTranslations.get(index);
    const own = line?.state === 'done' ? line.value : undefined;
    return this.prefersOwn() ? (own ?? this.fromTrack(index)) : (this.fromTrack(index) ?? own);
  }

  /** Translates a line ourselves when the translated track doesn't cover it. */
  ensure(index: number): void {
    const { track, settings, lineTranslations } = this.store.get();
    const cue = track?.cues[index];
    if (!track || !cue || !settings.enabled || settings.translationDisplay === 'hide') return;
    if (baseLanguage(track.lang) === baseLanguage(settings.nativeLanguage)) return;
    if (!this.prefersOwn() && (this.host.trackPending() || this.fromTrack(index))) return;
    if (lineTranslations.has(index)) return;

    if (settings.translator === 'browser') {
      if (!isBrowserTranslatorSupported()) return;
      const generation = this.trackGeneration;
      this.set(index, { state: 'loading', ...this.drafts.get(index) });
      void this.availability(track.lang).then((availability) => {
        if (this.trackGeneration !== generation) return;
        if (availability === 'available') this.translateLine(index, track.lang, cue);
        else if (availability === 'unavailable') {
          this.set(index, {
            state: 'error',
            message: 'The built-in translator doesn’t support this language pair.',
          });
        } else this.set(index, this.needsPack(track.lang));
      });
      return;
    }
    this.translateLine(index, track.lang, cue);
  }

  /** At a click: also downloads the language pack, if it takes one. */
  translateNow(index: number): void {
    const { track } = this.store.get();
    const cue = track?.cues[index];
    if (track && cue) this.translateLine(index, track.lang, cue);
  }

  private translateLine(index: number, lang: string, cue: Cue): void {
    const draft = this.drafts.get(index);
    this.drafts.delete(index);
    this.set(index, { state: 'loading', ...draft });
    if (this.store.get().settings.translator === 'ai') return this.lineQueue.add(index);
    const current = this.stillWanted(index, cue);
    this.translate(cue.text, lang, { context: subtitleContext(this.store.get().track?.cues ?? [], index) }).then(
      (value) => {
        if (!current()) return;
        this.set(index, { state: 'done', value });
        this.afterDownload();
      },
      (error: unknown) => {
        if (current()) this.set(index, { state: 'error', message: errorMessage(error) });
      },
    );
  }

  /** Whether a reply for this line can still be shown. A line can grow into a longer sentence; a reply for its old text is dropped. */
  private stillWanted(index: number, cue: Cue): () => boolean {
    const generation = this.generation;
    return () => this.generation === generation && this.store.get().track?.cues[index]?.text === cue.text;
  }

  /** Once a language pack is there, the other lines that waited for a click no longer need one. */
  private afterDownload(): void {
    const { lineTranslations, displayIndex } = this.store.get();
    const waiting = [...lineTranslations].filter(([, line]) => line.state === 'needs-click').map(([index]) => index);
    if (waiting.length === 0) return;
    this.clear(waiting);
    this.ensure(displayIndex);
    this.ensure(displayIndex + 1);
  }

  /** Translates lines that follow each other with the AI model, in one request if there are several. */
  private async translateTogether(indexes: number[]): Promise<void> {
    const { track, settings } = this.store.get();
    const cues = track?.cues ?? [];
    const lines = indexes.flatMap((index) => (cues[index] ? [{ index, cue: cues[index], current: this.stillWanted(index, cues[index]) }] : []));
    if (!track || lines.length === 0) return;
    const show = (i: number, translation: LineTranslation) => {
      if (lines[i]!.current()) this.set(lines[i]!.index, translation);
    };
    const alone = (i: number) => {
      const { index, cue } = lines[i]!;
      return this.translate(cue.text, track.lang, { context: subtitleContext(cues, index) }).then((value) => show(i, { state: 'done', value }));
    };
    try {
      if (lines.length > 1) {
        const context = {
          before: subtitleContext(cues, lines[0]!.index, { after: 0 }).before,
          after: subtitleContext(cues, lines.at(-1)!.index, { before: 0 }).after,
        };
        const request = { lines: lines.map(({ cue }) => joinRows(cue.text)), from: track.lang, to: settings.nativeLanguage, context };
        const values = await sendMessage('translateLines', request).catch((error: unknown) => {
          // One by one, the built-in translator can step in.
          if (settings.ai.provider === 'app') return null;
          throw error;
        });
        if (values) return values.forEach((value, i) => show(i, { state: 'done', value }));
      }
      for (let i = 0; i < lines.length; i++) if (lines[i]!.current()) await alone(i);
    } catch (error) {
      const onScreen = this.currentLine();
      lines.forEach(({ index, current }, i) => {
        if (!current() || this.store.get().lineTranslations.get(index)?.state !== 'loading') return;
        if (index <= onScreen) show(i, { state: 'error', message: errorMessage(error) });
        else {
          // Tried again when it shows, or a little later.
          this.clear([index]);
          this.aheadRetryAt = Date.now() + AHEAD_RETRY_MS;
        }
      });
    }
  }

  /**
   * Translates the lines from the playhead to TRANSLATE_AHEAD_SECONDS ahead, nearest first, so a line
   * transcribed ahead (look-ahead) is translated before it shows instead of waiting for the model then.
   */
  translateAhead(): void {
    const cues = this.store.get().track?.cues ?? [];
    const time = this.host.now();
    for (let i = Math.max(0, findCueIndexAtOrBefore(cues, time)); i < cues.length && cues[i]!.start < time + TRANSLATE_AHEAD_SECONDS; i++) {
      this.ensure(i);
    }
  }

  /** Drops requests still waiting or on their way, e.g. for another track or translator. */
  forgetRequests(): void {
    this.generation++;
    this.lineQueue.clear();
    this.lookedAheadAt = -Infinity;
    this.aheadRetryAt = 0;
  }

  /** The line on screen, or the next one between lines. */
  private currentLine(): number {
    const { displayIndex, track } = this.store.get();
    if (displayIndex !== -1 || !track) return displayIndex;
    return findCueIndexAtOrBefore(track.cues, this.host.now()) + 1;
  }

  /** While the video plays, translates the next lines of a subtitle track before they show. */
  translateNext(time: number): void {
    if (Math.abs(time - this.lookedAheadAt) < 1) return;
    this.lookedAheadAt = time;
    const { track, lineTranslations, settings } = this.store.get();
    if (!track || Date.now() < this.aheadRetryAt) return;
    const { cues } = track;
    const first = Math.max(0, findCueIndexAtOrBefore(cues, time));
    if (settings.translator !== 'ai') {
      for (let i = first; i < cues.length && cues[i]!.start < time + NEXT_LINES_SECONDS; i++) this.ensure(i);
      return;
    }
    let next = first;
    while (next < cues.length && cues[next]!.start < time + NEXT_LINES_SECONDS && lineTranslations.has(next)) next++;
    if (next < cues.length && cues[next]!.start < time + NEXT_LINES_SECONDS) {
      for (let i = next; i < Math.min(cues.length, next + LINES_TOGETHER) && cues[i]!.start < time + TOGETHER_SECONDS; i++) this.ensure(i);
    }
    // Lines left behind by a jump would hold up the ones needed now.
    this.clear(this.lineQueue.keepOnly(first, findCueIndexAtOrBefore(cues, time + TOGETHER_SECONDS) + 1));
  }

  private clear(indexes: readonly number[]): void {
    if (indexes.length === 0) return;
    this.store.set((state) => {
      const lineTranslations = new Map(state.lineTranslations);
      for (const index of indexes) lineTranslations.delete(index);
      return { lineTranslations };
    });
  }
}
