import { describe, expect, it } from 'vitest';
import { addTranscribedCues, Endpointer, HeardSpans, MediaClock, placeSpokenLines, segmentsToCues } from '../src';

const RATE = 16000;
const silence = (seconds: number) => new Float32Array(Math.round(seconds * RATE));
const tone = (seconds: number, amplitude = 0.2) =>
  Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => amplitude * Math.sin(i * 0.3));
const join = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
};

/** Takes a tone for speech, and a softer one for something between speech and silence. */
const listener = { next: (frame: Float32Array) => Math.min(1, Math.max(...frame) * 4) };

describe('Endpointer', () => {
  it('cuts speech at pauses and drops short blips', () => {
    const endpointer = new Endpointer(listener);
    const found = [
      ...endpointer.push(join(silence(1), tone(1.5), silence(1), tone(0.1), silence(1))),
      ...endpointer.flush(),
    ];
    expect(found).toHaveLength(1);
    const seconds = found[0]!.samples.length / RATE;
    expect(seconds).toBeGreaterThan(1.5);
    expect(seconds).toBeLessThan(2.5);
    // Starts a little before the speech (1 s in), so the first sound isn't clipped.
    expect(found[0]!.start / RATE).toBeGreaterThan(0.7);
    expect(found[0]!.start / RATE).toBeLessThanOrEqual(1);
  });

  it('cuts speech that never pauses at the maximum length', () => {
    const endpointer = new Endpointer(listener, { maxLength: 10 });
    const found = [...endpointer.push(tone(25)), ...endpointer.flush()];
    expect(found.map((u) => Math.round(u.samples.length / RATE))).toEqual([10, 10, 5]);
    expect(found[1]!.start).toBe(found[0]!.samples.length);
  });

  it('cuts long speech where it is least likely to be inside a word', () => {
    const endpointer = new Endpointer(listener, { maxLength: 10 });
    const found = [...endpointer.push(join(tone(8), tone(0.2, 0.1), tone(4))), ...endpointer.flush()];
    expect(found).toHaveLength(2);
    expect(found[0]!.samples.length / RATE).toBeCloseTo(8.1, 0);
    expect(found[1]!.start).toBe(found[0]!.samples.length);
  });

  it('gives the same result however the audio is chunked', () => {
    const audio = join(silence(0.7), tone(2), silence(0.8), tone(1));
    const whole = new Endpointer(listener);
    const expected = [...whole.push(audio), ...whole.flush()];
    const pieces = new Endpointer(listener);
    const found: ReturnType<Endpointer['push']> = [];
    for (let i = 0; i < audio.length; i += 1000) found.push(...pieces.push(audio.subarray(i, i + 1000)));
    found.push(...pieces.flush());
    expect(found.map((u) => [u.start, u.samples.length])).toEqual(expected.map((u) => [u.start, u.samples.length]));
  });
});

describe('Endpointer.unfinished', () => {
  it('gives the speech so far, and nothing between utterances', () => {
    const endpointer = new Endpointer({ next: (frame) => (frame[1] ? 1 : 0) });
    endpointer.push(silence(1));
    expect(endpointer.unfinished).toBeNull();
    endpointer.push(tone(1));
    // With the quarter of a second kept before it.
    expect(endpointer.unfinished!.length / RATE).toBeCloseTo(1.25, 1);
    expect(endpointer.push(silence(1))).toHaveLength(1);
    expect(endpointer.unfinished).toBeNull();
  });
});

describe('MediaClock', () => {
  it('follows the video through a pause and a seek', () => {
    const clock = new MediaClock();
    expect(clock.mediaAt(1000)).toBeUndefined();
    clock.record(1000, 10);
    clock.record(1250, 10.25);
    // Paused for a while, then the viewer seeked back to 3 s.
    clock.record(9000, 3);
    expect(clock.mediaAt(1500)).toBeCloseTo(10.5);
    expect(clock.mediaAt(9500)).toBeCloseTo(3.5);
  });

  it('uses the playback rate', () => {
    const clock = new MediaClock();
    clock.record(0, 0, 2);
    expect(clock.mediaAt(1000)).toBeCloseTo(2);
  });
});

describe('placeSpokenLines / addTranscribedCues', () => {
  it('places lines on the timeline and skips what it cannot place', () => {
    const clock = new MediaClock();
    clock.record(1000, 5);
    const cues = placeSpokenLines(
      [
        { startWall: 1500, endWall: 3500, text: ' こんにちは ' },
        { startWall: 4000, endWall: 4000, text: 'empty span' },
        { startWall: 5000, endWall: 6000, text: '  ' },
      ],
      clock,
    );
    expect(cues).toEqual([{ start: 5.5, end: 7.5, text: 'こんにちは' }]);
  });

  it('leaves out what was said in an ad, and keeps lines that only touch it', () => {
    const clock = new MediaClock();
    clock.record(0, 100);
    clock.record(10_000, undefined);
    clock.record(20_000, 110);
    const cues = placeSpokenLines(
      [
        { startWall: 7000, endWall: 10_200, text: 'before' },
        { startWall: 12_000, endWall: 15_000, text: 'ad' },
        { startWall: 17_000, endWall: 20_500, text: 'end of the ad' },
        { startWall: 19_800, endWall: 23_800, text: 'after' },
      ],
      clock,
    );
    expect(cues.map((cue) => cue.text)).toEqual(['before', 'after']);
    expect(cues[0]!.start).toBeCloseTo(107);
    expect(cues[0]!.end).toBeCloseTo(110.2);
    expect(cues[1]!.start).toBeCloseTo(109.8);
    expect(cues[1]!.end).toBeCloseTo(113.8);
  });

  it('keeps a line that starts as an ad ends short, though the player was still at the ad’s time', () => {
    const clock = new MediaClock();
    clock.record(0, undefined);
    clock.record(1000, 15); // the ad's own time
    clock.record(1150, 300);
    expect(placeSpokenLines([{ startWall: 1050, endWall: 3050, text: 'on we go' }], clock)).toEqual([
      { start: expect.closeTo(299.9), end: expect.closeTo(301.9), text: 'on we go' },
    ]);
  });

  it('does not duplicate a part of the video that was watched again', () => {
    const first = [
      { start: 0, end: 4, text: 'a' },
      { start: 5, end: 8, text: 'b' },
    ];
    const again = [
      { start: 0.2, end: 3.9, text: 'a again' },
      { start: 9, end: 11, text: 'c' },
      { start: 4, end: 4.9, text: 'between' },
    ];
    expect(addTranscribedCues(first, again).map((cue) => cue.text)).toEqual(['a', 'between', 'b', 'c']);
  });

  it('does not duplicate a line that a second transcription cut at other points', () => {
    const first = [
      { start: 0, end: 2, text: 'A B' },
      { start: 2, end: 4, text: 'C D' },
      { start: 4, end: 6, text: 'E F' },
    ];
    // Straddles two lines, half of each: neither covers more than half of it alone.
    expect(addTranscribedCues(first, [{ start: 1, end: 3, text: 'B C' }]).map((cue) => cue.text)).toEqual(['A B', 'C D', 'E F']);
    // One long line where the first pass had two.
    expect(addTranscribedCues(first, [{ start: 0, end: 4, text: 'A B C D' }]).map((cue) => cue.text)).toEqual([
      'A B',
      'C D',
      'E F',
    ]);
  });

  it('replaces short old lines that a new line mostly covers', () => {
    const first = [
      { start: 0, end: 1, text: 'A' },
      { start: 3, end: 3.5, text: 'C' },
    ];
    const again = [{ start: 0.8, end: 5, text: 'B C D' }];
    expect(addTranscribedCues(first, again).map((cue) => cue.text)).toEqual(['A', 'B C D']);
  });
});

describe('segmentsToCues', () => {
  it('moves segments to media time and drops noise lines', () => {
    const segments = [
      { start: 0.4, end: 1.9, text: ' 今週末は ' },
      { start: 2, end: 2.5, text: '♪' },
      { start: 2.6, end: null, text: '晴れです' },
    ];
    expect(segmentsToCues(segments, 40.25)).toEqual([
      { start: 40.65, end: 42.15, text: '今週末は' },
      { start: 42.85, end: 44.85, text: '晴れです' },
    ]);
  });

  it('keeps one of a line that comes four times or more', () => {
    const lines = (...texts: string[]) => segmentsToCues(texts.map((text, i) => ({ start: i, end: i + 1, text })), 0).map((cue) => cue.text);
    expect(lines('Hi.', 'Go on.', 'Go on.', 'Go on.', 'Go on.', 'Bye.')).toEqual(['Hi.', 'Go on.', 'Bye.']);
    expect(lines('No.', 'No.', 'No.')).toEqual(['No.', 'No.', 'No.']);
  });
});

describe('HeardSpans', () => {
  it('grows while playing, splits on a seek, and merges when they meet', () => {
    const heard = new HeardSpans();
    for (let t = 10; t <= 20; t += 0.25) heard.add(t);
    expect(heard.covers(15)).toBe(true);
    expect(heard.covers(19.5, 1)).toBe(false); // near the end: listen again
    expect(heard.covers(25)).toBe(false);
    heard.add(30); // seek ahead
    expect(heard.covers(25)).toBe(false);
    for (let t = 20; t <= 30; t += 0.5) heard.add(t); // plays on into the later span
    expect(heard.covers(25)).toBe(true);
    heard.add(5); // rewind before anything heard
    expect(heard.covers(5.5)).toBe(false);
    heard.clear();
    expect(heard.covers(15)).toBe(false);
  });
});
