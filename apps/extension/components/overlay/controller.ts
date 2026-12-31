import { browser, type ContentScriptContext } from '#imports';
import {
  addTranscribedCues,
  encodePcm,
  BrowserTranslator,
  unfinished,
  HeardSpans,
  joinRows,
  joinSpokenLines,
  joinText,
  lineLength,
  splitCue,
  lineLimits,
  startsSpeaker,
  MediaClock,
  placeSpokenLines,
  baseLanguage,
  findActiveCueIndex,
  findBestOverlap,
  overlappingText,
  findCueIndexAtOrBefore,
  formatWebVtt,
  isBrowserTranslatorSupported,
  isPartOfSentence,
  LineQueue,
  LiveLine,
  languageFromFileName,
  languageName,
  nextCueChange,
  parseAssSubtitles,
  parseTextSubtitles,
  parseTtmlSubtitles,
  ReadinessGate,
  romajiSpans,
  rubySpans,
  settledGlossChunks,
  subtitleContext,
  translatablePart,
  wantsSourceOrderGloss,
  type Cue,
  type ExplainRequest,
  type RubySpan,
  type SubtitleTrack,
  type TranslationRequest,
  sameLine,
  textRows,
  type PictureText,
  noVoice,
} from '@glossa/core';
import { languageOfPicture } from '@/lib/picture-language';
import { frameImage, PictureReader, pictureRect } from '@/lib/picture-reader';
import { press } from '@/lib/overlay-root';
import { isAsrEnvelope, type AheadPlayhead, type AsrEvent, type PageAudio } from '@/lib/asr';
import { detectLanguage } from '@/lib/detect-language';
import { downloadPage, downloadsInSettings } from '@/lib/local-translator';
import { sendMessage } from '@/lib/messages';
import { speak as speakAloud } from '@/lib/speech';
import { hearVideo } from '@/lib/page-audio';
import { MAX_SUBTITLE_POSITION, SCREEN_EDGE_POSITION, updateSettings, watchSettings, type Settings, type TranslationDisplay } from '@/lib/settings';
import type { Store } from '@/lib/store';
import { loadTranscript, saveTranscript, watchTranscriptCount } from '@/lib/transcript-store';
import { getKnown, getVocab, saveWord, setKnown, vocabKey, watchKnown, watchVocab } from '@/lib/vocab-store';
import type { CardAnchor, CardState, GlossPiece, LineTranslation, OverlayState, TrackOption, WordPosition } from './state';
import { findWord, positionOf, wordForKey } from './word-focus';

/** `TrackOption.key` of the lines recognised from the video's audio. */
export const TRANSCRIPT_KEY = 'transcript';
/** `TrackOption.key` of the lines read from the video's picture. */
export const PICTURE_KEY = 'picture';
/** After this long without a line, the toolbar says that none was found. */
const PICTURE_NOTHING_MS = 15_000;
const FRAME_READING = 'Reading the picture…';
const PICTURE_LOOKING = 'Looking for subtitles in the picture…';
/** A line read from the picture stays until the picture changes, or this long if it's never looked at again. */
const PICTURE_LINE_SECONDS = 30;
/** The `cueIndex` and `lineTranslations` key of the line still being recognised, which isn't in the track yet. */
export const LIVE_INDEX = -2;
/** A piece of text in a paused frame has this `cueIndex`, and those after it count down from it. */
export const PAGE_INDEX = -10;
/** How often the video's position is sampled to place recognised lines on its timeline. */
const CLOCK_INTERVAL_MS = 250;
/** Seconds before the end of an already heard part where listening starts again. */
const REPLAY_MARGIN = 1;

const TRANSLATION_DISPLAY_ORDER: TranslationDisplay[] = ['show', 'blur', 'hide'];
/**
 * A line stays on screen this many seconds after it ends, or until the next one, to leave time to read it and point
 * at a word. The same while paused: pointing at the subtitles pauses the video, which mustn't change what's shown.
 */
const LINGER_SECONDS = 2;
/** A line being spoken gets the video's subtitles of the last this many seconds. */
const LIVE_SUBTITLE_SECONDS = 2;
/** Recognised lines arrive after they're spoken, so the last one stays up this long, until the next is heard. */
const TRANSCRIPT_LINGER_SECONDS = 4;
const LISTENING_NOTICE = 'Listening. Lines show up a few seconds after they’re spoken.';
const CLICK_NOTICE = 'Click the page once, so that Glossa can hear the video.';
/** Transcribed lines up to this far ahead of the playhead are translated as soon as they arrive. */
const TRANSLATE_AHEAD_SECONDS = 60;
/** Lines of a subtitle track that start this soon are translated while the video plays, so they're there on time. */
const NEXT_LINES_SECONDS = 20;
/** An AI model gets the lines up to this far ahead in one go, once the first of them starts within NEXT_LINES_SECONDS. */
const TOGETHER_SECONDS = 60;
const LINES_TOGETHER = 8;
/** For words and explanations, which have the line itself, a few lines around it do. */
const CARD_CONTEXT = { before: 3, after: 2, maxChars: 400 };
/** After a failure, how long lines ahead wait before they're tried again. */
const AHEAD_RETRY_MS = 10_000;
/**
 * A live line that starts this soon after an unfinished one continues its sentence: the joining pause
 * (joinSentences' 1.5 s) plus the half second before the first partial arrives.
 */
const SENTENCE_GAP = 2;
/** The finished line before the live one stays above it for this many seconds. */
export const PREVIOUS_LINE_SECONDS = 8;
/** At most one live translation per this many ms, so the translation doesn't change with every word. */
const LIVE_TRANSLATE_MS = 700;
/** After a failed gloss request, wait this long before asking again, so a broken model isn't asked with every word. */
const GLOSS_RETRY_MS = 5000;
/** The gloss cache starts over past this many pieces. */
const GLOSS_CACHE_SIZE = 2000;
/** A live line that ends without text stays this long, so it doesn't blink out. */
const LIVE_HOLD_MS = 1500;
/** Auto-pause fires this many seconds before a line ends, so the last word isn't cut off by the next line. */
const AUTO_PAUSE_LEAD = 0.15;
/** With look-ahead, the audio this many seconds past the playhead must be recognised, or playback waits briefly. */
const READY_LEAD = 0.3;
/** How often the playhead goes to the recogniser while look-ahead listens; a jump (a seek) goes at once. */
const PLAYHEAD_INTERVAL_MS = 500;
/** A playhead that went back, or this far (seconds) on since it was last told, jumped. */
const PLAYHEAD_JUMP = 10;
/** Shown while playback waits for the next line. */
const WAITING_NOTICE = 'Waiting for the next line…';
/** Restored lines this close together count as one recognised stretch, so playback doesn't wait inside it. */
const RESTORED_GAP = 30;
/** One frame of a 60 Hz screen: looking at every frame starts this long before a line is due. */
const FRAME_MS = 17;
/** How often the page is looked at while the video plays; a line still changes with the frame it's due (`restTime`). */
const PLAYING_REST_MS = 100;
/** The same while nothing plays or no lines are shown. */
const REST_MS = 250;
/** How often the page is looked at while its tab is in the background. */
const HIDDEN_REST_MS = 100;
/** How long every frame is looked at after something moved, for a player that slides or resizes into its new place. */
export const MOVING_MS = 500;
/** How long the mouse can be off the subtitles (say, crossing to the toolbar) before they count as left. */
const HOVER_GRACE_MS = 300;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A sample of a track's text for language detection. */
export function sampleText(cues: Cue[]): string {
  return cues
    .slice(0, 40)
    .map((cue) => cue.text)
    .join('\n');
}

/** Last resort when nothing says which language a track is in; the viewer can correct it. */
export function fallbackLanguage(): string {
  return baseLanguage(document.documentElement.lang || navigator.language || 'en');
}

/**
 * Connects a site's video to the overlay: follows playback and handles the viewer's actions.
 * Subclasses find the video and its subtitles; see YouTubeController and VideoController.
 */
export abstract class SubtitleController {
  protected video: HTMLVideoElement | null = null;
  /** The time the subtitles are on; a site whose `currentTime` isn't the title's time (Disney+) replaces it. */
  time = (video: HTMLVideoElement): number => video.currentTime;
  /** Moves playback; a site whose player breaks when `currentTime` is set (Netflix) replaces it. */
  seek = (video: HTMLVideoElement, seconds: number): void => {
    video.currentTime = seconds;
  };
  protected autoPausedIndex = -1;
  /** Set while a translated track is loading, so lines aren't translated one by one meanwhile. */
  protected translationTrackPending = false;
  /**
   * Changes whenever `setTrack` installs a different track, so late translations for the old one are dropped.
   * `extendTrack` keeps it, since the lines translated so far stay where they are.
   */
  private trackGeneration = 0;
  private hoverEndTimer: number | undefined;
  private pausedByHover = false;
  private resumeAfterCard = false;
  private cardSequence = 0;
  private readonly browserTranslator = new BrowserTranslator();
  /** Lines recognised from the video's audio so far, joined into sentences; the track is `transcript`. */
  protected transcript: SubtitleTrack | null = null;
  /** The recognised lines as the engine cut them, at pauses. */
  private spoken: Cue[] = [];
  /** Those of `spoken` that come from an earlier visit. Heard again, they're replaced. */
  private restored = new Set<Cue>();
  /** The video's time when the last recognised line arrived. */
  private lineArrived = 0;
  private picture: PictureReader | null = null;
  /** Watches the paused frame that was read on request, next to other subtitles. */
  private frameTimer: number | undefined;
  private frameRead = 0;
  protected transcribing = false;
  /** Transcription started without the viewer asking for this video (`autoTranscribe`). */
  protected startedByItself = false;
  /** Off from `clearTranscript` until the next `listening`, so lines from the last video's recogniser are dropped. */
  private takingLines = false;
  private liveLine: LiveLine | null = null;
  /** The settled text last sent to the translator, so each growth of it is translated once. */
  private liveTranslated = '';
  /**
   * Decided when a live line starts and kept until it ends, so the line doesn't jump between continuing
   * the last sentence and standing alone while it's spoken: the unfinished sentence it continues (or ''),
   * and the finished line shown above it.
   */
  private liveBefore = '';
  private livePrevious: number | undefined;
  /** Changes when the live line ends, so late replies for it are dropped. */
  private liveGeneration = 0;
  /** The newest live text waiting for the translator, which gets one request at a time. */
  private liveQueued: string | null = null;
  private liveBusy = false;
  private liveEndTimer: number | undefined;
  /** Translations shown while a line's own translation loads, by cue index. */
  private readonly drafts = new Map<number, { draft: string; covers?: string }>();
  /** Lines waiting for the AI model. */
  private readonly lineQueue = new LineQueue({ together: LINES_TOGETHER, parallel: 2 }, () => this.currentLine(), (lines) => this.translateTogether(lines), (line) => !isPartOfSentence(this.store.get().track?.cues ?? [], line));
  /** Where the video was when the lines ahead were last looked at. */
  private lookedAheadAt = -Infinity;
  private aheadRetryAt = 0;
  /** Goes up when the translations so far no longer count: another track, language or translator. */
  private translationGeneration = 0;
  /** Glosses by piece, for the current language pair and translator: a piece reads the same wherever it's spoken. */
  private readonly glossCache = new Map<string, string>();
  /** Lines waiting for their gloss, by index (LIVE_INDEX for the live line). One request runs at a time. */
  private readonly glossQueue = new Map<number, { text: string; settledLength?: number }>();
  private glossBusy = false;
  private glossRetryAt = 0;
  protected readonly clock = new MediaClock();
  private lastClockSample = { at: 0, time: 0, ad: false };
  /** What was already listened to; replaying it shows the lines Glossa has instead of recognising them again. */
  private readonly heard = new HeardSpans();
  /** Also set during an ad, which isn't the video's speech either. */
  private replaying = false;
  /** Look-ahead (#44): the stretches whose audio is recognised, so playback can wait where the next line isn't. */
  protected readonly recognised = new HeardSpans();
  /** Listening to audio the page's player read ahead (look-ahead), not to tab capture. */
  protected recognisingAhead = false;
  private readonly readiness = new ReadinessGate();
  private lastPlayhead = { at: -Infinity, time: 0 };
  /** Set while the page rests until the next look at it. */
  private restTimer: number | undefined;
  private everyFrameUntil = 0;
  /** The next look at the page: one of these, or `restTimer`. */
  private frame = 0;
  private hiddenTimer: number | undefined;

  /**
   * The root the overlay is in, if it has one. It's closed on web pages, so from outside, events and
   * `document.activeElement` only name its host.
   */
  root: ShadowRoot | null = null;

  constructor(
    protected readonly ctx: ContentScriptContext,
    readonly store: Store<OverlayState>,
  ) {}

  start(): void {
    // On the window, to come before the site's own listeners: some of the keys for picking words are player shortcuts too.
    this.ctx.addEventListener(window, 'keydown', (event) => this.onKeyDown(event), { capture: true });
    this.ctx.addEventListener(window, 'keyup', (event) => this.onKeyUp(event), { capture: true });
    this.ctx.addEventListener(window, 'keypress', (event) => this.heldKeys.has(event.code) && event.stopPropagation(), { capture: true });

    const unwatchSettings = watchSettings((settings) => this.onSettingsChanged(settings));
    const setSaved = (words: { word: string; lang: string }[]) =>
      this.store.set({ savedKeys: new Set(words.map((w) => vocabKey(w.word, w.lang))) });
    const unwatchVocab = watchVocab(setSaved);
    void getVocab().then(setSaved);
    const setKnownKeys = (keys: string[]) => this.store.set({ knownKeys: new Set(keys) });
    const unwatchKnown = watchKnown(setKnownKeys);
    void getKnown().then(setKnownKeys);
    let transcripts = 0;
    const unwatchTranscripts = watchTranscriptCount((count) => {
      // Deleted in the settings: this page would save its lines again with the next one.
      if (count === 0 && transcripts > 0) this.forgetTranscript();
      transcripts = count;
    });
    const onAsr = (message: unknown) => {
      if (isAsrEnvelope(message)) this.onAsrEvent(message.event);
    };
    browser.runtime.onMessage.addListener(onAsr);
    const unsubscribe = this.store.subscribe(() => this.wake());
    this.ctx.onInvalidated(() => {
      unwatchSettings();
      unwatchVocab();
      unwatchKnown();
      unwatchTranscripts();
      unsubscribe();
      clearTimeout(this.restTimer);
      this.hearing?.abort();
      browser.runtime.onMessage.removeListener(onAsr);
    });
    // Captured, as events of videos don't bubble. Those inside a shadow root stay there (VideoController).
    const onMove = () => this.wake(MOVING_MS);
    for (const type of ['play', 'seeking', 'seeked', 'ratechange', 'resize', 'fullscreenchange']) {
      this.ctx.addEventListener(window, type as keyof WindowEventMap, onMove, { capture: true, passive: true });
    }
    this.ctx.addEventListener(window, 'pointermove', () => this.wake(), { capture: true, passive: true });

    this.store.set({ browserTranslatorMissing: !isBrowserTranslatorSupported() });
    this.ctx.addEventListener(document, 'visibilitychange', () => {
      if (!document.hidden) this.retryDownloaded();
      // A frame asked for before wouldn't come.
      if (this.restTimer === undefined) {
        cancelAnimationFrame(this.frame);
        clearTimeout(this.hiddenTimer);
        this.nextFrame();
      }
    });
    const lookForReader = () => void sendMessage('pictureReady', null).then((pictureReady) => {
      if (this.store.get().pictureReady === pictureReady) return;
      this.store.set({ pictureReady });
      this.onPictureReady();
    }, () => {});
    lookForReader();
    // Installed in the settings, in another tab.
    this.ctx.addEventListener(document, 'visibilitychange', () => !document.hidden && lookForReader());
    this.ctx.onInvalidated(() => this.stopPicture());
    // The background may not see that the tab leaves, and would listen to the next site.
    this.ctx.addEventListener(window, 'pagehide', () => {
      if (!this.transcribing || window !== window.top) return;
      void sendMessage('asrStop', null).catch(() => {});
      this.onAsrEvent({ kind: 'stopped', taken: true });
    });
    this.onStart();
    this.nextFrame();
  }

  /** Looks at the page with the next frame instead of resting, and at every frame for the next `ms`. */
  protected wake(ms = 0): void {
    this.everyFrameUntil = Math.max(this.everyFrameUntil, performance.now() + ms);
    if (this.restTimer === undefined) return;
    clearTimeout(this.restTimer);
    this.restTimer = undefined;
    this.nextFrame();
  }

  /**
   * Not through `ctx`: it keeps a listener for every frame it was ever asked for, and adding one takes longer
   * the more there are, which slowed the page down with every minute.
   */
  private nextFrame(): void {
    const look = () => {
      cancelAnimationFrame(this.frame);
      clearTimeout(this.hiddenTimer);
      if (!this.ctx.isInvalid) this.tick();
    };
    // A tab in the background gets no frames, but plays on: an ad that starts or ends there mustn't be missed.
    if (document.hidden) this.hiddenTimer = window.setTimeout(look, HIDDEN_REST_MS);
    else this.frame = requestAnimationFrame(look);
  }

  /** Site-specific setup, run once from `start`. */
  protected abstract onStart(): void;

  /** Runs every frame: finds the video to follow and updates the overlay's layout. */
  protected abstract updateFrame(): HTMLVideoElement | null;

  /** Switches to the track with this `TrackOption.key`. */
  abstract selectTrack(key: string): void;

  /** Link and title saved with a word, pointing at `time` in the video. */
  protected abstract source(time: number): { url: string; title: string };

  /** Loads a subtitle file the viewer picked. Only offered where `canLoadFile` is set. */
  loadFile(_file: File): void {}

  /** Reads a subtitle file the viewer picked. Shows an error and returns null if it has no lines. */
  protected async readSubtitleFile(file: File): Promise<SubtitleTrack | null> {
    let cues: Cue[];
    try {
      const text = await file.text();
      cues = /\.(ass|ssa)$/i.test(file.name)
        ? parseAssSubtitles(text)
        : /\.(ttml|dfxp|xml)$/i.test(file.name)
          ? parseTtmlSubtitles(text)
          : parseTextSubtitles(text);
    } catch (error) {
      this.store.set({ status: 'error', error: `Couldn’t read ${file.name}: ${errorMessage(error)}` });
      return null;
    }
    if (cues.length === 0) {
      this.store.set({ status: 'error', error: `No subtitles found in ${file.name}. Glossa reads .srt, .vtt, .ass and .ttml files.` });
      return null;
    }
    const lang =
      languageFromFileName(file.name) ??
      (await detectLanguage(sampleText(cues))) ??
      this.store.get().track?.lang ??
      fallbackLanguage();
    return { lang, label: file.name, cues };
  }

  // ------------------------------------------------- recognised speech

  /** The toolbar's entry for the recognised lines, once there are some. */
  protected transcriptOption(): TrackOption | undefined {
    return this.transcript ? { key: TRANSCRIPT_KEY, name: 'Transcribed audio' } : undefined;
  }

  /** The toolbar's choice of reading the text in the picture, once the reader is installed. */
  protected pictureOption(): TrackOption | undefined {
    return this.store.get().pictureReady ? { key: PICTURE_KEY, name: 'Text in the picture' } : undefined;
  }

  /** The reader was installed or removed, so the site's list of tracks changes. */
  protected onPictureReady(): void {}

  /** Shows the lines that are part of the video's picture, reading them as they appear. */
  readPicture(): void {
    this.stopPicture();
    if (this.transcribing) this.stopTranscribing('');
    this.setTrack({ lang: 'und', label: 'Text in the picture', cues: [] }, { trackKey: PICTURE_KEY, languageGuessed: false, notice: PICTURE_LOOKING });
    const reader = new PictureReader(() => this.video, {
      read: (image, all) => sendMessage('readPicture', { image, all }),
      page: (texts) => {
        if (texts.length === 0 && !this.store.get().picturePage) return;
        this.takePageLanguage(texts.map((piece) => piece.text).join(' '));
        const at = this.video ? this.time(this.video) : 0;
        this.store.set({ picturePage: texts.length > 0 ? texts.map(({ text, rows }) => ({ start: at, end: at, text, picture: rows })) : undefined });
        if (texts.length > 0) this.store.set({ notice: undefined });
      },
      time: (video) => this.time(video),
      line: (time, found) => this.onPictureLine(time, found),
      rect: (pictureRect) => {
        const old = this.store.get().pictureRect;
        if (!old || old.left !== pictureRect.left || old.top !== pictureRect.top || old.width !== pictureRect.width || old.height !== pictureRect.height) this.store.set({ pictureRect });
      },
      problem: (error) => this.store.set({ status: 'error', error, notice: undefined }),
    });
    this.picture = reader;
    this.ctx.setTimeout(() => {
      if (this.picture === reader && this.store.get().notice === PICTURE_LOOKING) this.store.set({ notice: 'No text found in the picture yet' });
    }, PICTURE_NOTHING_MS);
  }

  /**
   * Pauses and makes all the text in the frame clickable, whatever subtitles are shown. Only on request: the words
   * take clicks that would otherwise reach the video. "Text in the picture" does this on every pause.
   */
  async readFrame(): Promise<void> {
    const video = this.video;
    if (!video?.videoWidth) return;
    // Asked for, so nothing that had paused it may play it on: not leaving the toolbar, a card that's closed
    // or lines that become ready.
    this.stopWaiting();
    this.stopPlaybackHold();
    this.closeAsk(false);
    video.pause();
    this.pausedByHover = false;
    this.resumeAfterCard = false;
    this.clearFrame();
    const request = this.frameRead;
    const at = video.currentTime;
    const still = () => request === this.frameRead && video === this.video && video.paused && video.currentTime === at;
    this.store.set({ notice: FRAME_READING });
    const notice = (text: string | undefined) => {
      this.store.set({ notice: text });
      if (text) this.ctx.setTimeout(() => this.store.get().notice === text && this.store.set({ notice: undefined }), 5000);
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
    const time = this.time(video);
    this.store.set({ notice: undefined, pictureRect: pictureRect(video), picturePageLang: lang, picturePage: texts.map(({ text, rows }) => ({ start: time, end: time, text, picture: rows })) });
    this.frameTimer = this.ctx.setInterval(() => {
      if (!still()) return this.clearFrame();
      const rect = pictureRect(video);
      const old = this.store.get().pictureRect;
      if (!old || old.left !== rect.left || old.top !== rect.top || old.width !== rect.width || old.height !== rect.height) this.store.set({ pictureRect: rect });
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

  /** Takes away the clickable words of a frame read on request, or gives up on one still being read. */
  private clearFrame(): void {
    this.frameRead++;
    if (this.store.get().notice === FRAME_READING) this.store.set({ notice: undefined });
    if (this.frameTimer === undefined) return;
    clearInterval(this.frameTimer);
    this.frameTimer = undefined;
    this.store.set({ picturePage: undefined, picturePageLang: undefined, pictureRect: undefined });
  }

  private stopPicture(): void {
    if (!this.picture) return;
    this.picture.stop();
    this.picture = null;
    this.store.set({ pictureRect: undefined, picturePage: undefined, pictureLift: undefined, notice: undefined });
  }

  /** A paused frame may be the first text read: its words need a language before one can be clicked. */
  private takePageLanguage(text: string): void {
    const { track, settings } = this.store.get();
    if (!text || !track || track.lang !== 'und') return;
    let lang = languageOfPicture(track.lang, text);
    if (lang === 'und') {
      lang = settings.spokenLanguage || 'en';
      void this.guessPictureLanguage(text);
    }
    this.setTrack({ ...track, lang }, { trackKey: PICTURE_KEY });
  }

  /** `found` is what the picture says from `time` on, or null if the line is gone. */
  private onPictureLine(time: number, found: PictureText | null): void {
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
      void this.guessPictureLanguage(found.text);
    }
    if (lang !== track.lang) this.setTrack({ ...track, lang, cues }, { trackKey: PICTURE_KEY });
    else this.extendTrack(cues);
    if (cues.length > 0) this.store.set({ notice: undefined });
    this.wake(MOVING_MS);
  }

  private async guessPictureLanguage(text: string): Promise<void> {
    const lang = await detectLanguage(text);
    const { track, trackKey } = this.store.get();
    if (lang && track && trackKey === PICTURE_KEY && lang !== track.lang) this.setTrack({ ...track, lang }, { trackKey: PICTURE_KEY });
  }

  /** Shows the recognised lines. */
  protected showTranscript(): void {
    if (this.transcript) this.setTrack(this.transcript, { trackKey: TRANSCRIPT_KEY, languageGuessed: false });
  }

  /** Called when speech recognition starts, so a site can leave its own tracks alone. */
  protected onTranscriptionStart(): void {}

  /** Called when another tab is transcribed instead of this one. */
  protected onListeningTaken(): void {}

  /** Where this video's recognised lines are saved, or null to not save them (the default). */
  protected transcriptCacheKey(): string | null {
    return null;
  }

  /** Loads the lines saved for this video, unless recognition already started. Says whether it did. */
  protected async restoreTranscript(): Promise<boolean> {
    const key = this.transcriptCacheKey();
    const saved = key && (await loadTranscript(key));
    if (!saved || this.transcript || this.transcriptCacheKey() !== key) return false;
    // Lines saved by an older Glossa can be far longer than a line now gets.
    this.spoken = saved.spoken.flatMap((cue) => splitCue(cue, saved.lang));
    this.transcript = { lang: saved.lang, label: 'Transcribed audio', cues: joinSpokenLines(this.spoken, saved.lang, false) };
    // Speech between saved lines was recognised too (or was silence); only stretches never heard are waited for.
    let from = saved.spoken[0]?.start;
    saved.spoken.forEach((cue, i) => {
      const next = saved.spoken[i + 1];
      if (from !== undefined && (!next || next.start - cue.end > RESTORED_GAP)) {
        this.recognised.addSpan(from, cue.end);
        from = next?.start;
      }
    });
    this.restored = new Set(this.spoken);
    return true;
  }

  /** Shown once listening has stopped, after `stopTranscribing` gave a reason. */
  private stopNotice: string | undefined;

  /** Stops listening but keeps the lines; `notice` says why, in the toolbar, for a few seconds. */
  protected stopTranscribing(notice: string): void {
    this.stopNotice = notice;
    void sendMessage('asrStop', null).catch(() => {});
  }

  /** Forgets the recognised lines and stops listening, e.g. for a different video. */
  protected clearTranscript(): void {
    if (this.transcribing) void sendMessage('asrStop', null).catch(() => {});
    this.transcribing = false;
    this.takingLines = false;
    this.transcript = null;
    this.spoken = [];
    this.restored.clear();
    this.lineArrived = 0;
    this.heard.clear();
    this.replaying = false;
    this.recognised.clear();
    this.recognisingAhead = false;
    this.stopWaiting();
    this.endLiveLine();
    this.store.set({ wordByWord: false });
  }

  /** After the saved transcripts were deleted: forgets this video's lines, and hears again what it had heard. */
  private forgetTranscript(): void {
    if (!this.transcriptCacheKey()) return;
    this.heard.clear();
    this.recognised.clear();
    this.forgetLines();
  }

  /**
   * The lines without those of an earlier visit whose stretch was listened to again, up to `end`. What an older
   * Glossa saved can hold an ad's lines, which would keep the video's own ones out.
   */
  private withoutReheard(end: number): Cue[] {
    if (this.restored.size === 0) return this.spoken;
    return this.spoken.filter((cue) => {
      if (!this.restored.has(cue) || cue.end > end || !this.heard.covers((cue.start + cue.end) / 2)) return true;
      this.restored.delete(cue);
      return false;
    });
  }

  /** Forgets the recognised lines and goes on listening. */
  protected forgetLines(): void {
    this.endLiveLine();
    this.spoken = [];
    if (!this.transcript) return;
    this.transcript = { ...this.transcript, cues: [] };
    if (this.store.get().trackKey === TRANSCRIPT_KEY) this.showTranscript();
  }

  /** Drops the line being recognised, e.g. because its final text arrived. */
  private endLiveLine(): void {
    clearTimeout(this.liveEndTimer);
    this.liveEndTimer = undefined;
    this.liveLine = null;
    this.liveTranslated = '';
    this.liveBefore = '';
    this.livePrevious = undefined;
    this.liveQueued = null;
    this.liveGeneration++;
    this.glossQueue.delete(LIVE_INDEX);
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

  /** Forgets the live line's translation, and one still on its way. */
  private dropLiveTranslation(): void {
    this.liveTranslated = '';
    this.liveQueued = null;
    this.liveGeneration++;
    this.store.set((state) => {
      const next = new Map(state.lineTranslations);
      next.delete(LIVE_INDEX);
      return { lineTranslations: next };
    });
  }

  /** A fresh guess at the line being spoken: settled words become clickable, and get translated. */
  private onPartialText(text: string): void {
    const { trackKey, track } = this.store.get();
    if (trackKey !== TRANSCRIPT_KEY || !track) return;
    // Lines of a later part are there already (after going back, or from an earlier visit): the live line goes after the last one.
    if (this.video && (track.cues.at(-1)?.start ?? 0) > this.time(this.video)) return;
    // The last line ended without text; this is the next one.
    if (this.liveEndTimer !== undefined) this.endLiveLine();
    if (!this.liveLine) {
      this.liveLine = new LiveLine(track.lang);
      // Fast speech is cut mid-sentence: the line then shows and translates the sentence so far.
      this.liveBefore = this.openSentence();
      // The finished line before it stays above, so a quick next sentence doesn't wipe it.
      const previousIndex = track.cues.length - (this.liveBefore ? 2 : 1);
      const previous = track.cues[previousIndex];
      const time = this.video ? this.time(this.video) : 0;
      this.livePrevious = previous && time - previous.end < PREVIOUS_LINE_SECONDS ? previousIndex : undefined;
      if (this.livePrevious !== undefined) this.ensureLineTranslation(this.livePrevious);
    }
    const spoken = text.trim();
    if (this.liveBefore && (startsSpeaker(spoken) || lineLength(this.liveBefore) + lineLength(spoken) > lineLimits(this.liveLineLang()).line)) {
      // Someone else speaks, or it's too long for one line: what was there before moves up, as it will once this one is finished.
      this.liveBefore = '';
      this.livePrevious = track.cues.length - 1;
      this.ensureLineTranslation(this.livePrevious);
      // Its translation moves up with it, instead of standing under the rest.
      this.dropLiveTranslation();
    }
    const before = this.liveBefore;
    const heard = this.liveLine.update(spoken);
    const { settled } = heard;
    const shown = joinText(before, spoken);
    const offset = shown.length - spoken.length;
    this.store.set({
      wordByWord: true,
      live: { cue: { start: 0, end: 0, text: shown }, settledLength: offset + settled.length, previousIndex: this.livePrevious },
    });
    const part = translatablePart(heard, track.lang, this.store.get().settings.translator === 'ai');
    // The start of the sentence ended in a pause, so it's translated even without a comma.
    const translatable = part ? joinText(before, part) : before;
    // A correction can shorten the guess; the translation doesn't go back to less of the line.
    if (!this.liveTranslated.startsWith(translatable)) {
      this.liveTranslated = translatable;
      this.requestLiveTranslation(translatable);
    }
    if (settled) this.requestGloss(LIVE_INDEX, shown, offset + settled.length);
  }

  /** Translates the newest live text, one request at a time and at most every LIVE_TRANSLATE_MS. */
  private requestLiveTranslation(text: string): void {
    this.liveQueued = text;
    if (this.liveBusy) return;
    this.liveBusy = true;
    const next = () => {
      const queued = this.liveQueued;
      this.liveQueued = null;
      if (!queued) {
        this.liveBusy = false;
        return;
      }
      const started = Date.now();
      void this.translateLive(queued).finally(() => {
        this.ctx.setTimeout(next, Math.max(0, LIVE_TRANSLATE_MS - (Date.now() - started)));
      });
    };
    next();
  }

  private liveLineLang(): string {
    return this.store.get().track?.lang ?? '';
  }

  /** The last recognised line, if it ended just now without finishing its sentence. */
  private openSentence(): string {
    const last = this.transcript?.cues.at(-1);
    const time = this.video ? this.time(this.video) : undefined;
    const text = last && unfinished(last.text);
    if (!text || time === undefined || lineLength(text) > lineLimits(this.liveLineLang()).start(text) || time - last.end > SENTENCE_GAP) return '';
    return text;
  }

  /**
   * The recognised lines as shown: those that show up word by word finish the way they were shown. While lines
   * show up word by word, a line past its start length moves up when the next one begins, even in the middle of a
   * sentence. Shorter ones go on in place, so that not every pause starts a new line.
   */
  private joinSpoken(lang: string): Cue[] {
    return joinSpokenLines(this.spoken, lang, !!this.store.get().wordByWord);
  }

  /** Whether there's a translator to ask at all: some browsers have none built in. */
  hasTranslator(): boolean {
    return this.store.get().settings.translator !== 'browser' || isBrowserTranslatorSupported();
  }

  /** The built-in translator lacks `lang`: the browser downloads it at a click, or the viewer in Glossa's settings. */
  private needsPack(lang: string): LineTranslation {
    return downloadsInSettings() ? { state: 'needs-download', lang } : { state: 'needs-click' };
  }

  /** Back from another tab, maybe from Glossa's settings: lines that waited for a download may have a translator now. */
  private retryDownloaded(): void {
    const { lineTranslations, displayIndex } = this.store.get();
    const kept = new Map([...lineTranslations].filter(([, line]) => line.state !== 'needs-download'));
    if (kept.size === lineTranslations.size) return;
    this.store.set({ lineTranslations: kept });
    if (displayIndex >= 0) this.ensureLineTranslation(displayIndex);
  }

  private async translateLive(text: string, clicked = false): Promise<unknown> {
    const { track, settings } = this.store.get();
    const written = this.subtitlesUnderTranscript();
    if (written && this.video) {
      // What the video's subtitles say now, instead of translating the unfinished line.
      const now = this.time(this.video);
      const value = overlappingText(written.cues, now - LIVE_SUBTITLE_SECONDS, now);
      if (value) return this.setLineTranslation(LIVE_INDEX, { state: 'done', value, covers: text });
    }
    if (!track || !settings.enabled || !this.hasTranslator() || settings.translationDisplay === 'hide' || baseLanguage(track.lang) === baseLanguage(settings.nativeLanguage)) {
      return;
    }
    const generation = this.liveGeneration;
    // Only a click may download a language pack.
    if (settings.translator === 'browser' && !clicked) {
      const availability = await this.browserTranslator.availability(track.lang, settings.nativeLanguage);
      if (this.liveGeneration !== generation) return;
      if (availability === 'downloadable' || availability === 'downloading') return this.setLineTranslation(LIVE_INDEX, this.needsPack(track.lang));
    }
    // The previous translation stays on screen until this one arrives, so the line doesn't flicker.
    // The lines before it, without the unfinished one that `text` already starts with.
    const earlier = this.liveBefore ? track.cues.slice(0, -1) : track.cues;
    const now = this.video ? this.time(this.video) : 0;
    const context = subtitleContext([...earlier, { start: now, end: now, text }], earlier.length, { after: 0 });
    return this.translate(text, track.lang, { context }).then(
      (value) => this.liveGeneration === generation && this.setLineTranslation(LIVE_INDEX, { state: 'done', value, covers: text }),
      (error: unknown) =>
        this.liveGeneration === generation && this.setLineTranslation(LIVE_INDEX, { state: 'error', message: errorMessage(error) }),
    );
  }

  /** A cue of the track, or the line being recognised. */
  private cueAt(index: number): Cue | undefined {
    if (index <= PAGE_INDEX) return this.store.get().picturePage?.[PAGE_INDEX - index];
    return index === LIVE_INDEX ? this.store.get().live?.cue : this.store.get().track?.cues[index];
  }

  /** The lines around a card's line. The line being recognised comes after all the others. */
  private contextOf({ cueIndex, sentence }: { cueIndex: number; sentence: string }): ReturnType<typeof subtitleContext> | undefined {
    const cues = this.store.get().track?.cues;
    // Text somewhere in a picture has no lines before and after it.
    if (cueIndex <= PAGE_INDEX) return undefined;
    if (!cues || cueIndex !== LIVE_INDEX) return cues && subtitleContext(cues, cueIndex, CARD_CONTEXT);
    const now = this.video ? this.time(this.video) : 0;
    // The sentence so far may include the last finished line.
    const earlier = this.liveBefore ? cues.slice(0, -1) : cues;
    return subtitleContext([...earlier, { start: now, end: now, text: sentence }], earlier.length, CARD_CONTEXT);
  }

  // -------------------------------------------- listening from the page

  private hearing: AbortController | null = null;
  /** The browser lets Glossa hear the video only after a click in the page. */
  private needsClick = false;
  private listeningCheck: ReturnType<typeof setInterval> | undefined;

  /** Without tab capture, the video's sound goes to the recogniser from here. */
  private async hearVideo(): Promise<void> {
    const send = (audio: { pcm: string; startWall: number } | { error: string }) =>
      void browser.runtime.sendMessage({ glossaPageAudio: true, ...audio } satisfies PageAudio).catch(() => {});
    this.hearing?.abort();
    const { signal } = (this.hearing = new AbortController());
    try {
      // Just started, Glossa finds the video with the page's next frame.
      for (let tries = 0; !this.video && tries < 20; tries++) await new Promise((resolve) => setTimeout(resolve, 100));
      const video = this.video;
      // Of a page's frames, the one with the video.
      if (!video || signal.aborted) return;
      await hearVideo(video, (samples, startWall) => send({ pcm: encodePcm(samples), startWall }), signal, () => {
        this.needsClick = true;
        this.store.set({ notice: CLICK_NOTICE });
      });
      if (this.needsClick && !signal.aborted) this.store.set({ notice: LISTENING_NOTICE });
      this.needsClick = false;
    } catch (error) {
      if (!signal.aborted) send({ error: errorMessage(error) });
    }
  }

  /** Firefox stops Glossa's background page, and the recogniser in it, after half a minute without a message. */
  private keepListening(): void {
    if (!import.meta.env.FIREFOX) return;
    clearInterval(this.listeningCheck);
    this.listeningCheck = this.ctx.setInterval(() => {
      if (!this.transcribing) return clearInterval(this.listeningCheck);
      void sendMessage('asrStatus', null).then(({ tabId }) => {
        if (tabId === null && this.transcribing) this.onAsrEvent({ kind: 'stopped' });
      }, () => {});
    }, 15_000) as unknown as ReturnType<typeof setInterval>;
  }

  protected onAsrEvent(event: AsrEvent): void {
    switch (event.kind) {
      case 'capture':
        void this.hearVideo();
        break;
      case 'loading':
        this.transcribing = true;
        this.keepListening();
        this.replaying = false; // a new recogniser has to be told
        this.clock.record(Date.now(), this.store.get().adShowing ? undefined : this.video ? this.time(this.video) : 0, this.video?.playbackRate ?? 1);
        this.store.set({ notice: event.message });
        break;
      case 'listening': {
        this.transcribing = true;
        this.takingLines = true;
        this.recognisingAhead = !!event.ahead;
        // Lines saved or heard earlier for this video stay, if they're in the same language.
        if (!this.transcript) this.spoken = [];
        else if (baseLanguage(this.transcript.lang) !== baseLanguage(event.language)) {
          // Recognised as another language, it has to be heard again.
          this.spoken = [];
          this.heard.clear();
          this.recognised.clear();
        }
        this.transcript = { lang: event.language, label: 'Transcribed audio', cues: this.joinSpoken(event.language) };
        this.onTranscriptionStart();
        this.showTranscript();
        this.store.set({ notice: this.needsClick ? CLICK_NOTICE : LISTENING_NOTICE });
        break;
      }
      case 'lines':
      case 'cues': {
        if (!this.transcript || !this.takingLines) break;
        const draft = this.store.get().lineTranslations.get(LIVE_INDEX);
        this.endLiveLine();
        const added = event.kind === 'cues' ? event.cues : placeSpokenLines(event.lines, this.clock);
        if (added.length === 0) break; // said in an ad
        const known = event.kind === 'lines' ? this.withoutReheard(added.at(-1)!.end) : this.spoken;
        this.spoken = addTranscribedCues(known, added);
        if (this.video) this.lineArrived = this.time(this.video);
        const cues = this.joinSpoken(this.transcript.lang);
        this.transcript = { ...this.transcript, cues };
        const cacheKey = this.transcriptCacheKey();
        if (cacheKey) void saveTranscript(cacheKey, { lang: this.transcript.lang, spoken: this.spoken }).catch(() => {});
        // The live line's translation stands in for the finished line's until that arrives.
        if (event.kind === 'lines' && draft?.state === 'done' && cues.length > 0) this.drafts.set(cues.length - 1, { draft: draft.value, covers: draft.covers });
        if (this.store.get().trackKey === TRANSCRIPT_KEY) {
          this.extendTrack(cues);
          this.translateAhead();
          // The finished line keeps the live line's gloss and gets its last piece.
          if (event.kind === 'lines' && cues.length > 0) this.requestGloss(cues.length - 1, cues.at(-1)!.text);
          this.store.set({ notice: undefined });
          // It takes the live line's place at once: until the next frame, no line or an older one would show.
          const ad = this.store.get().adShowing;
          if (event.kind === 'lines' && this.video && !ad) this.showLineAt(this.video, this.time(this.video));
          // A recognised line arrives after it was spoken, so "pause after every line" pauses when it arrives.
          const video = this.video;
          if (event.kind === 'lines' && this.store.get().settings.autoPause && video && !ad && !video.paused && cues.length > 0) {
            video.pause();
            this.autoPausedIndex = cues.length - 1;
          }
        }
        break;
      }
      case 'transcribed':
        for (const { start, end } of event.spans) this.recognised.addSpan(start, end);
        break;
      case 'partial':
        if (this.replaying) break;
        if (event.text) this.onPartialText(event.text);
        else if (this.store.get().live && this.liveEndTimer === undefined) {
          this.liveEndTimer = this.ctx.setTimeout(() => this.endLiveLine(), LIVE_HOLD_MS);
        }
        break;
      case 'error':
        this.transcribing = false;
        this.hearing?.abort();
        this.recognisingAhead = false;
        this.stopWaiting();
        this.endLiveLine();
        // The viewer didn't ask for it, so the site's subtitles stay on screen.
        if (this.startedByItself) this.store.set({ notice: (this.stopNotice = event.message) });
        else this.store.set({ status: 'error', error: event.message, notice: undefined });
        break;
      case 'stopped': {
        this.transcribing = false;
        this.startedByItself = false;
        if (event.taken) this.onListeningTaken();
        this.hearing?.abort();
        this.recognisingAhead = false;
        this.stopWaiting();
        this.endLiveLine();
        const notice = this.stopNotice;
        this.stopNotice = undefined;
        this.store.set({ notice });
        if (notice) this.ctx.setTimeout(() => this.store.get().notice === notice && this.store.set({ notice: undefined }), 10_000);
        break;
      }
    }
  }

  /** Corrects the current track's language. Only offered where `languageGuessed` is set. */
  setTrackLanguage(_lang: string): void {}

  /** Called after the native language changed; YouTube reloads its translated track. */
  protected onNativeLanguageChanged(): void {
    this.forgetTranslations();
    this.store.set({ lineTranslations: new Map() });
    this.resetGlosses();
    this.translateAround(this.store.get().displayIndex);
  }

  protected onEnabledChanged(_enabled: boolean): void {}

  private onSettingsChanged(settings: Settings): void {
    const previous = this.store.get().settings;
    this.store.set({ settings });
    if (settings.nativeLanguage !== previous.nativeLanguage) this.onNativeLanguageChanged();
    else if (settings.translator !== previous.translator || JSON.stringify(settings.ai) !== JSON.stringify(previous.ai)) {
      this.forgetTranslations();
      this.store.set({ lineTranslations: new Map() });
      this.resetGlosses();
      this.translateAround(this.store.get().displayIndex);
    } else if (settings.sourceGloss !== previous.sourceGloss || settings.translationDisplay !== previous.translationDisplay) {
      this.translateAround(this.store.get().displayIndex);
    }
    if (settings.enabled !== previous.enabled) {
      this.onEnabledChanged(settings.enabled);
      if (!settings.enabled) this.stopPlaybackHold();
    }
  }

  // ----------------------------------------------------------------- tracks

  /** Shows a new track (or none), starting over with its translations. */
  protected setTrack(track: SubtitleTrack | undefined, patch: Partial<OverlayState> = {}): void {
    // The page says which language it is, and AI models are told so.
    if (track && !/^[\w-]{1,35}$/.test(track.lang)) track = { ...track, lang: 'und' };
    if (patch.trackKey !== undefined && patch.trackKey !== PICTURE_KEY) this.stopPicture();
    if (patch.trackKey !== undefined && patch.trackKey !== this.store.get().trackKey) this.clearFrame();
    // Another track has other lines; more lines of the same one leave the panel as it is.
    if (patch.trackKey !== undefined && patch.trackKey !== this.store.get().trackKey) this.closeAsk();
    this.trackGeneration++;
    this.autoPausedIndex = -1;
    this.drafts.clear();
    this.forgetTranslations();
    this.glossQueue.clear();
    if (track?.lang !== this.store.get().track?.lang) this.glossCache.clear();
    this.store.set({
      status: !track ? 'idle' : track.cues.length > 0 ? 'ready' : 'no-subtitles',
      error: undefined,
      track,
      translationTrack: undefined,
      lineTranslations: new Map(),
      glosses: new Map(),
      displayIndex: -1,
      lineIndex: -1,
      reachedIndex: -1,
      card: undefined,
      picking: undefined,
      ...patch,
    });
  }

  /**
   * Updates the current track's lines, for players that add them as the video loads. If only new lines
   * were added at the end, everything shown so far stays; otherwise the track starts over.
   */
  protected extendTrack(cues: Cue[]): void {
    const { track } = this.store.get();
    if (!track) return;
    const old = track.cues;
    const same = (i: number) => cues[i]?.start === old[i]!.start && cues[i]?.text === old[i]!.text;
    let kept = 0;
    while (kept < old.length && same(kept)) kept++;
    // New lines at the end, or the last line grew (a sentence went on): what's translated before it stays.
    if (cues.length >= old.length && kept >= old.length - 1) {
      this.store.set((state) => ({
        track: { ...track, cues },
        status: cues.length > 0 ? 'ready' : 'no-subtitles',
        lineTranslations: new Map([...state.lineTranslations].filter(([index, line]) => {
          // A line that grew shows its old translation until the new one arrives.
          if (index >= kept && line.state === 'done' && !this.drafts.has(index)) this.drafts.set(index, { draft: line.value, covers: old[index]!.text });
          return index < kept || index === LIVE_INDEX;
        })),
        glosses: new Map([...state.glosses].filter(([index]) => index < kept || index === LIVE_INDEX)),
      }));
      if (kept < old.length) this.translateAround(this.store.get().displayIndex);
    } else this.setTrack({ ...track, cues }, { translationTrack: this.store.get().translationTrack });
  }

  /**
   * Translates the lines from the playhead to TRANSLATE_AHEAD_SECONDS ahead, nearest first, so a line
   * transcribed ahead (look-ahead) is translated before it shows instead of waiting for the model then.
   */
  private translateAhead(): void {
    const cues = this.store.get().track?.cues ?? [];
    const time = this.video ? this.time(this.video) : 0;
    for (let i = Math.max(0, findCueIndexAtOrBefore(cues, time)); i < cues.length && cues[i]!.start < time + TRANSLATE_AHEAD_SECONDS; i++) {
      this.ensureLineTranslation(i);
    }
  }

  /** Drops requests still waiting or on their way, e.g. for another track or translator. */
  private forgetTranslations(): void {
    this.translationGeneration++;
    this.lineQueue.clear();
    this.lookedAheadAt = -Infinity;
    this.aheadRetryAt = 0;
  }

  /** The line on screen, or the next one between lines. */
  private currentLine(): number {
    const { displayIndex, track } = this.store.get();
    if (displayIndex !== -1 || !track) return displayIndex;
    return findCueIndexAtOrBefore(track.cues, this.video ? this.time(this.video) : 0) + 1;
  }

  /** While the video plays, translates the next lines of a subtitle track before they show. */
  private translateNextLines(time: number): void {
    if (Math.abs(time - this.lookedAheadAt) < 1) return;
    this.lookedAheadAt = time;
    const { track, lineTranslations, settings } = this.store.get();
    if (!track || Date.now() < this.aheadRetryAt) return;
    const { cues } = track;
    const first = Math.max(0, findCueIndexAtOrBefore(cues, time));
    if (settings.translator !== 'ai') {
      for (let i = first; i < cues.length && cues[i]!.start < time + NEXT_LINES_SECONDS; i++) this.ensureLineTranslation(i);
      return;
    }
    let next = first;
    while (next < cues.length && cues[next]!.start < time + NEXT_LINES_SECONDS && lineTranslations.has(next)) next++;
    if (next < cues.length && cues[next]!.start < time + NEXT_LINES_SECONDS) {
      for (let i = next; i < Math.min(cues.length, next + LINES_TOGETHER) && cues[i]!.start < time + TOGETHER_SECONDS; i++) this.ensureLineTranslation(i);
    }
    // Lines left behind by a jump would hold up the ones needed now.
    this.clearLineTranslations(this.lineQueue.keepOnly(first, findCueIndexAtOrBefore(cues, time + TOGETHER_SECONDS) + 1));
  }

  private clearLineTranslations(indexes: readonly number[]): void {
    if (indexes.length === 0) return;
    this.store.set((state) => {
      const lineTranslations = new Map(state.lineTranslations);
      for (const index of indexes) lineTranslations.delete(index);
      return { lineTranslations };
    });
  }

  /** Translates the line on screen and the next one, if needed. */
  protected translateAround(index: number): void {
    this.ensureLineTranslation(index);
    this.ensureLineTranslation(index + 1);
    const cue = this.store.get().track?.cues[index];
    if (cue) this.requestGloss(index, cue.text);
  }

  // --------------------------------------------------------------- playback

  private readonly tick = (): void => {
    const video = this.updateFrame();
    this.video = video;
    // An ad plays in the same video element, with its own times.
    const ad = this.store.get().adShowing;
    if (this.transcribing && video) this.sampleClock(video, ad);
    if (this.recognisingAhead && this.transcribing && video && !ad) this.sendPlayhead(this.time(video));
    // Listening resumes a little before the heard part ends, so the recogniser has the start of the next line.
    const replaying = this.transcribing && !!video && (ad || this.heard.covers(this.time(video), REPLAY_MARGIN));
    if (replaying !== this.replaying) {
      this.replaying = replaying;
      if (replaying) this.endLiveLine();
      void sendMessage('asrHold', { hold: replaying }).catch(() => {});
    }

    const state = this.store.get();
    if (ad) this.stopWaiting();
    else if (video && state.track && state.active && state.settings.enabled) {
      const cues = state.track.cues;
      const time = this.time(video);
      const active = findActiveCueIndex(cues, time);

      const paused = this.autoPausedIndex;
      if (paused !== -1 && (!cues[paused] || time < cues[paused].start - 0.05)) this.autoPausedIndex = -1; // viewer went back
      if (
        state.settings.autoPause &&
        !video.paused &&
        active !== -1 &&
        active !== this.autoPausedIndex &&
        cues[active]!.end - time < AUTO_PAUSE_LEAD
      ) {
        video.pause();
        this.autoPausedIndex = active;
      }

      // The viewer resumed playback (space bar, clicking the video…) while a card was open or a word picked.
      if ((state.card || state.picking) && !video.paused) this.stopPlaybackHold();

      this.waitForLine(video, cues, time);

      // The viewer played on with the panel open.
      if (!video.paused) this.closeAsk(false);
      this.showLineAt(video, time);
      if (!video.paused) this.translateNextLines(time);
    }

    const rest = performance.now() < this.everyFrameUntil ? 0 : this.restTime(video);
    if (rest === 0) return this.nextFrame();
    this.restTimer = window.setTimeout(() => {
      this.restTimer = undefined;
      this.nextFrame();
    }, rest);
  };

  /** Notes which part of the video plays now, regularly and at once after a jump or where an ad starts or ends. */
  private sampleClock(video: HTMLVideoElement, ad: boolean): void {
    const now = performance.now();
    const time = this.time(video);
    const last = this.lastClockSample;
    const due = !video.paused && (now - last.at > CLOCK_INTERVAL_MS || Math.abs(time - last.time) > 1);
    if (!due && ad === last.ad) return;
    this.lastClockSample = { at: now, time, ad };
    this.clock.record(Date.now(), ad ? undefined : time, video.playbackRate);
    // Where an ad just ended, the player can still be at the ad's time.
    if (!ad && !last.ad) this.heard.add(time);
  }

  /** Puts the line on screen that belongs there at `time`. */
  private showLineAt(video: HTMLVideoElement, time: number): void {
    const state = this.store.get();
    const cues = state.track?.cues ?? [];
    const lineIndex = findCueIndexAtOrBefore(cues, time);
    let display = findActiveCueIndex(cues, time);
    const heardLive = state.trackKey === TRANSCRIPT_KEY && this.transcribing;
    // A line read from the picture ends when the picture no longer shows it: its words would lie over nothing.
    const linger = heardLive ? TRANSCRIPT_LINGER_SECONDS : state.trackKey === PICTURE_KEY ? 0 : LINGER_SECONDS;
    if (display === -1 && lineIndex !== -1) {
      // A slow computer can recognise the last line so late that its time is over: it's shown from then on.
      const late = heardLive && lineIndex === cues.length - 1 && time >= this.lineArrived;
      if (time - (late ? Math.max(cues[lineIndex]!.end, this.lineArrived) : cues[lineIndex]!.end) < linger) display = lineIndex;
    }
    if (display === state.displayIndex && lineIndex === state.lineIndex) return;
    this.store.set({ displayIndex: display, lineIndex, reachedIndex: Math.max(state.reachedIndex, lineIndex) });
    if (display !== state.displayIndex) this.translateAround(display);
  }

  /**
   * How long nothing on screen can be due to change, in milliseconds; 0 looks again with the next frame. Asking
   * for every frame keeps the browser drawing even where nothing plays. What isn't foreseen here calls `wake`.
   */
  private restTime(video: HTMLVideoElement | null): number {
    // Playback stops for a line that isn't ready, and goes on, to the frame.
    if (this.recognisingAhead && this.transcribing) return 0;
    const { track, active, settings } = this.store.get();
    if (!video || video.paused || !active || !settings.enabled || !(track || this.transcribing)) return REST_MS;
    const time = this.time(video);
    const next = nextCueChange(track?.cues ?? [], time, settings.autoPause ? AUTO_PAUSE_LEAD : 0);
    const due = ((next - time) / (video.playbackRate || 1)) * 1000 - FRAME_MS;
    return due <= FRAME_MS ? 0 : Math.min(due, PLAYING_REST_MS);
  }

  /** Tells the recogniser where the video is, so it reads and recognises the audio ahead of it (a video file is read from here). */
  private sendPlayhead(time: number): void {
    const now = performance.now();
    const last = this.lastPlayhead;
    if (now - last.at < PLAYHEAD_INTERVAL_MS && Math.abs(time - last.time) < 2) return;
    this.lastPlayhead = { at: now, time };
    const jumped = time < last.time - 1 || time > last.time + PLAYHEAD_JUMP;
    void browser.runtime.sendMessage({ glossaPlayhead: true, time, restart: jumped && this.keepsAheadAudio } satisfies AheadPlayhead).catch(() => {});
    this.onPlayhead(time, jumped);
  }

  /** The player's audio is kept here and sent from here, so after a jump the recogniser starts over. */
  protected readonly keepsAheadAudio: boolean = false;

  /** While look-ahead listens, each time the recogniser is told where the video is. */
  protected onPlayhead(_time: number, _jumped: boolean): void {}

  /** Whether a live stream plays; there is nothing to wait for at the live edge. */
  protected isLiveVideo(video: HTMLVideoElement): boolean {
    return video.duration === Infinity;
  }

  /**
   * The readiness pause (#44): with look-ahead, pauses briefly (ReadinessGate) when the speech just ahead
   * isn't recognised yet, or the line about to show is still being translated, then plays on.
   */
  private waitForLine(video: HTMLVideoElement, cues: Cue[], time: number): void {
    const { settings, trackKey, card, picking, hovering } = this.store.get();
    const on =
      settings.waitForLines && this.recognisingAhead && this.transcribing && trackKey === TRANSCRIPT_KEY && !card && !picking && !hovering && !this.isLiveVideo(video);
    if (!on) return this.stopWaiting();
    const action = this.readiness.update(performance.now(), time, this.lineReady(cues, time), !video.paused);
    if (action === 'pause') {
      video.pause();
      this.store.set({ notice: WAITING_NOTICE });
    } else if (action === 'resume') {
      void video.play();
      this.store.set({ notice: undefined });
    } else if (!this.readiness.waiting && this.store.get().notice === WAITING_NOTICE) this.store.set({ notice: undefined });
  }

  private lineReady(cues: Cue[], time: number): boolean {
    if (!this.recognised.covers(time, READY_LEAD)) return false;
    const next = findActiveCueIndex(cues, time + READY_LEAD);
    const line = next === -1 ? undefined : this.store.get().lineTranslations.get(next);
    return line?.state !== 'loading' || !!line.draft || !!this.translationFromTrack(next);
  }

  /** Drops a readiness wait without playing; whoever paused next (a card, the mouse) then owns the pause. */
  private stopWaiting(): void {
    if (!this.readiness.waiting && this.store.get().notice !== WAITING_NOTICE) return;
    this.readiness.cancel();
    this.store.set({ notice: undefined });
  }

  /** Playing, or held by a readiness wait, which a card or the mouse then takes over (and resumes from). */
  private playingOrWaiting(video: HTMLVideoElement): boolean {
    const waiting = this.readiness.waiting;
    if (waiting) this.stopWaiting();
    return !video.paused || waiting;
  }

  private seekToCue(index: number): void {
    const cues = this.store.get().track?.cues;
    const video = this.video;
    const cue = cues?.[index];
    if (!cue || !video) return;
    this.stopPlaybackHold();
    this.autoPausedIndex = -1;
    this.seek(video, cue.start + 0.01);
    void video.play();
  }

  previousLine(): void {
    const { track } = this.store.get();
    if (!track || !this.video) return;
    const time = this.time(this.video);
    const active = findActiveCueIndex(track.cues, time);
    const target = active !== -1 ? active - 1 : findCueIndexAtOrBefore(track.cues, time);
    this.seekToCue(Math.max(target, 0));
  }

  replayLine(): void {
    const { track } = this.store.get();
    if (!track || !this.video) return;
    const time = this.time(this.video);
    const active = findActiveCueIndex(track.cues, time);
    const target = active !== -1 ? active : findCueIndexAtOrBefore(track.cues, time);
    this.seekToCue(Math.max(target, 0));
  }

  nextLine(): void {
    const { track } = this.store.get();
    if (!track || !this.video) return;
    const target = findCueIndexAtOrBefore(track.cues, this.time(this.video)) + 1;
    if (target < track.cues.length) this.seekToCue(target);
  }

  // ------------------------------------------------------- the list of all lines

  /** Whether the overlay has a list of all lines. Where lines are only heard live, `openHistory` does that job. */
  readonly hasLineList: boolean = false;
  /** What had the focus before the list opened. */
  private focusBeforeList: Element | null = null;
  private listWantsFocus = false;
  /** Set while the list is shown: takes a key pressed in it, and says whether it did. */
  onListKey?: (event: KeyboardEvent, target: Element) => boolean;

  /** Opens or closes the list. Opened with the keyboard, it takes the focus. */
  toggleList(byKeyboard = false): void {
    const { listOpen, card } = this.store.get();
    if (listOpen) {
      if (card?.anchor.listRow) this.closeCard();
      this.leaveList();
    } else {
      this.stopPicking();
      this.closeAsk(false);
      this.focusBeforeList = document.activeElement;
      this.listWantsFocus = byKeyboard;
    }
    this.store.set({ listOpen: !listOpen });
  }

  /** Whether the list, just drawn, should take the focus. */
  takeListFocus(): boolean {
    const wanted = this.listWantsFocus;
    this.listWantsFocus = false;
    return wanted;
  }

  /** Gives the focus back to the page if the list has it. */
  leaveList(): void {
    this.giveFocusBack(this.focusBeforeList, '.glossa-list');
  }

  jumpToLine(index: number): void {
    this.seekToCue(index);
  }

  togglePlaying(): void {
    if (this.video?.paused) void this.video.play();
    else this.video?.pause();
  }

  toggleHideUpcoming(): void {
    void updateSettings({ hideUpcoming: !this.store.get().settings.hideUpcoming });
  }

  hoverStart(): void {
    window.clearTimeout(this.hoverEndTimer);
    this.hoverEndTimer = undefined;
    const { settings, card, picking, hovering } = this.store.get();
    if (hovering) return;
    this.store.set({ hovering: true });
    const video = this.video;
    if (settings.pauseOnHover && !card && !picking && video && this.playingOrWaiting(video)) {
      video.pause();
      this.pausedByHover = true;
    }
  }

  hoverEnd(): void {
    window.clearTimeout(this.hoverEndTimer);
    this.hoverEndTimer = this.ctx.setTimeout(() => {
      this.hoverEndTimer = undefined;
      this.store.set({ hovering: false });
      const { card, picking } = this.store.get();
      if (this.pausedByHover && !card && !picking && !this.store.get().askOpen) void this.video?.play();
      this.pausedByHover = false;
    }, HOVER_GRACE_MS);
  }

  // ----------------------------------------------------------- translations

  /**
   * `extra` carries the line a word is in and the lines around it; AI models and DeepL use them
   * to pick the meaning that fits.
   */
  private translate(text: string, from: string, extra?: Pick<TranslationRequest, 'sentence' | 'context'>): Promise<string> {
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
    return sendMessage('translate', request);
  }

  // ---------------------------------------------------------------- glosses

  /**
   * Whether lines get a source-order gloss (#46): transcribed Japanese, Korean or Hindi, with the setting on. Only
   * an AI model sees the sentence around a piece; other translators turn a piece alone into nonsense
   * (私も → "me too, too, too, too").
   */
  private glossesWanted(): boolean {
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

  private glossKey(chunk: string): string {
    return `${this.store.get().settings.nativeLanguage}|${chunk}`;
  }

  /** Forgets every gloss, e.g. after the translator changed. */
  private resetGlosses(): void {
    this.glossCache.clear();
    this.glossQueue.clear();
    this.glossRetryAt = 0;
    this.store.set({ glosses: new Map() });
  }

  /**
   * Glosses a line piece by piece in the speaker's order: while it's spoken (`settledLength` given),
   * its settled pieces; once it's finished, all of them. Pieces glossed before show at once.
   */
  private requestGloss(index: number, text: string, settledLength?: number): void {
    if (!this.glossesWanted()) return;
    const { settings, lineTranslations } = this.store.get();
    // A finished line's gloss is hidden once its translation is there, unless it's always shown.
    if (index !== LIVE_INDEX && settings.sourceGloss === 'pending' && lineTranslations.get(index)?.state === 'done') return;
    if (!this.showGloss(index, text, settledLength)) {
      this.glossQueue.set(index, { text, settledLength });
      void this.runGlossQueue();
    }
  }

  /** Shows the pieces of a line glossed so far, in order. Says whether all of them are. */
  private showGloss(index: number, text: string, settledLength?: number): boolean {
    const lang = this.store.get().track?.lang;
    if (!lang) return true;
    const chunks = settledGlossChunks(text, lang, settledLength);
    const pieces: GlossPiece[] = [];
    for (const chunk of chunks) {
      const gloss = this.glossCache.get(this.glossKey(chunk));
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
  private async runGlossQueue(): Promise<void> {
    if (this.glossBusy || Date.now() < this.glossRetryAt) return;
    this.glossBusy = true;
    try {
      while (this.glossQueue.size > 0) {
        const index = this.glossQueue.has(LIVE_INDEX) ? LIVE_INDEX : this.glossQueue.keys().next().value!;
        const job = this.glossQueue.get(index)!;
        this.glossQueue.delete(index);
        const lang = this.store.get().track?.lang;
        if (!lang || !this.glossesWanted()) continue;
        const chunks = settledGlossChunks(job.text, lang, job.settledLength);
        const first = chunks.findIndex((chunk) => !this.glossCache.has(this.glossKey(chunk)));
        if (first === -1) {
          this.showGloss(index, job.text, job.settledLength);
          continue;
        }
        const missing = [...new Set(chunks.slice(first).filter((chunk) => !this.glossCache.has(this.glossKey(chunk))))];
        const before = chunks.slice(0, first).join(baseLanguage(lang) === 'ja' ? '' : ' ');
        const generation = index === LIVE_INDEX ? this.liveGeneration : this.trackGeneration;
        let glosses: string[];
        try {
          glosses = await sendMessage('gloss', { chunks: missing, from: lang, to: this.store.get().settings.nativeLanguage, before: before || undefined });
        } catch {
          this.glossRetryAt = Date.now() + GLOSS_RETRY_MS;
          this.glossQueue.clear();
          break;
        }
        if (this.store.get().track?.lang !== lang) continue;
        if (this.glossCache.size > GLOSS_CACHE_SIZE) this.glossCache.clear();
        // A piece the model left out shows as "…" instead of being asked for again with every word.
        missing.forEach((chunk, i) => this.glossCache.set(this.glossKey(chunk), glosses[i]?.trim() ?? ''));
        if (generation === (index === LIVE_INDEX ? this.liveGeneration : this.trackGeneration)) {
          this.showGloss(index, job.text, job.settledLength);
        }
      }
    } finally {
      this.glossBusy = false;
    }
  }

  private setLineTranslation(index: number, value: LineTranslation): void {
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
  prefersOwnTranslator(): boolean {
    // Under transcribed lines, the video's own subtitles are what a person wrote for this sound.
    if (this.subtitlesUnderTranscript()) return false;
    const { translator } = this.store.get().settings;
    return translator === 'ai' || translator === 'deepl';
  }

  private subtitlesUnderTranscript(): SubtitleTrack | undefined {
    const { trackKey, translationTrack } = this.store.get();
    return trackKey === TRANSCRIPT_KEY ? translationTrack : undefined;
  }

  /** Translation of a line from the translated track, if there is one. */
  translationFromTrack(index: number): string | undefined {
    const { track, translationTrack } = this.store.get();
    const cue = track?.cues[index];
    if (!cue || !translationTrack) return undefined;
    if (this.subtitlesUnderTranscript()) return overlappingText(translationTrack.cues, cue.start, cue.end);
    return findBestOverlap(translationTrack.cues, cue.start, cue.end)?.text;
  }

  /** A line's translation, as far as there is one; asks for nothing. */
  translationOf(index: number): string | undefined {
    const line = this.store.get().lineTranslations.get(index);
    const own = line?.state === 'done' ? line.value : undefined;
    return this.prefersOwnTranslator() ? (own ?? this.translationFromTrack(index)) : (this.translationFromTrack(index) ?? own);
  }

  /** Translates a line ourselves when the translated track doesn't cover it. */
  private ensureLineTranslation(index: number): void {
    const { track, settings, lineTranslations } = this.store.get();
    const cue = track?.cues[index];
    if (!track || !cue || !settings.enabled || settings.translationDisplay === 'hide') return;
    if (baseLanguage(track.lang) === baseLanguage(settings.nativeLanguage)) return;
    if (!this.prefersOwnTranslator() && (this.translationTrackPending || this.translationFromTrack(index))) return;
    if (lineTranslations.has(index)) return;

    if (settings.translator === 'browser') {
      if (!isBrowserTranslatorSupported()) return;
      const generation = this.trackGeneration;
      this.setLineTranslation(index, { state: 'loading', ...this.drafts.get(index) });
      void this.browserTranslator.availability(track.lang, settings.nativeLanguage).then((availability) => {
        if (this.trackGeneration !== generation) return;
        if (availability === 'available') this.translateLine(index, track.lang, cue);
        else if (availability === 'unavailable') {
          this.setLineTranslation(index, {
            state: 'error',
            message: 'The built-in translator doesn’t support this language pair.',
          });
        } else this.setLineTranslation(index, this.needsPack(track.lang));
      });
      return;
    }
    this.translateLine(index, track.lang, cue);
  }

  /** For the "translate" button shown when a click is needed or a previous attempt failed. */
  translateLineNow(index: number): void {
    const { track } = this.store.get();
    const cue = track?.cues[index];
    if (index === LIVE_INDEX) void this.translateLive(this.liveTranslated, true);
    else if (track && cue) this.translateLine(index, track.lang, cue);
  }

  private translateLine(index: number, lang: string, cue: Cue): void {
    const draft = this.drafts.get(index);
    this.drafts.delete(index);
    this.setLineTranslation(index, { state: 'loading', ...draft });
    if (this.store.get().settings.translator === 'ai') return this.lineQueue.add(index);
    const current = this.stillWanted(index, cue);
    this.translate(cue.text, lang, { context: subtitleContext(this.store.get().track?.cues ?? [], index) }).then(
      (value) => {
        if (!current()) return;
        this.setLineTranslation(index, { state: 'done', value });
        this.afterDownload();
      },
      (error: unknown) => {
        if (current()) this.setLineTranslation(index, { state: 'error', message: errorMessage(error) });
      },
    );
  }

  /** Whether a reply for this line can still be shown. A line can grow into a longer sentence; a reply for its old text is dropped. */
  private stillWanted(index: number, cue: Cue): () => boolean {
    const generation = this.translationGeneration;
    return () => this.translationGeneration === generation && this.store.get().track?.cues[index]?.text === cue.text;
  }

  /** Once a language pack is there, the other lines that waited for a click no longer need one. */
  private afterDownload(): void {
    const { lineTranslations, displayIndex } = this.store.get();
    const waiting = [...lineTranslations].filter(([, line]) => line.state === 'needs-click').map(([index]) => index);
    if (waiting.length === 0) return;
    this.clearLineTranslations(waiting);
    this.translateAround(displayIndex);
  }

  /** Translates lines that follow each other with the AI model, in one request if there are several. */
  private async translateTogether(indexes: number[]): Promise<void> {
    const { track, settings } = this.store.get();
    const cues = track?.cues ?? [];
    const lines = indexes.flatMap((index) => (cues[index] ? [{ index, cue: cues[index], current: this.stillWanted(index, cues[index]) }] : []));
    if (!track || lines.length === 0) return;
    const show = (i: number, translation: LineTranslation) => {
      if (lines[i]!.current()) this.setLineTranslation(lines[i]!.index, translation);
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
        const values = await sendMessage('translateLines', request);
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
          this.clearLineTranslations([index]);
          this.aheadRetryAt = Date.now() + AHEAD_RETRY_MS;
        }
      });
    }
  }

  // ------------------------------------------------------------------ cards

  private pauseForCard(): void {
    const { card, picking, askOpen } = this.store.get();
    if (card || picking || askOpen) return; // already paused
    const video = this.video;
    if (video && this.playingOrWaiting(video)) {
      video.pause();
      this.resumeAfterCard = true;
    } else {
      this.resumeAfterCard = this.pausedByHover;
    }
    this.pausedByHover = false;
  }

  private updateCard(id: number, patch: Partial<CardState>): void {
    const card = this.store.get().card;
    if (card?.id === id) this.store.set({ card: { ...card, ...patch } });
  }

  openWordCard(word: string, cueIndex: number, anchor: CardAnchor, wordStart?: number): void {
    const { track, settings } = this.store.get();
    const cue = this.cueAt(cueIndex);
    if (!track || !cue) return;

    this.pauseForCard();
    const id = ++this.cardSequence;
    const lang = (cueIndex <= PAGE_INDEX ? this.store.get().picturePageLang : undefined) ?? track.lang;
    const needsTranslation = baseLanguage(lang) !== baseLanguage(settings.nativeLanguage);
    this.store.set({
      askOpen: false,
      card: {
        id,
        kind: 'word',
        word,
        wordStart,
        cueIndex,
        sentence: cue.text,
        lang,
        anchor,
        translation: needsTranslation ? { state: 'loading' } : { state: 'idle' },
        entries: { state: 'loading' },
        explanation: { state: 'idle' },
      },
    });

    if (needsTranslation) {
      if (settings.translator === 'browser' && !isBrowserTranslatorSupported()) {
        this.updateCard(id, {
          translation: {
            state: 'error',
            message: 'This browser has no built-in translator. Choose another translator in Glossa’s settings.',
          },
        });
      } else {
        this.translate(word, lang, { sentence: cue.text, context: this.contextOf({ cueIndex, sentence: cue.text }) }).then(
          (value) => this.updateCard(id, { translation: { state: 'done', value } }),
          (error: unknown) => {
            // Without the download, the check below says what to do.
            const current = this.store.get().card?.translation;
            if (!(current?.state === 'error' && current.page)) this.updateCard(id, { translation: { state: 'error', message: errorMessage(error) } });
          },
        );
        if (settings.translator === 'browser') {
          void this.browserTranslator.availability(lang, settings.nativeLanguage).then((availability) => {
            const current = this.store.get().card;
            if (current?.id !== id || current.translation.state === 'done') return;
            if (availability === 'downloadable' || availability === 'downloading') {
              this.updateCard(id, {
                translation: downloadsInSettings()
                  ? { state: 'error', message: `${languageName(lang)} isn’t downloaded for the built-in translator yet.`, page: downloadPage(lang) }
                  : { state: 'loading', message: 'Downloading the language pack (only needed once)…' },
              });
            }
          });
        }
      }
    }

    sendMessage('lookup', { word, lang, to: settings.nativeLanguage }).then(
      (value) => this.updateCard(id, { entries: { state: 'done', value } }),
      (error: unknown) => this.updateCard(id, { entries: { state: 'error', message: errorMessage(error) } }),
    );
  }

  /** Defines the card's word with the AI model, when the dictionary had no entry or failed. */
  lookupWithAi(): void {
    const { card } = this.store.get();
    if (!card) return;
    const id = card.id;
    this.updateCard(id, { aiLookup: true, entries: { state: 'loading' } });
    sendMessage('lookupAi', { word: card.word, lang: card.lang }).then(
      (value) => this.updateCard(id, { entries: { state: 'done', value } }),
      (error: unknown) => this.updateCard(id, { entries: { state: 'error', message: errorMessage(error) } }),
    );
  }

  /** Opens a card explaining the whole line with AI, or as much as was understood of the line being recognised. */
  openLineCard(cueIndex: number, anchor: CardAnchor): void {
    const { track } = this.store.get();
    const cue = this.cueAt(cueIndex);
    if (!track || !cue) return;
    this.pauseForCard();
    const id = ++this.cardSequence;
    const translation = this.translationOf(cueIndex);
    this.store.set({
      askOpen: false,
      card: {
        id,
        kind: 'sentence',
        word: '',
        cueIndex,
        sentence: cue.text,
        lang: track.lang,
        anchor,
        translation: translation ? { state: 'done', value: translation } : { state: 'idle' },
        entries: { state: 'idle' },
        explanation: { state: 'idle' },
      },
    });
    this.explainCard();
  }

  explainCard(): void {
    const { card, settings } = this.store.get();
    if (!card) return;
    const shared = {
      sentence: card.sentence,
      lang: card.lang,
      explainIn: settings.nativeLanguage,
      context: this.contextOf(card),
    };
    const request: ExplainRequest =
      card.kind === 'word' ? { kind: 'word', word: card.word, ...shared } : { kind: 'sentence', ...shared };
    const id = card.id;
    this.updateCard(id, { explanation: { state: 'loading' } });
    sendMessage('explain', request).then(
      (value) => this.updateCard(id, { explanation: { state: 'done', value } }),
      (error: unknown) => this.updateCard(id, { explanation: { state: 'error', message: errorMessage(error) } }),
    );
  }

  closeCard(resume = true): void {
    if (!this.store.get().card) return;
    this.store.set({ card: undefined });
    // The viewer goes on picking words with the keyboard; `stopPicking` resumes.
    if (this.store.get().picking) return;
    this.resumePlayback(resume);
  }

  /** Ends the pause for a card or for picking a word, and plays on if Glossa paused the video. */
  private resumePlayback(resume: boolean): void {
    if (resume && this.resumeAfterCard) {
      // Still over the subtitles with pause-on-hover: resume when the mouse leaves instead.
      const { hovering, settings } = this.store.get();
      if (hovering && settings.pauseOnHover) this.pausedByHover = true;
      else void this.video?.play();
    }
    this.resumeAfterCard = false;
  }

  // ------------------------------------------------ picking words by keyboard

  /** What had the focus before a word was picked, to give it back. */
  private focusBefore: Element | null = null;

  /** Pauses and gives a word of the current line the focus (Overlay does that part). */
  startPicking(): void {
    const { live, displayIndex, card } = this.store.get();
    const cueIndex = live ? LIVE_INDEX : displayIndex;
    if (card?.kind === 'word') this.pickWord({ cueIndex: card.cueIndex, start: card.wordStart ?? 0 });
    // Nothing of the line being spoken is settled yet: the last word of the line before.
    else if (live && !live.cue.text.slice(0, live.settledLength).trim()) {
      if (live.previousIndex !== undefined) this.pickWord({ cueIndex: live.previousIndex, start: Infinity });
    } else if (this.cueAt(cueIndex)?.text) this.pickWord({ cueIndex, start: 0 });
  }

  /** Moves the picking to this word, or starts it there (the viewer tabbed to the word). */
  pickWord(position: WordPosition): void {
    const { picking } = this.store.get();
    if (picking?.cueIndex === position.cueIndex && picking.start === position.start) return;
    if (!picking) {
      this.pauseForCard();
      this.focusBefore = document.activeElement;
    }
    this.store.set({ picking: position });
  }

  /** Leaves the words (and closes the card), and gives the focus back. */
  stopPicking(resume = true): void {
    if (!this.store.get().picking) return;
    this.store.set({ picking: undefined, card: undefined });
    this.resumePlayback(resume);
    const before = this.focusBefore;
    this.focusBefore = null;
    this.giveFocusBack(before, '.glossa-root');
  }

  /** `element`, or what has the focus in the overlay if that's where `element` is. The desktop app has no root around it. */
  private focusInside(element: EventTarget | null): EventTarget | null {
    return this.root && element === this.root.host ? (this.root.activeElement ?? element) : element;
  }

  /** Moves the focus from this part of the overlay to what had it before. */
  private giveFocusBack(before: Element | null, from: string): void {
    const focused = document.activeElement;
    const inOverlay = this.focusInside(focused);
    if (!(inOverlay instanceof HTMLElement) || !inOverlay.closest(from)) return; // the viewer moved it elsewhere
    // The site's player had it, usually: its shortcuts work on.
    if (before instanceof HTMLElement && before !== focused && before !== document.body) before.focus({ preventScroll: true });
    if (document.activeElement === focused) inOverlay.blur();
  }

  /** Closes the card and stops picking without playing: something else decides about playback. */
  private stopPlaybackHold(): void {
    this.stopPicking(false);
    this.closeCard(false);
  }

  async saveCard(): Promise<void> {
    const { card, track } = this.store.get();
    if (!card || card.kind !== 'word') return;
    const time = track?.cues[card.cueIndex]?.start ?? (this.video ? this.time(this.video) : 0);
    await saveWord({
      word: card.word,
      lang: card.lang,
      translation: card.translation.state === 'done' ? card.translation.value : undefined,
      definition:
        card.entries.state === 'done' ? card.entries.value[0]?.senses[0]?.definition : undefined,
      sentence: card.sentence,
      sentenceTranslation: this.translationOf(card.cueIndex),
      source: { ...this.source(time), time },
    });
  }

  private readonly readingCache = new Map<string, Promise<RubySpan[]>>();

  /** Where readings go in a line (pinyin, furigana or romaji); empty if they can't be had. */
  readingSpans(text: string, lang: string): Promise<RubySpan[]> {
    const romaji = baseLanguage(lang) === 'ja' && this.store.get().settings.japaneseReadings === 'romaji';
    const key = `${romaji ? 'romaji' : 'ruby'}|${text}`;
    let spans = this.readingCache.get(key);
    if (!spans) {
      spans = sendMessage('readings', { text, lang })
        .then((tokens) => (romaji ? romajiSpans(text, tokens) : rubySpans(text, tokens)))
        .catch(() => {
          this.readingCache.delete(key);
          return [];
        });
      this.readingCache.set(key, spans);
    }
    return spans;
  }

  async toggleKnown(): Promise<void> {
    const { card, knownKeys } = this.store.get();
    if (!card || card.kind !== 'word') return;
    await setKnown(card.word, card.lang, !knownKeys.has(vocabKey(card.word, card.lang)));
  }

  /** The latest press of a Listen button; an earlier one's answer no longer counts. */
  private speakRequest = 0;

  async speak(text: string, lang: string, slow = false): Promise<void> {
    const id = this.store.get().card?.id;
    if (id === undefined) return;
    const request = ++this.speakRequest;
    // Shown until the sound starts: the offline voice takes many seconds to load.
    this.updateCard(id, { speaking: slow ? 'slow' : 'normal', speechError: undefined });
    let speechError: { message: string; page?: string } | undefined;
    try {
      // Firefox can hide the voices from pages (LibreWolf does), but not from Glossa's background page, so that speaks there.
      if (import.meta.env.FIREFOX || !(await speakAloud(text, lang, slow))) {
        // No system voice: the offline voice pack, if the viewer installed it.
        const { spoken, pack, offline } = await sendMessage('speak', { text, lang, slow });
        if (!spoken) speechError = noVoice(lang, pack, navigator.userAgent);
        else if (offline && import.meta.env.FIREFOX) this.keepVoiceLoaded();
      }
    } catch (error) {
      speechError = { message: errorMessage(error) };
    }
    if (request === this.speakRequest) this.updateCard(id, { speaking: undefined, speechError });
  }

  private voiceTimer: number | undefined;

  /** Keeps Firefox's background page, which holds the loaded voice, for five minutes after the last Listen. */
  private keepVoiceLoaded(): void {
    clearInterval(this.voiceTimer);
    const until = Date.now() + 5 * 60_000;
    this.voiceTimer = this.ctx.setInterval(() => {
      if (Date.now() > until) clearInterval(this.voiceTimer);
      else void sendMessage('keepVoice', {}).catch(() => {});
    }, 20_000);
  }

  /** Saves the transcribed lines as a WebVTT file, named after the video. Only offered for the transcript. */
  exportTranscript(): void {
    const { track, trackKey } = this.store.get();
    if (!track || trackKey !== TRANSCRIPT_KEY || track.cues.length === 0) return;
    const title = this.source(0).title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'transcript';
    const url = URL.createObjectURL(new Blob([formatWebVtt(track.cues)], { type: 'text/vtt' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${title}.${track.lang}.vtt`;
    // Not in the page, whose scripts have no business with it.
    link.click();
    this.ctx.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  // --------------------------------------------------------------- settings

  cycleTranslationDisplay(): void {
    const current = this.store.get().settings.translationDisplay;
    const next = TRANSLATION_DISPLAY_ORDER[(TRANSLATION_DISPLAY_ORDER.indexOf(current) + 1) % 3]!;
    void updateSettings({ translationDisplay: next });
  }

  /** Moves the lines away from where the picture's text puts them, until the picture is no longer read. */
  moveOverPicture(lift: number): void {
    this.store.set({ pictureLift: lift });
  }

  /** Moves the subtitles while the viewer drags them; `save` stores the position once they let go. */
  moveSubtitles(position: number, save: boolean): void {
    const subtitlePosition = Math.round(Math.min(MAX_SUBTITLE_POSITION, Math.max(SCREEN_EDGE_POSITION, position)) * 10) / 10;
    this.store.set((state) => ({ settings: { ...state.settings, subtitlePosition } }));
    if (save) void updateSettings({ subtitlePosition });
  }

  togglePauseOnHover(): void {
    void updateSettings({ pauseOnHover: !this.store.get().settings.pauseOnHover });
  }

  toggleAutoPause(): void {
    void updateSettings({ autoPause: !this.store.get().settings.autoPause });
  }

  /** `page` as in `openOptions`; only the extension's settings have pages. */
  openSettings(page?: string): void {
    void sendMessage('openOptions', { page });
  }

  /** Opens or closes the panel for questions about the video, paused while it's open. */
  toggleAsk(): void {
    if (this.store.get().askOpen) return this.closeAsk();
    this.closeCard();
    this.stopPicking();
    this.focusBeforeAsk = document.activeElement;
    this.pauseForCard();
    this.store.set({ askOpen: true, listOpen: false });
  }

  /** What had the focus before the panel opened. */
  private focusBeforeAsk: Element | null = null;

  closeAsk(resume = true): void {
    if (!this.store.get().askOpen) return;
    this.giveFocusBack(this.focusBeforeAsk, '.glossa-ask');
    this.store.set({ askOpen: false });
    this.resumePlayback(resume);
  }

  /** Goes to a line the panel showed. */
  playFromAsk(index: number): void {
    this.closeAsk(false);
    this.jumpToLine(index);
  }

  /** What the video is called, for a question about it. */
  videoTitle(): string {
    return this.source(0).title;
  }

  /** Where the viewer is, in the lines' time. */
  now(): number {
    return this.video ? this.time(this.video) : 0;
  }

  /** Shows all lines so far. Only where there's a place for them (the desktop app). */
  openHistory?(): void;

  // ------------------------------------------------------------ keyboard

  /** Keys whose keydown the site didn't see, so it doesn't get their keyup either (YouTube plays and pauses on Space's). */
  private readonly heldKeys = new Set<string>();

  private onKeyUp(event: KeyboardEvent): void {
    if (this.heldKeys.delete(event.code)) event.stopPropagation();
  }

  /**
   * Keys while something in the overlay has the focus. They stay in the overlay: arrows, Space, Home and End are
   * player shortcuts too. Says whether the key was one of these.
   */
  private onOverlayKey(event: KeyboardEvent, target: Element): boolean {
    const root = target.closest('.glossa-root');
    const { track, picking, card } = this.store.get();
    if (!root || !track) return false;
    const { key } = event;
    const take = () => {
      event.preventDefault();
      return true;
    };
    const word = target.closest<HTMLElement>('.glossa-word');
    if (word) {
      if (key === 'Enter' || key === ' ') {
        if (!event.repeat) press(word);
        return take();
      }
      const next = wordForKey(root, word, key, track.lang);
      if (next) {
        this.closeCard();
        this.pickWord(positionOf(next));
        return take();
      }
    }
    const cardElement = target.closest('.glossa-card');
    if (cardElement && picking) {
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        const from = findWord(root, picking);
        const next = card?.kind === 'word' && from && wordForKey(root, from, key, track.lang);
        this.closeCard();
        if (next) this.pickWord(positionOf(next));
        return take();
      }
      if (key === 'Tab') {
        // Tab goes round in the card, so that it can't be left open behind.
        const stops = [...cardElement.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')];
        const at = stops.indexOf(target as HTMLElement);
        const last = event.shiftKey ? at <= 0 : at === stops.length - 1;
        if (!last) return true;
        stops.at(event.shiftKey ? -1 : 0)?.focus();
        return take();
      }
    }
    return ['Enter', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(key);
  }

  private onKeyDown(event: KeyboardEvent): void {
    // Made up by the page's script.
    if (!event.isTrusted) return;
    this.heldKeys.delete(event.code);
    const { settings, track, active, card, picking } = this.store.get();
    if (!settings.enabled || !track || !active) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    // A key goes to what has the focus.
    const target = this.focusInside(event.composedPath()[0] ?? null);
    if (target instanceof Element && target.closest('.glossa-list') && this.onListKey?.(event, target)) {
      this.heldKeys.add(event.code);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // Esc also leaves what's being typed with an input method, e.g. Japanese.
    if (event.key === 'Escape' && !event.isComposing && target instanceof Element && target.closest('.glossa-ask')) {
      this.toggleAsk();
      this.heldKeys.add(event.code);
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
    ) {
      // The site only sees that something in the overlay has the focus, and would take typing for its shortcuts.
      if (target.closest('.glossa-root')) {
        this.heldKeys.add(event.code);
        event.stopPropagation();
      }
      return;
    }
    if (target instanceof Element && this.onOverlayKey(event, target)) {
      this.heldKeys.add(event.code);
      event.stopPropagation();
      return;
    }

    switch (event.key.toLowerCase()) {
      case 'a':
        this.previousLine();
        break;
      case 's':
        this.replayLine();
        break;
      case 'd':
        this.nextLine();
        break;
      case 'q':
        this.cycleTranslationDisplay();
        break;
      case 'e':
        if (event.repeat) break;
        if (picking) this.stopPicking();
        else this.startPicking();
        break;
      case 'h':
        if (this.openHistory) this.openHistory();
        else if (this.hasLineList) this.toggleList(true);
        else return;
        break;
      case 'escape':
        if (card) this.closeCard();
        else if (picking) this.stopPicking();
        else if (this.store.get().askOpen) this.closeAsk();
        else return;
        break;
      default:
        return;
    }
    this.heldKeys.add(event.code);
    event.preventDefault();
    event.stopPropagation();
  }
}
