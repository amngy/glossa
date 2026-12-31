import { describe, expect, it } from 'vitest';
import { ChangeWatch, decodeRow, detectionInput, recognitionInput, sameLine, subtitleIn, textBoxes, textRows, titleIn, type FoundRow } from '../src';

const grey = (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(128) });

describe('reading text in the picture', () => {
  it('gives the detector sides that are multiples of 32', () => {
    const input = detectionInput(grey(960, 214));
    expect([input.width, input.height, input.data.length]).toEqual([960, 224, 3 * 960 * 224]);
  });

  it('boxes the rows the detector marks, a little wider than marked', () => {
    const map = new Float32Array(100 * 40);
    for (let y = 10; y < 20; y++) for (let x = 20; x < 80; x++) map[y * 100 + x] = 0.9;
    const [box, more] = textBoxes(map, 100, 40);
    expect(more).toBeUndefined();
    expect(box!.x).toBeLessThan(0.2);
    expect(box!.x + box!.width).toBeGreaterThan(0.8);
    expect(box!.height).toBeGreaterThan(0.25);
  });

  it('makes a row 48 pixels high', () => {
    const input = recognitionInput(grey(400, 100), { x: 0, y: 0, width: 0.5, height: 0.24 });
    expect([input.width, input.height]).toEqual([400, 48]);
  });

  it('places each character by the step it was heard at', () => {
    const classes = 4; // nothing, a, b, space
    const steps = [0, 1, 1, 0, 3, 0, 2, 0];
    const probabilities = new Float32Array(steps.length * classes);
    steps.forEach((c, i) => (probabilities[i * classes + c] = 1));
    const row = decodeRow(probabilities, steps.length, classes, ['a', 'b']);
    expect(row.text).toBe('a b');
    expect(row.edges).toHaveLength(4);
    expect([...row.edges].sort()).toEqual(row.edges);
    expect(row.score).toBe(1);
  });

  const row = (text: string, x: number, y: number, width: number, height: number): FoundRow => ({
    text,
    score: 0.99,
    edges: Array.from({ length: text.length + 1 }, (_, i) => i / text.length),
    box: { x, y, width, height },
  });

  it('takes the big rows near the middle as the subtitle, without furigana or corner logos', () => {
    const line = subtitleIn([row('second', 0.3, 0.9, 0.4, 0.07), row('かな', 0.45, 0.78, 0.04, 0.03), row('first', 0.25, 0.8, 0.5, 0.07), row('LOGO', 0.02, 0.9, 0.1, 0.07)]);
    expect(line!.text).toBe('first\nsecond');
    expect(line!.rows.map((r) => [r.start, r.x.length])).toEqual([[0, 6], [6, 7]]);
    expect(subtitleIn([row('LOGO', 0.02, 0.9, 0.1, 0.07)])).toBeNull();
  });

  it('keeps a short line that starts at the left, as some videos set them', () => {
    expect(subtitleIn([row('私もそう思っている。', 0.03, 0.84, 0.31, 0.07)])!.text).toBe('私もそう思っている。');
  });

  it('knows the same line with a misread mark', () => {
    expect(sameLine('日本語を話すのは恥ずかしい。', '日本語を話すのは恥すかしい。')).toBe(true);
    expect(sameLine('そう思っている。', '私もそう思っている。')).toBe(false);
    expect(sameLine('はい', 'いい')).toBe(false);
  });

  it('reads once a change has come to rest, and now and then if it never does', () => {
    const mask = (...on: number[]) => Uint8Array.from({ length: 12 }, (_, i) => (on.includes(i) ? 1 : 0));
    const watch = new ChangeWatch();
    expect(watch.look(mask(1, 2, 3), 0)).toBeNull();
    expect(watch.look(mask(1, 2, 3), 150)).toBe(0);
    expect(watch.look(mask(1, 2, 3), 300)).toBeNull();
    expect(watch.look(mask(7, 8, 9), 450)).toBeNull();
    expect(watch.look(mask(7, 8, 9), 600)).toBe(450);
    const restless = new ChangeWatch();
    const reads = Array.from({ length: 20 }, (_, i) => restless.look(mask(i % 12), i * 150)).filter((at) => at !== null);
    expect(reads.length).toBeGreaterThanOrEqual(1);
    expect(reads.length).toBeLessThanOrEqual(3);
  });
});

describe('large titles in a whole frame', () => {
  const row = (text: string, x: number, y: number, width: number, height: number, score = 0.99) => ({ text, score, edges: [...Array.from({ length: [...text].length + 1 }, (_, i) => i / [...text].length)], box: { x, y, width, height } });

  // What the reader gave for a title card across the middle of an anime frame; the lower 40 % alone gave nothing.
  it('takes a title across the middle of the picture', () => {
    expect(titleIn([row('現れたのは', 0.04, 0.34, 0.9, 0.43)])?.text).toBe('現れたのは');
  });

  it('leaves signs, logos, single shapes and unsure readings alone', () => {
    expect(titleIn([row('喫茶店', 0.4, 0.3, 0.2, 0.1)])).toBeNull();
    expect(titleIn([row('O', 0.4, 0.3, 0.2, 0.3)])).toBeNull();
    expect(titleIn([row('現れたのは', 0.04, 0.34, 0.9, 0.43, 0.7)])).toBeNull();
  });
});

describe('a page of text in the picture', () => {
  const row = (text: string, y: number, score = 0.95) => ({ text, score, edges: [...Array.from({ length: [...text].length + 1 }, (_, i) => i / [...text].length)], box: { x: 0.45, y, width: 0.5, height: 0.04 } });
  // A broadcast schedule: joined up, its rows translated to nonsense.
  const schedule = [row('テレビ愛知 1月16日', 0.64), row('放送日時は変更となる場合がございます。', 0.69), row('ABEMAにて最速配信決定！', 0.76), row('その他サイト', 0.87)];

  it('is not taken for a subtitle', () => {
    expect(subtitleIn(schedule)).toBeNull();
  });

  it('still takes centred rows, such as a line in two languages', () => {
    expect(subtitleIn(schedule.map((piece) => ({ ...piece, box: { ...piece.box, x: 0.25 } })))).not.toBeNull();
  });

  it('gives every sure piece of text by itself, with its place', () => {
    const rows = textRows([...schedule, row('中', 0.95, 0.6), row('23:00~', 0.9)]);
    expect(rows.map((piece) => piece.text)).toEqual(schedule.map((piece) => piece.text));
    expect(rows[0]!.rows[0]).toMatchObject({ start: 0, top: 0.64, height: 0.04 });
  });
});
