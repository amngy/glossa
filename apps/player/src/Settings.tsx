import { DEFAULT_ANTHROPIC_MODEL, normalizeOpenAIBaseUrl, toAnkiTsv, toCsv, type SavedWord } from '@glossa/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { OPENAI_PRESETS } from '@/lib/ai-presets';
import { LanguagePicker } from '@/components/LanguagePicker';
import { StylePicker } from '@/components/StylePicker';
import { sendMessage } from '@/lib/messages';
import {
  getSecrets,
  typedAddress,
  typedKey,
  getSettings,
  updateSecrets,
  updateSettings,
  watchSettings,
  type AiProvider,
  type Secrets,
  type Settings as SettingsValue,
  type TranslatorChoice,
} from '@/lib/settings';
import { clearKnown, clearVocab, getKnown, getVocab, watchKnown, watchVocab } from '@/lib/vocab-store';

/**
 * Settings are written one at a time, each on top of the last, so quick changes (typing an address,
 * then pressing Test) don't overwrite each other or race the request that reads them.
 */
let saving: Promise<unknown> = Promise.resolve();
function save(write: () => Promise<unknown>): Promise<unknown> {
  saving = saving.then(write).catch(() => {});
  return saving;
}
const set = (patch: Partial<SettingsValue>) => void save(() => updateSettings(patch));
const setAi = (patch: Partial<SettingsValue['ai']>) => void save(async () => updateSettings({ ai: { ...(await getSettings()).ai, ...patch } }));

function useSettings(): SettingsValue | null {
  const [settings, setSettings] = useState<SettingsValue | null>(null);
  useEffect(() => {
    void getSettings().then(setSettings);
    return watchSettings(setSettings);
  }, []);
  return settings;
}

function useSecrets(): [Secrets | null, (patch: Partial<Secrets>) => void] {
  const [secrets, setSecrets] = useState<Secrets | null>(null);
  useEffect(() => void getSecrets().then(setSecrets), []);
  const update = (patch: Partial<Secrets>) => {
    setSecrets((current) => (current ? { ...current, ...patch } : current));
    void save(() => updateSecrets(patch));
  };
  return [secrets, update];
}

function Field({ label, hint, children }: { label: string; hint?: ComponentChildren; children: ComponentChildren }) {
  return (
    <label class="field">
      <span class="field-label">{label}</span>
      {children}
      {hint && <span class="hint">{hint}</span>}
    </label>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label class="check">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
      {label}
    </label>
  );
}

function TestButton({ type }: { type: 'testAi' | 'testTranslator' }) {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div class="test">
      <button
        type="button"
        class="button"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setResult(null);
          save(() => Promise.resolve())
            .then(() => sendMessage(type, null))
            .then((text) => setResult({ ok: true, text }), (error: unknown) => setResult({ ok: false, text: String(error instanceof Error ? error.message : error) }))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? 'Testing…' : 'Test'}
      </button>
      {result && <p class={result.ok ? 'ok' : 'error'}>{result.text}</p>}
    </div>
  );
}

const TRANSLATORS: { value: TranslatorChoice; title: string; description: string }[] = [
  { value: 'browser', title: 'Built-in browser translator', description: 'On this device. Chrome and Edge on computers.' },
  { value: 'ai', title: 'Your AI model', description: 'Uses the AI model below. Best quality, reads the lines around each one.' },
  { value: 'libretranslate', title: 'LibreTranslate', description: 'A LibreTranslate server you run, or one you have access to.' },
];

const PROVIDERS: { value: AiProvider; title: string }[] = [
  { value: 'none', title: 'None' },
  { value: 'built-in', title: 'Built-in browser AI (on this device; Chrome on computers)' },
  { value: 'openai-compatible', title: 'ChatGPT, Gemini, DeepSeek, Ollama or another service or server' },
  { value: 'anthropic', title: 'Claude (Anthropic API)' },
];

function AiSettings({ settings, secrets, setSecrets }: { settings: SettingsValue; secrets: Secrets; setSecrets: (patch: Partial<Secrets>) => void }) {
  const ai = settings.ai;
  const preset = OPENAI_PRESETS.find((p) => normalizeOpenAIBaseUrl(p.baseUrl) === normalizeOpenAIBaseUrl(ai.baseUrl));
  return (
    <>
      <Field label="AI model" hint="For explanations, words the dictionary doesn’t have, and translation if you choose it above.">
        <select value={ai.provider} onChange={(event) => setAi({ provider: event.currentTarget.value as AiProvider })}>
          {PROVIDERS.map((p) => (
            <option key={p.value} value={p.value}>
              {p.title}
            </option>
          ))}
        </select>
      </Field>
      {ai.provider === 'openai-compatible' && (
        <>
          <Field label="Service" hint={preset?.hint.replace(/`/g, '') ?? 'Pick one to fill in its address, or type your own below.'}>
            <select
              value={preset?.id ?? ''}
              onChange={(event) => {
                const next = OPENAI_PRESETS.find((p) => p.id === event.currentTarget.value);
                if (!next) return;
                // The key belongs to the service before.
                setSecrets({ openaiCompatibleApiKey: '' });
                setAi({ baseUrl: next.baseUrl, model: next.model });
              }}
            >
              <option value="">Other</option>
              {OPENAI_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Server address" hint="The server has to allow requests from this player’s address. For Ollama, set OLLAMA_ORIGINS (see the README).">
            <input
              type="url"
              value={ai.baseUrl}
              onChange={(event) => {
                const baseUrl = event.currentTarget.value.trim();
                setSecrets(typedAddress('openaiCompatible', secrets, baseUrl));
                setAi({ baseUrl });
              }}
            />
          </Field>
          <Field label="Model">
            <input type="text" value={ai.model} placeholder="gemma4:e4b" onChange={(event) => setAi({ model: event.currentTarget.value.trim() })} />
          </Field>
          <Field label={preset?.needsKey ? 'API key' : 'API key (if the server needs one)'} hint={preset?.keyUrl && `Get a key from ${preset.keyUrl.replace('https://', '')}`}>
            <input
              type="password"
              autocomplete="off"
              value={secrets.openaiCompatibleApiKey}
              onChange={(event) => setSecrets(typedKey('openaiCompatible', event.currentTarget.value.trim(), ai.baseUrl))}
            />
          </Field>
        </>
      )}
      {ai.provider === 'anthropic' && (
        <>
          <Field label="API key" hint="From console.anthropic.com. Pay per use.">
            <input
              type="password"
              autocomplete="off"
              value={secrets.anthropicApiKey}
              onChange={(event) => setSecrets({ anthropicApiKey: event.currentTarget.value.trim() })}
            />
          </Field>
          <Field label="Model">
            <input type="text" value={ai.model} placeholder={DEFAULT_ANTHROPIC_MODEL} onChange={(event) => setAi({ model: event.currentTarget.value.trim() })} />
          </Field>
        </>
      )}
      {ai.provider === 'on-device' && <p class="error">Glossa’s downloadable model is only in the browser extension. Choose another AI model.</p>}
      {ai.provider !== 'none' && <TestButton type="testAi" />}
    </>
  );
}

function download(filename: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: filename });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function SavedWords() {
  const [words, setWords] = useState<SavedWord[]>([]);
  const [known, setKnown] = useState<string[]>([]);
  useEffect(() => {
    void getVocab().then(setWords);
    void getKnown().then(setKnown);
    const stopVocab = watchVocab(setWords);
    const stopKnown = watchKnown(setKnown);
    return () => {
      stopVocab();
      stopKnown();
    };
  }, []);
  const sorted = [...words].sort((a, b) => b.createdAt - a.createdAt);
  const date = new Date().toISOString().slice(0, 10);
  return (
    <section>
      <h3>Saved words ({words.length})</h3>
      <p class="hint">Words you star in the subtitles, with the line they came from. Export them to a spreadsheet or to Anki (File → Import).</p>
      <div class="row">
        <button type="button" class="button" disabled={!words.length} onClick={() => download(`glossa-words-${date}.csv`, `﻿${toCsv(sorted)}`, 'text/csv;charset=utf-8')}>
          Export CSV
        </button>
        <button type="button" class="button" disabled={!words.length} onClick={() => download(`glossa-anki-${date}.txt`, toAnkiTsv(sorted), 'text/plain;charset=utf-8')}>
          Export for Anki
        </button>
        <button type="button" class="button" disabled={!known.length} onClick={() => confirm(`Forget all ${known.length} known words?`) && void clearKnown()}>
          Clear known words ({known.length})
        </button>
        <button
          type="button"
          class="button danger"
          disabled={!words.length}
          onClick={() => confirm(`Delete all ${words.length} saved words? This can’t be undone.`) && void clearVocab()}
        >
          Delete all
        </button>
      </div>
      {sorted.length > 0 && (
        <ul class="words">
          {sorted.slice(0, 50).map((word) => (
            <li key={word.id}>
              <strong lang={word.lang}>{word.word}</strong> {word.translation && <span class="hint">{word.translation}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function SettingsPanel({ onClose }: { onClose: () => void }) {
  const settings = useSettings();
  const [secrets, setSecrets] = useSecrets();
  if (!settings || !secrets) return null;

  return (
    <div class="settings">
      <header class="settings-head">
        <h2>Settings</h2>
        <button type="button" class="button" onClick={onClose}>
          Done
        </button>
      </header>

      <section>
        <h3>Languages</h3>
        <Field label="Translate into" hint="Your own language. Translations and explanations are written in it.">
          <LanguagePicker label="Translate into" value={settings.nativeLanguage} onPick={(nativeLanguage) => set({ nativeLanguage })} />
        </Field>
      </section>

      <section>
        <h3>Translation</h3>
        {TRANSLATORS.map((choice) => (
          <label key={choice.value} class="choice">
            <input type="radio" name="translator" checked={settings.translator === choice.value} onChange={() => set({ translator: choice.value })} />
            <span>
              <strong>{choice.title}</strong>
              <span class="hint">{choice.description}</span>
            </span>
          </label>
        ))}
        {settings.translator === 'deepl' && <p class="error">DeepL doesn’t accept requests from web pages. Choose another translator.</p>}
        {settings.translator === 'libretranslate' && (
          <>
            <Field label="Server address">
              <input
                type="url"
                value={settings.libreTranslateUrl}
                onChange={(event) => {
                  const libreTranslateUrl = event.currentTarget.value.trim();
                  setSecrets(typedAddress('libreTranslate', secrets, libreTranslateUrl));
                  set({ libreTranslateUrl });
                }}
              />
            </Field>
            <Field label="API key (if the server needs one)">
              <input
                type="password"
                autocomplete="off"
                value={secrets.libreTranslateApiKey}
                onChange={(event) => setSecrets(typedKey('libreTranslate', event.currentTarget.value.trim(), settings.libreTranslateUrl))}
              />
            </Field>
          </>
        )}
        {settings.translator !== 'browser' && <TestButton type="testTranslator" />}
      </section>

      <section>
        <h3>AI</h3>
        <AiSettings settings={settings} secrets={secrets} setSecrets={setSecrets} />
      </section>

      <section>
        <h3>Subtitles</h3>
        <Field label="Translation of each line">
          <select value={settings.translationDisplay} onChange={(event) => set({ translationDisplay: event.currentTarget.value as SettingsValue['translationDisplay'] })}>
            <option value="show">Show</option>
            <option value="blur">Blur until hovered</option>
            <option value="hide">Hide</option>
          </select>
        </Field>
        <StylePicker settings={settings} onChange={set} />
        <Field label={`Text size: ${Math.round(settings.fontScale * 100)}%`}>
          <input type="range" min="0.6" max="1.8" step="0.1" value={settings.fontScale} onInput={(event) => set({ fontScale: Number(event.currentTarget.value) })} />
        </Field>
        <Field label={`Background: ${Math.round(settings.panelOpacity * 100)}%`}>
          <input type="range" min="0" max="1" step="0.02" value={settings.panelOpacity} onInput={(event) => set({ panelOpacity: Number(event.currentTarget.value) })} />
        </Field>
        <Check label="High contrast, instead of the style (also on when your system asks for it)" checked={settings.highContrast} onChange={(highContrast) => set({ highContrast })} />
        <Field label="Screen reader">
          <select value={settings.announceLines} onChange={(event) => set({ announceLines: event.currentTarget.value as SettingsValue['announceLines'] })}>
            <option value="off">Don’t read new lines</option>
            <option value="original">Read each new line</option>
            <option value="translation">Read each new line’s translation</option>
          </select>
        </Field>
        <Check label="Pause while the mouse is over the subtitles" checked={settings.pauseOnHover} onChange={(pauseOnHover) => set({ pauseOnHover })} />
        <Check label="Pause after every line" checked={settings.autoPause} onChange={(autoPause) => set({ autoPause })} />
        <Check label="Underline words you haven’t saved or marked as known" checked={settings.markNewWords} onChange={(markNewWords) => set({ markNewWords })} />
        <Check label="Show the meaning under the word you pick" checked={settings.wordMeaning} onChange={(wordMeaning) => set({ wordMeaning })} />
        <Check label="Show pinyin over Chinese" checked={settings.showReadings} onChange={(showReadings) => set({ showReadings })} />
      </section>

      <SavedWords />

      <section>
        <h3>Privacy</h3>
        <p class="hint">
          Your videos and subtitle files never leave this device. Settings, keys and saved words are kept in this browser, for this address only.
          What you look up goes to the dictionary (Wiktionary) and to the translator and AI model you chose above, and nowhere else.
        </p>
      </section>
    </div>
  );
}
