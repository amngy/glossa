/**
 * The picture of sound that NVIDIA's NeMo speech models read: how loud each pitch band is, every 10 ms, made
 * independent of how loud the recording is. For 16 kHz mono.
 */

const SAMPLE_RATE = 16000;
const SIZE = 512;
const WINDOW = 400;
const HOP = 160;
const PREEMPHASIS = 0.97;
const SMALLEST = 2 ** -24;

const HANN = Float64Array.from({ length: WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (WINDOW - 1)));
const COS = Float64Array.from({ length: SIZE / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / SIZE));
const SIN = Float64Array.from({ length: SIZE / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / SIZE));
/** Where the Fourier transform puts each sample first: its number with the bits reversed. */
const PLACE = Uint16Array.from({ length: SIZE }, (_, i) => {
  let place = 0;
  for (let bit = 1; bit < SIZE; bit *= 2) place = place * 2 + (i & bit ? 1 : 0);
  return place;
});

function fourier(re: Float64Array, im: Float64Array): void {
  for (let half = 1; half < SIZE; half *= 2) {
    const turn = SIZE / 2 / half;
    for (let start = 0; start < SIZE; start += half * 2) {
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
}

/** Slaney's mel scale: even up to 1 kHz, logarithmic above. */
const STEP = 200 / 3;
const BEND = 1000 / STEP;
const CURVE = Math.log(6.4) / 27;
const toMel = (hz: number) => (hz < 1000 ? hz / STEP : BEND + Math.log(hz / 1000) / CURVE);
const toHz = (mel: number) => (mel < BEND ? mel * STEP : 1000 * Math.exp(CURVE * (mel - BEND)));

interface Band {
  first: number;
  weights: number[];
}

function melBands(count: number): Band[] {
  const top = toMel(SAMPLE_RATE / 2);
  const edges = Array.from({ length: count + 2 }, (_, i) => toHz((top * i) / (count + 1)));
  return Array.from({ length: count }, (_, band) => {
    const [low, middle, high] = [edges[band]!, edges[band + 1]!, edges[band + 2]!];
    const weights: number[] = [];
    let first = -1;
    for (let k = 0; k <= SIZE / 2; k++) {
      const hz = (k * SAMPLE_RATE) / SIZE;
      const weight = Math.min((hz - low) / (middle - low), (high - hz) / (high - middle));
      if (weight <= 0) continue;
      if (first < 0) first = k;
      weights.push((weight * 2) / (high - low));
    }
    return { first: Math.max(0, first), weights };
  });
}

const BANDS = new Map<number, Band[]>();

/** Returns `count` bands × `frames` moments, band after band. */
export function melPicture(samples: Float32Array, count: number): { data: Float32Array; frames: number } {
  let bands = BANDS.get(count);
  if (!bands) BANDS.set(count, (bands = melBands(count)));
  const frames = Math.floor(samples.length / HOP) + 1;
  const data = new Float32Array(count * frames);
  const sound = (at: number) => (at < 0 || at >= samples.length ? 0 : samples[at]! - (at > 0 ? PREEMPHASIS * samples[at - 1]! : 0));
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  const power = new Float64Array(SIZE / 2 + 1);
  // Two moments per transform, as its real and its imaginary half.
  for (let frame = 0; frame < frames; frame += 2) {
    re.fill(0);
    im.fill(0);
    const start = frame * HOP - WINDOW / 2;
    const offset = (SIZE - WINDOW) / 2;
    for (let i = 0; i < WINDOW; i++) {
      re[PLACE[i + offset]!] = sound(start + i) * HANN[i]!;
      im[PLACE[i + offset]!] = sound(start + HOP + i) * HANN[i]!;
    }
    fourier(re, im);
    for (let half = 0; half < 2 && frame + half < frames; half++) {
      for (let k = 0; k <= SIZE / 2; k++) {
        const m = (SIZE - k) % SIZE;
        const [a, b] = half === 0 ? [re[k]! + re[m]!, im[k]! - im[m]!] : [im[k]! + im[m]!, re[m]! - re[k]!];
        power[k] = (a * a + b * b) / 4;
      }
      for (let band = 0; band < count; band++) {
        const { first, weights } = bands[band]!;
        let sum = 0;
        for (let i = 0; i < weights.length; i++) sum += weights[i]! * power[first + i]!;
        data[band * frames + frame + half] = Math.log(sum + SMALLEST);
      }
    }
  }
  // The last moment hangs over the end, so it doesn't count, as in training.
  const counted = Math.max(1, Math.floor(samples.length / HOP));
  for (let band = 0; band < count; band++) {
    const row = data.subarray(band * frames, (band + 1) * frames);
    let mean = 0;
    for (let i = 0; i < counted; i++) mean += row[i]! / counted;
    let spread = 0;
    for (let i = 0; i < counted; i++) spread += (row[i]! - mean) ** 2;
    const scale = 1 / (Math.sqrt(spread / Math.max(1, counted - 1)) + 1e-5);
    for (let i = 0; i < frames; i++) row[i] = i < counted ? (row[i]! - mean) * scale : 0;
  }
  return { data, frames };
}
