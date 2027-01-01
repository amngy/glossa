import { invoke } from '@tauri-apps/api/core';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import '@/assets/page.css';
import '@/entrypoints/options/style.css';
import { apiLanguage, errorMessage, languageName } from '@glossa/core';
import { PageHeader } from '@/components/Logo';
import { Field, More, Section, Segments, Switch } from '@/entrypoints/options/field';
import { LookPage } from '@/entrypoints/options/look';
import { AiSection, TranslationSection } from '@/entrypoints/options/translation-ai';
import { LanguagePicker } from '@/components/LanguagePicker';
import { EMPTY_SECRETS, getSecrets, getSettings, hasStoredSettings, updateSecrets, updateSettings, type Secrets, type Settings } from '@/lib/settings';
import { startBackground } from './background';
import { BrowserExtension } from './browser-extension';
import { DownloadProgress, gigabytes, megabytes, type Progress } from './download';
import { gemmaStatus, type GemmaStatus } from './gemma';
import { GemmaSetup } from './gemma-setup';
import './settings.css';
import { secondPart } from './pc';
import { Downloading, Setup } from './setup';
import { download as downloadAll, finished, type Downloads, type Wanted } from './setup-downloads';
import { cancelTranslatorDownload, downloadTranslator, onTranslatorProgress, provideTranslator, translatorStatus, type TranslatorStatus } from './translator';
import { Words } from './words';
import {
  cancelSpeechDownload,
  deleteSpeech,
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
 * The desktop app's settings: the extension's settings page, with only what the app can use. Settings are shared with the overlay window; API keys go to the system's credential store.
 */

/** What speech recognition will run on. */
function willUse({ graphics }: SpeechStatus): string {
  if (graphics.kind === 'nvidia') return 'It will use your NVIDIA graphics card.';
  if (graphics.kind === 'none') return 'It will run on your processor.';
  return `It will try your graphics (${graphics.name}) and use them if they’re faster than your processor.`;
}

/** Where speech is really being recognised, which isn't always what was chosen. */
function RunningOn({ running: { graphics, secondGraphics, problem } }: { running: NonNullable<SpeechStatus['running']> }) {
  if (graphics) {
    return <p class="ok">Running on your graphics card now.{secondGraphics === false && ' The second model runs on the processor.'}</p>;
  }
  if (!problem) return <p class="muted">Running on the processor now.</p>;
  return (
    <p class="error">
      Running on the processor now, because the graphics card didn’t work: {problem}. To try again, close other programs that use the card, then quit
      Glossa and open it again.
    </p>
  );
}

const speakersHint = 'Best with clear turns, as in interviews and shows. Needs about 1 GB more graphics memory.';

/** Removes what speech recognition downloaded, after asking once more. */
function Downloads({ bytes, remove }: { bytes: number; remove: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <div class="row">
      <span class="muted small">Speech recognition: {gigabytes(bytes)} on this PC.</span>
      {sure ? (
        <>
          <button
            class="button small-button danger"
            type="button"
            onClick={() => {
              setSure(false);
              remove();
            }}
          >
            Yes, delete
          </button>
          <button class="button small-button" type="button" onClick={() => setSure(false)}>
            Keep them
          </button>
        </>
      ) : (
        <button class="button small-button" type="button" onClick={() => setSure(true)}>
          Delete downloads
        </button>
      )}
    </div>
  );
}

interface ListeningProps {
  settings: Settings;
  save: (patch: Partial<Settings>) => Promise<unknown>;
  runSetup: () => void;
  /** The setup's downloads are still running. */
  busy: boolean;
  /** Changes when one of them starts or ends. */
  changed: string;
}

/** The first page: the languages, starting and stopping, and behind “More options” how speech is recognised. */
function Listening({ settings, save, runSetup, busy, changed: downloaded }: ListeningProps) {
  const language = settings.spokenLanguage;
  const [status, setStatus] = useState<SpeechStatus | null>(null);
  const [prefs, setPrefs] = useState(getPrefs());
  const [progress, setProgress] = useState<Progress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => speechStatus().then(setStatus, (e: unknown) => setError(String(e)));
  const run = (action: Promise<unknown>) => {
    setError(null);
    action.catch((e: unknown) => setError(errorMessage(e))).finally(() => void refresh());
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
  useEffect(() => {
    setPrefs(getPrefs());
    void refresh();
  }, [downloaded]);
  /** A choice changed: listening goes on with it. */
  const restart = () => (status?.listening ? startListening() : Promise.resolve());
  const savePrefs = (patch: Partial<DesktopPrefs>, restarts = true) => {
    setPrefs(updatePrefs(patch));
    if (restarts) run(restart());
  };
  if (!status) return error ? <p class="error">{error}</p> : null;
  const missing = { speech: status.missingBytes, second: status.secondMissingBytes, japanese: status.japaneseMissingBytes, cleaner: status.cleanerMissingBytes, speakers: status.speakersMissingBytes };
  const download = (part: SpeechPart) => {
    setProgress({ done: 0, total: missing[part] });
    setStatus({ ...status, downloading: part });
    run(downloadSpeech(part).then(async () => {
      // It's off until it's asked for, and this asks for it.
      if (part === 'cleaner' || part === 'speakers') setPrefs(updatePrefs({ [part]: true }));
      if (part !== 'speech') await restart();
      // The viewer asked for subtitles: start as soon as they're there.
      else if (language) await startListening();
    }));
  };
  const downloading = <DownloadProgress progress={progress} stop={cancelSpeechDownload} />;
  const complete = status.ready && status.missingBytes === 0;
  /** The model that checks each sentence again, for this language. */
  const second = secondPart(language);
  const secondHint = `Fewer mistakes. Needs about ${second === 'japanese' ? '2 GB' : '1 GB'} more memory.`;
  const card = status.graphics.kind !== 'none';
  const running = status.listening ? status.running : null;
  const changed = prefs.processor || prefs.cleaner || prefs.speakers || !prefs.second || prefs.source !== 'apps' || !!status.graphicsProblem;
  /** A part that isn't downloaded yet: its button, or its progress while it downloads. */
  const get = (part: SpeechPart, label: string, hint: string) =>
    status.downloading === part ? (
      downloading
    ) : (
      <div class="row">
        <button class="button" type="button" disabled={!!status.downloading} onClick={() => download(part)}>
          {label} ({megabytes(missing[part])} download)
        </button>
        <span class="muted small">{status.downloading ? 'One download at a time.' : hint}</span>
      </div>
    );

  return (
    <>
      <Section title="Languages">
        <Field label="Language you listen to">
          <LanguagePicker label="Language you listen to" value={language} onPick={(spokenLanguage) => run(save({ spokenLanguage }).then(restart))} />
        </Field>
        <Field label="Translate into">
          <LanguagePicker label="Translate into" value={settings.nativeLanguage} onPick={(nativeLanguage) => void save({ nativeLanguage })} />
        </Field>
        <button class="link" type="button" onClick={runSetup}>
          {busy ? 'Show the setup’s downloads' : 'Run setup again'}
        </button>
      </Section>

      <Section title="Subtitles" intro="Glossa writes down what plays on this PC. The sound is never saved or sent anywhere.">
        {!status.supported && <p class="error">Listening to the PC’s sound only works on Windows so far.</p>}
        {status.supported && status.missingBytes > 0 && (
          <>
            <p class="muted">
              {status.ready
                ? `To use your graphics card, Glossa needs one more download of ${megabytes(status.missingBytes)} (GitHub).`
                : `Speech recognition is a one-time download of ${megabytes(status.missingBytes)} (Hugging Face and GitHub).`}{' '}
              {willUse(status)}
            </p>
            {status.downloading === 'speech' ? (
              downloading
            ) : (
              <div class="row">
                <button class={status.ready ? 'button' : 'button primary'} type="button" disabled={!!status.downloading} onClick={() => download('speech')}>
                  Download
                </button>
                {status.downloading && <span class="muted small">One download at a time.</span>}
              </div>
            )}
          </>
        )}
        {status.ready && (
          <div class="row">
            <button class="button primary" type="button" disabled={!language} onClick={() => run(status.listening ? stopListening() : startListening())}>
              {status.listening ? 'Stop listening' : 'Start listening'}
            </button>
            <span class={status.listening ? 'ok' : 'muted'}>{status.listening ? 'Listening. Play something.' : 'Also in the menu of Glossa’s icon by the clock.'}</span>
          </div>
        )}
        {error && <p class="error">{error}</p>}
        {card && running?.problem && <RunningOn running={running} />}
        <Switch label="Start listening when Glossa opens" checked={prefs.autoStart} onChange={(autoStart) => savePrefs({ autoStart }, false)} />
        <Switch label="Show the meaning under the word I pick" checked={settings.wordMeaning} onChange={(wordMeaning) => void save({ wordMeaning })} />
      </Section>

      <More about="Accuracy, music, graphics card, sound" used={changed}>
        {complete && (
          <>
            <h3>Better lines</h3>
            {second &&
              (missing[second] > 0 ? (
                get(second, 'Check each sentence a second time', secondHint)
              ) : (
                <Switch label="Check each sentence a second time" hint={secondHint} checked={prefs.second} onChange={(on) => savePrefs({ second: on })} />
              ))}
            {status.cleanerMissingBytes > 0 ? (
              get('cleaner', 'Turn down music', 'Helps when music plays under speech.')
            ) : (
              <Switch label="Turn down music" hint="Helps when music plays under speech." checked={prefs.cleaner} onChange={(cleaner) => savePrefs({ cleaner })} />
            )}
            {status.graphics.kind === 'nvidia' &&
              !prefs.processor &&
              (status.speakersMissingBytes > 0 ? (
                get('speakers', 'New line for each speaker', speakersHint)
              ) : (
                <Switch label="New line for each speaker" hint={speakersHint} checked={prefs.speakers} onChange={(speakers) => savePrefs({ speakers })} />
              ))}
          </>
        )}

        {card && (
          <>
            <h3>Speed</h3>
            <Segments
              label="Recognise speech on"
              name="speech-device"
              value={prefs.processor ? 'processor' : 'gpu'}
              options={[
                ['gpu', 'Graphics card'],
                ['processor', 'Processor'],
              ]}
              onChange={(device) => savePrefs({ processor: device === 'processor' })}
            />
            <span class="muted small">
              {status.graphics.kind === 'nvidia'
                ? 'Keep the graphics card: on the processor, lines come late.'
                : 'Glossa tries the graphics card once, and only uses it if it’s right and faster than the processor.'}
            </span>
            {running && !running.problem && <RunningOn running={running} />}
            {status.graphicsProblem && !prefs.processor && (
              <div class="row">
                <span class="muted">Glossa uses the processor, because the graphics card didn’t do well: {status.graphicsProblem}.</span>
                <button class="button" type="button" onClick={() => run(retryGraphics().then(restart))}>
                  Try it again
                </button>
              </div>
            )}
          </>
        )}

        <h3>Sound</h3>
        <Field label="Listen to" hint="If an app stays silent for Glossa, choose the output device.">
          <select value={prefs.source} onChange={(event) => savePrefs({ source: event.currentTarget.value as DesktopPrefs['source'] })}>
            <option value="apps">Every app except Glossa</option>
            <option value="device">Everything on the output device</option>
          </select>
        </Field>

        {status.usedBytes > 0 && !status.downloading && (
          <>
            <h3>Downloads</h3>
            <Downloads bytes={status.usedBytes} remove={() => run(deleteSpeech())} />
          </>
        )}
      </More>
    </>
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
function BuiltInTranslator({ from, to, changed }: { from: string; to: string; changed: string }) {
  const [status, setStatus] = useState<TranslatorStatus | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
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
  useEffect(() => void refresh(), [changed]);

  if (!from) return <p class="muted">Choose the language you listen to under Watching, and Glossa shows what to download for it.</p>;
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
      .catch((e: unknown) => setError(errorMessage(e)))
      .finally(() => void refresh());
  };
  return (
    <>
      <p class="muted">{languages} is a one-time download. Mozilla makes this translator for Firefox.</p>
      {status.availability === 'downloading' ? (
        <DownloadProgress progress={progress} stop={cancelTranslatorDownload} />
      ) : (
        <div class="row">
          <button class="button primary" type="button" onClick={download}>
            Download ({megabytes(status.missingBytes)})
          </button>
        </div>
      )}
      {error && <p class="error">{error}</p>}
    </>
  );
}

const PAGES = [
  { id: 'watching', label: 'Watching' },
  { id: 'look', label: 'Look' },
  { id: 'translation', label: 'Translation and AI' },
  { id: 'words', label: 'Saved words' },
  { id: 'browser', label: 'Browser and keyboard' },
] as const;
type PageId = (typeof PAGES)[number]['id'];

const pageFromHash = (): PageId => PAGES.find((page) => page.id === location.hash.slice(1))?.id ?? 'watching';

/** Set once the setup has been finished or closed, so that it opens by itself only on a new install. */
const SETUP_DONE_KEY = 'glossa-desktop:setup-done';

/** Whether this is a new install: nothing was ever set or downloaded. */
async function isNew(): Promise<boolean> {
  if (localStorage.getItem(SETUP_DONE_KEY) || (await hasStoredSettings())) return false;
  const speech = await speechStatus().catch(() => null);
  return !!speech && !speech.ready;
}

interface AppProps {
  initial: Settings;
  initialSecrets: Secrets;
  secretsError?: string;
  gemma: GemmaStatus | null;
  firstRun: boolean;
}

function App({ initial, initialSecrets, secretsError, gemma, firstRun }: AppProps) {
  const [settings, setSettings] = useState(initial);
  const [secrets, setSecrets] = useState(initialSecrets);
  const [keyError, setKeyError] = useState(secretsError);
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [setupShown, setSetupShown] = useState<'questions' | 'downloads' | null>(firstRun ? 'questions' : null);
  const [downloads, setDownloads] = useState<Downloads>({});
  useEffect(() => {
    const onHashChange = () => setPage(pageFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  /** The last change being stored, for requests that read the settings. */
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const save = (patch: Partial<Settings>) => {
    setSettings((current) => ({ ...current, ...patch }));
    return (saving.current = updateSettings(patch));
  };
  const change = (patch: Partial<Settings>) => void save(patch);
  const changeSecret = (patch: Partial<Secrets>) => {
    setSecrets((current) => ({ ...current, ...patch }));
    updateSecrets(patch).then(
      () => setKeyError(undefined),
      (error: unknown) => setKeyError(String(error)),
    );
  };
  const leaveSetup = () => {
    localStorage.setItem(SETUP_DONE_KEY, '1');
    setSetupShown(null);
    // Once they've ended and been seen, their report goes.
    if (finished(downloads)) setDownloads({});
  };
  const finishSetup = (patch: Partial<Settings>, keys: Partial<Secrets>, wanted: Wanted) => {
    if (Object.keys(keys).length > 0) changeSecret(keys);
    const anything = wanted.speech || wanted.second || wanted.translator || wanted.gemma;
    downloadAll(wanted, save(patch), setDownloads);
    if (!anything) return leaveSetup();
    localStorage.setItem(SETUP_DONE_KEY, '1');
    setSetupShown('downloads');
  };
  if (setupShown) {
    return (
      <div class="options options-narrow">
        {keyError && <p class="error">{keyError}</p>}
        {setupShown === 'questions' ? (
          <Setup settings={settings} secrets={secrets} finish={finishSetup} leave={leaveSetup} />
        ) : (
          <Downloading downloads={downloads} language={settings.spokenLanguage} leave={leaveSetup} />
        )}
      </div>
    );
  }

  const setup = { settings, secrets, change, changeSecret, saved: () => saving.current };
  const states = Object.values(downloads);
  const busy = !finished(downloads);
  /** What the pages look at again when it changes. */
  const changed = states.map((state) => state.step).join();
  const builtIn = <BuiltInTranslator from={settings.spokenLanguage} to={settings.nativeLanguage} changed={changed} />;
  const japanese = settings.spokenLanguage.split('-')[0] === 'ja';

  return (
    <div class="options">
      <PageHeader />
      <div class="layout">
        <nav class="nav" aria-label="Settings">
          {PAGES.map((item) => (
            <a key={item.id} href={`#${item.id}`} aria-current={item.id === page ? 'page' : undefined}>
              {item.label}
            </a>
          ))}
        </nav>

        {/* Every page stays, hidden, so that a download's progress is still there on coming back. */}
        <main>
          {keyError && <p class="error">{keyError}</p>}
          {states.some((state) => state.step === 'failed') && (
            <p class="error">
              A download from the setup didn’t finish.{' '}
              <button class="link" type="button" onClick={() => setSetupShown('downloads')}>
                See which
              </button>
            </p>
          )}
          <div hidden={page !== 'watching'}>
            <div class="pages">
              <Listening
                settings={settings}
                save={save}
                busy={busy}
                changed={changed}
                runSetup={() => {
                  // A second round beside the first would only fail: the app downloads one of each at a time.
                  if (busy) return setSetupShown('downloads');
                  setDownloads({});
                  setSetupShown('questions');
                }}
              />
            </div>
          </div>
          <div hidden={page !== 'look'}>
            <div class="pages">
              <LookPage settings={settings} change={change} />
            </div>
          </div>
          <div hidden={page !== 'translation'}>
            <div class="pages">
              <TranslationSection
                {...setup}
                from={settings.spokenLanguage}
                builtIn={
                  <>
                    {builtIn}
                    {japanese && (
                      <p class="muted small">
                        Rough for Japanese. Gemma{gemma?.supported ? '' : ', from Ollama'}, under “On this computer” below, is much better.
                      </p>
                    )}
                  </>
                }
              />
              <AiSection
                {...setup}
                gemma={
                  gemma?.supported && (
                    <GemmaSetup status={gemma} changed={changed} translates={settings.translator === 'ai'} translate={() => change({ translator: 'ai' })}>
                      {builtIn}
                    </GemmaSetup>
                  )
                }
              />
            </div>
          </div>
          <div hidden={page !== 'words'}>
            <div class="pages">
              <Words />
            </div>
          </div>
          <div hidden={page !== 'browser'}>
            <div class="pages">
              <BrowserExtension />
              <KeyboardLookup />
            </div>
          </div>
        </main>
      </div>

      <footer class="page-footer muted small">
        <p>Changes are saved as you make them.</p>
        <button class="button danger" type="button" onClick={() => void invoke('quit')}>
          Quit Glossa
        </button>
      </footer>
    </div>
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
    (error: unknown) => ({ value: EMPTY_SECRETS, error: String(error) }),
  );
  const gemma = await gemmaStatus().catch(() => null);
  const firstRun = await isNew();
  render(<App initial={settings} initialSecrets={secrets.value} secretsError={secrets.error} gemma={gemma} firstRun={firstRun} />, document.getElementById('root')!);
}

void main();
