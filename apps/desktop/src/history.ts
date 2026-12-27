import type { Cue, SubtitleTrack } from '@glossa/core';
import type { LineTranslation } from '@/components/overlay/state';

/** A finished line, as the history shows it. */
export interface HistoryLine extends Cue {
  lang: string;
  /** When Glossa first had it (`Date.now()`). */
  heardAt: number;
  translation?: string;
}

/** Replaces the lines from `from` on. All of them, for a window that just opened, if it's 0. */
export interface HistoryChange {
  from: number;
  lines: HistoryLine[];
}

export function applyChange(lines: readonly HistoryLine[], { from, lines: changed }: HistoryChange): HistoryLine[] {
  return [...lines.slice(0, from), ...changed];
}

const same = (a: HistoryLine | undefined, b: HistoryLine) => a?.text === b.text && a.start === b.start && a.end === b.end && a.translation === b.translation;

/**
 * Every finished line since Glossa started, in memory only. The overlay's track starts over when the viewer
 * listens to another language, and loses its translations when their translator changes; this keeps both.
 */
export class LineHistory {
  private all: HistoryLine[] = [];
  /** Where the overlay's current track starts in `all`. */
  private base = 0;
  private cues: readonly Cue[] | undefined;
  private translations: ReadonlyMap<number, LineTranslation> | undefined;

  constructor(private readonly now: () => number = () => Date.now()) {}

  get lines(): readonly HistoryLine[] {
    return this.all;
  }

  /** Takes in what the overlay has now. Says what that changed, if anything. */
  update(track: SubtitleTrack | undefined, translations: ReadonlyMap<number, LineTranslation>): HistoryChange | null {
    if (!track || (track.cues === this.cues && translations === this.translations)) return null;
    this.cues = track.cues;
    this.translations = translations;
    const first = this.all[this.base];
    if (first && (first.lang !== track.lang || first.start !== track.cues[0]?.start)) this.base = this.all.length;

    const next = track.cues.map(({ start, end, text }, index): HistoryLine => {
      const old = this.all[this.base + index];
      const translation = translations.get(index);
      return {
        start,
        end,
        text,
        lang: track.lang,
        heardAt: old?.heardAt ?? this.now(),
        // A line that grew (its sentence went on) has a new translation coming.
        translation: translation?.state === 'done' ? translation.value : old?.text === text ? old.translation : undefined,
      };
    });
    let kept = 0;
    while (kept < next.length && same(this.all[this.base + kept], next[kept]!)) kept++;
    const from = this.base + kept;
    if (kept === next.length && from === this.all.length) return null;
    const change = { from, lines: next.slice(kept) };
    this.all = applyChange(this.all, change);
    return change;
  }

  /** Everything, for a history window that just opened. */
  snapshot(): HistoryChange {
    return { from: 0, lines: this.all };
  }

  clear(): void {
    this.all = [];
    this.base = 0;
    this.cues = undefined;
  }
}
