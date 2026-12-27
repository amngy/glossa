/**
 * Whisper sometimes gets stuck and repeats itself until it runs out of room ("ピュュュュュ…"): the line is useless
 * and takes many times longer than a good one. Real speech repeats too ("no, no, no"), so a loop is what goes on
 * for at least `REPEATS` rounds and `LEAST` tokens or letters in total.
 */
const REPEATS = 4;
const LEAST = 8;
/** The longest round looked for, in tokens. */
const LONGEST = 24;

/** How many tokens the round has that the end of `tokens` keeps repeating, or 0. */
export function loopingRound(tokens: readonly number[]): number {
  const { length } = tokens;
  for (let round = 1; round <= LONGEST && round * REPEATS <= length; round++) {
    const needed = round * Math.max(REPEATS, Math.ceil(LEAST / round));
    if (needed > length) continue;
    let same = round;
    while (same < needed && tokens[length - 1 - same] === tokens[length - 1 - same + round]) same++;
    if (same === needed) return round;
  }
  return 0;
}

/** Keeps one round of what `text` repeats in a loop. */
export function withoutLoops(text: string): string {
  return text.replace(/(.{1,80}?)\1{3,}/gsu, (all: string, round: string) => ([...all].length >= LEAST ? round : all));
}

/** The middle of the quietest 0.2 s near the middle of `samples`: where to split sound that sent Whisper into a loop. */
export function quietestSplit(samples: Float32Array, sampleRate = 16000): number {
  const width = Math.round(sampleRate / 5);
  let least = Infinity;
  let best = samples.length >> 1;
  for (let at = Math.floor(samples.length * 0.3); at + width < samples.length * 0.7; at += width >> 3) {
    let energy = 0;
    for (let i = at; i < at + width; i++) energy += samples[i]! ** 2;
    if (energy < least) [least, best] = [energy, at + (width >> 1)];
  }
  return best;
}
