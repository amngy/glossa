import { browser, type Browser } from '#imports';
import { COMPANION_HOST, decodePcm, encodePcm, Endpointer, liveGuess, LongLine, mixToMono, segmentsToCues, VoiceDetector, type CompanionReply, type SpokenLine } from '@glossa/core';
import { fromBase64, type AheadAudio, type AsrEvent, type PageAudio, type AsrWorkerReply, type AsrWorkerRequest } from './asr';
import { COMPANION_STREAM, type CompanionStreamMessage } from './companion';
import { DirectAudioReader, type DirectFrames } from './direct-audio';
import { sendMessage } from './messages';

/** Whisper's input rate. */
const SAMPLE_RATE = 16000;
/** Utterances waiting for the model beyond this are dropped: the model can't keep up, and old lines are stale. */
const MAX_BACKLOG = 4;
/** Look-ahead audio arrives faster than it plays, so more may wait; none of it is stale yet. */
const MAX_AHEAD_BACKLOG = 40;
/** Decoded audio that doesn't continue the previous chunk within this (seconds) starts a new run, e.g. after a seek. */
const MAX_GAP = 0.1;
/** How often (ms) at most the recognised look-ahead spans are reported to the tab. */
const COVERAGE_INTERVAL_MS = 250;
/** Look-ahead frames further apart than this (seconds) are from different places in the video, e.g. after a seek. */
const MAX_INPUT_GAP = 1;

/** Captured audio from the page whose time is further off (ms) starts afresh. */
const MAX_DRIFT_MS = 500;

/** Seconds after which speech without a pause is cut, when it's heard as it plays: its line is late by as much. */
const LIVE_LENGTH = 8;
/** What's being said is recognised about this often (ms) before it's finished, so its words show while they're spoken. */
const GUESS_INTERVAL_MS = 1000;
/** Not where one round takes longer than this (ms): it would hold up the finished lines. */
const SLOW_ROUND_MS = 1500;

interface Waiting {
  /** Where the utterance starts: wall-clock ms for captured audio, media seconds for look-ahead audio. */
  startWall?: number;
  startMedia?: number;
  /** The look-ahead SourceBuffer the audio came from. */
  buffer?: number;
  /** The speech isn't finished yet, so its text is only a guess. */
  guess?: boolean;
}

/** The look-ahead stream number of a plain video file's audio; the YouTube tap numbers its SourceBuffers from 0. */
const DIRECT_BUFFER = -1;

const MOST_BUFFERS = 4;

const MOST_FAILURES = 3;

/** One SourceBuffer's look-ahead audio, decoded and cut at pauses on its media timeline. */
interface AheadStream {
  decoder: AudioDecoder;
  config: AudioDecoderConfig;
  /** Media time of the last frame given to the decoder. */
  lastInput: number;
  endpointer: Endpointer;
  /** Media time of the endpointer's first sample, and of the end of the audio fed so far. */
  start: number;
  end: number;
  /** Speech before this was dropped unheard, so it doesn't count as recognised. */
  from: number;
}

/**
 * Listens to one tab's audio and turns it into recognised lines: tab audio → utterances (cut at pauses)
 * → the speech model in a worker → lines with wall-clock times. The tab keeps playing for the viewer.
 * Without a stream, the page sends the audio instead (`feed`): frames YouTube's player has buffered
 * ahead of the playhead, decoded here, so lines carry media times and can be ready before they're spoken.
 * Those can go to the desktop companion instead; the background worker holds its connection.
 * Captured audio can go to the companion too, as one live stream that it cuts into lines itself.
 */
export class AsrSession {
  private worker: Worker | null = null;
  private streams: MediaStream | null = null;
  private contexts: AudioContext[] = [];
  private stopped = false;
  /**
   * Set while the viewer replays audio that was already transcribed, or an ad plays. The recogniser then gets silence:
   * dropping the audio would shift every later line's time, and Whisper skips silence anyway.
   */
  hold = false;

  /** Samples from the page since `clockBase`. */
  private heard = 0;
  private endpointer: Endpointer;
  /** Wall-clock time (ms) of the audio clock's zero, and the audio time of the first block. */
  private clockBase = 0;
  private firstBlockTime: number | null = null;

  private readonly waiting = new Map<number, Waiting>();
  private nextId = 0;
  private busy = false;
  private queue: ({ id: number; samples: Float32Array } & Waiting)[] = [];
  private language = '';
  /** When the model got its last piece, how many samples that had, how long it took over it (ms), and when it may guess again. */
  private roundStart = 0;
  private roundSamples = 0;
  private roundTook = 0;
  /** Whisper takes as long for a short piece as for a long one. */
  private whisper = false;
  private nextGuess = 0;
  private fromPage = false;
  private companion = false;
  private live: Browser.runtime.Port | null = null;
  private readonly ahead = new Map<number, AheadStream>();
  /** The video's time with the latest look-ahead audio. */
  private playhead = 0;
  private coverageTimer: ReturnType<typeof setTimeout> | undefined;
  private direct: DirectAudioReader | null = null;
  private lastCoverage = '';

  constructor(
    readonly tabId: number,
    private readonly emit: (event: AsrEvent) => void,
    private readonly onEnd: () => void,
    /** The voice detector's weights. */
    private readonly voice: ArrayBuffer,
  ) {
    this.endpointer = this.newEndpointer();
  }

  /** Each stream of sound needs its own, since the detector remembers what it heard. */
  private newEndpointer(): Endpointer {
    return new Endpointer(new VoiceDetector(this.voice), { sampleRate: SAMPLE_RATE, maxLength: this.fromPage ? undefined : LIVE_LENGTH });
  }

  /**
   * Without `streamId`, the audio comes from the page: as it plays with `fromTab` (`hear`), else read ahead (`feed`),
   * or from the video file at `src`.
   */
  async start({ streamId, src, cookies, fromTab, language, pack, notice }: { streamId?: string; src?: string; cookies?: boolean; fromTab?: boolean; language: string; pack: string; notice?: string }): Promise<void> {
    this.language = language;
    this.whisper = pack.startsWith('whisper');
    this.fromPage = !streamId && !fromTab;
    if (this.fromPage && src) this.readDirect(src, cookies);
    this.emit({ kind: 'loading', message: notice ?? 'Loading the speech model…' });
    if (pack === COMPANION_HOST && streamId) this.openLive();
    if (streamId) await this.capture(streamId);
    if (this.stopped) return;
    if (fromTab) this.emit({ kind: 'capture' });
    if (pack === COMPANION_HOST) {
      // The background worker already reached the companion, so its model is loaded.
      this.companion = true;
      this.onReply({ type: 'ready' });
      return;
    }

    const worker = new Worker(browser.runtime.getURL('/asr-worker.js'));
    this.worker = worker;
    worker.onmessage = (event: MessageEvent<AsrWorkerReply>) => this.onReply(event.data);
    worker.onerror = (event) => this.fail(`Speech recognition stopped: ${event.message}`);
    worker.postMessage({ type: 'load', pack } satisfies AsrWorkerRequest);
  }

  /** Live mode: the companion answers the streamed audio with partial and settled lines, timed from its first sample. */
  private openLive(): void {
    const port = browser.runtime.connect({ name: COMPANION_STREAM });
    this.live = port;
    let long = new LongLine(this.language);
    port.onMessage.addListener((reply: CompanionReply) => {
      if (this.stopped) return;
      if (reply.type === 'partial') {
        // An empty guess ends the line without a final one.
        if (!reply.text) long = new LongLine(this.language);
        const { lines, rest } = long.feed(reply.text, { now: Date.now() });
        if (lines.length > 0) this.emit({ kind: 'lines', lines });
        this.emit({ kind: 'partial', text: rest });
      } else if (reply.type === 'error') this.fail(reply.message);
      else if (reply.type === 'final') {
        const started = this.wallOf(reply.start * SAMPLE_RATE);
        const { lines } = long.feed(reply.text, { now: this.wallOf(reply.end * SAMPLE_RATE), started, final: true });
        long = new LongLine(this.language);
        if (lines.length > 0) this.emit({ kind: 'lines', lines });
      }
    });
    port.onDisconnect.addListener(() => {
      if (!this.stopped) this.fail('The desktop companion stopped.');
    });
    port.postMessage({ language: this.language } satisfies CompanionStreamMessage);
  }

  private async capture(streamId: string): Promise<void> {
    // Tab audio is muted for the viewer while it's captured, unless it's played back here.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
      video: false,
    } as unknown as MediaStreamConstraints);
    if (this.stopped) return stream.getTracks().forEach((track) => track.stop());
    this.streams = stream;
    stream.getAudioTracks()[0]?.addEventListener('ended', () => this.stop());

    const playback = new AudioContext();
    playback.createMediaStreamSource(stream).connect(playback.destination);
    const analysis = new AudioContext({ sampleRate: SAMPLE_RATE });
    this.contexts = [playback, analysis];
    await analysis.audioWorklet.addModule(browser.runtime.getURL('/asr-worklet.js'));
    if (this.stopped) return;
    const capture = new AudioWorkletNode(analysis, 'glossa-capture');
    const mute = analysis.createGain();
    mute.gain.value = 0;
    analysis.createMediaStreamSource(stream).connect(capture);
    capture.connect(mute).connect(analysis.destination);
    this.clockBase = Date.now() - analysis.currentTime * 1000;
    capture.port.onmessage = (event: MessageEvent<{ samples: Float32Array; time: number }>) => {
      if (this.stopped) return;
      if (this.firstBlockTime === null) this.firstBlockTime = event.data.time;
      const samples = this.hold ? new Float32Array(event.data.samples.length) : event.data.samples;
      if (this.live) return this.live.postMessage({ pcm: encodePcm(samples) } satisfies CompanionStreamMessage);
      for (const utterance of this.endpointer.push(samples)) {
        this.enqueue({ samples: utterance.samples, startWall: this.wallOf(utterance.start) });
      }
      this.guess();
    };
  }

  /** Sound of the video captured in the page, cut at pauses. */
  hear(audio: PageAudio): void {
    if (this.stopped || this.fromPage) return;
    if ('error' in audio) return this.fail(audio.error);
    const cut = (utterances: { samples: Float32Array; start: number }[]) => {
      for (const { samples, start } of utterances) this.enqueue({ samples, startWall: this.wallOf(start) });
    };
    const samples = decodePcm(audio.pcm);
    // Blocks follow each other on the page's audio clock, which stands still while the computer sleeps.
    if (Math.abs(audio.startWall - this.wallOf(this.heard)) > MAX_DRIFT_MS) {
      cut(this.endpointer.flush());
      this.endpointer = this.newEndpointer();
      this.heard = 0;
      this.clockBase = audio.startWall;
    }
    this.heard += samples.length;
    cut(this.endpointer.push(this.hold ? new Float32Array(samples.length) : samples));
    this.guess();
  }

  /** Look-ahead audio from the page. Each SourceBuffer gets its own decoder and endpointer. */
  feed(audio: AheadAudio): void {
    if (audio.playhead !== undefined) this.playhead = audio.playhead;
    const config = {
      codec: audio.codec,
      sampleRate: audio.sampleRate,
      numberOfChannels: audio.channels,
      description: audio.description ? fromBase64(audio.description) : undefined,
    };
    this.feedFrames(audio.buffer, config, audio.frames.map((frame) => ({ time: frame.time, data: fromBase64(frame.data) })));
  }

  /** The video's time, from the tab; speech behind it isn't recognised, and a file is read ahead of it. */
  setPlayhead(time: number, restart = false): void {
    this.playhead = time;
    if (restart) {
      // The audio sent next is from elsewhere. Dropping the runs keeps what's still waiting from counting as recognised.
      this.queue = [];
      for (const { decoder } of this.ahead.values()) if (decoder.state !== 'closed') decoder.close();
      this.ahead.clear();
    }
    this.direct?.setPlayhead(time);
    this.pump();
  }

  /** Reads the audio of the video file at `src` ahead of the playhead, until the session stops. */
  private readDirect(src: string, cookies = false): void {
    const reader = new DirectAudioReader(src, cookies, (audio: DirectFrames, playhead) => {
      if (this.stopped) return;
      this.playhead = playhead;
      const { track } = audio;
      const config = { codec: track.codec, sampleRate: track.sampleRate ?? 44100, numberOfChannels: track.channels ?? 2, description: track.codecPrivate };
      this.feedFrames(DIRECT_BUFFER, config, audio.frames);
    });
    this.direct = reader;
    reader.run().catch((error: unknown) => {
      if (!this.stopped) this.fail(error instanceof Error ? error.message : String(error));
    });
  }

  private feedFrames(buffer: number, config: AudioDecoderConfig, frames: { time: number; data: Uint8Array }[]): void {
    if (this.stopped || !this.fromPage) return;
    let stream = this.ahead.get(buffer);
    if (!stream) {
      const decoder = new AudioDecoder({
        output: (data) => this.onDecoded(buffer, data),
        // The buffer's next frames start a new decoder.
        error: () => this.ahead.delete(buffer),
      });
      decoder.configure(config);
      stream = { decoder, config, lastInput: -Infinity, endpointer: this.newEndpointer(), start: 0, end: -Infinity, from: 0 };
      this.ahead.set(buffer, stream);
      // The player starts a new buffer for each video or language; the old ones hold a decoder and its memory.
      if (this.ahead.size > MOST_BUFFERS) {
        const [oldest, { decoder: unused }] = this.ahead.entries().next().value!;
        this.ahead.delete(oldest);
        if (unused.state !== 'closed') unused.close();
      }
    }
    for (const frame of frames) {
      // Chrome's decoder times its output by counting on from its first frame, so after a seek it would carry
      // on as if nothing happened; starting it afresh makes it take the new frame's time.
      if (Math.abs(frame.time - stream.lastInput) > MAX_INPUT_GAP && stream.lastInput !== -Infinity) {
        stream.decoder.reset();
        stream.decoder.configure(stream.config);
      }
      stream.lastInput = frame.time;
      stream.decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(frame.time * 1e6), data: frame.data }));
    }
  }

  private onDecoded(buffer: number, data: AudioData): void {
    const channels = Array.from({ length: data.numberOfChannels }, (_, planeIndex) => {
      const plane = new Float32Array(data.numberOfFrames);
      data.copyTo(plane, { planeIndex, format: 'f32-planar' });
      return plane;
    });
    const time = data.timestamp / 1e6;
    const end = time + data.numberOfFrames / data.sampleRate;
    const samples = mixToMono(channels, data.sampleRate, SAMPLE_RATE);
    data.close();
    const stream = this.ahead.get(buffer);
    if (!stream || this.stopped) return;
    const enqueue = (utterances: { samples: Float32Array; start: number }[]) => {
      for (const { samples, start } of utterances) this.enqueue({ samples, startMedia: stream.start + start / SAMPLE_RATE, buffer });
    };
    if (Math.abs(time - stream.end) > MAX_GAP) {
      enqueue(stream.endpointer.flush());
      stream.endpointer = this.newEndpointer();
      stream.start = time;
      stream.from = time;
    }
    stream.end = end;
    enqueue(stream.endpointer.push(samples));
    this.reportCoverage();
  }

  /**
   * Tells the tab which stretches of look-ahead audio are done: decoded, cut, and either recognised (lines
   * sent) or found silent. Each SourceBuffer's run counts from its start up to the first audio still waiting
   * for the endpointer, in the queue, or in the model. At most every COVERAGE_INTERVAL_MS, and only on change.
   */
  private reportCoverage(): void {
    if (!this.fromPage || this.coverageTimer !== undefined || this.stopped) return;
    this.coverageTimer = setTimeout(() => {
      this.coverageTimer = undefined;
      if (this.stopped) return;
      const pending = [...this.queue, ...this.waiting.values()];
      const spans: { start: number; end: number }[] = [];
      for (const [buffer, stream] of this.ahead) {
        if (stream.end === -Infinity) continue;
        let end = Math.min(stream.end, stream.start + stream.endpointer.settled / SAMPLE_RATE);
        for (const item of pending) {
          if (item.buffer === buffer && item.startMedia !== undefined && item.startMedia >= stream.start) end = Math.min(end, item.startMedia);
        }
        const start = Math.max(stream.start, stream.from);
        if (end > start) spans.push({ start: Math.round(start * 100) / 100, end: Math.round(end * 100) / 100 });
      }
      const key = JSON.stringify(spans);
      if (key === this.lastCoverage) return;
      this.lastCoverage = key;
      this.emit({ kind: 'transcribed', spans });
    }, COVERAGE_INTERVAL_MS);
  }

  /** `taken`: because another tab is transcribed now. */
  stop(taken = false): void {
    if (this.stopped) return;
    this.stopped = true;
    clearTimeout(this.coverageTimer);
    this.direct?.stop();
    this.worker?.terminate();
    this.live?.disconnect();
    for (const { decoder } of this.ahead.values()) if (decoder.state !== 'closed') decoder.close();
    this.streams?.getTracks().forEach((track) => track.stop());
    for (const context of this.contexts) void context.close();
    this.emit({ kind: 'stopped', taken });
    this.onEnd();
  }

  private fail(message: string): void {
    this.emit({ kind: 'error', message });
    this.stop();
  }

  private wallOf(sample: number): number {
    return this.clockBase + ((this.firstBlockTime ?? 0) + sample / SAMPLE_RATE) * 1000;
  }

  private enqueue(utterance: { samples: Float32Array } & Waiting): void {
    if (this.queue.length >= (this.fromPage ? MAX_AHEAD_BACKLOG : MAX_BACKLOG)) this.skip();
    this.queue.push({ id: this.nextId++, ...utterance });
    this.pump();
  }

  /** Drops the oldest waiting piece. */
  private skip(): void {
    const item = this.queue.shift();
    const stream = item?.buffer === undefined ? undefined : this.ahead.get(item.buffer);
    // A video file's queue can still hold speech of an earlier run.
    if (stream && item?.startMedia !== undefined && item.startMedia >= stream.start && item.startMedia < stream.end) stream.from = Math.max(stream.from, item.startMedia + item.samples.length / SAMPLE_RATE);
  }

  private pump(): void {
    // Speech the viewer already played past (audio buffered before a seek, or the backlog at start) would only delay the lines ahead.
    while (this.queue[0]?.startMedia !== undefined && this.queue[0].startMedia + this.queue[0].samples.length / SAMPLE_RATE < this.playhead) {
      this.skip();
    }
    const next = this.queue[0];
    if (this.busy || !this.ready || !next || !(this.worker || this.companion)) return;
    this.queue.shift();
    this.busy = true;
    this.roundStart = performance.now();
    this.roundSamples = next.samples.length;
    this.waiting.set(next.id, { startWall: next.startWall, startMedia: next.startMedia, buffer: next.buffer });
    if (this.companion) {
      sendMessage('companionTranscribe', { pcm: encodePcm(next.samples), language: this.language }).then(
        ({ segments }) => this.onReply({ type: 'lines', id: next.id, chunks: segments }),
        (error: unknown) => this.onReply({ type: 'error', id: next.id, message: error instanceof Error ? error.message : String(error) }),
      );
      return;
    }
    this.worker?.postMessage({ type: 'transcribe', id: next.id, samples: next.samples, language: this.language } satisfies AsrWorkerRequest, [
      next.samples.buffer,
    ]);
  }

  /** Recognises what's being said so far, while no finished speech waits for the model. */
  private guess(): void {
    if (!this.worker || !this.ready || this.busy || this.queue.length > 0 || this.hold) return;
    const now = performance.now();
    if (now < this.nextGuess) return;
    const samples = this.endpointer.unfinished;
    if (!samples) return;
    const share = this.whisper || this.roundSamples === 0 ? 1 : samples.length / this.roundSamples;
    if (this.roundTook * share > SLOW_ROUND_MS) return;
    const id = this.nextId++;
    this.busy = true;
    this.roundStart = now;
    this.roundSamples = samples.length;
    this.waiting.set(id, { guess: true });
    this.worker.postMessage({ type: 'transcribe', id, samples, language: this.language } satisfies AsrWorkerRequest, [samples.buffer]);
  }

  private ready = false;
  /** Pieces in a row that the model failed at. */
  private failed = 0;

  private onReply(reply: AsrWorkerReply): void {
    if (this.stopped) return;
    if (reply.type === 'ready') {
      this.ready = true;
      this.emit({ kind: 'listening', language: this.language, ahead: this.fromPage });
      this.pump();
      return;
    }
    if (reply.type === 'error') {
      // One piece that fails is a line less. An error would look like the end, while the tab is still listened to.
      if (reply.id === undefined || ++this.failed === MOST_FAILURES) this.fail(reply.message);
      else {
        this.waiting.delete(reply.id);
        this.busy = false;
        console.warn('Glossa: a piece of sound wasn’t recognised.', reply.message);
        this.pump();
        this.reportCoverage();
      }
      return;
    }
    this.failed = 0;
    const now = performance.now();
    this.roundTook = now - this.roundStart;
    // Guessing keeps the processor busy half of the time at most.
    this.nextGuess = now + Math.max(GUESS_INTERVAL_MS - this.roundTook, this.roundTook);
    const waiting = this.waiting.get(reply.id);
    this.waiting.delete(reply.id);
    this.busy = false;
    if (waiting?.guess) {
      const text = liveGuess(reply.chunks, this.language);
      // Finished in the meantime: its line is about to come.
      if (text && this.queue.length === 0) this.emit({ kind: 'partial', text });
    } else if (waiting) {
      const { startMedia, startWall } = waiting;
      if (startMedia !== undefined) {
        const cues = segmentsToCues(reply.chunks, startMedia, this.language);
        if (cues.length > 0) this.emit({ kind: 'cues', cues });
      } else if (startWall !== undefined) {
        const lines: SpokenLine[] = segmentsToCues(reply.chunks, 0, this.language).map((cue) => ({
          startWall: startWall + cue.start * 1000,
          endWall: startWall + cue.end * 1000,
          text: cue.text,
        }));
        this.emit(lines.length > 0 ? { kind: 'lines', lines } : { kind: 'partial', text: '' });
      }
    }
    this.pump();
    this.reportCoverage();
  }
}
