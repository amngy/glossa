import '@/assets/page.css';
import './style.css';
import { browser } from '#imports';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { LanguagePicker } from '@/components/LanguagePicker';
import { PageHeader } from '@/components/Logo';
import { OwnColors, StylePicker } from '@/components/StylePicker';
import { chooseStyle } from '@/components/overlay/subtitle-styles';
import { provideTranslator } from '@/lib/local-translator';
import { JAPANESE_READINGS, VOICE_PACK } from '@/lib/packs';
import { getSecrets, getSettings, MAX_SUBTITLE_POSITION, updateSecrets, updateSettings, watchSettings, type Secrets, type Settings } from '@/lib/settings';
import { watchTranscriptCount } from '@/lib/transcript-store';
import { getVideoSites } from '@/lib/video-sites';
import { getKnown, getVocab } from '@/lib/vocab-store';
import { Field, More, Section, Segments, Switch } from './field';
import { readAhead } from './kept';
import { PackRow, readPacksAhead } from './packs';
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

const SIZES = [
  [0.8, 'Small'],
  [1, 'Normal'],
  [1.3, 'Large'],
  [1.6, 'Very large'],
] as const;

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

function LookPage({ settings, change }: PageProps) {
  const style = chooseStyle(settings.subtitleStyle);
  const ownSize = !SIZES.some(([size]) => size === settings.fontScale);
  const used = !!settings.textColor || !!settings.panelColor || settings.panelOpacity !== style.panelOpacity || settings.subtitlePosition > 0 || ownSize;
  return (
    <>
      <Section title="Subtitles">
        <StylePicker settings={settings} onChange={change} colors={false} />
        <Segments label="Size" name="size" value={settings.fontScale} options={SIZES} onChange={(fontScale) => change({ fontScale })} />
        <More about="Your own colors, background, position, exact size" used={used}>
          <OwnColors settings={settings} onChange={change} />
          <Field label={`Background: ${Math.round(settings.panelOpacity * 100)}%`} hint="How solid the panel behind the subtitles is.">
            <input type="range" min="0" max="1" step="0.02" value={settings.panelOpacity} onInput={(event) => change({ panelOpacity: Number(event.currentTarget.value) })} />
          </Field>
          <Field
            label={`Position: ${settings.subtitlePosition > 0 ? `raised ${Math.round(settings.subtitlePosition)}%` : 'bottom'}`}
            hint="Move the subtitles up if the video has its own in the picture. You can also drag them by the Glossa label above the line."
          >
            <input
              type="range"
              min="0"
              max={MAX_SUBTITLE_POSITION}
              step="1"
              value={settings.subtitlePosition}
              onInput={(event) => change({ subtitlePosition: Number(event.currentTarget.value) })}
            />
          </Field>
          <Field label={`Exact size: ${Math.round(settings.fontScale * 100)}%`} hint="Above 100%, the word card and the toolbar grow too.">
            <input type="range" min="0.6" max="1.8" step="0.1" value={settings.fontScale} onInput={(event) => change({ fontScale: Number(event.currentTarget.value) })} />
          </Field>
        </More>
      </Section>

      <Section title="Accessibility">
        <Switch
          label="High contrast"
          hint="Black and white instead of the style. Also on when your system asks for more contrast."
          checked={settings.highContrast}
          onChange={(highContrast) => change({ highContrast })}
        />
        <Field label="Screen reader" hint="Reads each new line by itself. It talks over the video, so “Pause after every line” helps.">
          <select value={settings.announceLines} onChange={(event) => change({ announceLines: event.currentTarget.value as Settings['announceLines'] })}>
            <option value="off">Don’t read new lines</option>
            <option value="original">Read each new line</option>
            <option value="translation">Read each new line’s translation</option>
          </select>
        </Field>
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
    void Promise.all([getSettings(), getSecrets(), ...readPagesAhead()]).then(async ([loadedSettings, loadedSecrets]) => {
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
    store(() => updateSecrets(patch));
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
