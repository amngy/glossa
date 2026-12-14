import { describe, expect, it } from 'vitest';
import { mp4AudioIndex, readTopBox, sampleAt, sampleRanges, type Mp4AudioIndex } from '../src';

const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const chars = (text: string) => [...text].map((c) => c.charCodeAt(0));
const box = (type: string, ...body: number[][]) => {
  const bytes = body.flat();
  return [...u32(8 + bytes.length), ...chars(type), ...bytes];
};
const full = (type: string, flags: number, ...body: number[][]) => box(type, u32(flags), ...body);

const asc = [0x12, 0x10]; // AAC-LC, 44.1 kHz, stereo
const esds = full('esds', 0, [0x03, 25, 0, 1, 0], [0x04, 17, 0x40, 0x15, ...Array(11).fill(0)], [0x05, asc.length, ...asc]);
const audioEntry = (type: string, ...children: number[][]) =>
  box(type, Array(6).fill(0), u16(1), Array(8).fill(0), u16(2), u16(16), Array(4).fill(0), u32(44100 << 16), ...children);

/** A track: 5 samples of 1024 ticks at 44100 Hz, in two chunks (3 + 2) at offsets 1000 and 5000. */
function trak(handler: string, entry: number[], edits?: number[][]) {
  const stbl = box(
    'stbl',
    full('stsd', 0, u32(1), entry),
    full('stts', 0, u32(1), u32(5), u32(1024)),
    full('stsc', 0, u32(2), u32(1), u32(3), u32(1), u32(2), u32(2), u32(1)),
    full('stsz', 0, u32(0), u32(5), u32(10), u32(11), u32(12), u32(13), u32(14)),
    full('stco', 0, u32(2), u32(1000), u32(5000)),
  );
  return box(
    'trak',
    ...(edits ? [box('edts', full('elst', 0, u32(edits.length), ...edits.map(([duration, media]) => [...u32(duration!), ...u32(media!), ...u32(0x10000)])))] : []),
    box(
      'mdia',
      full('mdhd', 0, u32(0), u32(0), u32(44100), u32(0), u32(0)),
      full('hdlr', 0, u32(0), chars(handler), Array(12).fill(0), [0]),
      box('minf', stbl),
    ),
  );
}
const mvhd = full('mvhd', 0, u32(0), u32(0), u32(1000), u32(0));
const moov = (...traks: number[][]) => Uint8Array.from(box('moov', mvhd, ...traks));

describe('mp4AudioIndex', () => {
  it('lists the audio samples with their times and places, skipping the video track', () => {
    const result = mp4AudioIndex(moov(trak('vide', box('avc1', Array(78).fill(0))), trak('soun', audioEntry('mp4a', esds))));
    expect('index' in result).toBe(true);
    const { index } = result as { index: Mp4AudioIndex };
    expect(index.track).toEqual({ codec: 'mp4a.40.2', codecPrivate: Uint8Array.from(asc), channels: 2, sampleRate: 44100 });
    expect([...index.offsets]).toEqual([1000, 1010, 1021, 5000, 5013]);
    expect([...index.sizes]).toEqual([10, 11, 12, 13, 14]);
    expect([...index.times].map((t) => Math.round(t * 1e4) / 1e4)).toEqual([0, 0.0232, 0.0464, 0.0697, 0.0929]);
  });

  it('applies the edit list: an empty edit delays, a media time skips the priming', () => {
    const result = mp4AudioIndex(moov(trak('soun', audioEntry('mp4a', esds), [[500, 0xffffffff], [1000, 1024]])));
    const { index } = result as { index: Mp4AudioIndex };
    // 0.5 s of empty edit, minus 1024 ticks of priming.
    expect(index.times[0]).toBeCloseTo(0.5 - 1024 / 44100);
    expect(index.times[1]).toBeCloseTo(0.5);
  });

  it('reports encrypted, unknown codecs and missing audio', () => {
    expect(mp4AudioIndex(moov(trak('soun', audioEntry('enca'))))).toEqual({ error: 'encrypted' });
    expect(mp4AudioIndex(moov(trak('soun', audioEntry('Opus'))))).toEqual({ error: 'codec' });
    expect(mp4AudioIndex(moov(trak('vide', box('avc1'))))).toEqual({ error: 'no-audio' });
  });
});

describe('sampleAt and sampleRanges', () => {
  const index = (mp4AudioIndex(moov(trak('soun', audioEntry('mp4a', esds)))) as { index: Mp4AudioIndex }).index;

  it('finds the sample playing at a time', () => {
    expect(sampleAt(index.times, -1)).toBe(0);
    expect(sampleAt(index.times, 0.05)).toBe(2);
    expect(sampleAt(index.times, 99)).toBe(4);
  });

  it('joins samples next to each other, and ranges a small gap apart', () => {
    expect(sampleRanges(index, 0, 5, 0)).toEqual([
      { start: 1000, end: 1033 },
      { start: 5000, end: 5027 },
    ]);
    expect(sampleRanges(index, 1, 5, 10_000)).toEqual([{ start: 1010, end: 5027 }]);
  });
});

describe('readTopBox', () => {
  it('reads sizes, 64-bit sizes and boxes that run to the end of the file', () => {
    expect(readTopBox(Uint8Array.from(box('ftyp', [0, 0, 0, 0])), 0)).toEqual({ type: 'ftyp', start: 0, size: 12 });
    expect(readTopBox(Uint8Array.from([...u32(1), ...chars('mdat'), ...u32(1), ...u32(16)]), 40)).toEqual({ type: 'mdat', start: 40, size: 2 ** 32 + 16 });
    expect(readTopBox(Uint8Array.from([...u32(0), ...chars('mdat')]), 8)).toEqual({ type: 'mdat', start: 8, size: null });
    expect(readTopBox(Uint8Array.from([0, 0]), 0)).toBeNull();
  });
});
