import type { ContentScriptContext } from '#imports';
import { baseLanguage, errorMessage, findCueIndexAtOrBefore, sameLine, textRows, type Cue, type PictureText, type SubtitleTrack } from '@glossa/core';
import { detectLanguage } from '@/lib/detect-language';
import { sendMessage } from '@/lib/messages';
import { languageOfPicture } from '@/lib/picture-language';
import { frameImage, PictureReader, pictureRect } from '@/lib/picture-reader';
import type { Store } from '@/lib/store';
import type { OverlayState, VideoBox } from './state';

/** `TrackOption.key` of the lines read from the picture. */
export const PICTURE_KEY = 'picture';
/** After this long without a line, the toolbar says that none was found. */
const PICTURE_NOTHING_MS = 15_000;
const FRAME_READING = 'Reading the picture…';
const PICTURE_LOOKING = 'Looking for subtitles in the picture…';
/** A line read from the picture stays until the picture changes, or this long if it's never looked at again. */
const PICTURE_LINE_SECONDS = 30;

/** What reading the picture uses of SubtitleController. */
interface PictureHost {
  ctx: ContentScriptContext;
  store: Store<OverlayState>;
  video(): HTMLVideoElement | null;
  /** The time the subtitles are on. */
  time(video: HTMLVideoElement): number;
  now(): number;
  setTrack(track: SubtitleTrack, patch: Partial<OverlayState>): void;
  extendTrack(cues: Cue[]): void;
  /** Called after a line appeared or went. */
  lineChanged(): void;
}

/** The words in the video's picture: lines that are part of it, or all the text in a paused frame. */
export class PictureSubtitles {
  private reader: PictureReader | null = null;
  /** Watches the paused frame that was read on request, next to other subtitles. */
  private frameTimer: number | undefined;
  private frameRead = 0;

  private readonly store: Store<OverlayState>;

  constructor(private readonly host: PictureHost) {
    this.store = host.store;
  }

  /** Shows the lines that are part of the video's picture, reading them as they appear. */
  start(): void {
    this.stop();
    this.host.setTrack({ lang: 'und', label: 'Text in the picture', cues: [] }, { trackKey: PICTURE_KEY, languageGuessed: false, notice: PICTURE_LOOKING });
    const reader = new PictureReader(() => this.host.video(), {
      read: (image, all) => sendMessage('readPicture', { image, all }),
      page: (texts) => {
        if (texts.length === 0 && !this.store.get().picturePage) return;
        this.takePageLanguage(texts.map((piece) => piece.text).join(' '));
        const at = this.host.now();
        this.store.set({ picturePage: texts.length > 0 ? texts.map(({ text, rows }) => ({ start: at, end: at, text, picture: rows })) : undefined });
        if (texts.length > 0) this.store.set({ notice: undefined });
      },
      time: (video) => this.host.time(video),
      line: (time, found) => this.onLine(time, found),
      rect: (rect) => this.setRect(rect),
      problem: (error) => this.store.set({ status: 'error', error, notice: undefined }),
    });
    this.reader = reader;
    this.host.ctx.setTimeout(() => {
      if (this.reader === reader && this.store.get().notice === PICTURE_LOOKING) this.store.set({ notice: 'No text found in the picture yet' });
    }, PICTURE_NOTHING_MS);
  }

  /**
   * Makes all the text in the frame of the paused video clickable, whatever subtitles are shown. Only on request:
   * the words take clicks that would otherwise reach the video. "Text in the picture" does this on every pause.
   */
  async readFrame(video: HTMLVideoElement): Promise<void> {
    this.clearFrame();
    const request = this.frameRead;
    const at = video.currentTime;
    const still = () => request === this.frameRead && video === this.host.video() && video.paused && video.currentTime === at;
    this.store.set({ notice: FRAME_READING });
    const notice = (text: string | undefined) => {
      this.store.set({ notice: text });
      if (text) this.host.ctx.setTimeout(() => this.store.get().notice === text && this.store.set({ notice: undefined }), 5000);
    };
    let image: string;
    try {
      image = frameImage(video);
    } catch {
      return notice('This site doesn’t let Glossa see the video’s picture');
    }
    let texts: PictureText[];
    try {
      texts = textRows(await sendMessage('readPicture', { image, all: true }));
    } catch (error) {
      return request === this.frameRead ? notice(errorMessage(error)) : undefined;
    }
    const lang = await this.frameLanguage(texts.map((piece) => piece.text).join(' '));
    if (!still()) {
      if (this.store.get().notice === FRAME_READING) notice(undefined);
      return;
    }
    if (texts.length === 0) return notice('No text found in this frame');
    const time = this.host.time(video);
    this.store.set({ notice: undefined, pictureRect: pictureRect(video), picturePageLang: lang, picturePage: texts.map(({ text, rows }) => ({ start: time, end: time, text, picture: rows })) });
    this.frameTimer = this.host.ctx.setInterval(() => {
      if (!still()) return this.clearFrame();
      this.setRect(pictureRect(video));
    }, 150);
  }

  /** The language of a frame's text, which needn't be the subtitles' one: theirs if nothing tells. */
  private async frameLanguage(text: string): Promise<string> {
    const shown = this.store.get().track?.lang ?? 'und';
    const bySigns = languageOfPicture('und', text);
    // Chinese characters alone are Japanese too where that's what is spoken.
    if (bySigns === 'zh' && baseLanguage(shown) === 'ja') return shown;
    return bySigns !== 'und' ? bySigns : ((await detectLanguage(text)) ?? shown);
  }

  private setRect(rect: VideoBox): void {
    const old = this.store.get().pictureRect;
    if (!old || old.left !== rect.left || old.top !== rect.top || old.width !== rect.width || old.height !== rect.height) this.store.set({ pictureRect: rect });
  }

  /** Takes away the clickable words of a frame read on request, or gives up on one still being read. */
  clearFrame(): void {
    this.frameRead++;
    if (this.store.get().notice === FRAME_READING) this.store.set({ notice: undefined });
    if (this.frameTimer === undefined) return;
    clearInterval(this.frameTimer);
    this.frameTimer = undefined;
    this.store.set({ picturePage: undefined, picturePageLang: undefined, pictureRect: undefined });
  }

  /** Leaves the lines read so far, but reads no more. */
  stop(): void {
    if (!this.reader) return;
    this.reader.stop();
    this.reader = null;
    this.store.set({ pictureRect: undefined, picturePage: undefined, pictureLift: undefined, notice: undefined });
  }

  /** A paused frame may be the first text read: its words need a language before one can be clicked. */
  private takePageLanguage(text: string): void {
    const { track, settings } = this.store.get();
    if (!text || !track || track.lang !== 'und') return;
    let lang = languageOfPicture(track.lang, text);
    if (lang === 'und') {
      lang = settings.spokenLanguage || 'en';
      void this.guessLanguage(text);
    }
    this.host.setTrack({ ...track, lang }, { trackKey: PICTURE_KEY });
  }

  /** `found` is what the picture says from `time` on, or null if the line is gone. */
  private onLine(time: number, found: PictureText | null): void {
    const { track } = this.store.get();
    if (!track) return;
    const cues = track.cues.slice();
    const at = findCueIndexAtOrBefore(cues, time + 0.05);
    const before = cues[at];
    if (before && found && before.end > time - 0.5 && sameLine(before.text, found.text)) {
      // Still there, or read again after a jump.
      if (before.end >= time) return;
      cues[at] = { ...before, end: cues[at + 1]?.start ?? time + PICTURE_LINE_SECONDS };
    } else {
      if (before && before.end > time) cues[at] = { ...before, end: time };
      if (found) {
        const next = cues[at + 1];
        if (next && next.start - time < 0.5 && sameLine(next.text, found.text)) return;
        cues.splice(at + 1, 0, { start: time, end: next?.start ?? time + PICTURE_LINE_SECONDS, text: found.text, picture: found.rows });
      }
    }
    let lang = languageOfPicture(track.lang, found?.text);
    if (lang === 'und' && found) {
      // Latin letters: taken for the language last spoken until the browser's detector says otherwise.
      lang = this.store.get().settings.spokenLanguage || 'en';
      void this.guessLanguage(found.text);
    }
    if (lang !== track.lang) this.host.setTrack({ ...track, lang, cues }, { trackKey: PICTURE_KEY });
    else this.host.extendTrack(cues);
    if (cues.length > 0) this.store.set({ notice: undefined });
    this.host.lineChanged();
  }

  private async guessLanguage(text: string): Promise<void> {
    const lang = await detectLanguage(text);
    const { track, trackKey } = this.store.get();
    if (lang && track && trackKey === PICTURE_KEY && lang !== track.lang) this.host.setTrack({ ...track, lang }, { trackKey: PICTURE_KEY });
  }
}
