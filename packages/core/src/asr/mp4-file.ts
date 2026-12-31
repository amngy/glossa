/**
 * Reads the audio of a plain MP4 file (a `<video src>` that isn't fed through Media Source Extensions)
 * for look-ahead transcription (#44). The file's `moov` box lists where every audio sample lies, so
 * the audio just ahead of the playhead can be fetched with Range requests, without the video around it.
 */

import { aacCodec, audioSpecificConfig, readMp4Box, type Mp4Box } from './mp4';
import type { WebmTrack } from './webm';

/** Where a top-level box starts and how long it is; `size` is null when it runs to the end of the file. */
export interface Mp4TopBox {
  type: string;
  start: number;
  size: number | null;
}

/** The top-level box whose header starts `data` (fetched from `offset` in the file), or null if `data` is too short. */
export function readTopBox(data: Uint8Array, offset: number): Mp4TopBox | null {
  if (data.length < 8) return null;
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  const size = view.getUint32(0);
  const type = String.fromCharCode(...data.subarray(4, 8));
  if (size === 1) {
    if (data.length < 16) return null;
    return { type, start: offset, size: Number(view.getBigUint64(8)) };
  }
  if (size !== 0 && size < 8) return null;
  return { type, start: offset, size: size === 0 ? null : size };
}

/** An audio track's settings and samples: start time (seconds), byte offset in the file, and size. */
export interface Mp4AudioIndex {
  track: WebmTrack;
  times: Float64Array;
  offsets: Float64Array;
  sizes: Uint32Array;
}

export type Mp4AudioResult = { index: Mp4AudioIndex } | { error: 'no-audio' | 'encrypted' | 'codec' | 'fragmented' };

/** Boxes on the way to a track's sample tables. */
const PATH = new Set(['trak', 'mdia', 'minf', 'stbl', 'edts']);

/**
 * Finds the first audio track in a `moov` box (the whole box, header included) and lists its samples.
 * Only AAC is read; an encrypted track (DRM) or a fragmented file (samples listed in `moof` boxes
 * instead) is reported, not read.
 */
export function mp4AudioIndex(moov: Uint8Array): Mp4AudioResult {
  const root = readMp4Box(moov, 0);
  if (!root || root.type !== 'moov') return { error: 'no-audio' };
  const view = new DataView(moov.buffer, moov.byteOffset, moov.length);
  const children = (parent: Mp4Box): Mp4Box[] => {
    const found: Mp4Box[] = [];
    for (let at = parent.body; ; ) {
      const box = readMp4Box(moov, at);
      if (!box || box.end > parent.end || box.end <= at) return found;
      found.push(box);
      at = box.end;
    }
  };
  const find = (parent: Mp4Box, type: string): Mp4Box | undefined => {
    for (const box of children(parent)) {
      if (box.type === type) return box;
      if (PATH.has(box.type)) {
        const inner = find(box, type);
        if (inner) return inner;
      }
    }
    return undefined;
  };

  const top = children(root);
  const mvhd = top.find((box) => box.type === 'mvhd');
  const movieScale = mvhd ? view.getUint32(mvhd.body + (moov[mvhd.body] === 1 ? 20 : 12)) : 0;
  let sawEncrypted = false;
  let sawAudio = false;
  for (const trak of top.filter((box) => box.type === 'trak')) {
    const hdlr = find(trak, 'hdlr');
    if (!hdlr || String.fromCharCode(...moov.subarray(hdlr.body + 8, hdlr.body + 12)) !== 'soun') continue;
    sawAudio = true;
    const stsd = find(trak, 'stsd');
    const entry = stsd && readMp4Box(moov, stsd.body + 8);
    if (!entry) continue;
    if (entry.type === 'enca') {
      sawEncrypted = true;
      continue;
    }
    if (entry.type !== 'mp4a') continue;
    // QuickTime sound descriptions add fields after the version-0 ones: 16 bytes in version 1, 36 in version 2.
    const version = view.getUint16(entry.body + 8);
    let config: Uint8Array | null = null;
    for (let at = entry.body + 28 + (version === 1 ? 16 : version === 2 ? 36 : 0); ; ) {
      const box = readMp4Box(moov, at);
      if (!box || box.end > entry.end || box.end <= at) break;
      if (box.type === 'esds') config = audioSpecificConfig(moov.subarray(box.body + 4, box.end));
      at = box.end;
    }
    const mdhd = find(trak, 'mdhd');
    const timescale = mdhd ? view.getUint32(mdhd.body + (moov[mdhd.body] === 1 ? 20 : 12)) : 0;
    if (!config || !timescale) return { error: 'codec' };
    const track: WebmTrack = {
      codec: aacCodec(config),
      codecPrivate: config,
      channels: view.getUint16(entry.body + 16),
      sampleRate: view.getUint32(entry.body + 24) >>> 16,
    };
    const samples = sampleTable(moov, view, find, trak, timescale);
    if (!samples) return { error: 'fragmented' };
    const shift = editShift(moov, view, find(trak, 'elst'), timescale, movieScale);
    for (let i = 0; i < samples.times.length; i++) samples.times[i] = samples.times[i]! + shift;
    return { index: { track, ...samples } };
  }
  return { error: sawEncrypted ? 'encrypted' : sawAudio ? 'codec' : 'no-audio' };
}

/** About 30 hours of AAC. */
const MAX_SAMPLES = 5_000_000;
/** An AAC frame has 768 bytes per channel at most. */
const MAX_SAMPLE_BYTES = 64 * 1024;

function sampleTable(
  moov: Uint8Array,
  view: DataView,
  find: (parent: Mp4Box, type: string) => Mp4Box | undefined,
  trak: Mp4Box,
  timescale: number,
): Omit<Mp4AudioIndex, 'track'> | null {
  const stsz = find(trak, 'stsz');
  const stco = find(trak, 'stco') ?? find(trak, 'co64');
  const stsc = find(trak, 'stsc');
  const stts = find(trak, 'stts');
  if (!stsz || !stco || !stsc || !stts) return null;
  const count = view.getUint32(stsz.body + 8);
  if (count === 0 || count > MAX_SAMPLES) return null;
  const fixed = view.getUint32(stsz.body + 4);
  const sizes = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    sizes[i] = fixed || view.getUint32(stsz.body + 12 + i * 4);
    if (sizes[i]! > MAX_SAMPLE_BYTES) return null;
  }

  const chunks = view.getUint32(stco.body + 4);
  const wide = stco.type === 'co64';
  const chunkOffset = (i: number) => (wide ? Number(view.getBigUint64(stco.body + 8 + i * 8)) : view.getUint32(stco.body + 8 + i * 4));
  // stsc: runs of chunks with the same number of samples, from a first chunk (counted from 1).
  const runs = view.getUint32(stsc.body + 4);
  const offsets = new Float64Array(count);
  let sample = 0;
  for (let r = 0; r < runs && sample < count; r++) {
    const first = view.getUint32(stsc.body + 8 + r * 12) - 1;
    const perChunk = view.getUint32(stsc.body + 12 + r * 12);
    const last = r + 1 < runs ? view.getUint32(stsc.body + 8 + (r + 1) * 12) - 1 : chunks;
    if (last < first) return null;
    for (let chunk = first; chunk < last && chunk < chunks && sample < count; chunk++) {
      let offset = chunkOffset(chunk);
      for (let k = 0; k < perChunk && sample < count; k++) {
        offsets[sample] = offset;
        offset += sizes[sample]!;
        sample++;
      }
    }
  }
  if (sample < count) return null;

  const times = new Float64Array(count);
  const entries = view.getUint32(stts.body + 4);
  let time = 0;
  sample = 0;
  for (let e = 0; e < entries && sample < count; e++) {
    const repeat = view.getUint32(stts.body + 8 + e * 8);
    const delta = view.getUint32(stts.body + 12 + e * 8);
    for (let k = 0; k < repeat && sample < count; k++) {
      times[sample++] = time / timescale;
      time += delta;
    }
  }
  // A short table: the rest follow on at the last spacing.
  for (; sample < count; sample++) times[sample] = sample > 1 ? 2 * times[sample - 1]! - times[sample - 2]! : 0;
  return { times, offsets, sizes };
}

/**
 * Seconds to add to a sample's decode time to get its time in the video, from the edit list: empty edits
 * delay the track, and the first real edit says where in the track playback starts (e.g. after AAC's priming).
 */
function editShift(moov: Uint8Array, view: DataView, elst: Mp4Box | undefined, timescale: number, movieScale: number): number {
  if (!elst) return 0;
  const version = moov[elst.body];
  const entries = view.getUint32(elst.body + 4);
  let delay = 0;
  for (let e = 0, at = elst.body + 8; e < entries; e++) {
    const duration = version === 1 ? Number(view.getBigUint64(at)) : view.getUint32(at);
    const mediaTime = version === 1 ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4);
    at += version === 1 ? 20 : 12;
    if (mediaTime === -1) {
      if (movieScale) delay += duration / movieScale;
      continue;
    }
    return delay - mediaTime / timescale;
  }
  return delay;
}

/** Index of the last sample starting at or before `time` (0 if none does). */
export function sampleAt(times: Float64Array, time: number): number {
  let low = 0;
  let high = times.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (times[mid]! <= time) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * Byte ranges that hold samples `from` up to (not including) `to`. Samples next to each other in the file
 * share a range, and so do ranges less than `maxGap` bytes apart: one request costs more than a few KB of
 * video read along with them.
 */
export function sampleRanges(index: Mp4AudioIndex, from: number, to: number, maxGap = 64 * 1024): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = [];
  for (let i = from; i < to && i < index.sizes.length; i++) {
    const start = index.offsets[i]!;
    const end = start + index.sizes[i]!;
    const last = ranges.at(-1);
    if (last && start >= last.end && start - last.end <= maxGap) last.end = end;
    else ranges.push({ start, end });
  }
  return ranges;
}
