/**
 * Tells speech from everything else: Silero VAD 6 (MIT, github.com/snakers4/silero-vad) for 16 kHz mono, in plain
 * JavaScript. The network is so small that this takes less than 1 ms for its 32 ms of sound, so it needs no worker
 * and no WebAssembly. The weights are the project's own `silero_vad_16k.safetensors`.
 */

/** Samples per answer. */
export const VOICE_FRAME = 512;
/** Samples from before the frame that it hears again. */
const CONTEXT = 64;
const WINDOW = 256;
const HOP = 128;
const BINS = 129;
const HIDDEN = 128;
/** After this many frames without any sound (1 s: a paused video) it stops working until there is some. */
const SILENT = 31;

/**
 * Quiet sound is raised to this loudness (root mean square) before the network hears it, by at most `MOST_GAIN`.
 * The loudness it goes by falls by `FADE` per frame, to a third in about 0.7 s: without this, the network
 * misses quiet voices, most of all for many seconds after loud ones.
 */
const LOUDNESS = 0.05;
const MOST_GAIN = 30;
const FADE = 0.95;

type Weights = Record<string, Float32Array>;

function readSafetensors(file: ArrayBuffer): Weights {
  const headerLength = Number(new DataView(file).getBigUint64(0, true));
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 8, headerLength))) as Record<string, { data_offsets?: [number, number] }>;
  const weights: Weights = {};
  for (const [name, { data_offsets: range }] of Object.entries(header)) {
    if (range) weights[name] = new Float32Array(file.slice(8 + headerLength + range[0], 8 + headerLength + range[1]));
  }
  return weights;
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** `out[i]` = row i of `matrix` · `vector`, plus what's in `out`. */
function addProduct(matrix: Float32Array, vector: Float32Array, out: Float32Array): void {
  const width = vector.length;
  for (let row = 0, at = 0; row < out.length; row++, at += width) {
    let a = 0;
    let b = 0;
    let c = 0;
    let d = 0;
    let i = 0;
    for (; i + 3 < width; i += 4) {
      a += matrix[at + i]! * vector[i]!;
      b += matrix[at + i + 1]! * vector[i + 1]!;
      c += matrix[at + i + 2]! * vector[i + 2]!;
      d += matrix[at + i + 3]! * vector[i + 3]!;
    }
    for (; i < width; i++) a += matrix[at + i]! * vector[i]!;
    out[row]! += a + b + c + d;
  }
}

/** A convolution over time, three steps wide, with a ReLU. `steps` are the inputs, one array of channels per moment. */
function convolve(steps: Float32Array[], weight: Float32Array, bias: Float32Array, stride: number): Float32Array[] {
  const channels = steps[0]!.length;
  const out: Float32Array[] = [];
  // The weights lie as [output][input][moment], so the three moments are interleaved the same way.
  const seen = new Float32Array(channels * 3);
  for (let at = 0; at < steps.length; at += stride) {
    for (let k = 0; k < 3; k++) {
      const step = steps[at + k - 1];
      for (let c = 0; c < channels; c++) seen[c * 3 + k] = step ? step[c]! : 0;
    }
    const sum = bias.slice();
    addProduct(weight, seen, sum);
    for (let i = 0; i < sum.length; i++) if (sum[i]! < 0) sum[i] = 0;
    out.push(sum);
  }
  return out;
}

const HANN = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / WINDOW));
const COS = Float64Array.from({ length: WINDOW / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / WINDOW));
const SIN = Float64Array.from({ length: WINDOW / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / WINDOW));
/** Where the Fourier transform puts each sample first: its number with the 8 bits reversed. */
const PLACE = Uint8Array.from({ length: WINDOW }, (_, i) => parseInt(i.toString(2).padStart(8, '0').split('').reverse().join(''), 2));

/**
 * How loud each pitch is in the windows of `sound` that start at `at` and one hop later. The network's first layer is
 * this Fourier transform written out as a matrix; the fast one gives the same with a tenth of the work, and does two
 * windows at once.
 */
function loudness(sound: Float32Array, at: number): [Float32Array, Float32Array] {
  const re = new Float64Array(WINDOW);
  const im = new Float64Array(WINDOW);
  for (let i = 0; i < WINDOW; i++) {
    re[PLACE[i]!] = sound[at + i]! * HANN[i]!;
    im[PLACE[i]!] = sound[at + HOP + i]! * HANN[i]!;
  }
  for (let half = 1; half < WINDOW; half *= 2) {
    const turn = WINDOW / 2 / half;
    for (let start = 0; start < WINDOW; start += half * 2) {
      for (let k = 0; k < half; k++) {
        const a = start + k;
        const b = a + half;
        const cos = COS[k * turn]!;
        const sin = SIN[k * turn]!;
        const x = re[b]! * cos + im[b]! * sin;
        const y = im[b]! * cos - re[b]! * sin;
        re[b] = re[a]! - x;
        im[b] = im[a]! - y;
        re[a]! += x;
        im[a]! += y;
      }
    }
  }
  const first = new Float32Array(BINS);
  const second = new Float32Array(BINS);
  for (let k = 0; k < BINS; k++) {
    const m = (WINDOW - k) % WINDOW;
    first[k] = Math.sqrt((re[k]! + re[m]!) ** 2 + (im[k]! - im[m]!) ** 2) / 2;
    second[k] = Math.sqrt((im[k]! + im[m]!) ** 2 + (re[k]! - re[m]!) ** 2) / 2;
  }
  return [first, second];
}

export class VoiceDetector {
  private readonly weights: Weights;
  private readonly sound = new Float32Array(CONTEXT + VOICE_FRAME + CONTEXT);
  private hidden = new Float32Array(HIDDEN);
  private cell = new Float32Array(HIDDEN);
  private silent = 0;
  /** How loud it was lately. */
  private level = 0;

  constructor(safetensors: ArrayBuffer) {
    this.weights = readSafetensors(safetensors);
    if (this.weights['lstm_cell.weight_ih']?.length !== HIDDEN * 4 * HIDDEN) throw new Error('These aren’t the voice detector’s weights.');
  }

  /** How likely it is, from 0 to 1, that someone speaks in the next `VOICE_FRAME` samples. */
  next(frame: Float32Array): number {
    this.silent = frame.every((sample) => sample === 0) ? this.silent + 1 : 0;
    if (this.silent > SILENT) {
      this.reset();
      return 0;
    }
    const w = this.weights;
    const { sound } = this;
    this.level = Math.max(Math.sqrt(frame.reduce((sum, sample) => sum + sample * sample, 0) / frame.length), this.level * FADE);
    const gain = Math.min(MOST_GAIN, Math.max(1, LOUDNESS / this.level));
    for (let i = 0; i < VOICE_FRAME; i++) sound[CONTEXT + i] = frame[i]! * gain;
    // The end is mirrored, as in training.
    const end = CONTEXT + VOICE_FRAME;
    for (let i = 0; i < CONTEXT; i++) sound[end + i] = sound[end - 2 - i]!;
    let steps: Float32Array[] = [...loudness(sound, 0), ...loudness(sound, 2 * HOP)];
    sound.copyWithin(0, end - CONTEXT, end);
    for (const [layer, stride] of [[1, 1], [2, 2], [3, 2], [4, 1]] as const) steps = convolve(steps, w[`conv${layer}.weight`]!, w[`conv${layer}.bias`]!, stride);

    const gates = new Float32Array(HIDDEN * 4);
    for (let i = 0; i < gates.length; i++) gates[i] = w['lstm_cell.bias_ih']![i]! + w['lstm_cell.bias_hh']![i]!;
    addProduct(w['lstm_cell.weight_ih']!, steps[0]!, gates);
    addProduct(w['lstm_cell.weight_hh']!, this.hidden, gates);
    let score = w['final_conv.bias']![0]!;
    for (let i = 0; i < HIDDEN; i++) {
      const input = sigmoid(gates[i]!);
      const forget = sigmoid(gates[HIDDEN + i]!);
      this.cell[i] = forget * this.cell[i]! + input * Math.tanh(gates[2 * HIDDEN + i]!);
      this.hidden[i] = sigmoid(gates[3 * HIDDEN + i]!) * Math.tanh(this.cell[i]!);
      score += Math.max(0, this.hidden[i]!) * w['final_conv.weight']![i]!;
    }
    return sigmoid(score);
  }

  /** Forgets what it heard, for sound that doesn't continue. */
  reset(): void {
    this.sound.fill(0);
    this.hidden.fill(0);
    this.cell.fill(0);
    this.level = 0;
  }
}
