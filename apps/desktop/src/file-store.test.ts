import { describe, expect, it, vi } from 'vitest';
import { readChecked } from '@/lib/file-store';

describe('readChecked', () => {
  const sha256 = '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824';
  const pieces = (...texts: string[]) =>
    new Response(new ReadableStream({
      start(controller) {
        for (const text of texts) controller.enqueue(new TextEncoder().encode(text));
        controller.close();
      },
    }));

  it('returns the expected file, whatever pieces it comes in', async () => {
    const onRead = vi.fn();
    const bytes = await readChecked(pieces('he', 'llo'), { bytes: 5, sha256 }, onRead);
    expect(new TextDecoder().decode(bytes!)).toBe('hello');
    expect(onRead.mock.calls).toEqual([[2], [5]]);
  });

  it('refuses a file that is different, cut off or too long', async () => {
    for (const text of ['hallo', 'hell', 'hello!']) expect(await readChecked(pieces(text), { bytes: 5, sha256 }, () => {})).toBeNull();
  });
});
