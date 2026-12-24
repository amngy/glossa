import { beforeEach, describe, expect, it, vi } from 'vitest';
import { changeWords, getKnown, getVocab } from '@/lib/vocab-store';
import { oneAtATime, syncWords, type SharedWords } from '@/lib/word-sync';

/** Two sides (the app and the extension) share one file; each has its own storage. */
let stored: Map<string, string>;
vi.stubGlobal('localStorage', {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
});

const app = new Map<string, string>();
const extension = new Map<string, string>();
const on = (side: Map<string, string>) => (stored = side);

let text: string | null = null;
let version = 0;
const file: SharedWords = {
  read: async () => ({ text, version: String(version) }),
  write: async (next, base) => {
    if (base !== String(version)) return false;
    text = next;
    version++;
    return true;
  },
};
const save = (word: string) => changeWords({ type: 'save', word: { word, lang: 'es', sentence: word } });
const words = async () => (await getVocab()).map((w) => w.word).sort();

beforeEach(() => {
  app.clear();
  extension.clear();
  text = null;
});

describe('sharing words', () => {
  it('joins the lists each side had, including known words from before', async () => {
    on(app);
    await save('hola');
    await syncWords(file);
    on(extension);
    localStorage.setItem('glossa:local:vocab', JSON.stringify([{ id: '1', word: 'gato', lang: 'es', sentence: 'gato', createdAt: 5 }]));
    localStorage.setItem('glossa:local:known', JSON.stringify(['es|perro']));
    await syncWords(file);
    expect(await words()).toEqual(['gato', 'hola']);
    on(app);
    await syncWords(file);
    expect(await words()).toEqual(['gato', 'hola']);
    expect(await getKnown()).toEqual(['es|perro']);
  });

  it('deletes on both sides', async () => {
    on(app);
    await save('hola');
    await syncWords(file);
    on(extension);
    await syncWords(file);
    await changeWords({ type: 'remove', key: 'es|hola' });
    await syncWords(file);
    on(app);
    await syncWords(file);
    expect(await words()).toEqual([]);
  });

  it('writes nothing when nothing changed', async () => {
    on(app);
    await save('hola');
    await syncWords(file);
    const before = version;
    await syncWords(file);
    expect(version).toBe(before);
  });

  it('takes in what the other side wrote in between', async () => {
    on(app);
    await save('hola');
    await syncWords(file);
    const theirs = text!.replaceAll('hola', 'gato');
    await save('perro');
    let first = true;
    await syncWords({
      read: file.read,
      write: (next, base) => {
        if (first) {
          first = false;
          text = theirs;
          version++;
        }
        return file.write(next, base);
      },
    });
    expect(await words()).toEqual(['gato', 'hola', 'perro']);
    expect(text).toContain('perro');
    expect(text).toContain('gato');
  });

  it('leaves a file it can’t read alone', async () => {
    on(app);
    await save('hola');
    text = '{"format":"glossa-words","version":99}';
    await expect(syncWords(file)).rejects.toThrow('newer version');
    expect(text).toContain('99');
    expect(await words()).toEqual(['hola']);
  });

  it('keeps every word of many saved at once', async () => {
    on(app);
    await Promise.all(['a', 'b', 'c', 'd'].map(save));
    expect(await words()).toEqual(['a', 'b', 'c', 'd']);
  });
});

it('runs once more, not once per request, after a run that is under way', async () => {
  let runs = 0;
  const run = oneAtATime(async () => {
    runs++;
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
  await Promise.all([run(), run(), run()]);
  expect(runs).toBe(2);
});
