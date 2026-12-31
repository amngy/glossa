import { mp4AudioIndex, readTopBox, sampleAt, sampleRanges, type Mp4AudioIndex, type Mp4TopBox, type WebmTrack } from '@glossa/core';

/**
 * Look-ahead for a plain `<video src>` file (#44): reads the audio just ahead of the playhead straight
 * from the file with Range requests, as the YouTube tap reads what YouTube's player appended. Runs in the
 * offscreen document, which has access to the file's server once the viewer granted it.
 *
 * Only MP4 with AAC audio: its index (`moov`) says where each audio sample lies. Encoders interleave
 * audio and video finely (ffmpeg: a few audio samples between every video frame), so the audio of ten
 * seconds lies in a few hundred pieces. Glossa asks for them in one multi-range request where the server
 * answers those (nginx and Apache do for files); elsewhere (most CDNs, S3) it reads the stretch whole,
 * video included, which downloads that part of the file a second time.
 *
 * A WebM file mixes audio and video inside every cluster with no index of the audio, so it isn't read.
 */

/** Audio is read up to this many seconds ahead of the playhead, a window at a time. */
const AHEAD_SECONDS = 60;
const WINDOW_SECONDS = 10;
/** Ten seconds of AAC are under 1,000 frames. */
const MAX_WINDOW_SAMPLES = 2000;
/** Reading starts this far before the playhead, so the first words aren't cut. */
const LEAD_IN = 0.5;
/** Top-level boxes read while looking for `moov`, which may sit after the media data. */
const MAX_BOXES = 32;
const HEAD_BYTES = 64 * 1024;
/** A bigger index is a sign that something is wrong; it isn't read. */
const MAX_MOOV_BYTES = 64 * 1024 * 1024;
const PARALLEL_REQUESTS = 4;
/** Pieces asked for in one multi-range request, which keeps its header well under servers' 8 KB limit. */
const RANGES_PER_REQUEST = 200;
/** Without multi-range answers, pieces closer than this are read as one, video in between included. */
const MERGE_GAP = 256 * 1024;

export interface DirectFrames {
  track: WebmTrack;
  frames: { time: number; data: Uint8Array }[];
}

export class DirectAudioError extends Error {}

const REASONS = {
  'no-audio': 'This video file has no audio track Glossa can find.',
  encrypted: 'This video’s audio is protected (DRM), so Glossa can’t read it ahead.',
  codec: 'Glossa reads ahead only AAC audio in MP4 files, and this video has other audio.',
  fragmented: 'This video file is split into fragments, which Glossa can’t read ahead yet.',
};

export class DirectAudioReader {
  private index: Mp4AudioIndex | null = null;
  private playhead = 0;
  private stopped = false;
  private readonly abort = new AbortController();
  /** Whether the server gets its cookies; undefined until it has answered. */
  private cookies: boolean | undefined;
  /** The next sample to read, and the video time where the current stretch of reading began. */
  private next = -1;
  private runStart = 0;
  private wake: (() => void) | null = null;
  /** Whether the server answers multi-range requests; unknown until the first one. */
  private multiRange: boolean | undefined = undefined;
  /** Bytes and requests so far, for the console. */
  readonly stats = { requests: 0, bytes: 0 };

  constructor(
    private readonly url: string,
    /** Whether the server may be told who the viewer is, if it doesn't answer without. */
    private readonly mayLogIn: boolean,
    private readonly onFrames: (audio: DirectFrames, playhead: number) => void,
  ) {}

  /** Reads the file's index, then keeps reading ahead until `stop`. Rejects with the reason it can't. */
  async run(): Promise<void> {
    const moov = await this.findMoov();
    const result = mp4AudioIndex(moov);
    if ('error' in result) throw new DirectAudioError(REASONS[result.error]);
    this.index = result.index;
    while (!this.stopped) {
      const index = this.index;
      const { times } = index;
      const playhead = this.playhead;
      const reading = this.next >= 0 && this.next < times.length ? times[this.next]! : Infinity;
      // A seek outside what was read (or is next to read) starts a new stretch there.
      if (this.next < 0 || playhead < this.runStart - 1 || playhead > reading + 1) {
        this.next = sampleAt(times, playhead - LEAD_IN);
        this.runStart = times[this.next]!;
      }
      if (this.next >= times.length || times[this.next]! > playhead + AHEAD_SECONDS) {
        await this.sleep(1000);
        continue;
      }
      const from = this.next;
      let to = sampleAt(times, times[from]! + WINDOW_SECONDS) + 1;
      to = Math.min(Math.max(to, from + 1), from + MAX_WINDOW_SAMPLES);
      const frames = await this.readSamples(index, from, to);
      if (this.stopped) return;
      // Skipped if the viewer jumped elsewhere meanwhile; the loop then starts reading there.
      if (this.next !== from) continue;
      this.next = to;
      this.onFrames({ track: index.track, frames }, this.playhead);
    }
  }

  setPlayhead(time: number): void {
    this.playhead = time;
    // A jump outside the stretch being read: start over there without waiting.
    const times = this.index?.times;
    const reading = times && this.next >= 0 && this.next < times.length ? times[this.next]! : undefined;
    if (reading !== undefined && (time < this.runStart - 1 || time > reading + 1)) this.next = -1;
    this.wake?.();
  }

  stop(): void {
    this.stopped = true;
    this.abort.abort();
    this.wake?.();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        resolve();
      }
      this.wake = done;
    });
  }

  /** Walks the file's top-level boxes, fetching only their headers, until it finds `moov`. */
  private async findMoov(): Promise<Uint8Array> {
    let head = await this.fetchRange(0, HEAD_BYTES);
    let headStart = 0;
    let at = 0;
    for (let i = 0; i < MAX_BOXES; i++) {
      let box: Mp4TopBox | null =
        at >= headStart && at + 16 <= headStart + head.length ? readTopBox(head.subarray(at - headStart, at - headStart + 16), at) : null;
      if (!box) {
        head = await this.fetchRange(at, 16);
        headStart = at;
        box = readTopBox(head, at);
      }
      if (!box) break;
      if (box.type === 'moov') {
        if (box.size === null || box.size > MAX_MOOV_BYTES) break;
        const end = box.start + box.size;
        if (box.start >= headStart && end <= headStart + head.length) return head.slice(box.start - headStart, end - headStart);
        return this.fetchRange(box.start, box.size);
      }
      if (box.type === 'moof') throw new DirectAudioError(REASONS.fragmented);
      if (box.size === null) break;
      at = box.start + box.size;
    }
    throw new DirectAudioError('Glossa couldn’t find the index of this video file, so it can’t read it ahead.');
  }

  private async readSamples(index: Mp4AudioIndex, from: number, to: number): Promise<DirectFrames['frames']> {
    let pieces: { start: number; data: Uint8Array }[] | null = null;
    if (this.multiRange !== false) pieces = await this.readPieces(sampleRanges(index, from, to, 0));
    if (!pieces) {
      const ranges = sampleRanges(index, from, to, MERGE_GAP);
      pieces = [];
      for (let i = 0; i < ranges.length && !this.stopped; i += PARALLEL_REQUESTS) {
        const batch = ranges.slice(i, i + PARALLEL_REQUESTS);
        const read = await Promise.all(batch.map((range) => this.fetchRange(range.start, range.end - range.start)));
        read.forEach((data, k) => pieces!.push({ start: batch[k]!.start, data }));
      }
    }
    if (this.stopped) return [];
    pieces.sort((a, b) => a.start - b.start);
    const frames: DirectFrames['frames'] = [];
    let p = 0;
    // Samples that lie on top of each other would be copied many times over.
    let left = pieces.reduce((sum, piece) => sum + piece.data.length, 0);
    for (let i = from; i < to; i++) {
      const start = index.offsets[i]!;
      const end = start + index.sizes[i]!;
      while (p < pieces.length && start >= pieces[p]!.start + pieces[p]!.data.length) p++;
      const piece = pieces[p];
      if (!piece || start < piece.start || end > piece.start + piece.data.length) continue;
      left -= end - start;
      if (left < 0) throw new DirectAudioError('The index of this video file is broken, so Glossa can’t read it ahead.');
      frames.push({ time: index.times[i]!, data: piece.data.slice(start - piece.start, end - piece.start) });
    }
    return frames;
  }

  /**
   * Reads byte ranges with multi-range requests. Returns null, and stops trying, if the server answers
   * with anything but the parts asked for (most often the first range alone, or the whole file).
   */
  private async readPieces(ranges: { start: number; end: number }[]): Promise<{ start: number; data: Uint8Array }[] | null> {
    const pieces: { start: number; data: Uint8Array }[] = [];
    for (let i = 0; i < ranges.length; i += RANGES_PER_REQUEST) {
      const batch = ranges.slice(i, i + RANGES_PER_REQUEST);
      if (batch.length === 1) {
        pieces.push({ start: batch[0]!.start, data: await this.fetchRange(batch[0]!.start, batch[0]!.end - batch[0]!.start) });
        continue;
      }
      const response = await this.request(batch.map((range) => `${range.start}-${range.end - 1}`).join(','));
      const parts = response.status === 206 ? await readByteRanges(response, batch.reduce((sum, range) => sum + range.end - range.start, 1 << 20)) : null;
      if (response.status !== 206 || !parts) void response.body?.cancel().catch(() => {});
      // Every range asked for must be inside a part; servers may join ranges that are close.
      const covered = parts && batch.every((range) => parts.some((part) => part.start <= range.start && part.start + part.data.length >= range.end));
      if (!covered) {
        this.multiRange = false;
        return null;
      }
      this.multiRange = true;
      for (const part of parts) this.stats.bytes += part.data.length;
      pieces.push(...parts);
      if (this.stopped) break;
    }
    return pieces;
  }

  private async request(ranges: string): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(this.url, {
        headers: { Range: `bytes=${ranges}` },
        signal: this.abort.signal,
        // No detours with cookies: they could lead to a site the viewer isn't on.
        ...(this.cookies ? { credentials: 'include', redirect: 'error' } : { credentials: 'omit' }),
      });
    } catch (error) {
      throw new DirectAudioError(`Glossa couldn’t read the video file: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.stats.requests++;
    if (response.status !== 206 && this.cookies === undefined && this.mayLogIn) {
      void response.body?.cancel().catch(() => {});
      this.cookies = true;
      return this.request(ranges);
    }
    this.cookies ??= false;
    return response;
  }

  /** `length` bytes from `start`, or fewer at the end of the file. */
  private async fetchRange(start: number, length: number): Promise<Uint8Array> {
    const response = await this.request(`${start}-${start + length - 1}`);
    if (response.status === 416) return new Uint8Array(0);
    if (response.status !== 206) {
      // A 200 would be the whole file: don't download it.
      void response.body?.cancel().catch(() => {});
      throw new DirectAudioError(
        response.ok
          ? 'The video’s server doesn’t send parts of the file, so Glossa can’t read it ahead.'
          : `The video’s server answered ${response.status}, so Glossa can’t read it ahead.`,
      );
    }
    const data = await readBody(response, length);
    this.stats.bytes += data.length;
    return data;
  }
}

/**
 * The parts of a `multipart/byteranges` answer, each with its place in the file; null if the answer is a
 * single range (the server ignored the others) or can't be read.
 */
async function readByteRanges(response: Response, limit: number): Promise<{ start: number; data: Uint8Array }[] | null> {
  const boundary = /multipart\/byteranges;.*boundary="?([^";]+)"?/i.exec((response.headers.get('Content-Type') ?? '').slice(0, 200))?.[1];
  if (!boundary) return null;
  const body = await readBody(response, limit);
  const text = new TextDecoder('latin1');
  const marker = new TextEncoder().encode(`--${boundary}`);
  const find = (needle: Uint8Array, from: number) => {
    outer: for (let i = from; i + needle.length <= body.length; i++) {
      for (let k = 0; k < needle.length; k++) if (body[i + k] !== needle[k]) continue outer;
      return i;
    }
    return -1;
  };
  const blank = Uint8Array.of(13, 10, 13, 10);
  const parts: { start: number; data: Uint8Array }[] = [];
  for (let at = find(marker, 0); at >= 0; ) {
    const headersEnd = find(blank, at + marker.length);
    if (headersEnd < 0) break;
    const range = /content-range:\s*bytes\s+(\d+)-(\d+)/i.exec(text.decode(body.subarray(at, headersEnd)));
    if (!range) break;
    const start = Number(range[1]);
    const end = Number(range[2]) + 1;
    const dataStart = headersEnd + blank.length;
    if (!(end > start) || dataStart + (end - start) > body.length) return null;
    parts.push({ start, data: body.slice(dataStart, dataStart + (end - start)) });
    at = find(marker, dataStart + (end - start));
  }
  return parts.length > 0 ? parts : null;
}

/** The whole answer, unless it's longer than what was asked for. */
async function readBody(response: Response, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body!.getReader();
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    length += next.value.length;
    if (length > limit) {
      void reader.cancel().catch(() => {});
      throw new DirectAudioError('The video’s server sent more than Glossa asked for, so Glossa can’t read it ahead.');
    }
    chunks.push(next.value);
  }
  const data = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    data.set(chunk, at);
    at += chunk.length;
  }
  return data;
}
