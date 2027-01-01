import { decodePcm, errorMessage, localSpeechTag, LongLine, spokenText, startLocalOnly, type SpokenLine } from '@glossa/core';
import type { AsrEvent, AudioSource, PageAudio } from './asr';

/**
 * Speech recognition with Chrome's own on-device engine (Chrome 139+), for people who don't want to
 * install a speech pack. The language pack (about 60 MB) comes from Google once, when the viewer asks
 * for it in Settings. Recognition never runs in the cloud: see `startLocalOnly` in @glossa/core.
 */

/** The `pack` value that asks the offscreen document for this engine instead of a speech pack. */
export const CHROME_SPEECH = 'chrome';

/** The rate of sound from the page. */
const SAMPLE_RATE = 16000;

type Availability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

interface Recognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  phrases?: unknown[];
  start(track: MediaStreamTrack): void;
  stop(): void;
}
interface RecognitionStatic {
  new (): Recognition;
  available(options: { langs: string[]; processLocally: boolean }): Promise<Availability>;
  install(options: { langs: string[]; processLocally: boolean }): Promise<boolean>;
}
interface ResultEvent extends Event {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}

/** `SpeechRecognitionPhrase` (Chrome 142+); older builds lack it and recognise without the bias. */
const phraseClass = () => (globalThis as { SpeechRecognitionPhrase?: new (phrase: string, boost?: number) => unknown }).SpeechRecognitionPhrase;

const api = () => (globalThis as { SpeechRecognition?: RecognitionStatic }).SpeechRecognition;

/** Whether the on-device pack for `language` is installed, can be downloaded, or doesn't exist. */
export async function chromeSpeechAvailability(language: string): Promise<Availability> {
  const tag = localSpeechTag(language);
  const speech = api();
  if (!tag || !speech || typeof speech.available !== 'function') return 'unavailable';
  return speech.available({ langs: [tag], processLocally: true }).catch(() => 'unavailable' as const);
}

/** Downloads the pack from Google. Call from a click: the browser wants a user gesture. */
export async function installChromeSpeech(language: string): Promise<void> {
  const tag = localSpeechTag(language);
  const speech = api();
  if (!tag || !speech || typeof speech.install !== 'function') throw new Error('Chrome has no on-device speech recognition for this language.');
  // Brave, Chromium and Chrome for Testing report "downloadable" but never finish install() (#47 S5), so give up after a while.
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('The download didn’t finish. Brave and Chromium don’t provide these packs; this needs Google Chrome.')), 5 * 60_000),
  );
  if (!(await Promise.race([speech.install({ langs: [tag], processLocally: true }), timeout]))) throw new Error('Chrome could not download the speech pack.');
}

/** Sound from the page is played to Chrome this much later (seconds), so that a late block leaves no gap. */
const PAGE_DELAY = 0.3;
/** With more than this (seconds) waiting, the rest is skipped, or lines would come ever later. */
const MAX_PAGE_DELAY = 2;

/** Same shape as AsrSession (asr-capture.ts), so the offscreen document treats both alike. */
export class ChromeSpeechSession {
  private stream: MediaStream | null = null;
  private playback: AudioContext | null = null;
  private recognition: Recognition | null = null;
  private stopped = false;
  /** Where sound from the page goes (`hear`), and when its next block plays there. */
  private fromPage: { context: AudioContext; track: MediaStreamAudioDestinationNode; next: number } | null = null;
  /** Wall-clock time of the first result seen at each result index; Chrome gives no audio times. */
  private readonly began = new Map<number, number>();
  /** Chrome can go on for 50 words without finishing a result; these cut it into lines. */
  private readonly long = new Map<number, LongLine>();

  constructor(
    readonly tabId: number,
    private readonly emit: (event: AsrEvent) => void,
    private readonly onEnd: () => void,
  ) {}

  /** Hears only sound as it plays: from the tab, or sent by the page (`hear`). */
  async start(source: AudioSource, language: string, phrases: string[] = []): Promise<void> {
    const tag = localSpeechTag(language);
    if (!tag) throw new Error('Chrome’s on-device speech recognition doesn’t cover this language.');
    this.emit({ kind: 'loading', message: 'Starting Chrome’s speech recognition…' });
    const availability = await chromeSpeechAvailability(language);
    if (availability !== 'available') {
      throw new Error(
        availability === 'unavailable'
          ? 'This browser has no on-device speech recognition for this language.'
          : 'Download this language’s speech pack in Glossa’s settings first.',
      );
    }
    const stream = source.from === 'tab' ? await this.captureTab(source.streamId) : this.openPageStream();
    if (this.stopped) return stream.getTracks().forEach((track) => track.stop());
    this.stream = stream;
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error('This tab has no audio to listen to.');
    track.addEventListener('ended', () => this.stop());

    const Recognizer = api();
    if (!Recognizer) throw new Error('This browser has no speech recognition.');
    const recognition = new Recognizer();
    this.recognition = recognition;
    recognition.lang = tag;
    recognition.continuous = true;
    recognition.interimResults = true;
    const Phrase = phraseClass();
    if (Phrase && phrases.length > 0) recognition.phrases = phrases.map((phrase) => new Phrase(phrase, 2));
    recognition.addEventListener('result', (event) => this.onResult(event as ResultEvent));
    recognition.addEventListener('error', (event) => {
      const error = (event as Event & { error?: string }).error;
      // A recognizer that can't take phrases says so instead of ignoring them; listen without the bias.
      // Chrome ends the session after an error, and the 'end' handler below starts it again.
      if (error === 'phrases-not-supported' && recognition.phrases?.length) {
        recognition.phrases = [];
        return;
      }
      this.fail(`Speech recognition stopped: ${error ?? 'unknown error'}`);
    });
    // Chrome ends a session now and then; start again on the same track, still on-device only.
    recognition.addEventListener('end', () => {
      if (this.stopped) return;
      this.began.clear();
      this.long.clear();
      this.emit({ kind: 'partial', text: '' }); // an interim result that never became final would stay grey
      try {
        startLocalOnly(recognition, track);
      } catch (error) {
        this.fail(errorMessage(error));
      }
    });
    startLocalOnly(recognition, track);
    this.emit({ kind: 'listening', language });
  }

  private async captureTab(streamId: string): Promise<MediaStream> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
      video: false,
    } as unknown as MediaStreamConstraints);
    // Tab audio is muted for the viewer while it's captured, unless it's played back here.
    this.playback = new AudioContext();
    this.playback.createMediaStreamSource(stream).connect(this.playback.destination);
    return stream;
  }

  private openPageStream(): MediaStream {
    const context = new AudioContext({ sampleRate: SAMPLE_RATE });
    const track = context.createMediaStreamDestination();
    this.playback = context;
    this.fromPage = { context, track, next: 0 };
    this.emit({ kind: 'capture' });
    return track.stream;
  }

  /** Sound of the video captured in the page. */
  hear(audio: PageAudio): void {
    if (this.stopped || !this.fromPage) return;
    if ('error' in audio) return this.fail(audio.error);
    const { context, track, next } = this.fromPage;
    if (next > context.currentTime + MAX_PAGE_DELAY) return;
    const samples = decodePcm(audio.pcm);
    const block = context.createBuffer(1, samples.length, SAMPLE_RATE);
    block.getChannelData(0).set(samples);
    const source = context.createBufferSource();
    source.buffer = block;
    source.connect(track);
    const at = next > context.currentTime ? next : context.currentTime + PAGE_DELAY;
    source.start(at);
    this.fromPage.next = at + block.duration;
  }

  /**
   * Chrome hears an ad or a replay too, and its lines are dropped later. A result that began there would go on with
   * the video's words, so recognition starts afresh afterwards ('end' above).
   */
  set hold(hold: boolean) {
    if (!hold && !this.stopped) this.recognition?.stop();
  }

  /** `taken`: because another tab is transcribed now. */
  stop(taken = false): void {
    if (this.stopped) return;
    this.stopped = true;
    this.recognition?.stop();
    this.stream?.getTracks().forEach((track) => track.stop());
    void this.playback?.close();
    this.emit({ kind: 'stopped', taken });
    this.onEnd();
  }

  private fail(message: string): void {
    this.emit({ kind: 'error', message });
    this.stop();
  }

  private onResult({ resultIndex, results }: ResultEvent): void {
    const now = Date.now();
    const lines: SpokenLine[] = [];
    let partial = '';
    for (let i = resultIndex; i < results.length; i++) {
      const result = results[i]!;
      const start = this.began.get(i) ?? now;
      this.began.set(i, start);
      const lang = this.recognition?.lang ?? '';
      let long = this.long.get(i);
      if (!long) this.long.set(i, (long = new LongLine(lang)));
      const cut = long.feed(spokenText(result[0].transcript, lang), { now, started: start, final: result.isFinal });
      lines.push(...cut.lines);
      if (!result.isFinal) partial = cut.rest;
    }
    // Lines first: the overlay drops its live line on them, then starts a new one for the still-open result.
    if (lines.length > 0) this.emit({ kind: 'lines', lines });
    if (partial) this.emit({ kind: 'partial', text: partial });
  }
}
