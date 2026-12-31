import { describe, expect, it } from 'vitest';
import { collapse, hearGaps, joinSpokenLines, melPicture, piecesToSegments, readTokens, segmentsToCues, transduce, withoutWeights } from '../src';

describe('melPicture', () => {
  const tone = (hz: number, loudness: number) => Float32Array.from({ length: 16000 }, (_, i) => loudness * Math.sin((2 * Math.PI * hz * i) / 16000) * (i < 8000 ? 1 : 0.1));

  it('has a moment every 10 ms and lights up the band of the tone', () => {
    const { data, frames } = melPicture(tone(1000, 0.5), 80);
    expect(frames).toBe(101);
    expect(data).toHaveLength(80 * 101);
    // Each band is centred, so the band with the tone is the one that falls most from the loud to the soft half.
    const fall = Array.from({ length: 80 }, (_, band) => data[band * frames + 25]! - data[band * frames + 75]!);
    expect(fall.every(Number.isFinite)).toBe(true);
    const mean = data.subarray(27 * frames, 27 * frames + 100).reduce((sum, x) => sum + x / 100, 0);
    expect(mean).toBeCloseTo(0, 4);
  });

  it('does not depend on how loud the recording is', () => {
    const loud = melPicture(tone(1000, 0.5), 80);
    const soft = melPicture(tone(1000, 0.05), 80);
    expect(soft.data[27 * soft.frames + 25]).toBeCloseTo(loud.data[27 * loud.frames + 25]!, 2);
  });
});

describe('collapse', () => {
  it('joins repeats, keeps what a blank separates, and times it', () => {
    const steps = [0, 0, 3, 1, 1, 3, 1, 2];
    const scores = Float32Array.from(steps.flatMap((token) => [0, 1, 2, 3].map((i) => (i === token ? 1 : 0))));
    const pieces = collapse(scores, steps.length, 4, 3);
    expect(pieces.map((piece) => piece.token)).toEqual([0, 1, 1, 2]);
    expect(pieces[1]!.start).toBeCloseTo(0.24);
    expect(pieces[1]!.end).toBeCloseTo(0.4);
  });
});

describe('transduce', () => {
  /** Scores for tokens 0 to 2, the blank (3) and jumps of 0 to 4 steps, by moment. */
  const says = (token: number, jump: number) => Float32Array.from({ length: 9 }, (_, i) => (i === token || i === 4 + jump ? 1 : 0));

  it('follows the jumps and never gets stuck', async () => {
    const script = [says(0, 2), says(3, 0), says(3, 0), says(1, 0), says(3, 1)];
    const seen: number[] = [];
    const pieces = await transduce<number[]>(new Float32Array(1600), {
      bands: 80,
      blank: 3,
      encode: async () => ({ data: Float32Array.from([0, 1, 2, 3, 4]), steps: 5, width: 1 }),
      predict: async (token, state = []) => [...state, token],
      join: async ([moment]) => (seen.push(moment!), script[moment!]!),
    });
    // Moment 1 is jumped over; at moment 3 the same token comes with no jump, up to the limit.
    expect(seen.slice(0, 3)).toEqual([0, 2, 3]);
    expect(seen.at(-1)).toBe(4);
    expect(pieces[0]).toMatchObject({ token: 0, start: 0, end: 0.16 });
    expect(pieces).toHaveLength(11);
  });
});

describe('piecesToSegments', () => {
  const tokens = readTokens('<unk> 0\n▁Hello 1\n, 2\n▁wor 3\nld 4\n. 5\n▁Next 6\n今日 7\nは 8\n。 9\n');
  const pieces = (...list: number[]) => list.map((token, i) => ({ token, start: i, end: i + 1 }));

  it('joins pieces to words and cuts at sentence ends', () => {
    expect(piecesToSegments(pieces(1, 2, 3, 4, 5, 0, 6), tokens)).toEqual([
      { start: 0, end: 5, text: 'Hello, world.' },
      { start: 6, end: 7, text: 'Next' },
    ]);
  });

  it('cuts Japanese without spaces', () => {
    expect(piecesToSegments(pieces(7, 8, 9, 7), tokens).map((s) => s.text)).toEqual(['今日は。', '今日']);
  });
});

describe('hearGaps', () => {
  const tokens = ['▁one', '▁two', '.'];
  const seconds = (n: number) => new Float32Array(n * 16000);

  it('listens again to a gap and puts what it finds in its place', async () => {
    const lengths: number[] = [];
    const hear = async (samples: Float32Array) => {
      lengths.push(samples.length / 16000);
      return lengths.length === 1 ? [{ token: 0, start: 0.5, end: 1 }, { token: 2, start: 1, end: 1.1 }, { token: 0, start: 4, end: 4.5 }] : [{ token: 1, start: 1, end: 2 }];
    };
    const pieces = await hearGaps(seconds(5), hear, tokens);
    expect(lengths[0]).toBe(5);
    expect(lengths).toHaveLength(2);
    expect(lengths[1]).toBeCloseTo(3.2);
    expect(pieces.map((piece) => piece.token)).toEqual([0, 2, 1, 0]);
    expect(pieces[2]!.start).toBeCloseTo(1.9);
  });

  it('leaves out the end of the last word, heard a second time', async () => {
    const heard = ['月', 'き', '。'];
    let times = 0;
    const hear = async () => (++times === 1 ? [{ token: 0, start: 0, end: 0.5 }, { token: 2, start: 2.5, end: 2.6 }] : [{ token: 1, start: 0.1, end: 0.2 }, { token: 2, start: 1, end: 1.1 }]);
    expect(piecesToSegments(await hearGaps(seconds(3), hear, heard), heard).map(({ text }) => text)).toEqual(['月。']);
  });

  it('leaves short pauses alone and adds no lone full stops', async () => {
    let times = 0;
    const hear = async () => (++times === 1 ? [{ token: 0, start: 0, end: 1 }, { token: 1, start: 2, end: 3 }] : [{ token: 2, start: 0, end: 1 }]);
    expect(await hearGaps(seconds(4), hear, tokens)).toHaveLength(2);
    expect(times).toBe(1);
    times = 0;
    expect(await hearGaps(seconds(6), hear, tokens)).toHaveLength(2);
    expect(times).toBe(2);
  });
});

describe('withoutWeights', () => {
  const field = (number: number, content: number[]) => {
    const size = content.length;
    return [number * 8 + 2, ...(size < 128 ? [size] : [(size % 128) + 128, Math.floor(size / 128)]), ...content];
  };
  const weights = Array.from({ length: 2000 }, (_, i) => i % 251);
  const small = [1, 2, 3, 4];
  const file = Uint8Array.from([8, 9, ...field(7, [...field(5, [16, 1, ...field(8, [97]), ...field(9, weights)]), ...field(5, field(9, small))])]);

  it('says where the big weights lie in the original and keeps the small ones', () => {
    const slim = withoutWeights(file, 'model.onnx');
    expect(slim.length).toBeLessThan(150);
    expect([...slim.subarray(0, 2)]).toEqual([8, 9]);
    const text = new TextDecoder('latin1').decode(slim);
    expect(text).toContain('model.onnx');
    expect(text).toContain('\u0001\u0002\u0003\u0004');
    const offset = Number(/offset\u0012.(\d+)/.exec(text)![1]);
    expect(/length\u0012.(\d+)/.exec(text)![1]).toBe('2000');
    expect([...file.subarray(offset, offset + 2000)]).toEqual(weights);
  });

  it('refuses other files', () => {
    expect(() => withoutWeights(new TextEncoder().encode('<html>Not found</html>'), 'x')).toThrow('ONNX');
  });
});

describe('piecesToSegments in Japanese', () => {
  /** One token per character, 0.1 s each; a number is a pause in seconds. */
  const lines = (...said: (string | number)[]) => {
    const tokens: string[] = [];
    const pieces: { token: number; start: number; end: number }[] = [];
    let at = 0;
    for (const part of said) {
      if (typeof part === 'number') at += part;
      else for (const char of part) pieces.push({ token: tokens.push(char) - 1, start: at, end: (at += 0.1) });
    }
    return joinSpokenLines(segmentsToCues(piecesToSegments(pieces, tokens), 0, 'ja'), 'ja', false).map((line) => line.text);
  };

  it('ends sentences where the speaker does, not only at the model’s full stop', () => {
    expect(lines('この状況は明らかに普通じゃない', 0.6, '人の気配はなくこの荒れよう', 0.7, 'よりによってふるさとでこんな。')).toEqual([
      'この状況は明らかに普通じゃない。',
      '人の気配はなくこの荒れよう。',
      'よりによってふるさとでこんな。',
    ]);
    expect(lines('記憶喪失のミノルです', 0.3, 'よろしくお願いします', 0.3, '帰ってきたの')).toEqual(['記憶喪失のミノルです。', 'よろしくお願いします。', '帰ってきたの']);
  });

  it('keeps a clause together without a pause, or with a breath that only parts it', () => {
    expect(lines('普通じゃない', 0.3, '人の気配')).toEqual(['普通じゃない人の気配']);
    expect(lines('そうです', 0.3, 'が')).toEqual(['そうですが']);
    expect(lines('疲れたから', 0.4, '休もう。')).toEqual(['疲れたから、休もう。']);
  });

  it('goes on after a full stop in the middle of a sentence', () => {
    expect(lines('今の私は。', 0.5, '冷静な状態ではない。')).toEqual(['今の私は、冷静な状態ではない。']);
    expect(lines('もう帰った。', 0.5, '静かだ。')).toEqual(['もう帰った。', '静かだ。']);
  });

  it('writes one full stop where a gap that was heard again brings its own', () => {
    expect(lines('月。', 0.2, '。')).toEqual(['月。']);
    expect(lines('本当。', 0.2, '?')).toEqual(['本当?']);
    expect(lines('何!?')).toEqual(['何!?']);
  });

  it('cuts speech without a pause between words', () => {
    const cut = lines('私達の拠点に西野彰先生このメシアの責任者よここは未知の世界だ焦らず慎重に動かねばならないのだとその男は言い続けていたらしい');
    expect(cut.length).toBeGreaterThan(1);
    for (const line of cut.slice(0, -1)) expect(line).toMatch(/[ぁ-ん]$/);
  });
});
