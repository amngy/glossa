import { baseLanguage, settledGlossChunks, wantsSourceOrderGloss } from '@glossa/core';
import { sendMessage } from '@/lib/messages';
import type { Store } from '@/lib/store';
import { LIVE_INDEX, TRANSCRIPT_KEY, type GlossPiece, type OverlayState } from './state';

/** After a failed gloss request, wait this long before asking again, so a broken model isn't asked with every word. */
const GLOSS_RETRY_MS = 5000;
/** The gloss cache starts over past this many pieces. */
const GLOSS_CACHE_SIZE = 2000;

/** The meaning of transcribed lines piece by piece, in the speaker's order (#46). */
export class Glosses {
  /** By piece, for the current language pair and translator: a piece reads the same wherever it's spoken. */
  private readonly cache = new Map<string, string>();
  /** Lines waiting for their gloss, by index (LIVE_INDEX for the live line). One request runs at a time. */
  private readonly queue = new Map<number, { text: string; settledLength?: number }>();
  private busy = false;
  private retryAt = 0;

  /** `generationOf` changes when an index no longer stands for the same line, so that a late answer isn't shown there. */
  constructor(
    private readonly store: Store<OverlayState>,
    private readonly generationOf: (index: number) => number,
  ) {}

  /** For another track: nothing waits any more, and what's known goes too if its language is another one. */
  newTrack(sameLanguage: boolean): void {
    this.queue.clear();
    if (!sameLanguage) this.cache.clear();
  }

  cancel(index: number): void {
    this.queue.delete(index);
  }

  /**
   * Whether lines get a source-order gloss (#46): transcribed Japanese, Korean or Hindi, with the setting on. Only
   * an AI model sees the sentence around a piece; other translators turn a piece alone into nonsense
   * (私も → "me too, too, too, too").
   */
  private wanted(): boolean {
    const { track, trackKey, settings } = this.store.get();
    return (
      !!track &&
      trackKey === TRANSCRIPT_KEY &&
      settings.translator === 'ai' &&
      settings.enabled &&
      settings.sourceGloss !== 'off' &&
      settings.translationDisplay !== 'hide' &&
      wantsSourceOrderGloss(track.lang, settings.nativeLanguage)
    );
  }

  private keyOf(chunk: string): string {
    return `${this.store.get().settings.nativeLanguage}|${chunk}`;
  }

  /** Forgets every gloss, e.g. after the translator changed. */
  reset(): void {
    this.cache.clear();
    this.queue.clear();
    this.retryAt = 0;
    this.store.set({ glosses: new Map() });
  }

  /**
   * Glosses a line piece by piece in the speaker's order: while it's spoken (`settledLength` given),
   * its settled pieces; once it's finished, all of them. Pieces glossed before show at once.
   */
  request(index: number, text: string, settledLength?: number): void {
    if (!this.wanted()) return;
    const { settings, lineTranslations } = this.store.get();
    // A finished line's gloss is hidden once its translation is there, unless it's always shown.
    if (index !== LIVE_INDEX && settings.sourceGloss === 'pending' && lineTranslations.get(index)?.state === 'done') return;
    if (!this.show(index, text, settledLength)) {
      this.queue.set(index, { text, settledLength });
      void this.runQueue();
    }
  }

  /** Shows the pieces of a line glossed so far, in order. Says whether all of them are. */
  private show(index: number, text: string, settledLength?: number): boolean {
    const lang = this.store.get().track?.lang;
    if (!lang) return true;
    const chunks = settledGlossChunks(text, lang, settledLength);
    const pieces: GlossPiece[] = [];
    for (const chunk of chunks) {
      const gloss = this.cache.get(this.keyOf(chunk));
      if (gloss === undefined) break;
      pieces.push({ source: chunk, gloss });
    }
    const shown = this.store.get().glosses.get(index);
    const prefixOfShown = pieces.every((piece, i) => piece.source === shown?.[i]?.source);
    // A live line keeps what it shows until more of it is glossed, so the row doesn't flicker when the
    // recogniser briefly settles less of it.
    const keep = prefixOfShown && (index === LIVE_INDEX || pieces.length === (shown?.length ?? 0));
    if (!keep) {
      this.store.set((state) => {
        const glosses = new Map(state.glosses);
        if (pieces.length > 0) glosses.set(index, pieces);
        else glosses.delete(index);
        return { glosses };
      });
    }
    return pieces.length === chunks.length;
  }

  /** Works through the waiting lines one request at a time, the live line first. */
  private async runQueue(): Promise<void> {
    if (this.busy || Date.now() < this.retryAt) return;
    this.busy = true;
    try {
      while (this.queue.size > 0) {
        const index = this.queue.has(LIVE_INDEX) ? LIVE_INDEX : this.queue.keys().next().value!;
        const job = this.queue.get(index)!;
        this.queue.delete(index);
        const lang = this.store.get().track?.lang;
        if (!lang || !this.wanted()) continue;
        const chunks = settledGlossChunks(job.text, lang, job.settledLength);
        const first = chunks.findIndex((chunk) => !this.cache.has(this.keyOf(chunk)));
        if (first === -1) {
          this.show(index, job.text, job.settledLength);
          continue;
        }
        const missing = [...new Set(chunks.slice(first).filter((chunk) => !this.cache.has(this.keyOf(chunk))))];
        const before = chunks.slice(0, first).join(baseLanguage(lang) === 'ja' ? '' : ' ');
        const generation = this.generationOf(index);
        let glosses: string[];
        try {
          glosses = await sendMessage('gloss', { chunks: missing, from: lang, to: this.store.get().settings.nativeLanguage, before: before || undefined });
        } catch {
          this.retryAt = Date.now() + GLOSS_RETRY_MS;
          this.queue.clear();
          break;
        }
        if (this.store.get().track?.lang !== lang) continue;
        if (this.cache.size > GLOSS_CACHE_SIZE) this.cache.clear();
        // A piece the model left out shows as "…" instead of being asked for again with every word.
        missing.forEach((chunk, i) => this.cache.set(this.keyOf(chunk), glosses[i]?.trim() ?? ''));
        if (generation === this.generationOf(index)) this.show(index, job.text, job.settledLength);
      }
    } finally {
      this.busy = false;
    }
  }
}
