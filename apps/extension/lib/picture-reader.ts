import { ChangeWatch, edgeMask, subtitleIn, textRows, titleIn, TITLE_HEIGHT, type FoundRow, type PictureText } from '@glossa/core';
import type { VideoBox } from '@/components/overlay/state';

/** How often the picture is looked at. Looking is cheap; reading only follows a change. */
const LOOK_MS = 150;
/** Subtitles are looked for in this much of the frame, from its bottom. */
const BAND = 0.4;
/** The mask that changes are seen in is this wide. */
const MASK_WIDTH = 320;
/** The picture is read at this width at most. */
const READ_WIDTH = 960;
/** A whole frame, read for titles only, needs less: their letters are large. */
const TITLE_WIDTH = 640;
/** All the text of a paused frame is read at this width at most: some of it is small. */
const PAGE_WIDTH = 1280;
/** Paused this long, the whole frame is read; before that the line in it is read first. */
const PAUSED_MS = 500;
/** After this many readings without a line, the whole band is looked at again. */
const EMPTY_BEFORE_WIDENING = 3;

type Strip = { top: number; height: number };

export interface PictureSink {
  read(image: string, all?: boolean): Promise<FoundRow[]>;
  /** All the text in the frame the video is paused on; empty once it plays or moves on. */
  page(texts: PictureText[]): void;
  time(video: HTMLVideoElement): number;
  /** What the picture says from `time` on; null when a line is gone. */
  line(time: number, found: PictureText | null): void;
  rect(rect: VideoBox): void;
  problem(message: string): void;
}

/** The frame the video shows, whole, as the reader takes it for all of its text. */
export function frameImage(video: HTMLVideoElement): string {
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(PAGE_WIDTH, video.videoWidth);
  canvas.height = Math.round((canvas.width * video.videoHeight) / video.videoWidth);
  canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

/** Where the video's picture is drawn: the element's box, less the bars `object-fit: contain` leaves. */
export function pictureRect(video: HTMLVideoElement): VideoBox {
  const box = video.getBoundingClientRect();
  const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight);
  const width = video.videoWidth * scale;
  const height = video.videoHeight * scale;
  return { left: Math.round(box.left + (box.width - width) / 2), top: Math.round(box.top + (box.height - height) / 2), width: Math.round(width), height: Math.round(height) };
}

/** Watches a video's frames and reads the subtitles in their lower part, and large titles anywhere. */
export class PictureReader {
  private readonly timer: number;
  private readonly watch = new ChangeWatch();
  /** Watches the whole frame, for titles. */
  private readonly titleWatch = new ChangeWatch();
  private readonly mask = document.createElement('canvas');
  private readonly titleMask = document.createElement('canvas');
  private readonly crop = document.createElement('canvas');
  /** The part of the frame that's watched, from the top, in fractions of its height. */
  private strip = { top: 1 - BAND, height: BAND };
  private empty = 0;
  /** The video's time when a reading found no line, until a second one agrees. */
  private goneAt: number | null = null;
  private reading = false;
  private stopped = false;
  private lastTime = 0;
  /** The video's time of the paused frame that was read, or is being read. */
  private pageAt: number | null = null;
  private paging = false;
  /** Where the video is paused and since when, by the clock. */
  private still: { time: number; since: number } | null = null;
  /** What the line now shown is, if there is one. */
  private shown: 'subtitle' | 'title' | null = null;
  /** The video's time at each look since the last reading, by when that was. */
  private times: { at: number; time: number }[] = [];

  constructor(
    private readonly video: () => HTMLVideoElement | null,
    private readonly sink: PictureSink,
  ) {
    this.timer = window.setInterval(() => this.look(), LOOK_MS);
  }

  stop(): void {
    this.stopped = true;
    clearInterval(this.timer);
  }

  private widen(): void {
    this.strip = { top: 1 - BAND, height: BAND };
    this.watch.reset();
  }

  private look(): void {
    const video = this.video();
    if (!video || !video.videoWidth || video.readyState < 2 || document.hidden) return;
    this.sink.rect(pictureRect(video));
    if (this.pageAt !== null && (!video.paused || video.currentTime !== this.pageAt)) {
      this.pageAt = null;
      this.sink.page([]);
    }
    if (this.reading || video.seeking) return;
    const time = this.sink.time(video);
    // A jump: the line that was there ends where the video left it.
    if (Math.abs(time - this.lastTime) > 1) {
      this.sink.line(this.lastTime, null);
      this.watch.reset();
      this.titleWatch.reset();
      this.times = [];
      this.goneAt = null;
      this.shown = null;
    }
    this.lastTime = time;

    const at = performance.now();
    this.times.push({ at, time });
    if (this.times.length > 20) this.times.shift();
    let since: number | null = null;
    let whole = false;
    let strip = { ...this.strip };
    try {
      // A subtitle is watched for in the lower part. Under a title one may appear too, so then both are read.
      since = this.watch.look(this.edges(this.mask, video, strip), at);
      if (since !== null) whole = this.shown === 'title';
      else if (this.shown !== 'subtitle') {
        since = this.titleWatch.look(this.edges(this.titleMask, video, { top: 0, height: 1 }), at);
        whole = since !== null;
      }
      if (whole) strip = { top: 0, height: 1 };
      // Not looked at under a subtitle, so it starts over afterwards: an old change would date a title too early.
      if (this.shown === 'subtitle') this.titleWatch.reset();
      if (!video.paused) this.still = null;
      else if (this.still?.time !== video.currentTime) this.still = { time: video.currentTime, since: at };
      if (since === null) {
        if (this.still && at - this.still.since >= PAUSED_MS && this.pageAt === null && !this.paging) void this.readPage(video);
        return;
      }
      // Small text may be on screen under a title that was read, so that needs the full width.
      const readWidth = Math.min(whole && this.shown !== 'title' ? TITLE_WIDTH : READ_WIDTH, video.videoWidth);
      this.draw(this.crop, video, strip, readWidth, Math.min(2 * READ_WIDTH, Math.max(32, Math.round((readWidth * video.videoHeight * strip.height) / video.videoWidth))));
    } catch {
      this.sink.problem('This site doesn’t let Glossa see the video’s picture.');
      this.stop();
      return;
    }
    const changed = this.times.find((entry) => entry.at >= since)?.time ?? time;
    void this.read(this.crop.toDataURL('image/png'), strip, changed, whole);
  }

  /** With the video paused on a frame, everything in it is read, so that any of it can be clicked. */
  private async readPage(video: HTMLVideoElement): Promise<void> {
    const at = video.currentTime;
    this.pageAt = at;
    // Apart from `reading`: the video may play on before this is done, and its lines mustn't wait.
    this.paging = true;
    try {
      const rows = await this.sink.read(frameImage(video), true);
      if (!this.stopped && video.paused && video.currentTime === at) this.sink.page(textRows(rows));
    } catch (error) {
      if (!this.stopped) this.sink.problem(error instanceof Error ? error.message : String(error));
      this.stop();
    } finally {
      this.paging = false;
    }
  }

  private edges(canvas: HTMLCanvasElement, video: HTMLVideoElement, strip: Strip): Uint8Array {
    const width = MASK_WIDTH;
    const height = Math.min(4 * MASK_WIDTH, Math.max(8, Math.round((width * video.videoHeight * strip.height) / video.videoWidth)));
    return edgeMask(this.draw(canvas, video, strip, width, height).getImageData(0, 0, width, height));
  }

  private draw(canvas: HTMLCanvasElement, video: HTMLVideoElement, strip: Strip, width: number, height: number): CanvasRenderingContext2D {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: canvas !== this.crop })!;
    context.drawImage(video, 0, strip.top * video.videoHeight, video.videoWidth, strip.height * video.videoHeight, 0, 0, width, height);
    return context;
  }

  private async read(image: string, strip: Strip, time: number, whole: boolean): Promise<void> {
    this.reading = true;
    try {
      const rows = await this.sink.read(image);
      if (this.stopped) return;
      const placed = rows.map((row) => ({ ...row, box: { ...row.box, y: strip.top + row.box.y * strip.height, height: row.box.height * strip.height } }));
      let found = whole ? titleIn(placed) : subtitleIn(placed);
      let title = whole;
      if (whole && this.shown === 'title') {
        // A subtitle under the title, or after it, comes before the title.
        const lower = placed.filter((row) => row.box.y >= 1 - BAND);
        const subtitle = subtitleIn(lower.filter((row) => row.box.height < TITLE_HEIGHT)) ?? (found ? null : subtitleIn(lower));
        if (subtitle) [found, title] = [subtitle, false];
      }
      // Most whole frames have no title, which says nothing about the lower part.
      if (!found && whole && this.shown === null) return;
      // One reading without a line may be a miss, which would take a line away that's still there: look again.
      if (!found && this.goneAt === null) {
        this.goneAt = time;
        (whole ? this.titleWatch : this.watch).reset();
        return;
      }
      this.sink.line(found ? time : this.goneAt!, found);
      this.goneAt = null;
      if (!found) {
        if (this.shown === 'title') this.watch.reset();
        this.shown = null;
        if (++this.empty >= EMPTY_BEFORE_WIDENING && this.strip.height < BAND) this.widen();
      } else if (title) {
        if (this.shown !== 'title') this.widen();
        this.shown = 'title';
      } else if (!whole && found.rows.some((row) => row.height >= TITLE_HEIGHT)) {
        // This large, it may be the lower row of a title: the whole frame is read next.
        this.shown = 'title';
        this.widen();
        this.titleWatch.reset();
      } else {
        this.shown = 'subtitle';
        this.narrow(found);
      }
    } catch (error) {
      if (!this.stopped) this.sink.problem(error instanceof Error ? error.message : String(error));
      this.stop();
    } finally {
      this.reading = false;
    }
  }

  /** Once a line is found, only the rows around it are watched, so less of the moving picture is in the way. */
  private narrow(found: PictureText): void {
    this.empty = 0;
    const tallest = Math.max(...found.rows.map((row) => row.height));
    // Room for a second row above and below.
    const top = Math.max(1 - BAND, found.rows[0]!.top - tallest * 1.2);
    const last = found.rows.at(-1)!;
    const bottom = Math.min(1, last.top + last.height + tallest * 1.2);
    const inside = top >= this.strip.top && bottom <= this.strip.top + this.strip.height;
    // Only a clearly smaller strip is worth looking at everything anew.
    if (inside && bottom - top > this.strip.height * 0.7) return;
    this.strip = { top, height: bottom - top };
    this.watch.reset();
  }
}
