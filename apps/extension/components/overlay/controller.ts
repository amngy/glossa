import { browser, type ContentScriptContext } from '#imports';
import {
  addTranscribedCues,
  encodePcm,
  errorMessage,
  HeardSpans,
  joinSpokenLines,
  splitCue,
  MediaClock,
  placeSpokenLines,
  baseLanguage,
  findActiveCueIndex,
  findCueIndexAtOrBefore,
  formatWebVtt,
  isBrowserTranslatorSupported,
  languageFromFileName,
  languageName,
  nextCueChange,
  parseAssSubtitles,
  parseTextSubtitles,
  parseTtmlSubtitles,
  ReadinessGate,
  romajiSpans,
  rubySpans,
  subtitleContext,
  type Cue,
  type ExplainRequest,
  type RubySpan,
  type SubtitleTrack,
  noVoice,
} from '@glossa/core';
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
import { Glosses } from './glosses';
import { Keyboard } from './keyboard';
import { LineTranslations } from './line-translations';
import { PictureSubtitles } from './picture';
import { SpokenLine } from './spoken-line';
import { LIVE_INDEX, PAGE_INDEX, PICTURE_KEY, TRANSCRIPT_KEY, type CardAnchor, type CardState, type OverlayState, type TrackOption, type WordPosition } from './state';
import { giveFocusBack } from './word-focus';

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
/** Recognised lines arrive after they're spoken, so the last one stays up this long, until the next is heard. */
const TRANSCRIPT_LINGER_SECONDS = 4;
const LISTENING_NOTICE = 'Listening. Lines show up a few seconds after they’re spoken.';
const CLICK_NOTICE = 'Click the page once, so that Glossa can hear the video.';
/** For words and explanations, which have the line itself, a few lines around it do. */
const CARD_CONTEXT = { before: 3, after: 2, maxChars: 400 };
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
  private hoverEndTimer: number | undefined;
  private pausedByHover = false;
  private resumeAfterCard = false;
  private cardSequence = 0;
  /** Lines recognised from the video's audio so far, joined into sentences; the track is `transcript`. */
  protected transcript: SubtitleTrack | null = null;
  /** The recognised lines as the engine cut them, at pauses. */
  private spoken: Cue[] = [];
  /** Those of `spoken` that come from an earlier visit. Heard again, they're replaced. */
  private restored = new Set<Cue>();
  /** The video's time when the last recognised line arrived. */
  private lineArrived = 0;
  private readonly picture: PictureSubtitles;
  readonly translations: LineTranslations;
  private readonly glosses: Glosses;
  private readonly spokenLine: SpokenLine;
  protected transcribing = false;
  /** Transcription started without the viewer asking for this video (`autoTranscribe`). */
  protected startedByItself = false;
  /** Off from `clearTranscript` until the next `listening`, so lines from the last video's recogniser are dropped. */
  private takingLines = false;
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
  ) {
    this.picture = new PictureSubtitles({
      ctx,
      store,
      video: () => this.video,
      time: (video) => this.time(video),
      now: () => this.now(),
      setTrack: (track, patch) => this.setTrack(track, patch),
      extendTrack: (cues) => this.extendTrack(cues),
      lineChanged: () => this.wake(MOVING_MS),
    });
    this.translations = new LineTranslations(store, { now: () => this.now(), trackPending: () => this.translationTrackPending });
    this.glosses = new Glosses(store, (index) => (index === LIVE_INDEX ? this.spokenLine.generation : this.translations.trackGeneration));
    this.spokenLine = new SpokenLine(ctx, store, this.translations, this.glosses, () => (this.video ? this.time(this.video) : undefined));
  }

  start(): void {
    new Keyboard(this).listen(this.ctx);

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
      if (!document.hidden) this.translations.retryDownloaded();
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
    this.ctx.onInvalidated(() => this.picture.stop());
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
    if (this.transcribing) this.stopTranscribing('');
    this.picture.start();
  }

  /** Pauses and makes all the text in the frame clickable, whatever subtitles are shown. */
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
    await this.picture.readFrame(video);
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
    this.spokenLine.end();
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
    this.spokenLine.end();
    this.spoken = [];
    if (!this.transcript) return;
    this.transcript = { ...this.transcript, cues: [] };
    if (this.store.get().trackKey === TRANSCRIPT_KEY) this.showTranscript();
  }

  /**
   * The recognised lines as shown: those that show up word by word finish the way they were shown. While lines
   * show up word by word, a line past its start length moves up when the next one begins, even in the middle of a
   * sentence. Shorter ones go on in place, so that not every pause starts a new line.
   */
  private joinSpoken(lang: string): Cue[] {
    return joinSpokenLines(this.spoken, lang, !!this.store.get().wordByWord);
  }

  /** A cue of the track, or the line being recognised. */
  private cueAt(index: number): Cue | undefined {
    if (index <= PAGE_INDEX) return this.store.get().picturePage?.[PAGE_INDEX - index];
    return index === LIVE_INDEX ? this.store.get().live?.cue : this.store.get().track?.cues[index];
  }

  /** The lines around a card's line. */
  private contextOf({ cueIndex, sentence }: { cueIndex: number; sentence: string }): ReturnType<typeof subtitleContext> | undefined {
    const cues = this.store.get().track?.cues;
    // Text somewhere in a picture has no lines before and after it.
    if (cueIndex <= PAGE_INDEX) return undefined;
    return cueIndex === LIVE_INDEX ? this.spokenLine.contextOf(sentence, CARD_CONTEXT) : cues && subtitleContext(cues, cueIndex, CARD_CONTEXT);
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
        this.spokenLine.end();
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
        if (event.kind === 'lines' && draft?.state === 'done' && cues.length > 0) this.translations.drafts.set(cues.length - 1, { draft: draft.value, covers: draft.covers });
        if (this.store.get().trackKey === TRANSCRIPT_KEY) {
          this.extendTrack(cues);
          this.translations.translateAhead();
          // The finished line keeps the live line's gloss and gets its last piece.
          if (event.kind === 'lines' && cues.length > 0) this.glosses.request(cues.length - 1, cues.at(-1)!.text);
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
        if (event.text) this.spokenLine.update(event.text);
        else this.spokenLine.endSoon();
        break;
      case 'error':
        this.transcribing = false;
        this.hearing?.abort();
        this.recognisingAhead = false;
        this.stopWaiting();
        this.spokenLine.end();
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
        this.spokenLine.end();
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
    this.translations.forgetRequests();
    this.store.set({ lineTranslations: new Map() });
    this.glosses.reset();
    this.translateAround(this.store.get().displayIndex);
  }

  protected onEnabledChanged(_enabled: boolean): void {}

  private onSettingsChanged(settings: Settings): void {
    const previous = this.store.get().settings;
    this.store.set({ settings });
    if (settings.nativeLanguage !== previous.nativeLanguage) this.onNativeLanguageChanged();
    else if (settings.translator !== previous.translator || JSON.stringify(settings.ai) !== JSON.stringify(previous.ai)) {
      this.translations.forgetRequests();
      this.store.set({ lineTranslations: new Map() });
      this.glosses.reset();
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
    if (patch.trackKey !== undefined && patch.trackKey !== PICTURE_KEY) this.picture.stop();
    if (patch.trackKey !== undefined && patch.trackKey !== this.store.get().trackKey) this.picture.clearFrame();
    // Another track has other lines; more lines of the same one leave the panel as it is.
    if (patch.trackKey !== undefined && patch.trackKey !== this.store.get().trackKey) this.closeAsk();
    this.autoPausedIndex = -1;
    this.translations.newTrack();
    this.glosses.newTrack(track?.lang === this.store.get().track?.lang);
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
          if (index >= kept && line.state === 'done' && !this.translations.drafts.has(index)) this.translations.drafts.set(index, { draft: line.value, covers: old[index]!.text });
          return index < kept || index === LIVE_INDEX;
        })),
        glosses: new Map([...state.glosses].filter(([index]) => index < kept || index === LIVE_INDEX)),
      }));
      if (kept < old.length) this.translateAround(this.store.get().displayIndex);
    } else this.setTrack({ ...track, cues }, { translationTrack: this.store.get().translationTrack });
  }

  /** For the "translate" button shown when a click is needed or a previous attempt failed. */
  translateLineNow(index: number): void {
    if (index === LIVE_INDEX) this.spokenLine.translateNow();
    else this.translations.translateNow(index);
  }

  /** Translates the line on screen and the next one, if needed. */
  protected translateAround(index: number): void {
    this.translations.ensure(index);
    this.translations.ensure(index + 1);
    const cue = this.store.get().track?.cues[index];
    if (cue) this.glosses.request(index, cue.text);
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
      if (replaying) this.spokenLine.end();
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
      if (!video.paused) this.translations.translateNext(time);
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
    return line?.state !== 'loading' || !!line.draft || !!this.translations.fromTrack(next);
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
    giveFocusBack(this.root, this.focusBeforeList, '.glossa-list');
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
        this.translations.translate(word, lang, { sentence: cue.text, context: this.contextOf({ cueIndex, sentence: cue.text }) }).then(
          (value) => this.updateCard(id, { translation: { state: 'done', value } }),
          (error: unknown) => {
            // Without the download, the check below says what to do.
            const current = this.store.get().card?.translation;
            if (!(current?.state === 'error' && current.page)) this.updateCard(id, { translation: { state: 'error', message: errorMessage(error) } });
          },
        );
        if (settings.translator === 'browser') {
          void this.translations.availability(lang).then((availability) => {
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
    const translation = this.translations.of(cueIndex);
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
    giveFocusBack(this.root, before, '.glossa-root');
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
      sentenceTranslation: this.translations.of(card.cueIndex),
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
    giveFocusBack(this.root, this.focusBeforeAsk, '.glossa-ask');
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
}
