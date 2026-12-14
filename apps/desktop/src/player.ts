import { cleanCueText, type Cue } from '@glossa/core';
import type { MpvClient } from './mpv';

/**
 * Stands in for the `<video>` element the overlay's controller follows, with mpv as the player. Only what
 * SubtitleController uses is here: the time (advanced between mpv's updates, so lines change on the frame),
 * pausing and seeking.
 */
export class MpvPlayer {
  private position = 0;
  /** When `position` was reported, in performance.now() time. */
  private reportedAt = 0;
  paused = true;
  playbackRate = 1;

  constructor(
    private readonly mpv: MpvClient,
    private readonly now: () => number = () => performance.now(),
  ) {}

  /** mpv's `time-pos` changed. */
  reportPosition(seconds: number): void {
    this.position = seconds;
    this.reportedAt = this.now();
  }

  /** mpv's `pause` changed. Keeps the time where it is, so it doesn't run on while paused. */
  reportPaused(paused: boolean): void {
    this.position = this.currentTime;
    this.reportedAt = this.now();
    this.paused = paused;
  }

  reportSpeed(speed: number): void {
    this.position = this.currentTime;
    this.reportedAt = this.now();
    this.playbackRate = speed;
  }

  get currentTime(): number {
    if (this.paused) return this.position;
    // mpv reports about every frame; this only fills the gaps, so cap it in case updates stall.
    const elapsed = Math.min(1, (this.now() - this.reportedAt) / 1000);
    return this.position + elapsed * this.playbackRate;
  }

  set currentTime(seconds: number) {
    this.reportPosition(seconds);
    void this.mpv.command('seek', seconds, 'absolute+exact').catch(() => {});
  }

  play(): Promise<void> {
    this.reportPaused(false);
    return this.mpv.set('pause', false).then(() => undefined, () => undefined);
  }

  pause(): void {
    this.reportPaused(true);
    void this.mpv.set('pause', true).catch(() => {});
  }
}

/**
 * Collects the lines mpv shows from a track Glossa can't read as a file (one inside the video file, or
 * downloaded from a URL): each line is added when mpv shows it, with mpv's `sub-start` and `sub-end`.
 * Lines ahead of the playhead aren't known until they play.
 */
export class ShownLines {
  private cues: Cue[] = [];
  private text = '';
  private start: number | null = null;
  private end: number | null = null;

  /** All lines seen so far, in time order. */
  get all(): Cue[] {
    return this.cues;
  }

  clear(): void {
    this.cues = [];
    this.text = '';
    this.start = this.end = null;
  }

  /**
   * Feeds `sub-text`, `sub-start` or `sub-end`. mpv sends the three one by one when a line changes, so
   * call `settle` once they've all arrived (a few milliseconds later): otherwise the new text would be
   * taken with the old line's times.
   */
  report(name: 'sub-text' | 'sub-start' | 'sub-end', value: unknown): void {
    if (name === 'sub-text') this.text = typeof value === 'string' ? value : '';
    else if (name === 'sub-start') this.start = typeof value === 'number' ? value : null;
    else this.end = typeof value === 'number' ? value : null;
  }

  /** Takes the line on screen. Returns true when a line was added or changed. */
  settle(): boolean {
    const text = cleanCueText(this.text);
    const { start, end } = this;
    if (!text || start === null || end === null || end <= start) return false;
    const index = this.cues.findIndex((cue) => Math.abs(cue.start - start) < 0.01);
    const existing = index === -1 ? undefined : this.cues[index];
    if (existing) {
      if (existing.text === text && existing.end === end) return false;
      this.cues = this.cues.with(index, { start, end, text });
      return true;
    }
    const previous = this.cues.findLast((cue) => cue.start < start);
    if (previous && previous.text === text && previous.end > start - 0.01) return false;
    this.cues = [...this.cues, { start, end, text }].sort((a, b) => a.start - b.start);
    return true;
  }
}
