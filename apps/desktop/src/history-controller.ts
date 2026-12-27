import { SubtitleController } from '@/components/overlay/controller';
import type { CardAnchor, LineTranslation, WordPosition } from '@/components/overlay/state';
import { applyChange, type HistoryChange, type HistoryLine } from './history';

/**
 * Looks up, explains and saves words of earlier lines, as the overlay does for the line on screen. Nothing
 * plays here, so of SubtitleController only the cards, the translations and the keyboard are used.
 */
export class HistoryController extends SubtitleController {
  /** The lines are also the track's cues, so a line's place here is its `cueIndex`. */
  private lines: HistoryLine[] = [];

  protected onStart(): void {}
  protected updateFrame(): null {
    return null;
  }
  selectTrack(): void {}
  protected source(): { url: string; title: string } {
    return { url: '', title: 'PC audio' };
  }

  receive(change: HistoryChange): void {
    const old = this.lines;
    this.lines = applyChange(old, change);
    if (this.lines.length === 0) {
      this.stopPicking(false);
      this.closeCard(false);
    }
    this.store.set((state) => {
      const lineTranslations = new Map<number, LineTranslation>([...state.lineTranslations].filter(([index]) => index < this.lines.length));
      for (let i = change.from; i < this.lines.length; i++) {
        const { translation, text } = this.lines[i]!;
        if (translation !== undefined) lineTranslations.set(i, { state: 'done', value: translation });
        // What was translated here stays while the line is the same.
        else if (old[i]?.text !== text) lineTranslations.delete(i);
      }
      return {
        active: true,
        status: 'ready',
        track: { lang: state.track?.lang ?? this.lines[0]?.lang ?? '', label: '', cues: this.lines },
        // Picking words with the keyboard starts at the newest line.
        displayIndex: this.lines.length - 1,
        lineTranslations,
      };
    });
  }

  /** The lines can be in several languages, and SubtitleController asks the track for its one. */
  private useLanguageOf(index: number): void {
    const { track } = this.store.get();
    const lang = this.lines[index]?.lang;
    if (track && lang && lang !== track.lang) this.store.set({ track: { ...track, lang } });
  }

  override openWordCard(word: string, cueIndex: number, anchor: CardAnchor, wordStart?: number): void {
    this.useLanguageOf(cueIndex);
    super.openWordCard(word, cueIndex, anchor, wordStart);
  }

  override openLineCard(cueIndex: number, anchor: CardAnchor): void {
    this.useLanguageOf(cueIndex);
    super.openLineCard(cueIndex, anchor);
  }

  override translateLineNow(index: number): void {
    this.useLanguageOf(index);
    super.translateLineNow(index);
  }

  override pickWord(position: WordPosition): void {
    this.useLanguageOf(position.cueIndex);
    super.pickWord(position);
  }
}
