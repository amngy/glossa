import { errorMessage, languageName } from '@glossa/core';
import '@/assets/page.css';
import './style.css';
import { browser } from '#imports';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ConsentStatus, useConsent } from '@/components/Consent';
import { PageHeader } from '@/components/Logo';
import { provideTranslator } from '@/lib/local-translator';
import { sendMessage } from '@/lib/messages';
import { EMPTY_SECRETS, getSettings, updateSettings, watchSettings, type Secrets, type Settings } from '@/lib/settings';
import { usesBuiltInTranslator } from '@/lib/setup';
import { setupPending } from '@/lib/setup-state';
import { watchTranscriptCount } from '@/lib/transcript-store';
import { getVideoSites } from '@/lib/site-list';
import { getKnown, getVocab } from '@/lib/vocab-store';
import { LanguageDownloads } from './bundle';
import { HomePage, type Target } from './home';
import { readAhead } from './kept';
import { readPacksAhead } from './packs';
import { PrivacyNotice } from './privacy-notice';
import { Setup } from './setup';
import { SubtitlesPage } from './subtitles';
import { readTranslatorAhead } from './translator';
import { SavedWords } from './words';

const PAGES = [
  { id: 'glossa', label: 'Glossa' },
  { id: 'subtitles', label: 'Subtitles' },
  { id: 'words', label: 'Saved words' },
] as const;
type PageId = (typeof PAGES)[number]['id'];

/** Where the hash leads: a page, a part of one, the setup, or one download: a language's (`#get?from=ja`) or the finder's. */
interface Route {
  page: PageId | 'setup' | 'get';
  target: Target;
  /** The language a link is about. */
  from: string;
  /** The link is about a missing translation only. */
  translation?: boolean;
}

/**
 * The popup, the overlay and messages link to these, and a video page left open may still use the names of the pages up
 * to 0.8: `#translation?from=de`, `#speech`.
 */
const LINKS: Record<string, [PageId, Target]> = {
  watching: ['subtitles', ''],
  look: ['subtitles', ''],
  translation: ['glossa', 'translator'],
  ai: ['glossa', 'translator'],
  speech: ['glossa', 'downloads'],
  packs: ['glossa', 'downloads'],
  sites: ['glossa', 'translator'],
};

function routeFromHash(): Route {
  const [name = '', query] = location.hash.slice(1).split('?');
  const from = new URLSearchParams(query).get('from') ?? '';
  if (name === 'setup' || name === 'get') return { page: name, target: '', from };
  // A link for a missing language leads to its download.
  if (from) return { page: 'glossa', target: 'downloads', from, translation: name === 'translation' };
  const [page, target] = LINKS[name] ?? [PAGES.find((one) => one.id === name)?.id ?? 'glossa', ''];
  return { page, target, from };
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
  const [route, setRoute] = useState<Route>(routeFromHash);
  const consent = useConsent();
  const [error, setError] = useState<string | null>(null);
  /** Changes are stored one after the other, so quick ones don't overwrite each other. */
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);
  const firstRun = useRef(false);

  useEffect(() => {
    // Without the keys, the rest still works. Changing one says what's wrong again, instead of storing over them.
    const readSecrets = sendMessage('getSecrets', null).catch((reason: unknown): Secrets => {
      setError(errorMessage(reason));
      return EMPTY_SECRETS;
    });
    void Promise.all([getSettings(), readSecrets, setupPending.getValue(), ...readPagesAhead()]).then(async ([loadedSettings, loadedSecrets, pending]) => {
      if (import.meta.env.FIREFOX) await readTranslatorAhead(routeFromHash().from || loadedSettings.spokenLanguage, loadedSettings.nativeLanguage);
      // Just added: the setup comes first.
      firstRun.current = pending;
      if (pending && !location.hash) setRoute({ page: 'setup', target: '', from: '' });
      setSettings(loadedSettings);
      setSecrets(loadedSecrets);
    });
    const onHashChange = () => setRoute(routeFromHash());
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

  if (!settings || !secrets || consent === null) return null;

  const store = (write: () => Promise<unknown>) => {
    waiting.current++;
    saving.current = saving.current
      .then(write)
      .then(
        () => setError(null),
        (reason: unknown) => setError(errorMessage(reason)),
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

  const notice = import.meta.env.FIREFOX ? <PrivacyNotice /> : <ConsentStatus />;
  const failed = error && (
    <p class="error" role="alert">
      Your last change wasn’t saved: {error} Reload this page and try again.
    </p>
  );
  const leaveSetup = () => {
    firstRun.current = false;
    void setupPending.setValue(false);
    location.hash = 'glossa';
  };

  // The setup and a single download have the page to themselves. Nothing is fetched before the viewer agrees.
  if (route.page === 'setup' || route.page === 'get') {
    return (
      <div class="options options-narrow">
        {consent !== 'agreed' ? (
          <ConsentStatus />
        ) : route.page === 'setup' ? (
          <Setup settings={settings} secrets={secrets} firstRun={firstRun.current} change={change} changeSecret={changeSecret} leave={leaveSetup} />
        ) : (
          <main class="setup">
            <h1>{route.from ? `${languageName(route.from)}, shown in ${languageName(settings.nativeLanguage)}` : 'Hear which language is spoken'}</h1>
            <LanguageDownloads
              language={route.from}
              native={settings.nativeLanguage}
              slow={settings.slowComputer}
              builtIn={usesBuiltInTranslator(settings)}
              onDone={() => (location.hash = 'speech')}
            />
            <p>
              <a href="#glossa">Not now</a>
            </p>
          </main>
        )}
        {failed}
      </div>
    );
  }

  return (
    <div class="options">
      <PageHeader />

      <div class="layout">
        <nav class="nav" aria-label="Settings">
          {PAGES.map((item) => (
            <a key={item.id} href={`#${item.id}`} aria-current={item.id === route.page ? 'page' : undefined}>
              {item.label}
            </a>
          ))}
        </nav>

        <main class="pages">
          {notice}
          {failed}
          {route.page === 'glossa' && (
            <HomePage settings={settings} secrets={secrets} change={change} changeSecret={changeSecret} saved={() => saving.current} target={route.target} from={route.from} translation={route.translation} />
          )}
          {route.page === 'subtitles' && <SubtitlesPage settings={settings} change={change} />}
          {route.page === 'words' && <SavedWords />}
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
