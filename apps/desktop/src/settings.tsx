import { invoke } from '@tauri-apps/api/core';
import type { ComponentChildren } from 'preact';
import { render } from 'preact';
import { useState } from 'preact/hooks';
import '@/assets/page.css';
import '@/entrypoints/options/style.css';
import { OPENAI_PRESETS } from '@/lib/ai-presets';
import { languageOptions } from '@/lib/languages';
import { sendMessage } from '@/lib/messages';
import { getSecrets, getSettings, updateSecrets, updateSettings, type Secrets, type Settings } from '@/lib/settings';
import { startBackground } from './background';
import { defaultMpvPath, MPV_PATH_KEY, routeFetchThroughApp } from './native';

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
      {result && <span class={result.ok ? 'muted' : 'error'}>{result.text}</span>}
    </div>
  );
}

function App({ initial, initialSecrets, secretsError }: { initial: Settings; initialSecrets: Secrets; secretsError?: string }) {
  const [settings, setSettings] = useState(initial);
  const [secrets, setSecrets] = useState(initialSecrets);
  const [keyError, setKeyError] = useState(secretsError);
  const [mpvAddress, setMpvAddress] = useState(localStorage.getItem(MPV_PATH_KEY) ?? '');

  const save = (patch: Partial<Settings>) => {
    setSettings((current) => ({ ...current, ...patch }));
    void updateSettings(patch);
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
      <h1>Glossa settings</h1>
      {keyError && <p class="error">{keyError}</p>}

      <Section title="Player" intro="Glossa follows mpv through its IPC socket. Start mpv with the option below, or put it in mpv.conf.">
        <Field label="mpv’s IPC address" hint={`Default: ${defaultMpvPath()}. mpv option: input-ipc-server=${mpvAddress || defaultMpvPath()}`}>
          <input
            type="text"
            value={mpvAddress}
            placeholder={defaultMpvPath()}
            onChange={(event) => {
              const value = event.currentTarget.value.trim();
              setMpvAddress(value);
              if (value) localStorage.setItem(MPV_PATH_KEY, value);
              else localStorage.removeItem(MPV_PATH_KEY);
            }}
          />
        </Field>
      </Section>

      <Section title="Language">
        <Field label="Your language" hint="Translations and explanations are written in it.">
          <select value={settings.nativeLanguage} onChange={(event) => save({ nativeLanguage: event.currentTarget.value })}>
            {languageOptions(settings.nativeLanguage).map((option) => (
              <option key={option.code} value={option.code}>
                {option.label}
              </option>
            ))}
          </select>
        </Field>
      </Section>

      <Section title="Translation" intro="Used for word cards and for each line.">
        <Field label="Translator">
          <select value={settings.translator} onChange={(event) => save({ translator: event.currentTarget.value as Settings['translator'] })}>
            {settings.translator === 'browser' && <option value="browser">Choose a translator</option>}
            <option value="libretranslate">LibreTranslate (run it yourself, free)</option>
            <option value="ai">The AI model below</option>
            <option value="deepl">DeepL (API key)</option>
          </select>
        </Field>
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
      </Section>

      <Section title="AI model" intro="Optional. Explains words and lines in context, and can translate.">
        <Field label="Model">
          <select value={settings.ai.provider} onChange={(event) => saveAi({ provider: event.currentTarget.value as Settings['ai']['provider'] })}>
            <option value="none">None</option>
            <option value="openai-compatible">Ollama, LM Studio or another server</option>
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
                  if (next) saveAi({ baseUrl: next.baseUrl, model: settings.ai.model || next.model });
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
            <Field label="API key (if the server needs one)">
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
