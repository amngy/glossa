import type { Cue, SpokenLine } from '@glossa/core';

/**
 * Speech recognition for videos without subtitles. The offscreen document listens to a tab's audio and
 * runs a speech model on this device (entrypoints/asr-worker.ts); recognised lines travel back through the
 * background worker to the tab's content script. No audio leaves the device.
 */

export type AsrRequest =
  /**
   * Without `streamId`, the audio comes from the page as `AheadAudio` (look-ahead on YouTube, #44), or,
   * with `src`, is read ahead from that video file (a plain `<video src>`).
   * `cookies`: the file is on the site the viewer is on, so its server may ask for their login.
   * With `fromTab`, the page captures its video's sound and sends it as `PageAudio`.
   * `pack` is a speech pack id, CHROME_SPEECH, or COMPANION_HOST for the desktop companion.
   * `notice` replaces the usual loading message. `phrases` bias Chrome's recognizer (the video title, saved words).
   */
  | { type: 'asr-start'; tabId: number; streamId?: string; src?: string; cookies?: boolean; fromTab?: boolean; language: string; pack: string; notice?: string; phrases?: string[]; /** The YouTube video in the tab. */ video?: string | null }
  /** `tabId`: only if that tab is listened to. `video`: not if it's still on this YouTube video. */
  | { type: 'asr-stop'; tabId?: number; video?: string | null }
  /** Which tab is listened to. */
  | { type: 'asr-status' }
  /** While the viewer replays audio that was already transcribed, or an ad plays, the recogniser gets silence instead. */
  | { type: 'asr-hold'; hold: boolean; tabId?: number };

export interface AsrStatus {
  /** The tab being transcribed, if any. */
  tabId: number | null;
}

export type AsrEvent =
  | { kind: 'loading'; message: string }
  /** The page should capture its video's sound now and send it as `PageAudio`. */
  | { kind: 'capture' }
  /** `ahead`: the audio comes from the page's player (look-ahead), not from tab capture. */
  | { kind: 'listening'; language: string; ahead?: boolean }
  | { kind: 'lines'; lines: SpokenLine[] }
  /** Lines already on the video's timeline, from audio read ahead of the playhead. */
  | { kind: 'cues'; cues: Cue[] }
  /**
   * Look-ahead only: media time spans (seconds) whose audio is fully recognised, with its lines already sent
   * (or found to hold no speech). The overlay waits briefly where the next line isn't in one (#44).
   */
  | { kind: 'transcribed'; spans: { start: number; end: number }[] }
  /** The current best guess for the line being spoken; it may change with the next update. Empty: the line ended without a final. */
  | { kind: 'partial'; text: string }
  | { kind: 'error'; message: string }
  /** `taken`: another tab is being transcribed now. */
  | { kind: 'stopped'; taken?: boolean };

/** From the offscreen document to the background worker, which passes it on to the tab. */
export interface AsrEnvelope {
  glossaAsr: true;
  tabId: number;
  event: AsrEvent;
}

export function isAsrEnvelope(message: unknown): message is AsrEnvelope {
  return typeof message === 'object' && message !== null && (message as AsrEnvelope).glossaAsr === true;
}

/**
 * Audio frames the YouTube content script read from the player's appends, sent straight to the offscreen
 * document. `description` is the OpusHead or AAC's AudioSpecificConfig, `time` is media time in seconds; bytes are base64.
 */
export interface AheadAudio {
  glossaAhead: true;
  /** WebCodecs codec string: `opus` or `mp4a.40.*`. */
  codec: string;
  /** The video's time when this was sent; speech already behind it isn't transcribed. */
  playhead?: number;
  /** The page's SourceBuffer number; each has its own decoder. */
  buffer: number;
  sampleRate: number;
  channels: number;
  description?: string;
  frames: { time: number; data: string }[];
}

/** A block of the video's sound, captured in the page (lib/page-audio.ts), or why there is none. `pcm` is from `encodePcm`: 16 kHz mono. */
export type PageAudio = { glossaPageAudio: true } & ({ pcm: string; startWall: number } | { error: string });

export function isPageAudio(message: unknown): message is PageAudio {
  return typeof message === 'object' && message !== null && (message as PageAudio).glossaPageAudio === true;
}

/** The video's time, sent by the tab while look-ahead listens, so audio is read and recognised ahead of it. */
export interface AheadPlayhead {
  glossaPlayhead: true;
  time: number;
  /** The video jumped, and the tab sends the audio around here anew: what's waiting is dropped. */
  restart?: boolean;
}

export function isAheadPlayhead(message: unknown): message is AheadPlayhead {
  return typeof message === 'object' && message !== null && (message as AheadPlayhead).glossaPlayhead === true;
}

export function isAheadAudio(message: unknown): message is AheadAudio {
  return typeof message === 'object' && message !== null && (message as AheadAudio).glossaAhead === true;
}

// Extension messages are JSON, so bytes travel as base64.
export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

export function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

/** Between the offscreen document and the worker that runs the model. */
export type AsrWorkerRequest =
  | { type: 'load'; pack: string }
  | { type: 'transcribe'; id: number; samples: Float32Array; language: string };

export type AsrWorkerReply =
  | { type: 'ready' }
  | { type: 'error'; id?: number; message: string }
  | { type: 'lines'; id: number; chunks: { start: number; end: number | null; text: string }[] };
