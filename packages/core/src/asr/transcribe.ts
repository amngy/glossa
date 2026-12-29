import type { Cue } from '../subtitles/types';
import { splitCue, splitLine } from './long-lines';
import { withoutLoops } from './loops';
import { joinText } from './sentences';

/** Pieces of live speech recognition that don't need a browser: splitting audio, timing and merging lines. */

export interface Utterance {
  samples: Float32Array;
  /** Index of the first sample in the stream the endpointer was fed. */
  start: number;
}

/** Says how likely each frame of sound is to hold speech, from 0 to 1 (voice.ts). */
export interface Listener {
  next(frame: Float32Array): number;
}

export interface EndpointOptions {
  sampleRate?: number;
  /** Seconds without speech that end an utterance. */
  silence?: number;
  /** Utterances with less speech than this (seconds) are noise and dropped. */
  minSpeech?: number;
  /** Utterances are cut before they get longer than this (seconds): lines stay short, and Whisper hears 30 s at most. */
  maxLength?: number;
}

/** Samples per frame: what the voice detector takes, 32 ms at 16 kHz. */
const FRAME = 512;
/** Speech starts with a frame this likely, and goes on until one is less likely than `STAYS`. */
const STARTS = 0.5;
const STAYS = 0.35;
/** Seconds kept before the first and after the last frame of speech, so that no sound is clipped. */
const BEFORE = 0.25;
const AFTER = 0.25;
/** A long utterance is cut where speech was least likely, in this last part of it. */
const CUT_WITHIN = 0.4;

function joined(frames: readonly { samples: Float32Array }[]): Float32Array {
  const samples = new Float32Array(frames.length * FRAME);
  frames.forEach((frame, i) => samples.set(frame.samples, i * FRAME));
  return samples;
}

/**
 * Cuts a stream of mono audio into utterances at pauses in the speech. Music and noise are left out as far as the
 * detector tells them from speech, however loud they are, and quiet speech is kept.
 */
export class Endpointer {
  private readonly silenceFrames: number;
  private readonly minSpeechFrames: number;
  private readonly maxFrames: number;
  private readonly beforeFrames: number;
  private readonly afterFrames: number;

  private carry = new Float32Array(0);
  /** Samples fed so far, in whole frames. */
  private position = 0;
  /** The frames of the utterance in progress or, between utterances, the last few. */
  private frames: { samples: Float32Array; speech: number }[] = [];
  private speaking = false;
  private quiet = 0;

  constructor(private readonly listener: Listener, { sampleRate = 16000, silence = 0.5, minSpeech = 0.25, maxLength = 15 }: EndpointOptions = {}) {
    const frames = (seconds: number) => Math.round((seconds * sampleRate) / FRAME);
    this.silenceFrames = frames(silence);
    this.minSpeechFrames = frames(minSpeech);
    this.maxFrames = frames(maxLength);
    this.beforeFrames = frames(BEFORE);
    this.afterFrames = frames(AFTER);
  }

  /** Feeds samples; returns the utterances that ended in them. */
  push(chunk: Float32Array): Utterance[] {
    const data = new Float32Array(this.carry.length + chunk.length);
    data.set(this.carry);
    data.set(chunk, this.carry.length);
    const done: Utterance[] = [];
    let offset = 0;
    for (; offset + FRAME <= data.length; offset += FRAME) this.feed(data.slice(offset, offset + FRAME), done);
    this.carry = data.slice(offset);
    return done;
  }

  /**
   * Samples fed so far that are settled: either handed out in an utterance or dropped as silence or noise.
   * Everything from here on may still become part of an utterance.
   */
  get settled(): number {
    return this.speaking ? this.position - this.frames.length * FRAME : this.position;
  }

  /** The sound of the utterance in progress so far, or null while there's too little speech. */
  get unfinished(): Float32Array | null {
    if (!this.speaking || this.frames.filter((frame) => frame.speech >= STARTS).length < this.minSpeechFrames) return null;
    return joined(this.frames);
  }

  /** The utterance in progress, if it has enough speech. Call when the stream ends. */
  flush(): Utterance[] {
    const done: Utterance[] = [];
    if (this.speaking) this.finish(this.frames.length, done);
    this.frames = [];
    this.speaking = false;
    return done;
  }

  private feed(samples: Float32Array, done: Utterance[]): void {
    const speech = this.listener.next(samples);
    this.frames.push({ samples, speech });
    this.position += FRAME;
    if (!this.speaking) {
      if (speech < STARTS) {
        if (this.frames.length > this.beforeFrames) this.frames.shift();
        return;
      }
      this.speaking = true;
      this.quiet = 0;
    }
    this.quiet = speech < STAYS ? this.quiet + 1 : 0;
    if (this.quiet >= this.silenceFrames) {
      this.finish(this.frames.length - Math.max(0, this.quiet - this.afterFrames), done);
      this.frames = this.frames.slice(-this.beforeFrames);
      this.speaking = false;
    } else if (this.frames.length >= this.maxFrames) {
      const at = this.bestCut();
      this.finish(at, done);
      this.frames = this.frames.slice(at);
    }
  }

  /** The place in the last part of a long utterance where speech was least likely, over three frames. */
  private bestCut(): number {
    const { frames } = this;
    let best = frames.length;
    let least = Infinity;
    for (let at = frames.length - 2; at > frames.length * (1 - CUT_WITHIN); at--) {
      const speech = frames[at - 1]!.speech + frames[at]!.speech + frames[at + 1]!.speech;
      if (speech < least - 0.01) [least, best] = [speech, at + 1];
    }
    return best;
  }

  /** Hands out the first `count` frames, unless hardly anything was said in them. */
  private finish(count: number, done: Utterance[]): void {
    const frames = this.frames.slice(0, count);
    if (frames.filter((frame) => frame.speech >= STARTS).length < this.minSpeechFrames) return;
    done.push({ samples: joined(frames), start: this.position - this.frames.length * FRAME });
  }
}

/**
 * Maps wall-clock time to the video's own time, from samples taken while it plays. Audio that is
 * captured live carries wall-clock time only, and the viewer may pause, seek or change speed.
 */
export class MediaClock {
  private readonly points: { wall: number; media: number | undefined; rate: number }[] = [];

  constructor(private readonly capacity = 4000) {}

  /** `wall` in milliseconds, `media` in seconds, or undefined while something else plays (an ad). Call with increasing `wall`. */
  record(wall: number, media: number | undefined, rate = 1): void {
    this.points.push({ wall, media, rate });
    if (this.points.length > this.capacity) this.points.shift();
  }

  /** The video time that was playing at `wall`, or undefined before the first sample and during an ad. */
  mediaAt(wall: number): number | undefined {
    const first = this.points[0];
    if (!first) return undefined;
    let point = first;
    for (const candidate of this.points) {
      if (candidate.wall > wall) break;
      point = candidate;
    }
    if (point.media === undefined) return undefined;
    return Math.max(0, point.media + ((wall - point.wall) / 1000) * point.rate);
  }
}

/**
 * The stretches of a video (in seconds) whose audio was already transcribed, so a rewind can show the
 * lines it has instead of recognising and translating the same speech again.
 */
export class HeardSpans {
  private spans: { start: number; end: number }[] = [];

  /** Call regularly while the video plays and is listened to. A jump of more than `gap` starts a new span. */
  add(time: number, gap = 1): void {
    const span = this.spans.find((s) => time >= s.start && time <= s.end + gap);
    if (span) span.end = Math.max(span.end, time);
    else this.spans.push({ start: time, end: time });
    this.merge();
  }

  /** Sorts the spans and joins those that grew into each other. */
  private merge(): void {
    this.spans.sort((a, b) => a.start - b.start);
    this.spans = this.spans.reduce<{ start: number; end: number }[]>((merged, s) => {
      const last = merged.at(-1);
      if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
      else merged.push({ ...s });
      return merged;
    }, []);
  }

  /** Adds the stretch from `start` to `end`, merging it with any span it touches. */
  addSpan(start: number, end: number): void {
    if (!(end > start)) return;
    this.spans.push({ start, end });
    this.merge();
  }

  /** Whether `time` was heard, and more than `margin` seconds of that span still lie ahead. */
  covers(time: number, margin = 0): boolean {
    return this.spans.some((s) => time >= s.start && time < s.end - margin);
  }

  clear(): void {
    this.spans = [];
  }
}

/** One recognised line with wall-clock times (milliseconds). */
export interface SpokenLine {
  startWall: number;
  endWall: number;
  text: string;
}

/**
 * Places lines on the video's timeline. Lines that can't be placed or have no text are dropped. What played in the
 * middle of a line decides: one next to an ad can reach into it by the silence kept around speech.
 */
export function placeSpokenLines(lines: readonly SpokenLine[], clock: MediaClock): Cue[] {
  const cues: Cue[] = [];
  for (const line of lines) {
    const middle = clock.mediaAt((line.startWall + line.endWall) / 2);
    const text = line.text.trim();
    if (middle === undefined || !text) continue;
    const half = (line.endWall - line.startWall) / 2000;
    // A time from the other side of an ad or a jump would stretch the line over everything between.
    const near = (time: number | undefined, guess: number) => (time !== undefined && Math.abs(time - guess) <= half + 1 ? time : Math.max(0, guess));
    const start = near(clock.mediaAt(line.startWall), middle - half);
    const end = near(clock.mediaAt(line.endWall), middle + half);
    if (end <= start) continue;
    cues.push({ start, end, text });
  }
  return cues;
}

/** Whisper makes up lines for noise and music. These are the usual ones. */
const NOT_SPEECH = /^[\s♪♫♬~…・.,、。!?！？\-–—'"“”()（）\[\]【】]*$/;

/** Whether cue `at` repeats the one before it, in a run of four or more. */
function sameLines(cues: readonly Cue[], at: number): boolean {
  if (at === 0 || cues[at - 1]!.text !== cues[at]!.text) return false;
  let first = at;
  let last = at;
  while (first > 0 && cues[first - 1]!.text === cues[at]!.text) first--;
  while (cues[last + 1]?.text === cues[at]!.text) last++;
  return last - first >= 3;
}

/**
 * Places a speech engine's segments, timed from the start of the audio it was given, at `offset` seconds.
 * Empty and noise-only segments are dropped, and overlong ones cut (long-lines.ts). A missing end (Whisper's last chunk) becomes start + 2 s;
 * the next line caps it anyway.
 */
export function segmentsToCues(segments: readonly { start: number; end: number | null; text: string }[], offset: number, lang = ''): Cue[] {
  return segments
    .map((s) => ({ start: offset + s.start, end: offset + (s.end ?? s.start + 2), text: withoutLoops(s.text.trim()) }))
    .filter((cue) => cue.text && !NOT_SPEECH.test(cue.text))
    // The same line four times over is Whisper stuck in a loop: only the first of them was said.
    .filter((cue, i, cues) => !sameLines(cues, i))
    .flatMap((cue) => splitCue(cue, lang));
}

/** Seconds of `cue` that `others` cover together. */
function coveredSeconds(cue: Cue, others: readonly Cue[]): number {
  let seconds = 0;
  for (const other of others) seconds += Math.max(0, Math.min(other.end, cue.end) - Math.max(other.start, cue.start));
  return seconds;
}

/**
 * Adds new lines to the transcript, so rewatching or transcribing a part again doesn't duplicate it.
 * The engine can cut the same speech at other points the second time, so overlap is summed over all
 * lines: a new line whose time the existing lines mostly cover together is dropped, and an existing
 * line that the new lines mostly cover is replaced by them. Returns a new array sorted by start.
 */
export function addTranscribedCues(existing: readonly Cue[], incoming: readonly Cue[]): Cue[] {
  const mostly = (cue: Cue, others: readonly Cue[]) => coveredSeconds(cue, others) > (cue.end - cue.start) / 2;
  const added = incoming.filter((cue) => !mostly(cue, existing));
  const kept = existing.filter((cue) => !mostly(cue, added));
  return [...kept, ...added].sort((a, b) => a.start - b.start);
}

/**
 * Mixes decoded audio to mono at `toRate` (Whisper takes 16 kHz) by averaging the samples each output
 * sample covers. A rough low-pass, enough for speech.
 */
export function mixToMono(channels: readonly Float32Array[], fromRate: number, toRate = 16000): Float32Array {
  const length = channels[0]?.length ?? 0;
  const out = new Float32Array(Math.floor((length * toRate) / fromRate));
  const step = fromRate / toRate;
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    let sum = 0;
    for (const channel of channels) for (let j = from; j < to; j++) sum += channel[j]!;
    out[i] = sum / ((to - from) * channels.length);
  }
  return out;
}

/**
 * What's shown of speech that isn't finished, from the model's guess at it: its newest line. Speech without a pause
 * can be longer than a line, and all of it comes as lines once it's finished.
 */
export function liveGuess(segments: Parameters<typeof segmentsToCues>[0], lang: string): string {
  const text = segmentsToCues(segments, 0).reduce((line, cue) => joinText(line, cue.text), '');
  return splitLine(text, lang).at(-1) ?? '';
}
