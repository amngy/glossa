import '@/assets/page.css';
import './style.css';
import { browser } from '#imports';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ConsentStatus } from '@/components/Consent';
import { LanguagePicker } from '@/components/LanguagePicker';
import { PageHeader } from '@/components/Logo';
import { provideTranslator } from '@/lib/local-translator';
import { sendMessage } from '@/lib/messages';
import { JAPANESE_READINGS, VOICE_PACK } from '@/lib/packs';
import { getSettings, updateSettings, watchSettings, type Secrets, type Settings } from '@/lib/settings';
import { watchTranscriptCount } from '@/lib/transcript-store';
import { getVideoSites } from '@/lib/site-list';
import { getKnown, getVocab } from '@/lib/vocab-store';
import { Field, More, Section, Segments, Switch } from './field';
import { readAhead } from './kept';
import { LookPage } from './look';
import { PackRow, readPacksAhead } from './packs';
import { PrivacyNotice } from './privacy-notice';
import { VideoSites } from './sites';
import { SpeechPage } from './speech';
import { TranslationAiPage } from './translation-ai';
import { readTranslatorAhead } from './translator';
import { SavedWords } from './words';

// The ids double as URL hashes: the popup and the overlay link to #watching, #speech, #translation and #words.
const PAGES = [
  { id: 'watching', label: 'Watching' },
  { id: 'look', label: 'Look' },
  { id: 'translation', label: 'Translation and AI' },
  { id: 'speech', label: 'Videos without subtitles' },
  { id: 'words', label: 'Saved words' },
  { id: 'sites', label: 'Sites and shortcuts' },
] as const;
type PageId = (typeof PAGES)[number]['id'];

/** The pages' names up to 0.6, which an open video page may still link to. */
const OLD_PAGES: Record<string, PageId> = { ai: 'translation', packs: 'speech' };

/** The hash is a page, maybe with details: `#translation?from=de`. */
const pageFromHash = (): PageId => {
  const name = location.hash.slice(1).split('?')[0]!;
  return PAGES.find((page) => page.id === name)?.id ?? OLD_PAGES[name] ?? 'watching';
};
const languageFromHash = (): string => new URLSearchParams(location.hash.split('?')[1]).get('from') ?? '';

const SHORTCUTS = [
  ['A', 'Previous line'],
  ['S', 'Replay line'],
  ['D', 'Next line'],
  ['Q', 'Show / blur / hide translation'],
  ['E', 'Pick a word: arrow keys to move, Enter to look it up'],
  ['Esc', 'Close the word card, or stop picking words'],
];

interface PageProps {
  settings: Settings;
  change: (patch: Partial<Settings>) => void;
}

function WatchingPage({ settings, change }: PageProps) {
  return (
    <>
      <Section title="Your language">
        <Field label="Translate into">
          <LanguagePicker label="Translate into" value={settings.nativeLanguage} onPick={(nativeLanguage) => change({ nativeLanguage })} />
        </Field>
      </Section>

      <Section title="While you watch">
        <Segments
          label="Translation under each line"
          name="translation-display"
          value={settings.translationDisplay}
          options={[
            ['show', 'Show'],
            ['blur', 'Blur until I point at it'],
            ['hide', 'Hide'],
          ]}
          onChange={(translationDisplay) => change({ translationDisplay })}
        />
        <Switch label="Pause while the mouse is over the subtitles" checked={settings.pauseOnHover} onChange={(pauseOnHover) => change({ pauseOnHover })} />
        <Switch label="Pause after every line" checked={settings.autoPause} onChange={(autoPause) => change({ autoPause })} />
        <Switch label="Show the meaning under the word I pick" checked={settings.wordMeaning} onChange={(wordMeaning) => change({ wordMeaning })} />
        <Switch label="Underline words I haven’t saved or marked as known" checked={settings.markNewWords} onChange={(markNewWords) => change({ markNewWords })} />
      </Section>

      <Section title="Reading and listening">
        <Switch
          label="Show how Chinese and Japanese words are read"
          hint="Pinyin over Chinese, furigana or romaji over Japanese."
          checked={settings.showReadings}
          onChange={(showReadings) => change({ showReadings })}
        />
        {settings.showReadings && (
          <div class="nested">
            <Segments
              label="For Japanese"
              name="japanese-readings"
              value={settings.japaneseReadings}
              options={[
                ['kana', 'Furigana'],
                ['romaji', 'Romaji'],
              ]}
              onChange={(japaneseReadings) => change({ japaneseReadings })}
            />
            <PackRow pack={JAPANESE_READINGS} title="Japanese dictionary" description="Needed for Japanese, not for Chinese." />
          </div>
        )}
        <PackRow
          pack={VOICE_PACK}
          title="Extra voice"
          description="Glossa reads words aloud with your computer’s voices. Install this if a language has none: it knows 31, including Japanese, but not Chinese."
        />
      </Section>
    </>
  );
}

/** What the pages show as soon as they open: only quick reads on this computer, since the first page waits for them. */
const readPagesAhead = () => [
  readPacksAhead(),
  readAhead('words', getVocab()),
  readAhead('known', getKnown()),
  readAhead('sites', getVideoSites()),
  readAhead('transcripts', new Promise<number>((resolve) => watchTranscriptCount(resolve))),
];

function Options() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [secrets, setSecrets] = useState<Secrets | null>(null);
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [translateFrom, setTranslateFrom] = useState(languageFromHash);
  const [error, setError] = useState<string | null>(null);
  /** Changes are stored one after the other, so quick ones don't overwrite each other. */
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);

  useEffect(() => {
    // Without the keys, the rest still works. Changing one says what's wrong again, instead of storing over them.
    const readSecrets = sendMessage('getSecrets', null).catch((reason: unknown): Secrets => {
      setError(reason instanceof Error ? reason.message : String(reason));
      return { anthropicApiKey: '', openaiCompatibleApiKey: '', deeplApiKey: '', libreTranslateApiKey: '' };
    });
    void Promise.all([getSettings(), readSecrets, ...readPagesAhead()]).then(async ([loadedSettings, loadedSecrets]) => {
      if (import.meta.env.FIREFOX) await readTranslatorAhead(languageFromHash() || loadedSettings.spokenLanguage, loadedSettings.nativeLanguage);
      setSettings(loadedSettings);
      setSecrets(loadedSecrets);
    });
    const onHashChange = () => {
      setPage(pageFromHash());
      setTranslateFrom(languageFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    // Also changed from the overlay and the popup. While changes made here are being stored, what's stored is behind.
    const unwatch = watchSettings(() => {
      if (waiting.current === 0) void getSettings().then((stored) => waiting.current === 0 && setSettings(stored));
    });
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      unwatch();
    };
  }, []);

  if (!settings || !secrets) return null;

  const store = (write: () => Promise<unknown>) => {
    waiting.current++;
    saving.current = saving.current
      .then(write)
      .then(
        () => setError(null),
        (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)),
      )
      .finally(() => waiting.current--);
  };
  const change = (patch: Partial<Settings>) => {
    setSettings((current) => current && { ...current, ...patch });
    store(() => updateSettings(patch));
  };
  const changeSecret = (patch: Partial<Secrets>) => {
    setSecrets((current) => current && { ...current, ...patch });
    store(() => sendMessage('updateSecrets', patch));
  };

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

        <main class="pages">
          {import.meta.env.FIREFOX ? <PrivacyNotice /> : <ConsentStatus />}
          {error && (
            <p class="error" role="alert">
              Your last change wasn’t saved: {error} Reload this page and try again.
            </p>
          )}
          {page === 'watching' && <WatchingPage settings={settings} change={change} />}
          {page === 'look' && <LookPage settings={settings} change={change} />}
          {page === 'translation' && (
            <TranslationAiPage settings={settings} secrets={secrets} change={change} changeSecret={changeSecret} saved={() => saving.current} from={translateFrom} />
          )}
          {page === 'speech' && <SpeechPage settings={settings} change={change} />}
          {page === 'words' && <SavedWords />}
          {page === 'sites' && (
            <>
              <VideoSites />
              <Section title="Keyboard shortcuts" intro="While watching a video.">
                <dl class="shortcuts">
                  {SHORTCUTS.map(([key, action]) => (
                    <div key={key}>
                      <dt>
                        <kbd>{key}</kbd>
                      </dt>
                      <dd>{action}</dd>
                    </div>
                  ))}
                </dl>
              </Section>
            </>
          )}
        </main>
      </div>

      <footer class="page-footer muted small">
        Changes are saved as you make them.
        <br />
        Glossa {browser.runtime.getManifest().version} · Licensed under the GNU AGPL v3 or later · Dictionary data from Wiktionary (CC BY-SA)
      </footer>
    </div>
  );
}

provideTranslator();
render(<Options />, document.getElementById('app')!);
