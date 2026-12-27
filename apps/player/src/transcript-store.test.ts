import { afterEach, expect, test, vi } from 'vitest';
import type { Cue } from '@glossa/core';
import { storage } from './platform';
import { clearTranscripts, loadTranscript, MAX_TRANSCRIPTS, PART_LINES, saveTranscript } from '@/lib/transcript-store';

const line = (i: number): Cue => ({ start: i, end: i + 0.9, text: `Line ${i}` });
const lines = (count: number) => Array.from({ length: count }, (_, i) => line(i));
const stored = async () => (await storage.backend.keys()).filter((key) => key.startsWith('local:transcript:'));

afterEach(async () => {
  vi.restoreAllMocks();
  await clearTranscripts();
});

test('a new line writes only the part it is in', async () => {
  const spoken = lines(PART_LINES * 20 + 3);
  await saveTranscript('a', { lang: 'en', spoken });
  const set = vi.spyOn(storage, 'setItem');
  const longer = [...spoken, line(5000)];
  await saveTranscript('a', { lang: 'en', spoken: longer });
  expect(set.mock.calls.map(([key, value]) => [key, (value as Cue[]).length])).toEqual([['local:transcript:a#20', 4]]);
  expect(await loadTranscript('a')).toEqual({ lang: 'en', spoken: longer });
});

test('a line changed in the middle, fewer lines and another language are saved', async () => {
  const spoken = lines(PART_LINES * 3);
  await saveTranscript('a', { lang: 'en', spoken });
  const changed = [...spoken.slice(0, 60), { ...line(60), text: 'Other' }, ...spoken.slice(61)];
  await saveTranscript('a', { lang: 'en', spoken: changed });
  expect((await loadTranscript('a'))?.spoken).toEqual(changed);
  await saveTranscript('a', { lang: 'de', spoken: changed.slice(0, 10) });
  expect(await loadTranscript('a')).toEqual({ lang: 'de', spoken: changed.slice(0, 10) });
  expect(await stored()).toHaveLength(2);
});

test('saves that pile up end with the newest lines, also across two videos', async () => {
  void saveTranscript('a', { lang: 'en', spoken: lines(1) });
  void saveTranscript('a', { lang: 'en', spoken: lines(2) });
  const a = saveTranscript('a', { lang: 'en', spoken: lines(3) });
  await Promise.all([a, saveTranscript('b', { lang: 'en', spoken: lines(4) })]);
  expect((await loadTranscript('a'))?.spoken).toHaveLength(3);
  expect((await loadTranscript('b'))?.spoken).toHaveLength(4);
});

test('writes everything again after another tab or the settings page changed what is stored', async () => {
  const spoken = lines(PART_LINES * 2);
  await saveTranscript('a', { lang: 'en', spoken });
  await clearTranscripts();
  const longer = [...spoken, line(900)];
  await saveTranscript('a', { lang: 'en', spoken: longer });
  expect((await loadTranscript('a'))?.spoken).toEqual(longer);
  await storage.setItem('local:transcript:a', { lang: 'en', parts: 1, by: 'another tab' });
  await storage.setItem('local:transcript:a#0', [line(1)]);
  await saveTranscript('a', { lang: 'en', spoken: [...longer, line(901)] });
  expect((await loadTranscript('a'))?.spoken).toHaveLength(longer.length + 1);
});

test('reads transcripts saved by earlier versions, and moves them over', async () => {
  const old = { lang: 'ja', spoken: lines(PART_LINES + 1) };
  await storage.setItem('local:transcript:a', old);
  expect(await loadTranscript('a')).toEqual(old);
  await saveTranscript('a', { lang: 'ja', spoken: [...old.spoken, line(99)] });
  expect((await loadTranscript('a'))?.spoken).toHaveLength(PART_LINES + 2);
  expect(await stored()).toHaveLength(3);
});

test('drops the oldest video with all its parts', async () => {
  for (let i = 0; i <= MAX_TRANSCRIPTS; i++) await saveTranscript(`v${i}`, { lang: 'en', spoken: lines(PART_LINES + 1) });
  expect(await loadTranscript('v0')).toBeNull();
  expect(await stored()).toHaveLength(MAX_TRANSCRIPTS * 3);
});
