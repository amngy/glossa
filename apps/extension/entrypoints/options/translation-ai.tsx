import { browser } from '#imports';
import { baseLanguage, BrowserTranslator, errorMessage, isBrowserLanguageModelSupported, isBrowserTranslatorSupported } from '@glossa/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { KeyNote } from '@/components/KeyNote';
import { sendMessage } from '@/lib/messages';
import { requestOrigins, requiredOrigins } from '@/lib/permissions';
import { keyFor, typedKey, type Secrets, type Settings, type TranslatorChoice } from '@/lib/settings';
import { BuiltInModelSetup, OnDeviceModelSetup } from './ai-models';
import { AiServiceSetup, FIRST_SERVICE, isHostedService, LOCAL, LocalServerSetup, presetFor } from './ai-server';
import { Choice, Field, Section } from './field';
import { LocalTranslatorSetup } from './translator';

export interface SetupPageProps {
  settings: Settings;
  secrets: Secrets;
  change: (patch: Partial<Settings>) => void;
  changeSecret: (patch: Partial<Secrets>) => void;
  /** Resolves once every change so far is stored, for requests that read the settings. */
  saved: () => Promise<unknown>;
}

function KeyField({ label, value, hint, onChange }: { label: string; value: string; hint?: ComponentChildren; onChange: (key: string) => void }) {
  return (
    <Field label={label} hint={hint}>
      <input type="password" autocomplete="off" value={value} onInput={(event) => onChange(event.currentTarget.value.trim())} />
    </Field>
  );
}

/** Asks for access to the chosen servers if that's still needed, then tries them out. */
export function TryButton({ label, settings, saved, run, disabled }: { label: string; settings: Settings; saved: SetupPageProps['saved']; run: () => Promise<string>; disabled?: boolean }) {
  const [result, setResult] = useState<{ kind: 'ok' | 'error' | 'muted'; text: string } | null>(null);
  const origins = requiredOrigins(settings);
  /** Whether the browser lets Glossa talk to the server; asked again after each try. */
  const [allowed, setAllowed] = useState(true);
  useEffect(() => {
    if (origins.length === 0) return setAllowed(true);
    void browser.permissions.contains({ origins }).then(setAllowed, () => {});
  }, [origins.join(), result]);

  const start = () => {
    setResult({ kind: 'muted', text: 'Trying…' });
    // Asked from the click itself: browsers need the user gesture.
    requestOrigins(origins)
      .then(async (granted) => {
        if (!granted) throw new Error('Glossa may not talk to this server yet. Press the button again and choose Allow.');
        await saved();
        setResult({ kind: 'ok', text: await run() });
      })
      .catch((error: unknown) => setResult({ kind: 'error', text: errorMessage(error) }));
  };
  return (
    <div class="row">
      <button class="button" type="button" disabled={disabled} onClick={start}>
        {label}
      </button>
      <span role="status" class={`${result?.kind ?? ''} pre`}>
        {result?.text ?? (!allowed && 'Not connected yet. Press the button and choose Allow.')}
      </span>
    </div>
  );
}

const OTHER_TRANSLATORS: [TranslatorChoice, string][] = [
  ['deepl', 'DeepL'],
  ['ai', 'The AI model below'],
  ['libretranslate', 'LibreTranslate, on your own server'],
];

/**
 * Of 46 spoken Japanese sentences, Mozilla's models, which Firefox uses here, lost the meaning of 25 and gemma4:e4b of 3.
 * Chrome's own translator wasn't measured. The models that run in Chrome don't run here.
 */
function RoughJapanese({ settings: { ai }, translate }: { settings: Settings; translate: () => void }) {
  const ready = ai.provider === 'anthropic' || ai.provider === 'openai-compatible' || ai.provider === 'app';
  const online = ai.provider === 'anthropic' || (ai.provider === 'openai-compatible' && isHostedService(ai.baseUrl));
  return (
    <>
      <p class="muted small">Rough for spoken Japanese. An AI model is much better{!ready && ': set one up under AI explanations below, then come back here'}.</p>
      {ready && (
        <div class="row">
          <button class="button" type="button" onClick={translate}>
            Translate with my AI model
          </button>
          {online && <span class="muted small">Every line then goes to the service, which may charge for it.</span>}
        </div>
      )}
    </>
  );
}

/** `builtIn` is what the desktop app shows under its own translator: the download for the languages chosen. */
export function TranslationSection({ settings, secrets, change, changeSecret, saved, from, builtIn }: SetupPageProps & { from: string; builtIn?: ComponentChildren }) {
  const own = settings.translator === 'browser';
  const available = import.meta.env.FIREFOX || isBrowserTranslatorSupported();
  const test = async () => {
    const text = own
      ? await new BrowserTranslator().translate({ text: 'Where is the library?', from: 'en', to: settings.nativeLanguage })
      : await sendMessage('testTranslator', null);
    return `It works: “Where is the library?” → “${text}”`;
  };
  return (
    <Section title="Translation">
      <div class="choices">
        <Choice
          name="translator"
          checked={own}
          onSelect={() => change({ translator: 'browser' })}
          title="Built in"
          description={
            available
              ? 'Free, and runs on this computer.'
              : 'This browser has none. Choose another translator below, or use Glossa in Chrome, Edge (138 or newer) or Firefox.'
          }
        >
          {import.meta.env.FIREFOX && <LocalTranslatorSetup from={from || settings.spokenLanguage} to={settings.nativeLanguage} />}
          {builtIn}
          {import.meta.env.FIREFOX && baseLanguage(from || settings.spokenLanguage) === 'ja' && <RoughJapanese settings={settings} translate={() => change({ translator: 'ai' })} />}
        </Choice>
        <Choice
          name="translator"
          checked={!own}
          onSelect={() => change({ translator: 'deepl' })}
          title="Another translator"
          description="DeepL, your AI model or your own server."
        >
          <Field label="Translator">
            <select value={settings.translator} onChange={(event) => change({ translator: event.currentTarget.value as TranslatorChoice })}>
              {OTHER_TRANSLATORS.map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          {settings.translator === 'deepl' && (
            <KeyField
              label="DeepL API key"
              hint={
                <>
                  New accounts get 1,000,000 characters free, once. An older API Free key has 500,000 a month.{' '}
                  <a href="https://www.deepl.com/your-account/keys" target="_blank" rel="noreferrer noopener">
                    Get a key from deepl.com
                  </a>
                </>
              }
              value={secrets.deeplApiKey}
              onChange={(deeplApiKey) => changeSecret({ deeplApiKey })}
            />
          )}
          {settings.translator === 'ai' &&
            (settings.ai.provider === 'none' ? (
              <p class="error">No AI model is set up yet. Choose one under AI explanations below.</p>
            ) : (
              <p class="muted small">Good with slang and context, but slower.</p>
            ))}
          {settings.translator === 'libretranslate' && (
            <>
              <Field label="Server address" hint="On this computer it’s usually http://localhost:5000.">
                <input type="url" value={settings.libreTranslateUrl} onInput={(event) => change({ libreTranslateUrl: event.currentTarget.value.trim() })} />
              </Field>
              <KeyField label="API key (if the server needs one)" value={secrets.libreTranslateApiKey} onChange={(key) => changeSecret(typedKey('libreTranslate', key, settings.libreTranslateUrl))} />
              <KeyNote which="libreTranslate" secrets={secrets} url={settings.libreTranslateUrl} change={changeSecret} />
            </>
          )}
        </Choice>
      </div>
      {/* Glossa's own translator says above whether it's ready; the test's English may not be downloaded. */}
      {!((import.meta.env.FIREFOX || builtIn) && own) && (
        <TryButton key={settings.translator} label={own ? 'Try it' : 'Connect and try it'} settings={settings.translator === 'ai' ? settings : { ...settings, ai: { ...settings.ai, provider: 'none' } }} saved={saved} run={test} />
      )}
    </Section>
  );
}

/**
 * `gemma` is the desktop app's setup for the model it runs itself; none where it can't. `appGemma` is the extension's for
 * the same one. The extension chooses an online
 * service above its advanced settings, so it leaves that choice out here (`online={false}`).
 */
export function AiSection({ settings, secrets, change, changeSecret, saved, gemma, appGemma, online = true }: SetupPageProps & { gemma?: ComponentChildren; appGemma?: ComponentChildren; online?: boolean }) {
  const { ai } = settings;
  const changeAi = (patch: Partial<Settings['ai']>) => change({ ai: { ...ai, ...patch } });
  const changeKey = (key: string) => changeSecret(typedKey('openaiCompatible', key, ai.baseUrl));
  const usableKey = keyFor('openaiCompatible', secrets, ai.baseUrl);
  // Remembered, so that typing an address Glossa knows doesn't switch to that program meanwhile.
  const [other, setOther] = useState(ai.provider === 'openai-compatible' && !presetFor(ai.baseUrl));
  const service = ai.provider === 'anthropic' || (ai.provider === 'openai-compatible' && !other && isHostedService(ai.baseUrl));
  const local = ai.provider !== 'none' && !service;
  const program = ai.provider !== 'openai-compatible' ? ai.provider : other ? 'other' : (presetFor(ai.baseUrl)?.id ?? 'other');

  const chooseProgram = (id: string) => {
    setOther(id === 'other');
    if (id === 'built-in' || id === 'on-device' || id === 'app') return changeAi({ provider: id });
    const server = LOCAL.find((one) => one.id === id);
    // One key is kept for all servers, so it must never be carried over to a different one.
    changeKey('');
    changeAi({ provider: 'openai-compatible', baseUrl: server?.baseUrl ?? '', model: server?.model ?? '' });
  };
  // The desktop app can't run a browser's models.
  const noBrowserModels = import.meta.env.FIREFOX || import.meta.env.DESKTOP;
  const firstProgram = gemma ? 'on-device' : noBrowserModels ? 'ollama' : isBrowserLanguageModelSupported() ? 'built-in' : 'on-device';

  return (
    <Section title="AI explanations" intro="Ask what a word or line means here: the grammar, the idiom, the dictionary form. Glossa works without it.">
      <div class="choices">
        <Choice name="ai" checked={ai.provider === 'none'} onSelect={() => changeAi({ provider: 'none' })} title="Off" description="Dictionary and translations only." />
        <Choice name="ai" checked={local} onSelect={() => chooseProgram(firstProgram)} title="On this computer" description="Free. Your lines stay on this computer, or on a server of your own. Needs a large download.">
          <Field label="Model">
            <select value={program} onChange={(event) => chooseProgram(event.currentTarget.value)}>
              {(!noBrowserModels || program === 'built-in') && <option value="built-in">Chrome’s own model (easiest)</option>}
              {(appGemma || program === 'app') && <option value="app">Gemma, from Glossa’s Windows app</option>}
              {gemma && <option value="on-device">Gemma, run by Glossa (recommended)</option>}
              {!gemma && (!noBrowserModels || program === 'on-device') && <option value="on-device">Glossa’s model, on your graphics card (more languages)</option>}
              {LOCAL.map((one) => (
                <option key={one.id} value={one.id}>
                  From {one.label}, a program you install
                </option>
              ))}
              <option value="other">From another server of yours</option>
            </select>
          </Field>
          {program === 'on-device' && gemma}
          {program === 'app' && appGemma}
          {import.meta.env.DESKTOP && (program === 'built-in' || (program === 'on-device' && !gemma)) && <p class="error">The desktop app can’t run this one. Choose another.</p>}
          {!import.meta.env.DESKTOP && program === 'built-in' && <BuiltInModelSetup language={settings.nativeLanguage} />}
          {!import.meta.env.DESKTOP && program === 'on-device' && <OnDeviceModelSetup value={ai.onDeviceModel} onChange={(onDeviceModel) => changeAi({ onDeviceModel })} />}
          {ai.provider === 'openai-compatible' && (
            <LocalServerSetup
              key={program}
              ai={ai}
              apiKey={secrets.openaiCompatibleApiKey}
              usableKey={usableKey}
              changeAi={changeAi}
              changeApiKey={changeKey}
              keyNote={<KeyNote which="openaiCompatible" secrets={secrets} url={ai.baseUrl} change={changeSecret} />}
            />
          )}
          {import.meta.env.DESKTOP && program !== 'on-device' && (
            <p class="muted small">
              The model shares your graphics card with speech recognition. If the video stutters, choose a smaller model.
              {settings.translator !== 'ai' && ' To have it translate the lines too, choose “Another translator” and “The AI model below” under Translation.'}
            </p>
          )}
        </Choice>
        {online && (
        <Choice
          name="ai"
          checked={service}
          onSelect={() => {
            setOther(false);
            changeKey('');
            changeAi({ provider: 'openai-compatible', ...FIRST_SERVICE });
          }}
          title="With an online service"
          description="ChatGPT, Claude, Gemini and others. You need a key from the service, and most charge per use. The word and the lines around it are sent there; for a question about a video, its lines so far and its title."
        >
          <AiServiceSetup
            ai={ai}
            apiKey={secrets.openaiCompatibleApiKey}
            usableKey={usableKey}
            changeAi={changeAi}
            changeApiKey={changeKey}
            anthropicKey={secrets.anthropicApiKey}
            changeAnthropicKey={(anthropicApiKey) => changeSecret({ anthropicApiKey })}
          />
        </Choice>
        )}
      </div>
      {!online && service && <p class="muted small">An online service is chosen at the top of this page. Choosing here replaces it.</p>}
      {ai.provider !== 'none' && (online || !service) && (
        <TryButton
          key={`${ai.provider}${ai.baseUrl}`}
          label={ai.provider === 'anthropic' || ai.provider === 'openai-compatible' ? 'Connect and try it' : 'Try it'}
          settings={{ ...settings, translator: 'browser' }}
          saved={saved}
          run={() => sendMessage('testAi', null)}
          disabled={service && !(ai.provider === 'anthropic' ? secrets.anthropicApiKey : secrets.openaiCompatibleApiKey)}
        />
      )}
      {online && service && (
        <p class="muted small">
          Your key stays {import.meta.env.DESKTOP ? 'on this computer, in its credential store,' : 'in this browser'} and is sent only to the service it belongs to.
        </p>
      )}
    </Section>
  );
}
