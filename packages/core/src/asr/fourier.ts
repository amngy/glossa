/** A fast Fourier transform of `size` samples, a power of two. Our own, as it's short and the speech code needs no other. */
export class FourierTransform {
  /** Where each sample goes before `run`: its number with the bits reversed. */
  readonly place: Uint16Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;

  constructor(readonly size: number) {
    this.place = Uint16Array.from({ length: size }, (_, i) => {
      let place = 0;
      for (let bit = 1; bit < size; bit *= 2) place = place * 2 + (i & bit ? 1 : 0);
      return place;
    });
    this.cos = Float64Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
    this.sin = Float64Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size));
  }

  /** Transforms the samples in place: `re` has the real parts and `im` the imaginary ones, both ordered by `place`. */
  run(re: Float64Array, im: Float64Array): void {
    const { size, cos: cosines, sin: sines } = this;
    for (let half = 1; half < size; half *= 2) {
      const turn = size / 2 / half;
      for (let start = 0; start < size; start += half * 2) {
        for (let k = 0; k < half; k++) {
          const a = start + k;
          const b = a + half;
          const cos = cosines[k * turn]!;
          const sin = sines[k * turn]!;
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
}
