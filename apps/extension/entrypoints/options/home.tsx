import { useEffect } from 'preact/hooks';
import { LanguagePicker } from '@/components/LanguagePicker';
import { sendMessage } from '@/lib/messages';
import { keyFor, typedKey } from '@/lib/settings';
import { chooseQuality, onWindows, qualityOf } from '@/lib/setup';
import { askForApp } from '@/lib/native-app';
import { AiServiceSetup } from './ai-server';
import { AppGemmaSetup } from './app-gemma';
import { Field, More, Section } from './field';
import { QualityChoices } from './quality';
import { VideoSites } from './sites';
import { SpeechSettings } from './speech';
import { AiSection, TranslationSection, TryButton, type SetupPageProps } from './translation-ai';
import { YourDownloads } from './your-downloads';

const SHORTCUTS = [
  ['A', 'Previous line'],
  ['S', 'Replay line'],
  ['D', 'Next line'],
  ['Q', 'Show / blur / hide translation'],
  ['E', 'Pick a word: arrow keys to move, Enter to look it up'],
  ['Esc', 'Close the word card, or stop picking words'],
];

/** A part of the first page that a link can lead to: `#translation`, `#speech`. */
export type Target = '' | 'downloads' | 'translator';

/** The first page: the languages, who translates, the downloads, and behind "Advanced" everything else. */
export function HomePage({ settings, secrets, change, changeSecret, saved, target, from, translation }: SetupPageProps & { target: Target; from: string; translation?: boolean }) {
  const { ai } = settings;
  const changeAi = (patch: Partial<typeof ai>) => change({ ai: { ...ai, ...patch } });
  const quality = qualityOf(settings);
  const changed =
    quality === 'own' ||
    ai.provider === 'built-in' ||
    ai.provider === 'on-device' ||
    (ai.provider === 'app' && quality === 'private') ||
    (ai.provider === 'openai-compatible' && quality === 'private') ||
    settings.lookAhead ||
    !settings.translatePrevious ||
    settings.sourceGloss !== 'pending';

  useEffect(() => {
    if (target) document.getElementById(target)?.scrollIntoView();
  }, [target, from]);

  return (
    <>
      <Section title="Your language">
        <Field label="Translate into">
          <LanguagePicker label="Translate into" value={settings.nativeLanguage} onPick={(nativeLanguage) => change({ nativeLanguage })} />
        </Field>
      </Section>

      <Section title="Translations and explanations">
        <QualityChoices
          appGemma={{ ask: askForApp, setup: <AppGemmaSetup /> }}
          settings={settings}
          secrets={secrets}
          own={quality === 'own'}
          choose={(next) => next !== 'own' && change(chooseQuality(settings, secrets, next))}
        >
          <AiServiceSetup
            ai={ai}
            apiKey={secrets.openaiCompatibleApiKey}
            usableKey={keyFor('openaiCompatible', secrets, ai.baseUrl)}
            changeAi={changeAi}
            changeApiKey={(key) => changeSecret(typedKey('openaiCompatible', key, ai.baseUrl))}
            anthropicKey={secrets.anthropicApiKey}
            changeAnthropicKey={(anthropicApiKey) => changeSecret({ anthropicApiKey })}
          />
          <TryButton
            key={`${ai.provider}${ai.baseUrl}`}
            label="Connect and try it"
            settings={{ ...settings, translator: 'browser' }}
            saved={saved}
            run={() => sendMessage('testAi', null)}
            disabled={!(ai.provider === 'anthropic' ? secrets.anthropicApiKey : secrets.openaiCompatibleApiKey)}
          />
          <p class="muted small">Your key stays in this browser and is sent only to the service it belongs to.</p>
        </QualityChoices>
        {quality === 'gemma' && <TryButton label="Try it" settings={settings} saved={saved} run={() => sendMessage('testAi', null)} />}
      </Section>

      <div id="downloads">
        <YourDownloads settings={settings} from={from} translation={translation} />
      </div>

      <div>
        <a class="button" href="#setup">
          Run setup again
        </a>
      </div>

      {/* Made anew when a link leads into it, so that it opens. */}
      <More key={target} label="Advanced" about="own server, other translators, models, lines ahead, sites, shortcuts" used={changed || target === 'translator'}>
        <div id="translator">
          <TranslationSection settings={settings} secrets={secrets} change={change} changeSecret={changeSecret} saved={saved} from={settings.spokenLanguage || settings.usualLanguage} />
        </div>
        <AiSection settings={settings} secrets={secrets} change={change} changeSecret={changeSecret} saved={saved} appGemma={onWindows() && <AppGemmaSetup />} online={quality !== 'online'} />
        <SpeechSettings settings={settings} change={change} />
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
      </More>
    </>
  );
}
