import { describe, expect, it } from 'vitest';
import type { AsrEvent } from '@/lib/asr';
import { HeldEvents } from './held';

const partial = (text: string): AsrEvent => ({ kind: 'partial', text });
const line = (text: string): AsrEvent => ({ kind: 'lines', lines: [{ startWall: 0, endWall: 1, text }] });

describe('HeldEvents', () => {
  it('lets the open line finish, then keeps the rest until released', () => {
    const held = new HeldEvents();
    expect(held.take(partial('a'), false, false)).toBe(true);
    expect(held.take(partial('a b'), true, true)).toBe(true);
    expect(held.take(line('a b.'), true, true)).toBe(true);
    expect(held.take(partial('c'), true, false)).toBe(false);
    expect(held.take(partial('c d'), true, false)).toBe(false);
    expect(held.take(line('c d.'), true, false)).toBe(false);
    expect(held.release()).toEqual([partial('c d'), line('c d.')]);
    expect(held.take(partial('e'), false, false)).toBe(true);
  });

  it('never keeps back errors or the end of listening', () => {
    const held = new HeldEvents();
    held.take(line('a'), true, false);
    expect(held.take({ kind: 'stopped' }, true, false)).toBe(true);
  });
});
