import '@/assets/page.css';
import './style.css';
import { browser, type Browser } from '#imports';
import { render } from 'preact';
import { errorMessage, languageName } from '@glossa/core';
import { useEffect, useState } from 'preact/hooks';
import { OPENAI_PRESETS } from '@/lib/ai-presets';
import { applyUpdate, updateWaiting } from '@/lib/app-update';
import { Logo } from '@/components/Logo';
import { ConsentQuestion, useConsent } from '@/components/Consent';
import { LanguagePicker } from '@/components/LanguagePicker';
import { sendMessage } from '@/lib/messages';
import { installedSpeechPack, LANGUAGE_FINDER, type Pack } from '@/lib/packs';
import { getSettings, updateSettings, watchSettings, type Settings } from '@/lib/settings';
import { originPattern } from '@/lib/permissions';
import { needsSpokenLanguage, rememberSpokenLanguage, spokenLanguageFor } from '@/lib/spoken-language';
import { captionLanguage, findDirectVideo, findsLanguage, isYouTube, REOPEN_TAB, startTranscribing, TAB_CAPTURE, usesLookAhead } from '@/lib/transcribe';
import {
  addVideoSite,
  grantedVideoSites,
  removeVideoSite,
  startOnTab,
  videoSitePattern,
  watchVideoSites,
} from '@/lib/video-sites';
import { getVocab, watchVocab } from '@/lib/vocab-store';

const TRANSLATOR_NAMES: Record<Settings['translator'], string> = {
  browser: 'Built-in translator',
  ai: 'AI model',
  libretranslate: 'LibreTranslate',
  deepl: 'DeepL',
};

const AI_NAMES: Record<Settings['ai']['provider'], string> = {
  none: 'Off',
  'built-in': 'Built into the browser',
  'on-device': 'On this device',
  anthropic: 'Claude',
  'openai-compatible': 'Your own server',
};

const aiName = ({ provider, baseUrl }: Settings['ai']): string =>
  (provider === 'openai-compatible' && OPENAI_PRESETS.find((preset) => preset.baseUrl === baseUrl)?.label) || AI_NAMES[provider];

interface SpokenLanguage {
  language: string;
  onPick: (language: string) => void;
}

function SpokenLanguageField({ language, onPick }: SpokenLanguage) {
  return (
    <label class="popup-field">
      <span>Spoken language</span>
      <LanguagePicker label="Spoken language" value={language} onPick={onPick} detect />
    </label>
  );
}

/** Starts subtitles for the video on the current page, and turns them on for the whole site. */
function PageVideo({ tab, spoken }: { tab: Browser.tabs.Tab; spoken: SpokenLanguage }) {
  const pattern = videoSitePattern(tab.url);
  const [always, setAlways] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!pattern) return;
    const update = () => void grantedVideoSites().then((sites) => setAlways(sites.includes(pattern)));
    update();
    return watchVideoSites(update);
  }, [pattern]);

  if (!pattern || tab.id === undefined) return null;
  const tabId = tab.id;
  const host = pattern.replace(/^https?:\/\//, '').replace(/\/\*$/, '');

  const start = () => {
    setMessage('Looking for a video…');
    startOnTab(tabId).then(
      (videos) => {
        if (videos > 0) window.close();
        else setMessage('No video here yet. Glossa will show its subtitles when one starts playing.');
      },
      () => setMessage('Glossa can’t run on this page.'),
    );
  };

  const toggleAlways = (on: boolean) => {
    if (!on) {
      void removeVideoSite(pattern);
      return;
    }
    // Called straight from the click: the browser asks for access to this site.
    addVideoSite(pattern).then(
      (granted) => {
        if (granted) start();
      },
      () => setMessage('Glossa can’t run on this site.'),
    );
  };

  return (
    <section class="popup-page">
      <button class="button primary popup-wide" onClick={start}>
        Subtitles for the video on this page
      </button>
      {needsSpokenLanguage(tab.url) && <SpokenLanguageField {...spoken} />}
      <label class="switch popup-always">
        <input type="checkbox" checked={always} onChange={(event) => toggleAlways(event.currentTarget.checked)} />
        Always on {host}
      </label>
      {message && <p class="popup-hint muted">{message}</p>}
    </section>
  );
}

/**
 * Recognises the speech in this tab's audio on this device, for videos without subtitles. It needs a
 * speech pack from Settings, and the tab's audio permission, which the browser asks for on first use.
 */
function Transcribe({ tab, settings, spoken }: { tab: Browser.tabs.Tab; settings: Settings; spoken: SpokenLanguage }) {
  const [pack, setPack] = useState<Pack | null | undefined>(undefined);
  /** With "Detect automatically": Glossa can find the language here, by listening or from YouTube's captions. */
  const [finds, setFinds] = useState(false);
  const [active, setActive] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const { language } = spoken;
  /** The video file the page plays, if it's a plain `<video src>` that look-ahead can read. */
  const [directSrc, setDirectSrc] = useState<string | null | undefined>(undefined);
  const tabId = tab.id;
  // Look-ahead needs a speech pack, not Chrome speech.
  const ahead = usesLookAhead(tab, settings, directSrc);
  const fileServer = directSrc ? originPattern(directSrc) : null;

  useEffect(() => {
    if (settings.lookAhead) void findDirectVideo(tab).then(setDirectSrc);
    else setDirectSrc(null);
    void sendMessage('asrStatus', null).then(({ tabId: current }) => setActive(current === tabId), () => {});
  }, [tabId]);

  // Some packs only know some languages.
  useEffect(() => {
    let current = true;
    void (async () => {
      const installed = language ? await installedSpeechPack(language) : undefined;
      const found = !language && ((await findsLanguage(settings)) || !!(await captionLanguage(tab)));
      if (!current) return;
      setFinds(found);
      setPack(installed ?? null);
    })();
    return () => void (current = false);
  }, [language, settings.chromeSpeech]);

  if (tabId === undefined || pack === undefined || directSrc === undefined) return null;

  const ready = language ? settings.chromeSpeech || !!pack : finds;
  const aheadReady = ahead && (!!pack || (finds && !settings.chromeSpeech));

  if (!ready && !language) {
    return (
      <section class="popup-page">
        {!needsSpokenLanguage(tab.url) && <SpokenLanguageField {...spoken} />}
        <p class="popup-hint muted">
          {settings.chromeSpeech
            ? 'No subtitles? Glossa can write them from the video’s sound. Chrome’s own speech recognition has to be told the language first.'
            : `No subtitles? Glossa can write them from the video’s sound, on this device. Hearing which language is spoken takes a small download (${Math.round(LANGUAGE_FINDER.sizeMB)} MB), or pick the language here.`}
        </p>
        {!settings.chromeSpeech && (
          <button class="button popup-wide" onClick={() => void browser.tabs.create({ url: `${browser.runtime.getURL('/options.html')}#get` })}>
            Get it in Settings
          </button>
        )}
      </section>
    );
  }

  if (!ready) {
    return (
      <section class="popup-page">
        {!needsSpokenLanguage(tab.url) && <SpokenLanguageField {...spoken} />}
        <p class="popup-hint muted">
          No subtitles? Glossa can write them from the video’s sound, on this device, once a speech pack for {languageName(language)} is installed.
        </p>
        <button class="button popup-wide" onClick={() => void browser.tabs.create({ url: `${browser.runtime.getURL('/options.html')}#get?from=${language}` })}>
          Add speech recognition in Settings
        </button>
      </section>
    );
  }

  const start = async () => {
    // Asked before any await: the browser asks for a permission only right after a click.
    const fileAccess = aheadReady && fileServer ? browser.permissions.request({ origins: [fileServer] }) : null;
    setMessage('Starting…');
    try {
      if (fileAccess && !(await fileAccess)) {
        setMessage(`Glossa needs access to ${new URL(directSrc!).hostname} to read the video file ahead.`);
        return;
      }
      // YouTube's page can be heard without it.
      if (!import.meta.env.FIREFOX && !aheadReady && !isYouTube(tab.url) && !(await browser.permissions.contains(TAB_CAPTURE)) && !(await browser.permissions.request(TAB_CAPTURE))) {
        setMessage('Glossa needs permission to listen to this tab’s audio.');
        return;
      }
      await startTranscribing(tab, settings, language, undefined, aheadReady ? directSrc : null);
      window.close();
    } catch (error) {
      setMessage(errorMessage(error));
    }
  };

  const stop = () => {
    void sendMessage('asrStop', null).then(() => window.close());
  };

  return (
    <section class="popup-page">
      {active ? (
        <button class="button popup-wide" onClick={stop}>
          Stop transcribing
        </button>
      ) : (
        <>
          {!needsSpokenLanguage(tab.url) && <SpokenLanguageField {...spoken} />}
          <button class="button primary popup-wide" onClick={() => void start()}>
            Transcribe this video’s audio
          </button>
          <p class="popup-hint muted">
            {ahead && directSrc
              ? `On this device, from the video file, read ahead of playback so lines can be ready before they’re spoken. Glossa downloads the file’s audio from ${new URL(directSrc).hostname} a second time.`
              : ahead
                ? 'On this device, from the audio YouTube has already loaded, so lines can be ready before they’re spoken.'
                : 'On this device. Starts Glossa on the page too.'}
            {!import.meta.env.FIREFOX && (
              <>
                {' '}
                Shortcut: <kbd>Alt</kbd> <kbd>T</kbd>.
              </>
            )}
          </p>
        </>
      )}
      {isYouTube(tab.url) && (
        <>
          <label class="switch popup-always">
            <input
              type="checkbox"
              checked={settings.autoTranscribe}
              onChange={(event) => void updateSettings({ autoTranscribe: event.currentTarget.checked })}
            />
            Always on YouTube
          </label>
          <p class="popup-hint muted">
            Starts by itself on every video, except those in {languageName(settings.nativeLanguage)} or with written subtitles in the spoken
            language. Uses more battery.
          </p>
        </>
      )}
      {message && <p class="popup-hint muted">{message}</p>}
      {message === REOPEN_TAB && (
        // Done by the background worker: the popup closes as soon as another tab comes to the front.
        <button class="button popup-wide" onClick={() => void sendMessage('reopenTab', { tabId })}>
          Reopen this tab for me
        </button>
      )}
    </section>
  );
}

function Popup() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const [tab, setTab] = useState<Browser.tabs.Tab | null>(null);
  const [update, setUpdate] = useState(false);
  const [language, setLanguage] = useState<string | null>(null);
  const consent = useConsent();

  useEffect(() => {
    void updateWaiting().then(setUpdate);
    void sendMessage('syncWords', null).catch(() => {});
    void getSettings().then(setSettings);
    void getVocab().then((words) => setSavedCount(words.length));
    void browser.tabs.query({ active: true, currentWindow: true }).then(([active]) => setTab(active ?? null));
    const unwatchSettings = watchSettings(setSettings);
    const unwatchVocab = watchVocab((words) => setSavedCount(words.length));
    return () => {
      unwatchSettings();
      unwatchVocab();
    };
  }, []);

  // Once per tab: a change to another setting doesn't undo what was just picked here.
  useEffect(() => {
    if (settings && tab && language === null) void spokenLanguageFor(tab.url, settings).then(setLanguage);
  }, [settings, tab]);

  if (!settings || consent === null) return null;
  if (consent !== 'agreed') {
    return (
      <main class="popup">
        <ConsentQuestion onAnswer={(agreed) => !agreed && window.close()} />
      </main>
    );
  }

  const spoken = tab && language !== null && {
    language,
    onPick: (picked: string) => {
      setLanguage(picked);
      if (!tab.incognito) void rememberSpokenLanguage(tab.url, picked);
      // Who picked one language for all videos gets this one offered in Settings. Where Glossa finds it, a pick is the site's.
      if (picked && settings.spokenLanguage) void updateSettings({ spokenLanguage: picked });
    },
  };

  const openWords = () => {
    void browser.tabs.create({ url: `${browser.runtime.getURL('/options.html')}#words` });
    window.close();
  };

  const openSettings = () => {
    void browser.runtime.openOptionsPage();
    window.close();
  };

  return (
    <main class="popup">
      <header class="popup-header">
        <h1>
          <Logo size={26} />
          Glossa
        </h1>
        <label class="switch">
          <input
            type="checkbox"
            checked={settings.enabled}
            onChange={(event) => void updateSettings({ enabled: event.currentTarget.checked })}
          />
          {settings.enabled ? 'On' : 'Off'}
        </label>
      </header>

      {update && (
        <section class="popup-page">
          <p class="popup-hint muted">The desktop app has updated Glossa. Reload any open video pages afterwards.</p>
          <button class="button primary popup-wide" onClick={() => void applyUpdate()}>
            Use the new version
          </button>
        </section>
      )}

      <label class="popup-field">
        <span>Translate into</span>
        <LanguagePicker label="Translate into" value={settings.nativeLanguage} onPick={(nativeLanguage) => void updateSettings({ nativeLanguage })} />
      </label>

      <dl class="popup-summary">
        <dt>Translator</dt>
        <dd>{TRANSLATOR_NAMES[settings.translator]}</dd>
        <dt>AI explanations</dt>
        <dd>{aiName(settings.ai)}</dd>
      </dl>

      {settings.enabled && spoken && !isYouTube(tab.url) && <PageVideo tab={tab} spoken={spoken} />}
      {settings.enabled && spoken && (browser.offscreen || import.meta.env.FIREFOX) && <Transcribe tab={tab} settings={settings} spoken={spoken} />}

      <p class="popup-hint muted">
        Open a YouTube video, or any video with subtitles, and click any word in the subtitles. <kbd>A</kbd>{' '}
        <kbd>S</kbd> <kbd>D</kbd>: previous, replay, next line. <kbd>Q</kbd>: show, blur or hide the translation.{' '}
        <kbd>E</kbd>: pick a word with the arrow keys.
      </p>

      <footer class="popup-actions">
        <button class="button" onClick={openWords}>
          Saved words ({savedCount})
        </button>
        <button class="button primary" onClick={openSettings}>
          Settings
        </button>
      </footer>
    </main>
  );
}

render(<Popup />, document.getElementById('app')!);
