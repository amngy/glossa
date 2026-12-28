import { describe, expect, it } from 'vitest';
import { LineQueue } from '../src';

const settle = () => new Promise((resolve) => setTimeout(resolve));

function queue(current: number, parallel = 1, canGroup?: (line: number) => boolean) {
  const runs: number[][] = [];
  const finish: (() => void)[] = [];
  const lines = new LineQueue({ together: 3, parallel }, () => current, (run) => {
    runs.push(run);
    return new Promise((resolve) => finish.push(resolve));
  }, canGroup);
  return { lines, runs, finish };
}

describe('LineQueue', () => {
  it('sends the line on screen alone and first, then groups of the next ones', async () => {
    const { lines, runs, finish } = queue(4, 2);
    for (const line of [2, 3, 4, 5, 6, 7, 8, 10]) lines.add(line);
    await settle();
    expect(runs).toEqual([[4], [5, 6, 7]]);
    finish[0]!();
    await settle();
    expect(runs[2]).toEqual([8]);
    finish[1]!();
    await settle();
    expect(runs[3]).toEqual([10]);
    finish[2]!();
    await settle();
    expect(runs[4]).toEqual([2, 3]);
  });

  it('sends a line that can’t be grouped by itself, in its turn', async () => {
    const { lines, runs } = queue(0, 9, (line) => line !== 3);
    for (const line of [1, 2, 3, 4, 5]) lines.add(line);
    await settle();
    expect(runs).toEqual([[1, 2], [3], [4, 5]]);
  });

  it('forgets lines left behind by a jump', async () => {
    const { lines, runs, finish } = queue(0);
    lines.add(0);
    await settle();
    for (const line of [1, 2, 40]) lines.add(line);
    expect(lines.keepOnly(39, 50)).toEqual([1, 2]);
    finish[0]!();
    await settle();
    expect(runs).toEqual([[0], [40]]);
  });
});
