import { invoke } from '@tauri-apps/api/core';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import '@/assets/page.css';
import '@/entrypoints/options/style.css';
import { apiLanguage, languageName } from '@glossa/core';
import { PageHeader } from '@/components/Logo';
import { StylePicker } from '@/components/StylePicker';
import { OPENAI_PRESETS } from '@/lib/ai-presets';
import { LanguagePicker } from '@/components/LanguagePicker';
import { sendMessage } from '@/lib/messages';
import { getSecrets, getSettings, updateSecrets, updateSettings, type Secrets, type Settings } from '@/lib/settings';
import { startBackground } from './background';
import { BrowserExtension } from './browser-extension';
import './settings.css';
import { cancelTranslatorDownload, downloadTranslator, onTranslatorProgress, provideTranslator, translatorStatus, type TranslatorStatus } from './translator';
import { Words } from './words';
import {
  cancelSpeechDownload,
  downloadSpeech,
  getPrefs,
  onAsr,
  onSpeechProgress,
  retryGraphics,
  shortcutAvailable,
  routeFetchThroughApp,
  speechStatus,
  startListening,
  stopListening,
  updatePrefs,
  type DesktopPrefs,
  type SpeechPart,
  type SpeechStatus,
} from './native';

/**
 * The desktop app's settings: a short version of the extension's settings page, with only what the app
 * can use. Settings are shared with the overlay window; API keys go to the system's credential store.
 */

function Section({ title, intro, children }: { title: string; intro?: string; children: ComponentChildren }) {
  return (
    <section class="section">
      <h2>{title}</h2>
      {intro && <p class="muted section-intro">{intro}</p>}
      {children}
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ComponentChildren }) {
  return (
    <label class="field">
      <span class="field-label">{label}</span>
      {children}
      {hint && <span class="field-hint muted">{hint}</span>}
    </label>
  );
}

function TestButton({ label, run }: { label: string; run: () => Promise<string> }) {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div class="row">
      <button
        class="button"
        type="button"
        onClick={() => {
          setResult({ ok: true, text: 'Testing…' });
          run().then(
            (text) => setResult({ ok: true, text }),
            (error: unknown) => setResult({ ok: false, text: error instanceof Error ? error.message : String(error) }),
          );
        }}
      >
        {label}
      </button>
      {result && <span class={`lines ${result.ok ? 'muted' : 'error'}`}>{result.text}</span>}
    </div>
  );
}

/** What speech recognition will run on. */
function willUse({ graphics }: SpeechStatus): string {
  if (graphics.kind === 'nvidia') return 'It will use your NVIDIA graphics card.';
  if (graphics.kind === 'none') return 'It will run on your processor.';
  return `It will try your graphics (${graphics.name}) and use them if they’re faster than your processor.`;
}

/** What Parakeet knows (src-tauri/src/speech/parakeet.rs). */
const SECOND_MODEL_LANGUAGES = 'bg cs da de el en es et fi fr hr hu it lt lv mt nl pl pt ro ru sk sl sv uk'.split(' ');

const megabytes = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;

/** What Glossa listens to and how: the setup on first use, and starting and stopping. */
function Listening({ language, saveLanguage }: { language: string; saveLanguage: (language: string) => Promise<unknown> }) {
  const [status, setStatus] = useState<SpeechStatus | null>(null);
  const [prefs, setPrefs] = useState(getPrefs());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => speechStatus().then(setStatus, (e: unknown) => setError(String(e)));
  const run = (action: Promise<unknown>) => {
    setError(null);
    action.catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))).finally(() => void refresh());
  };
  useEffect(() => {
    void refresh();
    const unlisten = [
      onSpeechProgress(setProgress),
      onAsr((event) => {
        if (event.kind === 'error') setError(event.message);
        if (event.kind !== 'partial' && event.kind !== 'lines') void refresh();
      }),
    ];
    return () => unlisten.forEach((stop) => void stop.then((f) => f()));
  }, []);
  /** A choice changed: listening goes on with it. */
  const restart = () => (status?.listening ? startListening() : Promise.resolve());
  const savePrefs = (patch: Partial<DesktopPrefs>, restarts = true) => {
    setPrefs(updatePrefs(patch));
    if (restarts) run(restart());
  };
  if (!status) return error ? <p class="error">{error}</p> : null;
  const missing = { speech: status.missingBytes, second: status.secondMissingBytes, japanese: status.japaneseMissingBytes, cleaner: status.cleanerMissingBytes };
  const download = (part: SpeechPart) => {
    setProgress({ done: 0, total: missing[part] });
    setStatus({ ...status, downloading: part });
    run(downloadSpeech(part).then(async () => {
      // It's off until it's asked for, and this asks for it.
      if (part === 'cleaner') setPrefs(updatePrefs({ cleaner: true }));
      if (part !== 'speech') await restart();
      // The viewer asked for subtitles: start as soon as they're there.
      else if (language) await startListening();
    }));
  };
  const downloading = (
    <>
      <progress value={progress?.done ?? 0} max={progress?.total || 1} />
      <span class="muted">{progress ? `${megabytes(progress.done)} of ${megabytes(progress.total)}` : 'Downloading…'}</span>
      <button class="button" type="button" onClick={() => void cancelSpeechDownload()}>
        Stop
      </button>
    </>
  );
  const waiting = status.downloading && <span class="muted">One download at a time.</span>;
  const base = language.split('-')[0]!;
  const second = base === 'ja' ? 'japanese' : !language || SECOND_MODEL_LANGUAGES.includes(base) ? 'second' : null;
  const onCard = status.graphics.kind !== 'none' && !prefs.processor && !status.graphicsProblem;

  return (
    <Section title="Subtitles from your PC’s sound" intro="Glossa listens to what plays on this PC and writes it down here, on your PC. The sound is never saved or sent anywhere.">
      {!status.supported && <p class="error">Listening to the PC’s sound only works on Windows so far.</p>}
      <Field label="Language you listen to">
        <LanguagePicker label="Language you listen to" value={language} onPick={(picked) => run(saveLanguage(picked).then(restart))} />
      </Field>
      {status.supported && status.missingBytes > 0 && (
        <>
          <p class="muted">
            {status.ready
              ? `Glossa can also recognise speech on your graphics card, with a one-time download of ${megabytes(status.missingBytes)} (GitHub).`
              : `Speech recognition is a one-time download of ${megabytes(status.missingBytes)}: NVIDIA’s Nemotron 3.5 model (Hugging Face) and the program that runs it (GitHub).`}{' '}
            {willUse(status)}
          </p>
          <div class="row">
            {status.downloading === 'speech' ? (
              downloading
            ) : (
              <>
                <button class={status.ready ? 'button' : 'button primary'} type="button" disabled={!!status.downloading} onClick={() => download('speech')}>
                  Download
                </button>
                {waiting}
              </>
            )}
          </div>
        </>
      )}
      {status.ready && (
        <div class="row">
          <button
            class="button primary"
            type="button"
            disabled={!language}
            onClick={() => run(status.listening ? stopListening() : startListening())}
          >
            {status.listening ? 'Stop listening' : 'Start listening'}
          </button>
          <span class="muted">{status.listening ? 'Listening. Play something.' : 'Also in the menu of Glossa’s icon by the clock.'}</span>
        </div>
      )}
      {error && <p class="error">{error}</p>}
      {status.ready && status.missingBytes === 0 && second && (
        <>
          <h3>More accurate lines</h3>
          <p class="muted">
            {second === 'japanese'
              ? `A second model for Japanese, Haas, listens to each sentence again and corrects its words and punctuation while you watch. It needs about 2 GB more memory${onCard ? ' on the graphics card' : ''} while Glossa listens to Japanese.`
              : `A second model, NVIDIA’s Parakeet, listens to each sentence again and corrects its words and punctuation while you watch. It knows 25 European languages and needs about 1 GB more memory${status.graphics.kind === 'nvidia' && !prefs.processor ? ' on the graphics card' : ''} while Glossa runs.`}
          </p>
          {missing[second] > 0 ? (
            <div class="row">
              {status.downloading === second ? (
                downloading
              ) : (
                <>
                  <button class="button" type="button" disabled={!!status.downloading} onClick={() => download(second)}>
                    Download ({megabytes(missing[second])}, {second === 'japanese' ? 'Hugging Face and GitHub' : 'Hugging Face'})
                  </button>
                  {waiting}
                </>
              )}
            </div>
          ) : (
            <label class="row">
              <input type="checkbox" checked={prefs.second} onChange={(event) => savePrefs({ second: event.currentTarget.checked })} />
              Correct lines with the second model
            </label>
          )}
        </>
      )}
      {status.ready && status.missingBytes === 0 && (
        <>
          <h3>Speech over music</h3>
          <p class="muted">
            A small model, DPDFNet, turns down music before Glossa recognises the speech. More words come through when the music is loud, but song
            lyrics can still show up while nobody talks. It needs about half of one processor core.
          </p>
          {status.cleanerMissingBytes > 0 ? (
            <div class="row">
              {status.downloading === 'cleaner' ? (
                downloading
              ) : (
                <>
                  <button class="button" type="button" disabled={!!status.downloading} onClick={() => download('cleaner')}>
                    Download and turn on ({megabytes(status.cleanerMissingBytes)}, GitHub)
                  </button>
                  {waiting}
                </>
              )}
            </div>
          ) : (
            <label class="row">
              <input type="checkbox" checked={prefs.cleaner} onChange={(event) => savePrefs({ cleaner: event.currentTarget.checked })} />
              Turn down music before recognising speech
            </label>
          )}
        </>
      )}
      <Field
        label="Listen to"
        hint="If an app stays silent for Glossa (Microsoft Teams can), choose the output device. Glossa’s own Listen voice is then heard too."
      >
        <select value={prefs.source} onChange={(event) => savePrefs({ source: event.currentTarget.value as DesktopPrefs['source'] })}>
          <option value="apps">Every app except Glossa</option>
          <option value="device">Everything on the output device</option>
        </select>
      </Field>
      {status.graphics.kind !== 'none' && (
        <Field
          label="Recognise speech on"
          hint={
            status.graphics.kind === 'nvidia'
              ? 'The graphics card is faster. The processor leaves its memory free, for example for Ollama.'
              : 'Glossa tries the graphics card once, and only uses it if it’s right and faster than the processor.'
          }
        >
          <select value={prefs.processor ? 'processor' : 'gpu'} onChange={(event) => savePrefs({ processor: event.currentTarget.value === 'processor' })}>
            <option value="gpu">The graphics card</option>
            <option value="processor">The processor</option>
          </select>
        </Field>
      )}
      {status.graphicsProblem && !prefs.processor && (
        <div class="row">
          <span class="muted">Glossa uses the processor, because the graphics card didn’t do well: {status.graphicsProblem}.</span>
          <button class="button" type="button" onClick={() => run(retryGraphics().then(restart))}>
            Try it again
          </button>
        </div>
      )}
      <label class="row">
        <input type="checkbox" checked={prefs.autoStart} onChange={(event) => savePrefs({ autoStart: event.currentTarget.checked }, false)} />
        Start listening when Glossa opens
      </label>
      {status.ready && <p class="muted">What was downloaded is in {status.folder}. Quit Glossa and delete that folder to remove it.</p>}
    </Section>
  );
}

const SHORTCUTS = [
  ['super+alt+KeyE', 'Windows + Alt + E'],
  ['control+shift+KeyE', 'Ctrl + Shift + E'],
  ['alt+shift+KeyE', 'Alt + Shift + E'],
  ['F9', 'F9'],
  ['', 'No shortcut'],
];

function KeyboardLookup() {
  const [shortcut, setShortcut] = useState(getPrefs().lookupShortcut);
  const [taken, setTaken] = useState(false);
  useEffect(() => {
    let current = true;
    setTaken(false);
    if (shortcut) void shortcutAvailable(shortcut).then((available) => current && setTaken(!available));
    return () => {
      current = false;
    };
  }, [shortcut]);
  return (
    <Section title="Look up words with the keyboard" intro="The shortcut works in every app while Glossa shows subtitles. It pauses what plays and frames a word.">
      <Field
        label="Shortcut"
        hint="Then: arrow keys to move, Enter to look the word up, A and D for earlier and later lines. Esc or the shortcut goes back to your app."
      >
        <select value={shortcut} onChange={(event) => setShortcut(updatePrefs({ lookupShortcut: event.currentTarget.value }).lookupShortcut)}>
          {SHORTCUTS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      {taken && <p class="error">Another app uses this shortcut. Choose a different one.</p>}
    </Section>
  );
}

/** The built-in translator's download for the languages chosen. */
function BuiltInTranslator({ from, to }: { from: string; to: string }) {
  const [status, setStatus] = useState<TranslatorStatus | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pair = { sourceLanguage: apiLanguage(from), targetLanguage: apiLanguage(to) };
  const needed = !!from && pair.sourceLanguage !== pair.targetLanguage;
  const refresh = () => (needed ? translatorStatus(pair).then(setStatus, (e: unknown) => setError(String(e))) : Promise.resolve());
  useEffect(() => {
    setStatus(null);
    setError(null);
    void refresh();
    // The overlay can download too, when a line is clicked.
    const unlisten = onTranslatorProgress((next) => {
      setProgress(next);
      if (next.done >= next.total) window.setTimeout(refresh, 500);
    });
    return () => void unlisten.then((stop) => stop());
  }, [from, to]);

  if (!from) return <p class="muted">Choose the language you listen to above, and Glossa shows what to download for it.</p>;
  if (!needed) return <p class="muted">You listen to the language you translate into, so there’s nothing to translate.</p>;
  if (!status) return error ? <p class="error">{error}</p> : null;
  const languages = `${languageName(from, 'en')} to ${languageName(to, 'en')}`;
  if (status.availability === 'unavailable') {
    return <p class="error">{status.problem ?? `The built-in translator doesn’t know ${languages}. Choose another translator.`}</p>;
  }
  if (status.availability === 'available') return <p class="muted">Ready: {languages}.</p>;
  const download = () => {
    setError(null);
    setProgress(null);
    setStatus({ ...status, availability: 'downloading' });
    downloadTranslator(pair)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => void refresh());
  };
  return (
    <>
      <p class="muted">{languages} is a one-time download. Mozilla makes this translator for Firefox.</p>
      <div class="row">
        {status.availability === 'downloading' ? (
          <>
            <progress value={progress?.done ?? 0} max={progress?.total || 1} />
            <span class="muted">{progress ? `${megabytes(progress.done)} of ${megabytes(progress.total)}` : 'Downloading…'}</span>
            <button class="button" type="button" onClick={() => void cancelTranslatorDownload()}>
              Stop
            </button>
          </>
        ) : (
          <button class="button primary" type="button" onClick={download}>
            Download ({megabytes(status.missingBytes)})
          </button>
        )}
      </div>
      {error && <p class="error">{error}</p>}
    </>
  );
}

/** The built-in translator loses the meaning of much spoken Japanese; Gemma, run by Ollama, keeps most of it. */
function BetterJapanese() {
  return (
    <>
      <p>The built-in translator is rough for Japanese. Gemma, a free AI model that runs on your PC, is much better:</p>
      <ol class="steps">
        <li>Install Ollama from ollama.com and start it.</li>
        <li>
          Open Terminal and type <code>ollama pull gemma4:e4b</code>. That downloads Gemma, up to 10 GB.
        </li>
        <li>
          Under <strong>AI model</strong> below, choose “ChatGPT, Gemini, DeepSeek, Ollama…”, set <strong>Server</strong> to Ollama and{' '}
          <strong>Model name</strong> to <code>gemma4:e4b</code>.
        </li>
        <li>
          Set <strong>Translator</strong> above to “The AI model below”.
        </li>
      </ol>
      <p class="muted">Gemma needs a lot of graphics memory, so close other programs that use your graphics card.</p>
    </>
  );
}

function App({ initial, initialSecrets, secretsError }: { initial: Settings; initialSecrets: Secrets; secretsError?: string }) {
  const [settings, setSettings] = useState(initial);
  const [secrets, setSecrets] = useState(initialSecrets);
  const [keyError, setKeyError] = useState(secretsError);

  const save = (patch: Partial<Settings>) => {
    setSettings((current) => ({ ...current, ...patch }));
    return updateSettings(patch);
  };
  const saveAi = (patch: Partial<Settings['ai']>) => save({ ai: { ...settings.ai, ...patch } });
  const saveSecret = (patch: Partial<Secrets>) => {
    setSecrets((current) => ({ ...current, ...patch }));
    updateSecrets(patch).then(
      () => setKeyError(undefined),
      (error: unknown) => setKeyError(String(error)),
    );
  };
  const preset = OPENAI_PRESETS.find((p) => p.baseUrl === settings.ai.baseUrl);

  return (
    <main class="options">
      <PageHeader />
      {keyError && <p class="error">{keyError}</p>}

      <Listening language={settings.spokenLanguage} saveLanguage={(spokenLanguage) => save({ spokenLanguage })} />

      <Section title="Your language">
        <Field label="Translate into" hint="Translations and explanations are written in it.">
          <LanguagePicker label="Translate into" value={settings.nativeLanguage} onPick={(nativeLanguage) => save({ nativeLanguage })} />
        </Field>
      </Section>

      <Section title="Translation" intro="Used for word cards and for each line.">
        <Field label="Translator" hint={settings.translator === 'browser' ? 'Works without internet. The text stays on this PC.' : undefined}>
          <select value={settings.translator} onChange={(event) => save({ translator: event.currentTarget.value as Settings['translator'] })}>
            <option value="browser">Built in (free, on this PC)</option>
            <option value="libretranslate">LibreTranslate (run it yourself, free)</option>
            <option value="ai">The AI model below</option>
            <option value="deepl">DeepL (API key)</option>
          </select>
        </Field>
        {settings.translator === 'browser' && <BuiltInTranslator from={settings.spokenLanguage} to={settings.nativeLanguage} />}
        {settings.translator === 'browser' && settings.spokenLanguage.split('-')[0] === 'ja' && <BetterJapanese />}
        {settings.translator === 'libretranslate' && (
          <>
            <Field label="LibreTranslate URL" hint="docker run -p 5000:5000 libretranslate/libretranslate">
              <input type="url" value={settings.libreTranslateUrl} onChange={(event) => save({ libreTranslateUrl: event.currentTarget.value.trim() })} />
            </Field>
            <Field label="API key (if your server needs one)">
              <input type="password" value={secrets.libreTranslateApiKey} onChange={(event) => saveSecret({ libreTranslateApiKey: event.currentTarget.value.trim() })} />
            </Field>
          </>
        )}
        {settings.translator === 'deepl' && (
          <Field label="DeepL API key">
            <input type="password" value={secrets.deeplApiKey} onChange={(event) => saveSecret({ deeplApiKey: event.currentTarget.value.trim() })} />
          </Field>
        )}
        {settings.translator !== 'browser' && <TestButton label="Test translator" run={() => sendMessage('testTranslator', null)} />}
        <label class="switch">
          <input type="checkbox" checked={settings.wordMeaning} onChange={(event) => save({ wordMeaning: event.currentTarget.checked })} />
          Show the meaning under the word I pick
        </label>
      </Section>

      <Section title="AI model" intro="Optional. Explains words and lines in context, and can translate.">
        <Field label="Model">
          <select value={settings.ai.provider} onChange={(event) => saveAi({ provider: event.currentTarget.value as Settings['ai']['provider'] })}>
            <option value="none">None</option>
            <option value="openai-compatible">ChatGPT, Gemini, DeepSeek, Ollama or another service or server</option>
            <option value="anthropic">Claude (Anthropic API key)</option>
            {(settings.ai.provider === 'built-in' || settings.ai.provider === 'on-device') && (
              <option value={settings.ai.provider}>Browser model (not in the desktop app)</option>
            )}
          </select>
        </Field>
        {settings.ai.provider === 'openai-compatible' && (
          <>
            <Field label="Server">
              <select
                value={preset?.id ?? 'custom'}
                onChange={(event) => {
                  const next = OPENAI_PRESETS.find((p) => p.id === event.currentTarget.value);
                  if (!next) return;
                  // The key belongs to the server before.
                  saveSecret({ openaiCompatibleApiKey: '' });
                  saveAi({ baseUrl: next.baseUrl, model: next.model });
                }}
              >
                {OPENAI_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
                {!preset && <option value="custom">Other</option>}
              </select>
            </Field>
            <Field label="Server URL" hint={preset?.hint}>
              <input type="url" value={settings.ai.baseUrl} onChange={(event) => saveAi({ baseUrl: event.currentTarget.value.trim() })} />
            </Field>
            <Field label="Model name">
              <input type="text" value={settings.ai.model} placeholder={preset?.model} onChange={(event) => saveAi({ model: event.currentTarget.value.trim() })} />
            </Field>
            <Field label={preset?.needsKey ? 'API key' : 'API key (if the server needs one)'} hint={preset?.keyUrl && `Get a key from ${preset.keyUrl.replace('https://', '')}`}>
              <input type="password" value={secrets.openaiCompatibleApiKey} onChange={(event) => saveSecret({ openaiCompatibleApiKey: event.currentTarget.value.trim() })} />
            </Field>
          </>
        )}
        {settings.ai.provider === 'anthropic' && (
          <>
            <Field label="Anthropic API key">
              <input type="password" value={secrets.anthropicApiKey} onChange={(event) => saveSecret({ anthropicApiKey: event.currentTarget.value.trim() })} />
            </Field>
            <Field label="Model (empty for the default)">
              <input type="text" value={settings.ai.model} onChange={(event) => saveAi({ model: event.currentTarget.value.trim() })} />
            </Field>
          </>
        )}
        {settings.ai.provider !== 'none' && <TestButton label="Test AI model" run={() => sendMessage('testAi', null)} />}
      </Section>

      <Section title="Look">
        <StylePicker settings={settings} onChange={save} />
        <Field label={`Text size: ${Math.round(settings.fontScale * 100)}%`} hint="Above 100%, the word card and the toolbar grow too.">
          <input type="range" min="0.6" max="1.8" step="0.1" value={settings.fontScale} onInput={(event) => save({ fontScale: Number(event.currentTarget.value) })} />
        </Field>
        <Field label={`Background: ${Math.round(settings.panelOpacity * 100)}%`} hint="How solid the panel behind the subtitles is.">
          <input type="range" min="0" max="1" step="0.02" value={settings.panelOpacity} onInput={(event) => save({ panelOpacity: Number(event.currentTarget.value) })} />
        </Field>
        <label class="switch">
          <input type="checkbox" checked={settings.highContrast} onChange={(event) => save({ highContrast: event.currentTarget.checked })} />
          High contrast, instead of the style (also on when Windows asks for it)
        </label>
      </Section>

      <KeyboardLookup />

      <Words />

      <BrowserExtension />

      <Section title="Glossa">
        <div class="row">
          <button class="button danger" type="button" onClick={() => void invoke('quit')}>
            Quit Glossa
          </button>
        </div>
      </Section>
    </main>
  );
}

async function main(): Promise<void> {
  routeFetchThroughApp();
  provideTranslator();
  startBackground();
  const settings = await getSettings();
  // Without a credential store (no Secret Service on some Linux desktops), the rest still works.
  const secrets = await getSecrets().then(
    (value) => ({ value, error: undefined }),
    (error: unknown) => ({ value: { anthropicApiKey: '', openaiCompatibleApiKey: '', deeplApiKey: '', libreTranslateApiKey: '' }, error: String(error) }),
  );
  render(<App initial={settings} initialSecrets={secrets.value} secretsError={secrets.error} />, document.getElementById('root')!);
}

void main();
