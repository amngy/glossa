/** Small helpers for `#rrggbb` colours, so that subtitles stay readable in whatever colours the viewer picks. */

export type Rgb = [red: number, green: number, blue: number];

export const toRgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;

/** `amount` of `hex`, the rest of `other`. */
export function mixColors(hex: string, other: string, amount: number): string {
  const [a, b] = [toRgb(hex), toRgb(other)];
  return `#${a.map((value, i) => Math.round(value * amount + b[i]! * (1 - amount)).toString(16).padStart(2, '0')).join('')}`;
}

function luminance(hex: string): number {
  const [red, green, blue] = toRgb(hex).map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** The contrast ratio of WCAG 2: 1 (the same) to 21 (black on white). */
export function contrast(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** Black or white, whichever stands out more on `background`. */
export const strongestOn = (background: string): '#000000' | '#ffffff' =>
  contrast('#000000', background) > contrast('#ffffff', background) ? '#000000' : '#ffffff';

/** `color`, moved towards black or white only as far as text on `background` needs. */
export function readableOn(color: string, background: string, ratio = 4.5, end: string = strongestOn(background)): string {
  for (let share = 0; share < 1; share += 0.05) {
    const mixed = mixColors(end, color, share);
    if (contrast(mixed, background) >= ratio) return mixed;
  }
  return end;
}
