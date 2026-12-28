import { languageName, toAnkiTsv, toCsv, type SavedWord } from '@glossa/core';
import { useEffect } from 'preact/hooks';
import { BackupWords } from '@/components/BackupWords';
import { clearKnown, clearVocab, getKnown, getVocab, removeWord, watchKnown, watchVocab } from '@/lib/vocab-store';
import { Section } from './field';
import { useKept } from './kept';
import { ShareWords } from './share-words';

function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SavedWords() {
  const [words, setWords] = useKept<SavedWord[]>('words', []);

  useEffect(() => {
    void getVocab().then(setWords);
    return watchVocab(setWords);
  }, []);

  const [known, setKnownKeys] = useKept<string[]>('known', []);
  useEffect(() => {
    void getKnown().then(setKnownKeys);
    return watchKnown(setKnownKeys);
  }, []);

  const sorted = [...words].sort((a, b) => b.createdAt - a.createdAt);
  const date = new Date().toISOString().slice(0, 10);

  return (
    <Section
      title={`Saved words (${words.length})`}
      intro="Words you star in the subtitles, with the line they came from. Export them to a spreadsheet or to Anki (File → Import)."
    >
      <div class="row">
        <button
          class="button"
          disabled={words.length === 0}
          onClick={() => download(`glossa-words-${date}.csv`, `﻿${toCsv(sorted)}`, 'text/csv;charset=utf-8')}
        >
          Export CSV
        </button>
        <button
          class="button"
          disabled={words.length === 0}
          onClick={() => download(`glossa-anki-${date}.txt`, toAnkiTsv(sorted), 'text/plain;charset=utf-8')}
        >
          Export for Anki
        </button>
        <button
          class="button"
          disabled={known.length === 0}
          title="Words you marked as known in the word card; they aren't highlighted"
          onClick={() => {
            if (confirm(`Forget all ${known.length} known words?`)) void clearKnown();
          }}
        >
          Clear known words ({known.length})
        </button>
        <span class="spacer" />
        <button
          class="button danger"
          disabled={words.length === 0}
          onClick={() => {
            if (confirm(`Delete all ${words.length} saved words? This can’t be undone.`)) void clearVocab();
          }}
        >
          Delete all
        </button>
      </div>
      <BackupWords
        empty={words.length + known.length === 0}
        save={async (name, text) => download(name, text, 'application/json')}
      />
      <ShareWords />

      {sorted.length === 0 ? (
        <p class="muted">No saved words yet. Click a word in the subtitles, then the star.</p>
      ) : (
        <div class="table-wrap">
          <table class="words">
            <thead>
              <tr>
                <th>Word</th>
                <th>Translation</th>
                <th>Line</th>
                <th>Source</th>
                <th>
                  <span class="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((word) => (
                <tr key={word.id}>
                  <td>
                    <strong lang={word.lang}>{word.word}</strong>
                    <div class="muted small">{languageName(word.lang)}</div>
                  </td>
                  <td>{word.translation ?? word.definition ?? <span class="muted">—</span>}</td>
                  <td lang={word.lang}>
                    {word.sentence}
                    {word.sentenceTranslation && <div class="muted small">{word.sentenceTranslation}</div>}
                  </td>
                  <td>
                    {word.source?.url ? (
                      <a href={word.source.url} target="_blank" rel="noreferrer noopener" title={word.source.title}>
                        {word.source.title || 'Video'}
                      </a>
                    ) : (
                      <span class="muted">{word.source?.title || '—'}</span>
                    )}
                    <div class="muted small">{new Date(word.createdAt).toLocaleDateString()}</div>
                  </td>
                  <td>
                    <button class="button small-button" aria-label={`Delete ${word.word}`} onClick={() => void removeWord(word)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
