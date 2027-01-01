import type { ContentScriptContext } from '#imports';
import {
  baseLanguage,
  errorMessage,
  joinText,
  lineLength,
  lineLimits,
  LiveLine,
  overlappingText,
  startsSpeaker,
  subtitleContext,
  translatablePart,
  unfinished,
  type SubtitleTrack,
} from '@glossa/core';
import type { Store } from '@/lib/store';
import type { Glosses } from './glosses';
import type { LineTranslations } from './line-translations';
import { LIVE_INDEX, TRANSCRIPT_KEY, type OverlayState } from './state';

/** A line being spoken gets the video's subtitles of the last this many seconds. */
const LIVE_SUBTITLE_SECONDS = 2;
/**
 * A live line that starts this soon after an unfinished one continues its sentence: the joining pause
 * (joinSentences' 1.5 s) plus the half second before the first partial arrives.
 */
const SENTENCE_GAP = 2;
/** The finished line before the live one stays above it for this many seconds. */
export const PREVIOUS_LINE_SECONDS = 8;
/** At most one live translation per this many ms, so the translation doesn't change with every word. */
const LIVE_TRANSLATE_MS = 700;
/** A live line that ends without text stays this long, so it doesn't blink out. */
const LIVE_HOLD_MS = 1500;

/** The line being spoken: shown, translated and glossed as it grows, until the recogniser sends its final text. */
export class SpokenLine {
  private line: LiveLine | null = null;
  /** The settled text last sent to the translator, so each growth of it is translated once. */
  private asked = '';
  /**
   * Decided when a line starts and kept until it ends, so the line doesn't jump between continuing
   * the last sentence and standing alone while it's spoken: the unfinished sentence it continues (or ''),
   * and the finished line shown above it.
   */
  private before = '';
  private previousIndex: number | undefined;
  /** Changes when the line ends, so late replies for it are dropped. */
  generation = 0;
  /** The newest text waiting for the translator, which gets one request at a time. */
  private queued: string | null = null;
  private busy = false;
  private endTimer: number | undefined;

  /** `time` is where the video is, if there's one. */
  constructor(
    private readonly ctx: ContentScriptContext,
    private readonly store: Store<OverlayState>,
    private readonly translations: LineTranslations,
    private readonly glosses: Glosses,
    private readonly time: () => number | undefined,
  ) {}

  /** A fresh guess at the line being spoken: settled words become clickable, and get translated. */
  update(text: string): void {
    const { trackKey, track } = this.store.get();
    if (trackKey !== TRANSCRIPT_KEY || !track) return;
    // Lines of a later part are there already (after going back, or from an earlier visit): the live line goes after the last one.
    const now = this.time();
    if (now !== undefined && (track.cues.at(-1)?.start ?? 0) > now) return;
    // The last line ended without text; this is the next one.
    if (this.endTimer !== undefined) this.end();
    if (!this.line) {
      this.line = new LiveLine(track.lang);
      // Fast speech is cut mid-sentence: the line then shows and translates the sentence so far.
      this.before = this.openSentence(track, now);
      // The finished line before it stays above, so a quick next sentence doesn't wipe it.
      const previousIndex = track.cues.length - (this.before ? 2 : 1);
      const previous = track.cues[previousIndex];
      this.previousIndex = previous && (now ?? 0) - previous.end < PREVIOUS_LINE_SECONDS ? previousIndex : undefined;
      if (this.previousIndex !== undefined) this.translations.ensure(this.previousIndex);
    }
    const spoken = text.trim();
    if (this.before && (startsSpeaker(spoken) || lineLength(this.before) + lineLength(spoken) > lineLimits(track.lang).line)) {
      // Someone else speaks, or it's too long for one line: what was there before moves up, as it will once this one is finished.
      this.before = '';
      this.previousIndex = track.cues.length - 1;
      this.translations.ensure(this.previousIndex);
      // Its translation moves up with it, instead of standing under the rest.
      this.dropTranslation();
    }
    const before = this.before;
    const heard = this.line.update(spoken);
    const { settled } = heard;
    const shown = joinText(before, spoken);
    const offset = shown.length - spoken.length;
    this.store.set({
      wordByWord: true,
      live: { cue: { start: 0, end: 0, text: shown }, settledLength: offset + settled.length, previousIndex: this.previousIndex },
    });
    const part = translatablePart(heard, track.lang, this.store.get().settings.translator === 'ai');
    // The start of the sentence ended in a pause, so it's translated even without a comma.
    const translatable = part ? joinText(before, part) : before;
    // A correction can shorten the guess; the translation doesn't go back to less of the line.
    if (!this.asked.startsWith(translatable)) {
      this.asked = translatable;
      this.requestTranslation(translatable);
    }
    if (settled) this.glosses.request(LIVE_INDEX, shown, offset + settled.length);
  }

  /** Drops the line being recognised, e.g. because its final text arrived. */
  end(): void {
    clearTimeout(this.endTimer);
    this.endTimer = undefined;
    this.line = null;
    this.asked = '';
    this.before = '';
    this.previousIndex = undefined;
    this.queued = null;
    this.generation++;
    this.glosses.cancel(LIVE_INDEX);
    if (this.store.get().live) {
      this.store.set((state) => {
        const next = new Map(state.lineTranslations);
        next.delete(LIVE_INDEX);
        const glosses = new Map(state.glosses);
        glosses.delete(LIVE_INDEX);
        return { live: undefined, lineTranslations: next, glosses };
      });
    }
  }

  /** The recogniser has no text for it after all. It stays a moment, so that it doesn't blink out. */
  endSoon(): void {
    if (this.store.get().live && this.endTimer === undefined) this.endTimer = this.ctx.setTimeout(() => this.end(), LIVE_HOLD_MS);
  }

  /** For the "translate" button shown when a click is needed or a previous attempt failed. */
  translateNow(): void {
    void this.translate(this.asked, true);
  }

  /** The lines around it, which all come before, without the unfinished one that `text` already starts with. */
  contextOf(text: string, options: Parameters<typeof subtitleContext>[2]): ReturnType<typeof subtitleContext> {
    const cues = this.store.get().track?.cues ?? [];
    const earlier = this.before ? cues.slice(0, -1) : cues;
    const now = this.time() ?? 0;
    return subtitleContext([...earlier, { start: now, end: now, text }], earlier.length, options);
  }

  /** Forgets the live line's translation, and one still on its way. */
  private dropTranslation(): void {
    this.asked = '';
    this.queued = null;
    this.generation++;
    this.store.set((state) => {
      const next = new Map(state.lineTranslations);
      next.delete(LIVE_INDEX);
      return { lineTranslations: next };
    });
  }

  /** Translates the newest live text, one request at a time and at most every LIVE_TRANSLATE_MS. */
  private requestTranslation(text: string): void {
    this.queued = text;
    if (this.busy) return;
    this.busy = true;
    const next = () => {
      const queued = this.queued;
      this.queued = null;
      if (!queued) {
        this.busy = false;
        return;
      }
      const started = Date.now();
      void this.translate(queued).finally(() => {
        this.ctx.setTimeout(next, Math.max(0, LIVE_TRANSLATE_MS - (Date.now() - started)));
      });
    };
    next();
  }

  /** The last recognised line, if it ended just now without finishing its sentence. */
  private openSentence({ cues, lang }: SubtitleTrack, time: number | undefined): string {
    const last = cues.at(-1);
    const text = last && unfinished(last.text);
    if (!text || time === undefined || lineLength(text) > lineLimits(lang).start(text) || time - last.end > SENTENCE_GAP) return '';
    return text;
  }

  private async translate(text: string, clicked = false): Promise<unknown> {
    const { track, settings } = this.store.get();
    const written = this.translations.subtitlesUnderTranscript();
    const time = this.time();
    if (written && time !== undefined) {
      // What the video's subtitles say now, instead of translating the unfinished line.
      const value = overlappingText(written.cues, time - LIVE_SUBTITLE_SECONDS, time);
      if (value) return this.translations.set(LIVE_INDEX, { state: 'done', value, covers: text });
    }
    if (!track || !settings.enabled || !this.translations.hasTranslator() || settings.translationDisplay === 'hide' || baseLanguage(track.lang) === baseLanguage(settings.nativeLanguage)) {
      return;
    }
    const generation = this.generation;
    // Only a click may download a language pack.
    if (settings.translator === 'browser' && !clicked) {
      const availability = await this.translations.availability(track.lang);
      if (this.generation !== generation) return;
      if (availability === 'downloadable' || availability === 'downloading') return this.translations.set(LIVE_INDEX, this.translations.needsPack(track.lang));
    }
    // The previous translation stays on screen until this one arrives, so the line doesn't flicker.
    const context = this.contextOf(text, { after: 0 });
    return this.translations.translate(text, track.lang, { context }).then(
      (value) => this.generation === generation && this.translations.set(LIVE_INDEX, { state: 'done', value, covers: text }),
      (error: unknown) =>
        this.generation === generation && this.translations.set(LIVE_INDEX, { state: 'error', message: errorMessage(error) }),
    );
  }
}
