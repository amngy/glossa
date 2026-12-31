import { browser } from '#imports';
import { DEFAULT_ANTHROPIC_MODEL, normalizeOpenAIBaseUrl } from '@glossa/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { OPENAI_PRESETS, type OpenAIPreset } from '@/lib/ai-presets';
import { sendMessage } from '@/lib/messages';
import { originPattern, requestOrigins } from '@/lib/permissions';
import type { Settings } from '@/lib/settings';
import { Field, More } from './field';
import { useKept } from './kept';

/** Setup for the AI services with an API key, and for Ollama and other servers of the viewer's own. Both speak OpenAI's API. */

const SERVICES = OPENAI_PRESETS.filter((preset) => preset.needsKey);
export const LOCAL = OPENAI_PRESETS.filter((preset) => !preset.needsKey);

export const presetFor = (baseUrl: string): OpenAIPreset | undefined =>
  OPENAI_PRESETS.find((preset) => normalizeOpenAIBaseUrl(preset.baseUrl) === normalizeOpenAIBaseUrl(baseUrl));

/** Whether the address is one of the known services, not a server of the viewer's own. */
export const isHostedService = (baseUrl: string): boolean => !!presetFor(baseUrl)?.needsKey;

/** What a new choice of a service starts with. */
export const FIRST_SERVICE = { baseUrl: SERVICES[0]!.baseUrl, model: SERVICES[0]!.model };

interface SetupProps {
  ai: Settings['ai'];
  apiKey: string;
  /** The key, unless it's for another server than `ai` has now. */
  usableKey: string;
  changeAi: (patch: Partial<Settings['ai']>) => void;
  changeApiKey: (apiKey: string) => void;
}

function renderHint(text: string): ComponentChildren {
  return text.split('`').map((part, index) => (index % 2 ? <code>{part}</code> : part));
}

function Link({ href, children }: { href: string; children: ComponentChildren }) {
  // The desktop app's window opens no links, so the text has to name the address.
  if (import.meta.env.DESKTOP) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  );
}

type Models = { state: 'idle' | 'loading' } | { state: 'found'; names: string[] } | { state: 'failed'; status?: number };

/** Asks the server which models it has: by itself where Glossa has access already, else at a click. */
function useModels(baseUrl: string, apiKey: string, automatic: boolean): { models: Models; find: () => void } {
  const [models, setModels] = useKept<Models>(`models:${baseUrl}`, { state: 'idle' });
  const origin = originPattern(baseUrl);

  const ask = () => {
    // A list from before stays until the new one is here.
    if (models.state !== 'found') setModels({ state: 'loading' });
    sendMessage('aiModels', { baseUrl, apiKey }).then(setModels, () => setModels({ state: 'failed' }));
  };
  useEffect(() => {
    if (models.state !== 'found') setModels({ state: 'idle' });
    if (!automatic || !origin) return;
    let active = true;
    // Waits until the address and the key are typed.
    const timer = setTimeout(() => void browser.permissions.contains({ origins: [origin] }).then((granted) => active && granted && ask()), 500);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [baseUrl, apiKey]);

  // Asked from the click itself: browsers need the user gesture.
  const find = () => origin && void requestOrigins([origin]).then((granted) => granted && ask());
  return { models, find };
}

/** Ollama's cloud models are listed among the ones on the computer. */
const runsInCloud = (name: string): boolean => /[:-]cloud$/.test(name);

function ModelField({ ai, changeAi, models, hint }: { ai: Settings['ai']; changeAi: SetupProps['changeAi']; models: Models; hint: ComponentChildren }) {
  const [typing, setTyping] = useState(false);
  if (models.state === 'found' && models.names.length > 0 && !typing) {
    const known = models.names.includes(ai.model);
    return (
      <Field label="Model" hint={runsInCloud(ai.model) ? 'This model runs on Ollama’s servers, so your subtitle lines go there.' : hint}>
        <select
          value={ai.model}
          onChange={(event) => {
            if (event.currentTarget.value === '') setTyping(true);
            else changeAi({ model: event.currentTarget.value });
          }}
        >
          {!known && <option value={ai.model}>{ai.model ? `${ai.model} (not found there)` : 'Choose a model…'}</option>}
          {models.names.map((name) => (
            <option key={name} value={name}>
              {runsInCloud(name) ? `${name} (runs on Ollama’s servers)` : name}
            </option>
          ))}
          {ai.model && <option value="">Type another name…</option>}
        </select>
      </Field>
    );
  }
  return (
    <Field label="Model" hint={hint}>
      <input type="text" value={ai.model} onInput={(event) => changeAi({ model: event.currentTarget.value.trim() })} />
    </Field>
  );
}

/** ChatGPT, Claude, Gemini and others: pick one, paste its key. */
export function AiServiceSetup({
  ai,
  apiKey,
  usableKey,
  changeAi,
  changeApiKey,
  anthropicKey,
  changeAnthropicKey,
}: SetupProps & { anthropicKey: string; changeAnthropicKey: (apiKey: string) => void }) {
  const claude = ai.provider === 'anthropic';
  const preset = presetFor(ai.baseUrl) ?? SERVICES[0]!;
  const { models, find } = useModels(claude ? '' : ai.baseUrl, usableKey, !!usableKey);
  const keyUrl = claude ? 'https://console.anthropic.com/' : preset.keyUrl;

  const chooseService = (id: string) => {
    // One key is kept for all of these but Claude, so it must never be carried over to a different one.
    changeApiKey('');
    const next = SERVICES.find((service) => service.id === id);
    changeAi(next ? { provider: 'openai-compatible', baseUrl: next.baseUrl, model: next.model } : { provider: 'anthropic', model: '' });
  };

  return (
    <>
      <Field label="Service" hint={claude ? 'Pay per use.' : preset.hint}>
        <select value={claude ? 'claude' : preset.id} onChange={(event) => chooseService(event.currentTarget.value)}>
          {SERVICES.slice(0, 1).map((service) => (
            <option key={service.id} value={service.id}>
              {service.label}
            </option>
          ))}
          <option value="claude">Claude (Anthropic)</option>
          {SERVICES.slice(1).map((service) => (
            <option key={service.id} value={service.id}>
              {service.label}
            </option>
          ))}
        </select>
      </Field>
      <Field label="API key" hint={keyUrl && <Link href={keyUrl}>Get a key from {new URL(keyUrl).hostname}</Link>}>
        <input
          type="password"
          autocomplete="off"
          value={claude ? anthropicKey : apiKey}
          onInput={(event) => (claude ? changeAnthropicKey : changeApiKey)(event.currentTarget.value.trim())}
        />
      </Field>
      {claude ? (
        <More key="claude" label="Another model" about={ai.model || DEFAULT_ANTHROPIC_MODEL} used={!!ai.model}>
          <Field label="Model" hint={`Leave empty to use ${DEFAULT_ANTHROPIC_MODEL}.`}>
            <input type="text" placeholder={DEFAULT_ANTHROPIC_MODEL} value={ai.model} onInput={(event) => changeAi({ model: event.currentTarget.value.trim() })} />
          </Field>
        </More>
      ) : (
        <More key={preset.id} label="Another model" about={ai.model} used={ai.model !== preset.model || !preset.model}>
          <ModelField ai={ai} changeAi={changeAi} models={models} hint={preset.model ? `Suggested: ${preset.model}, which is quick and cheap.` : 'Copy a name from openrouter.ai/models, or list them.'} />
          {apiKey && models.state !== 'found' && (
            <div class="row">
              <button class="button" type="button" disabled={models.state === 'loading'} onClick={find}>
                {models.state === 'loading' ? 'Asking…' : 'List the models'}
              </button>
              {models.state === 'failed' && (
                <span class="error">
                  {models.status === 401 || models.status === 403
                    ? `${preset.label} doesn’t accept this key. Copy it again from ${new URL(keyUrl!).hostname}.`
                    : `Couldn’t get the list from ${preset.label}. Check your internet connection, or type the name.`}
                </span>
              )}
            </div>
          )}
        </More>
      )}
    </>
  );
}

/** What to do when a server on the viewer's computer or network doesn't answer. */
function NotFound({ preset, status }: { preset: OpenAIPreset | undefined; status?: number }) {
  if (preset?.id === 'ollama' && status === 403) {
    return (
      <p class="error">
        Ollama is running but refuses browser extensions. Set the environment variable <code>OLLAMA_ORIGINS</code> to{' '}
        <code>{import.meta.env.FIREFOX ? 'moz-extension://*' : 'chrome-extension://*'}</code>, quit Ollama and start it again.
      </p>
    );
  }
  if (preset?.id === 'ollama') {
    return (
      <>
        <p class="error">Ollama isn’t running on this computer.</p>
        <ol class="steps">
          <li>
            Install it from <Link href="https://ollama.com/download">ollama.com</Link> and start it.
          </li>
          <li>
            Open a terminal and type <code>ollama pull gemma4:e4b</code>. That downloads a model.
          </li>
          <li>Press “Find my models” again.</li>
        </ol>
      </>
    );
  }
  if (preset?.id === 'lm-studio') return <p class="error">LM Studio isn’t answering. Start its server in the Developer tab, then try again.</p>;
  return <p class="error">{status ? `The server answered with an error (${status}).` : 'No server answers at this address.'}</p>;
}

/** Ollama, LM Studio or another server: finds what's running and lists its models. */
/** `addressTyped` is told the address once it's complete, not at every letter. */
export function LocalServerSetup(props: SetupProps & { addressTyped: (baseUrl: string) => void }) {
  const { ai, apiKey, usableKey, changeAi, changeApiKey, addressTyped } = props;
  // Set once: the page shows this anew for another program, not while an address is typed.
  const [preset] = useState(() => presetFor(ai.baseUrl));
  const { models, find } = useModels(ai.baseUrl, usableKey, true);

  // The first model there, if the one that's set isn't.
  useEffect(() => {
    if (models.state !== 'found' || models.names.length === 0 || models.names.includes(ai.model)) return;
    changeAi({ model: models.names.find((name) => !runsInCloud(name) && !/embed/i.test(name)) ?? '' });
  }, [models]);

  const empty = models.state === 'found' && models.names.length === 0;
  return (
    <>
      {preset && <p class="muted small">{renderHint(preset.hint)}</p>}
      {!preset && (
        <>
          <Field label="Server address" hint="Any server with an OpenAI-compatible API, on this computer or your network.">
            <input
              type="url"
              value={ai.baseUrl}
              placeholder="http://192.168.1.20:11434/v1"
              onInput={(event) => changeAi({ baseUrl: event.currentTarget.value.trim() })}
              onBlur={(event) => {
                if (!event.currentTarget.value) return;
                const baseUrl = normalizeOpenAIBaseUrl(event.currentTarget.value);
                changeAi({ baseUrl });
                addressTyped(baseUrl);
              }}
            />
          </Field>
          <Field label="API key (if the server needs one)">
            <input type="password" autocomplete="off" value={apiKey} onInput={(event) => changeApiKey(event.currentTarget.value.trim())} />
          </Field>
        </>
      )}
      <div class="row">
        <button class="button" type="button" disabled={models.state === 'loading' || !originPattern(ai.baseUrl)} onClick={find}>
          {models.state === 'loading' ? 'Looking…' : 'Find my models'}
        </button>
        {models.state === 'found' && models.names.length > 0 && (
          <span class="ok">
            Found {models.names.length} {models.names.length === 1 ? 'model' : 'models'}.
          </span>
        )}
      </div>
      {models.state === 'failed' && <NotFound preset={preset} status={models.status} />}
      {empty && (
        <p class="error">
          {preset?.id === 'ollama' ? renderHint('Ollama is running but has no model yet. Open a terminal and type `ollama pull gemma4:e4b`, then try again.') : 'The server is running but has no model loaded.'}
        </p>
      )}
      <ModelField ai={ai} changeAi={changeAi} models={models} hint="Bigger models explain better but take longer." />
    </>
  );
}
