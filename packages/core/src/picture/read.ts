/**
 * Reading text that is part of the video's picture, with PP-OCRv6 (a detector that marks where text is,
 * and a recogniser that reads one row of it). The networks run elsewhere; this is what's around them.
 */

export interface Pixels {
  /** RGBA, row by row. */
  data: Uint8ClampedArray | Uint8Array;
  width: number;
  height: number;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageTensor {
  data: Float32Array;
  width: number;
  height: number;
}

const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
/** Probability above which a pixel is text, and the average a box needs. */
const TEXT = 0.3;
const SURE = 0.6;
/** The detector marks the middle of a row; this widens the box to all of it. */
const UNCLIP = 1.5;
export const ROW_HEIGHT = 48;

/** A bilinear sample of one channel. */
function sample({ data, width, height }: Pixels, x: number, y: number, channel: number): number {
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(y)));
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = Math.max(0, Math.min(1, x - x0));
  const fy = Math.max(0, Math.min(1, y - y0));
  const at = (col: number, row: number) => data[(row * width + col) * 4 + channel]!;
  return (at(x0, y0) * (1 - fx) + at(x1, y0) * fx) * (1 - fy) + (at(x0, y1) * (1 - fx) + at(x1, y1) * fx) * fy;
}

/** Cuts `box` out of the image, resized to `width` × `height`, as blue, green and red planes. */
function planes(image: Pixels, box: Box, width: number, height: number, value: (byte: number, channel: number) => number): Float32Array {
  const out = new Float32Array(3 * width * height);
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < height; y++) {
      const from = box.y + ((y + 0.5) * box.height) / height - 0.5;
      for (let x = 0; x < width; x++) {
        out[c * width * height + y * width + x] = value(sample(image, box.x + ((x + 0.5) * box.width) / width - 0.5, from, 2 - c), c);
      }
    }
  }
  return out;
}

/** What the detector takes: sides that are multiples of 32. */
export function detectionInput(image: Pixels): ImageTensor {
  const width = Math.max(32, Math.round(image.width / 32) * 32);
  const height = Math.max(32, Math.round(image.height / 32) * 32);
  const whole = { x: 0, y: 0, width: image.width, height: image.height };
  return { data: planes(image, whole, width, height, (v, c) => (v / 255 - MEAN[c]!) / STD[c]!), width, height };
}

/** Rows of text in the detector's probabilities, as fractions of the image. */
export function textBoxes(probabilities: Float32Array, width: number, height: number): Box[] {
  const seen = new Uint8Array(width * height);
  const boxes: Box[] = [];
  const stack: number[] = [];
  for (let start = 0; start < width * height; start++) {
    if (seen[start] || probabilities[start]! <= TEXT) continue;
    let [left, top, right, bottom] = [width, height, 0, 0];
    let [sum, count] = [0, 0];
    const visit = (i: number) => {
      if (!seen[i] && probabilities[i]! > TEXT) {
        seen[i] = 1;
        stack.push(i);
      }
    };
    visit(start);
    while (stack.length > 0) {
      const i = stack.pop()!;
      const x = i % width;
      const y = (i - x) / width;
      left = Math.min(left, x);
      right = Math.max(right, x + 1);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y + 1);
      sum += probabilities[i]!;
      count++;
      if (x > 0) visit(i - 1);
      if (x < width - 1) visit(i + 1);
      if (y > 0) visit(i - width);
      if (y < height - 1) visit(i + width);
    }
    const w = right - left;
    const h = bottom - top;
    if (w < 3 || h < 3 || sum / count < SURE) continue;
    const grow = (w * h * UNCLIP) / (2 * (w + h));
    const x = Math.max(0, left - grow);
    const y = Math.max(0, top - grow);
    boxes.push({ x: x / width, y: y / height, width: (Math.min(width, right + grow) - x) / width, height: (Math.min(height, bottom + grow) - y) / height });
  }
  return boxes;
}

/** What the recogniser takes: the row, 48 pixels high and as wide as that makes it. `box` is in fractions. */
export function recognitionInput(image: Pixels, box: Box): ImageTensor {
  const cut = { x: box.x * image.width, y: box.y * image.height, width: box.width * image.width, height: box.height * image.height };
  const width = Math.max(16, Math.min(3200, Math.ceil((ROW_HEIGHT * cut.width) / cut.height)));
  return { data: planes(image, cut, width, ROW_HEIGHT, (v) => v / 127.5 - 1), width, height: ROW_HEIGHT };
}

export interface ReadRow {
  text: string;
  /** Where each character starts and the last one ends, as fractions of the row's width: one more than characters. */
  edges: number[];
  /** How sure the recogniser is, from 0 to 1. */
  score: number;
}

/**
 * Reads the recogniser's probabilities (`steps` × `classes`): class 0 is nothing, then `characters`, then a space.
 * The step at which a character is heard says where it is in the row, which places words over the picture.
 */
export function decodeRow(probabilities: Float32Array, steps: number, classes: number, characters: readonly string[]): ReadRow {
  const found: { char: string; at: number }[] = [];
  let last = 0;
  let total = 0;
  for (let step = 0; step < steps; step++) {
    let best = 0;
    for (let c = 1; c < classes; c++) if (probabilities[step * classes + c]! > probabilities[step * classes + best]!) best = c;
    if (best !== 0 && best !== last) {
      found.push({ char: characters[best - 1] ?? ' ', at: (step + 0.5) / steps });
      total += probabilities[step * classes + best]!;
    }
    last = best;
  }
  const score = found.length > 0 ? total / found.length : 0;
  while (found[0]?.char === ' ') found.shift();
  while (found.at(-1)?.char === ' ') found.pop();
  // Halfway to the neighbours; the outer edges reach as far out as their neighbour is.
  const centres = found.map((f) => f.at);
  const half = centres.length > 1 ? (centres.at(-1)! - centres[0]!) / (centres.length - 1) / 2 : 0.5;
  const edges = centres.map((at, i) => Math.max(0, i === 0 ? at - half : (at + centres[i - 1]!) / 2));
  if (centres.length > 0) edges.push(Math.min(1, centres.at(-1)! + half));
  return { text: found.map((f) => f.char).join(''), edges, score };
}
