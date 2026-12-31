import { describe, expect, it } from 'vitest';
import { KeptAudio } from '../src/asr/kept-audio';
import { HeardSpans } from '../src/asr/transcribe';

/** Ten-second pieces from `from` to `to`, named by their start. */
function read(audio: KeptAudio<number>, from: number, to: number, size = 1) {
  for (let at = from; at < to; at += 10) audio.add(at, at + 10, size, at);
}
const nothing = new HeardSpans();
function recognised(start: number, end: number) {
  const spans = new HeardSpans();
  spans.addSpan(start, end);
  return spans;
}

describe('KeptAudio', () => {
  it('hands out the start of the video after a jump back to before where transcription started', () => {
    const audio = new KeptAudio<number>(1000);
    read(audio, 0, 100);
    // Transcription starts at 50 s.
    expect(audio.take(45, 80, nothing)).toEqual([40, 50, 60, 70]);
    audio.restart();
    // And on into what's recognised, for the sentence under way where the two meet.
    expect(audio.take(5, 75, recognised(40, 80))).toEqual([0, 10, 20, 30, 40, 50]);
  });

  it('hands out each piece once as the playhead moves on', () => {
    const audio = new KeptAudio<number>(1000);
    read(audio, 0, 100);
    expect(audio.take(0, 30, nothing)).toEqual([0, 10, 20]);
    expect(audio.take(10, 40, nothing)).toEqual([30]);
  });

  it('gives again, after a jump, what was handed out but not recognised', () => {
    const audio = new KeptAudio<number>(1000);
    read(audio, 0, 30);
    audio.take(0, 30, nothing);
    audio.restart();
    expect(audio.take(0, 30, recognised(0, 10))).toEqual([10, 20]);
    audio.restart();
    expect(audio.take(0, 30, recognised(0, 30))).toEqual([]);
  });

  it('replaces a stretch that was read again', () => {
    const audio = new KeptAudio<number>(1000);
    read(audio, 0, 30);
    audio.add(10, 20, 1, 11);
    expect(audio.take(0, 30, nothing)).toEqual([0, 11, 20]);
  });

  it('drops another video’s pieces', () => {
    const audio = new KeptAudio<number>(1000);
    read(audio, 0, 40);
    audio.keepOnly((item) => item >= 20);
    expect(audio.take(0, 40, nothing)).toEqual([20, 30]);
  });

  it('drops the pieces read longest ago beyond its size', () => {
    const audio = new KeptAudio<number>(30);
    read(audio, 0, 50, 10);
    expect(audio.take(0, 50, nothing)).toEqual([20, 30, 40]);
  });
});
