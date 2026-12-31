/**
 * Audio read from a player that appends each stretch once and keeps it buffered (YouTube). After a jump back, or
 * when transcription starts partway, nothing is appended again, so what was read is kept here and handed out around
 * the playhead.
 */

import type { HeardSpans } from './transcribe';

/**
 * Sound this far (seconds) into a recognised stretch is handed out again: speech under way where the stretch begins
 * only becomes a line once the recogniser hears how it goes on. An utterance is at most this long.
 */
const JOIN = 15;

interface Piece<T> {
  start: number;
  end: number;
  size: number;
  item: T;
  taken: boolean;
}

export class KeptAudio<T> {
  /** In the order the pieces were read. */
  private pieces: Piece<T>[] = [];
  private size = 0;

  constructor(private readonly maxSize: number) {}

  /** `start` and `end` are the video's time in seconds. Audio read again replaces what was kept of that stretch. */
  add(start: number, end: number, size: number, item: T): void {
    this.pieces = this.pieces.filter((piece) => {
      const middle = (piece.start + piece.end) / 2;
      if (middle < start || middle >= end) return true;
      this.size -= piece.size;
      return false;
    });
    this.pieces.push({ start, end, size, item, taken: false });
    this.size += size;
    while (this.size > this.maxSize && this.pieces.length > 1) this.size -= this.pieces.shift()!.size;
  }

  /**
   * The pieces that reach into `from`–`to`, earliest first, that weren't handed out yet and aren't `recognised`.
   * They count as handed out until `restart`.
   */
  take(from: number, to: number, recognised: HeardSpans): T[] {
    const done = ({ start, end }: Piece<T>) =>
      recognised.covers(Math.max(0, start - JOIN)) && recognised.covers(start) && recognised.covers(end - 0.05);
    const due = this.pieces.filter((piece) => !piece.taken && piece.end > from && piece.start < to && !done(piece));
    for (const piece of due) piece.taken = true;
    return due.sort((a, b) => a.start - b.start).map((piece) => piece.item);
  }

  /** Whatever isn't recognised may be handed out again, e.g. after a jump. */
  restart(): void {
    for (const piece of this.pieces) piece.taken = false;
  }

  keepOnly(wanted: (item: T) => boolean): void {
    this.pieces = this.pieces.filter((piece) => wanted(piece.item));
    this.size = this.pieces.reduce((sum, piece) => sum + piece.size, 0);
  }
}
