import type { SpeechPiece } from './parakeet';

/**
 * Tells from the words, and the pauses after them, where a Japanese sentence ends: Parakeet's Japanese model hardly
 * writes full stops. A small network, made by Glossa (`scripts/japanese-ends/`), in plain JavaScript: about 10 ms
 * for each piece of speech. It reads up to twenty characters on both sides.
 */

interface Header {
  /** The characters it knows; the first is number 2. 0 is nothing, 1 any other character. */
  characters: string;
  /** Numbers per character. */
  width: number;
  /** Characters that one layer reads at a time, and how far apart they are in each layer. */
  reach: number;
  spacing: number[];
  /** Seconds. A pause is worth `worth` for each of these that it reaches, on top of the network's answer. */
  pauses: number[];
  worth: number;
  /** A sentence ends from this sum on. */
  least: number;
  /** Name, rows and row length of each table. The whole-number tables have a factor for each row. */
  tables: [name: string, rows: number, length: number][];
}

const CHARACTER = /[\p{L}\p{N}ー]/u;

export class SentenceEnds {
  private readonly header: Header;
  private readonly numbers: ReadonlyMap<string, number>;
  private readonly tables = new Map<string, Float32Array>();

  constructor(file: ArrayBuffer) {
    const headerLength = new DataView(file).getUint32(0, true);
    this.header = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, headerLength))) as Header;
    this.numbers = new Map([...this.header.characters].map((character, i) => [character, i + 2]));
    let at = 4 + headerLength;
    for (const [name, rows, length] of this.header.tables) {
      const factors = new Float32Array(file.slice(at, at + rows * 4));
      const whole = new Int8Array(file, at + rows * 4, rows * length);
      this.tables.set(name, Float32Array.from(whole, (value, i) => value * factors[Math.floor(i / length)]!));
      at += rows * 4 + rows * length;
    }
  }

  /** How likely a sentence ends after each character, by the words alone, as a logit. */
  private read(characters: readonly string[]): Float32Array {
    const { width, reach, spacing } = this.header;
    const table = (name: string) => this.tables.get(name)!;
    const count = characters.length;
    const known = table('characters');
    const places = table('places');
    // One row per character.
    let rows = new Float32Array(count * width);
    for (let i = 0; i < count; i++) {
      const number = (this.numbers.get(characters[i]!) ?? 1) * width;
      const place = i === count - 1 ? width : 0;
      for (let c = 0; c < width; c++) rows[i * width + c] = known[number + c]! + places[place + c]!;
    }
    const seen = new Float32Array(width * reach);
    const sums = new Float32Array(width);
    for (const [layer, space] of spacing.entries()) {
      const weights = table(`layer${layer}`);
      const start = table(`start${layer}`);
      const gain = table(`gain${layer}`);
      const shift = table(`shift${layer}`);
      const next = rows.slice();
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < reach; k++) {
          const from = i + (k - (reach - 1) / 2) * space;
          if (from >= 0 && from < count) seen.set(rows.subarray(from * width, (from + 1) * width), k * width);
          else seen.fill(0, k * width, (k + 1) * width);
        }
        let mean = 0;
        for (let c = 0, at = 0; c < width; c++) {
          let sum = start[c]!;
          for (let j = 0; j < seen.length; j++, at++) sum += weights[at]! * seen[j]!;
          sums[c] = sum;
          mean += sum / width;
        }
        let spread = 0;
        for (const sum of sums) spread += (sum - mean) ** 2 / width;
        const scale = 1 / Math.sqrt(spread + 1e-5);
        for (let c = 0; c < width; c++) next[i * width + c]! += gelu((sums[c]! - mean) * scale * gain[c]! + shift[c]!);
      }
      rows = next;
    }
    const last = table('last');
    const lastStart = table('lastStart');
    return Float32Array.from({ length: count }, (_, i) => {
      const [none, comma, end] = [0, 1, 2].map((kind) => {
        let sum = lastStart[kind]!;
        for (let c = 0; c < width; c++) sum += last[kind * width + c]! * rows[i * width + c]!;
        return sum;
      }) as [number, number, number];
      return end - Math.log(Math.exp(none) + Math.exp(comma));
    });
  }

  /** For each piece of recognised text whether a sentence ends after it. The last one is left to the caller. */
  after(pieces: readonly SpeechPiece[], tokens: readonly string[]): boolean[] {
    const { pauses, worth, least } = this.header;
    const characters: string[] = [];
    /** The pieces with text, and where theirs ends in `characters`. */
    const texts: { piece: number; end: number }[] = [];
    for (const [i, { token }] of pieces.entries()) {
      const text = tokens[token] ?? '';
      if (/^<.*>$/.test(text)) continue;
      const found = [...text.normalize('NFKC').toLowerCase()].filter((character) => CHARACTER.test(character));
      if (found.length === 0) continue;
      characters.push(...found);
      texts.push({ piece: i, end: characters.length - 1 });
    }
    const ends = pieces.map(() => false);
    if (texts.length < 2) return ends;
    const words = this.read(characters);
    for (const [i, { piece, end }] of texts.slice(0, -1).entries()) {
      const pause = pieces[texts[i + 1]!.piece]!.start - pieces[piece]!.end;
      const reached = pauses.filter((seconds) => pause >= seconds - 1e-6).length;
      ends[piece] = words[end]! + reached * worth >= least;
    }
    return ends;
  }
}

/** x · Φ(x), with Abramowitz and Stegun's formula 7.1.26 for the error function. */
function gelu(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const tail = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x * (x > 0 ? 1 - tail / 2 : tail / 2);
}
