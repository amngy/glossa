import type { Box, ReadRow } from './read';

/** A row of a line that was read from the picture, in fractions of the video's frame. */
export interface PictureRow {
  /** Where the row's text starts in the line's text. */
  start: number;
  top: number;
  height: number;
  /** The left edge of each of its characters, and the right edge of the last: one more than characters. */
  x: number[];
}

export interface PictureText {
  text: string;
  rows: PictureRow[];
}

export interface FoundRow extends ReadRow {
  /** In fractions of the video's frame. */
  box: Box;
}

const MIN_SCORE = 0.6;
/** A row this wide can be a subtitle wherever it starts; a narrower one has to cross the middle, or it's a corner logo. */
const WIDE = 0.2;
/** Smaller rows next to a taller one are furigana or captions, not the line. */
const SMALL = 0.6;

/** The subtitle among the rows read in a frame: sure, wide or in the middle (some videos start every line at the left), and the biggest text there, top to bottom. */
export function subtitleIn(found: readonly FoundRow[]): PictureText | null {
  const middle = found.filter((row) => row.score >= MIN_SCORE && row.text.length > 0 && (row.box.width >= WIDE || (row.box.x < 0.5 && row.box.x + row.box.width > 0.5)));
  const tallest = Math.max(0, ...middle.map((row) => row.box.height));
  const rows = middle.filter((row) => row.box.height >= tallest * SMALL).sort((a, b) => a.box.y - b.box.y);
  // This many is a page of text, such as a schedule or credits, not a subtitle: joined up it would read as nonsense.
  // Rows that are all centred are one line said twice, in two languages.
  if (rows.length >= PAGE_ROWS && rows.some((row) => Math.abs(row.box.x + row.box.width / 2 - 0.5) > OFF_CENTRE)) return null;
  // Two rows at most, the lowest ones.
  const kept = rows.slice(-2);
  if (kept.length === 0) return null;
  let text = '';
  const placed = kept.map((row) => {
    if (text) text += '\n';
    const start = text.length;
    text += row.text;
    return { start, top: row.box.y, height: row.box.height, x: row.edges.map((edge) => row.box.x + edge * row.box.width) };
  });
  return { text, rows: placed };
}

const PAGE_ROWS = 4;
const OFF_CENTRE = 0.08;
/** With the picture paused every word can be clicked, so a doubtful reading gets in the way more than it helps. */
const SURE_ROW = 0.8;

/** Every piece of text in a whole frame, each by itself. */
export function textRows(found: readonly FoundRow[]): PictureText[] {
  return found
    .filter((row) => row.score >= SURE_ROW && /\p{L}/u.test(row.text))
    .map((row) => ({ text: row.text, rows: [{ start: 0, top: row.box.y, height: row.box.height, x: row.edges.map((edge) => row.box.x + edge * row.box.width) }] }));
}

/** Text this high, as a fraction of the frame, is a title: signs, captions and logos are smaller. */
export const TITLE_HEIGHT = 0.15;
/** A title is looked for in the whole moving picture, where shapes pass for letters more easily. */
const SURE_TITLE = 0.8;

/** A title among the rows read in a whole frame: very large text, wherever it is. */
export function titleIn(found: readonly FoundRow[]): PictureText | null {
  return subtitleIn(found.filter((row) => row.box.height >= TITLE_HEIGHT && row.score >= SURE_TITLE && [...row.text].length > 1));
}

/** Whether two readings are the same line, give or take a misread mark. */
export function sameLine(a: string, b: string): boolean {
  if (a === b) return true;
  const longer = Math.max(a.length, b.length);
  if (longer < 5 || Math.abs(a.length - b.length) > longer * 0.15) return false;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row.push(Math.min(previous[j]! + 1, row[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    previous = row;
  }
  return previous[b.length]! <= longer * 0.15;
}

/**
 * Where there are sharp edges, such as around letters, in a small grey copy of the picture. Comparing two of
 * these says whether the text changed, without reading it.
 */
export function edgeMask({ data, width, height }: { data: Uint8ClampedArray | Uint8Array; width: number; height: number }): Uint8Array {
  const grey = new Uint8Array(width * height);
  for (let i = 0; i < grey.length; i++) grey[i] = (data[i * 4]! * 2 + data[i * 4 + 1]! * 5 + data[i * 4 + 2]!) >> 3;
  const mask = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      let low = 255;
      let high = 0;
      for (let dy = -width; dy <= width; dy += width) {
        for (let dx = -1; dx <= 1; dx++) {
          const value = grey[y * width + x + dy + dx]!;
          if (value < low) low = value;
          if (value > high) high = value;
        }
      }
      if (high - low > 110) mask[y * width + x] = 1;
    }
  }
  return mask;
}

/** How alike two masks are: the part of their edges that both have, from 0 to 1. Two empty ones are alike. */
export function maskOverlap(a: Uint8Array, b: Uint8Array): number {
  let both = 0;
  let either = 0;
  for (let i = 0; i < a.length; i++) {
    both += a[i]! & b[i]!;
    either += a[i]! | b[i]!;
  }
  return either === 0 ? 1 : both / either;
}

/** Looked at more often than this, the picture is still changing. */
const SETTLED = 0.85;
/** Below this against the last read picture, there may be another line. */
const CHANGED = 0.7;
/** A picture that never settles (moving video behind the text) is read this often. */
const RESTLESS_MS = 1000;

/** Decides when the picture is worth reading: once it has changed and come to rest. */
export class ChangeWatch {
  private previous: Uint8Array | null = null;
  private read: Uint8Array | null = null;
  private readAt = -Infinity;
  private changedAt: number | null = null;

  /** `time`: when this mask was taken, in ms. Returns when the change began, if it's time to read. */
  look(mask: Uint8Array, time: number): number | null {
    const previous = this.previous?.length === mask.length ? this.previous : null;
    this.previous = mask;
    const changed = !this.read || this.read.length !== mask.length || maskOverlap(mask, this.read) < CHANGED;
    if (!changed) {
      this.changedAt = null;
      return null;
    }
    this.changedAt ??= time;
    const settled = !!previous && maskOverlap(mask, previous) > SETTLED;
    if (!settled && time - Math.max(this.readAt, this.changedAt) < RESTLESS_MS) return null;
    const since = this.changedAt;
    this.changedAt = null;
    this.read = mask;
    this.readAt = time;
    return since;
  }

  reset(): void {
    this.previous = this.read = this.changedAt = null;
    this.readAt = -Infinity;
  }
}
