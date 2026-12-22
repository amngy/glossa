import { parseWordList, serializeWordList, toBackup } from '@glossa/core';
import { useRef, useState } from 'preact/hooks';
import { sendMessage } from '@/lib/messages';
import { getKnown, getVocab, getWordList } from '@/lib/vocab-store';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Saves all words to a file, and adds words from such a file. `save` may say where the file went. */
export function BackupWords({ empty, save }: { empty: boolean; save: (name: string, text: string) => Promise<string | void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (action: () => Promise<string | null>) => {
    setResult(null);
    action().then(
      (text) => setResult(text ? { ok: true, text } : null),
      (error: unknown) => setResult({ ok: false, text: error instanceof Error ? error.message : String(error) }),
    );
  };

  const backUp = async () => {
    const name = `glossa-words-backup-${new Date().toISOString().slice(0, 10)}.json`;
    const path = await save(name, serializeWordList(toBackup(await getWordList())));
    return path ? `Saved as ${path}` : null;
  };

  const restore = async (file: File) => {
    const from = parseWordList(await file.text());
    const [words, known] = await Promise.all([getVocab(), getKnown()]);
    await sendMessage('changeWords', { type: 'restore', from });
    const [wordsNow, knownNow] = await Promise.all([getVocab(), getKnown()]);
    const added = [
      count(wordsNow.length - words.length, 'saved word', 'saved words'),
      count(knownNow.length - known.length, 'known word', 'known words'),
    ];
    return `Added ${added.join(' and ')}. Words you already had were kept.`;
  };

  return (
    <>
      <div class="row">
        <button class="button" type="button" disabled={empty} onClick={() => run(backUp)}>
          Back up
        </button>
        <button class="button" type="button" onClick={() => input.current?.click()}>
          Restore a backup
        </button>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label="Backup file"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            // Cleared, so that the same file can be picked again.
            if (file) run(() => restore(file).finally(() => input.current && (input.current.value = '')));
          }}
        />
        <span class="muted">One file with your saved and known words. Restoring only adds words.</span>
      </div>
      {result && <p class={result.ok ? 'muted' : 'error'}>{result.text}</p>}
    </>
  );
}
