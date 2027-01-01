import { betweenJapaneseWords, japaneseMark } from './japanese';
import { endsSentence, lineLength } from './sentences';
import { melPicture } from './mel';

/**
 * Runs NVIDIA's Parakeet speech models. They read only as much sound as there is, while Whisper always reads 30 s,
 * so they are far bigger and still faster. This is everything around the networks, which the caller runs.
 */

/** Seconds per step of the model's output. */
const STEP = 0.08;
/** How many steps one piece of text can take in the TDT models. */
const LONGEST_JUMP = 4;
/** Pieces of text per step at most; more is the model stuck. */
const MOST_PER_STEP = 10;
/** A stretch this long (seconds) without a word, inside what the voice detection took for speech, is heard again. */
const GAP = 1.2;
/** Sound around the gap that is heard with it. */
const EDGE = 0.1;
/** Lines are cut at pauses this long (seconds) once they have some length, and anywhere between words at the most. */
const PAUSE = 0.3;
const SOME_LENGTH = 24;
const MOST_LENGTH = 84;
/** Japanese isn't cut inside a word, up to this length. */
const HARD_LENGTH = 100;
/** A lone character this soon (seconds) in a gap is the end of the word before it, heard twice. */
const ECHO = 0.3;
const MARK = /^[。、!?！？]$/;

export interface SpeechPiece {
  token: number;
  /** Seconds from the start of the sound. */
  start: number;
  end: number;
}

/** What the caller has to run for a transducer (TDT) model. */
export interface TransducerNetworks<State> {
  bands: number;
  /** Token ids from here on aren't text: the blank, then how many steps to move on. */
  blank: number;
  /** Returns the encoder's output: `width` numbers for each of `steps` moments, moment after moment. */
  encode(mel: Float32Array, frames: number): Promise<{ data: Float32Array; steps: number; width: number }>;
  /** Reads the last token (the blank at the start) and the state before it. */
  predict(token: number, state: State | undefined): Promise<State>;
  /** Scores every token, the blank and then every jump, for one moment. */
  join(moment: Float32Array, state: State): Promise<Float32Array>;
}

function best(scores: Float32Array, from: number, to: number): number {
  let at = from;
  for (let i = from + 1; i < to; i++) if (scores[i]! > scores[at]!) at = i;
  return at;
}

export async function transduce<State>(samples: Float32Array, networks: TransducerNetworks<State>): Promise<SpeechPiece[]> {
  const { data: mel, frames } = melPicture(samples, networks.bands);
  const { data, steps, width } = await networks.encode(mel, frames);
  const { blank } = networks;
  const pieces: SpeechPiece[] = [];
  let state = await networks.predict(blank, undefined);
  let here = 0;
  for (let at = 0; at < steps; ) {
    const scores = await networks.join(data.subarray(at * width, (at + 1) * width), state);
    const token = best(scores, 0, blank + 1);
    let jump = best(scores, blank + 1, blank + 2 + LONGEST_JUMP) - blank - 1;
    if (token !== blank) {
      pieces.push({ token, start: at * STEP, end: (at + Math.max(1, jump)) * STEP });
      state = await networks.predict(token, state);
    }
    here = jump === 0 ? here + 1 : 0;
    if (jump === 0 && (token === blank || here >= MOST_PER_STEP)) [jump, here] = [1, 0];
    at += jump;
  }
  return pieces;
}

/** Reads the output of a CTC model: `width` scores for each of `steps` moments. */
export function collapse(scores: Float32Array, steps: number, width: number, blank: number): SpeechPiece[] {
  const pieces: SpeechPiece[] = [];
  let before = blank;
  for (let at = 0; at < steps; at++) {
    const token = best(scores, at * width, (at + 1) * width) - at * width;
    if (token !== blank && token !== before) pieces.push({ token, start: at * STEP, end: (at + 1) * STEP });
    else if (token !== blank) pieces.at(-1)!.end = (at + 1) * STEP;
    before = token;
  }
  return pieces;
}

/**
 * The Japanese model sometimes skips whole phrases in a long piece of speech, but hears them when it gets only that
 * part. So this listens again to every longer gap, once. The European one gains nothing from it.
 */
export async function hearGaps(
  samples: Float32Array,
  hear: (samples: Float32Array) => Promise<SpeechPiece[]>,
  tokens: readonly string[],
): Promise<SpeechPiece[]> {
  const isWord = ({ token }: SpeechPiece) => /^(?!<).*[\p{L}\p{N}]/u.test(tokens[token] ?? '');
  const total = samples.length / 16000;
  const pieces: SpeechPiece[] = [];
  let heardTo = 0;
  const fill = async (to: number) => {
    if (to - heardTo < GAP) return;
    const from = Math.max(0, heardTo - EDGE);
    const part = samples.subarray(Math.round(from * 16000), Math.round(Math.min(total, to + EDGE) * 16000));
    const found = await hear(part);
    // Its full stop is only where this part ended.
    if (tokens[found.at(-1)?.token ?? -1] === '。') found.pop();
    const words = found.filter(isWord);
    if (words.length === 1 && heardTo > 0 && words[0]!.start < ECHO && (tokens[words[0]!.token] ?? '').replace('▁', '').length === 1) return;
    if (words.length > 0) pieces.push(...found.map((piece) => ({ ...piece, start: piece.start + from, end: piece.end + from })));
  };
  for (const piece of await hear(samples)) {
    if (isWord(piece)) {
      await fill(piece.start);
      heardTo = piece.end;
    }
    pieces.push(piece);
  }
  await fill(total);
  return pieces.sort((a, b) => a.start - b.start);
}

/** Reads a `tokens.txt`: one token and its number per line. */
export function readTokens(file: string): string[] {
  const tokens: string[] = [];
  for (const line of file.split('\n')) {
    const space = line.lastIndexOf(' ');
    if (space >= 0) tokens[Number(line.slice(space + 1))] = line.slice(0, space);
  }
  return tokens;
}

/**
 * Puts the pieces together to lines, cut at sentence ends and pauses. `ends`: after which pieces of Japanese a
 * sentence ends (`SentenceEnds`), besides where `japaneseMark` sees it.
 */
export function piecesToSegments(
  pieces: readonly SpeechPiece[],
  tokens: readonly string[],
  ends?: readonly boolean[],
): { start: number; end: number; text: string }[] {
  const segments: { start: number; end: number; text: string }[] = [];
  let line: { start: number; end: number; text: string } | undefined;
  for (const [at, { token, start, end }] of pieces.entries()) {
    const piece = tokens[token] ?? '';
    // Marks such as <unk> aren't text.
    if (/^<.*>$/.test(piece)) continue;
    const text = piece.replaceAll('▁', ' ');
    const japanese = /[\u3040-\u30ff\u4e00-\u9fff]/.test(line?.text ?? text);
    const newWord = japanese || text.startsWith(' ');
    if (line && newWord && !/^\s*\p{P}/u.test(text)) {
      const pause = start - line.end;
      if (japanese) line.text += ends?.[at - 1] ? '。' : japaneseMark(line.text, text.trimStart() + (tokens[pieces[at + 1]?.token ?? -1] ?? ''), pause);
      const length = lineLength(line.text);
      const room = !japanese || betweenJapaneseWords(line.text.at(-1)!, text.trimStart());
      if (endsSentence(line.text) || (length >= SOME_LENGTH && pause >= PAUSE && room) || (length >= MOST_LENGTH && room) || length >= HARD_LENGTH) line = undefined;
    }
    // A gap heard again has a full stop of its own, next to the one that was there. "!?" stays.
    if (line && MARK.test(text) && MARK.test(line.text.at(-1)!) && (text === line.text.at(-1) || /[。、]/.test(text + line.text.at(-1)))) {
      if (/[。、]/.test(line.text.at(-1)!)) line.text = line.text.slice(0, -1) + text;
      continue;
    }
    if (!line) segments.push((line = { start, end, text: '' }));
    line.text += text;
    line.end = Math.max(line.end, end);
  }
  return segments.map((segment) => ({ ...segment, text: segment.text.trim() })).filter((segment) => segment.text);
}
