import { apiLanguage, errorMessage, languageName } from '@glossa/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { LanguagePicker } from '@/components/LanguagePicker';
import { Logo } from '@/components/Logo';
import { AiServiceSetup } from '@/entrypoints/options/ai-server';
import { Choice, Field, Switch } from '@/entrypoints/options/field';
import { hasKey, QualityChoices } from '@/entrypoints/options/quality';
import { keyFor, typedKey, type Secrets, type Settings } from '@/lib/settings';
import { chooseQuality, keysToStore } from '@/lib/setup';
import { gigabytes, megabytes } from './download';
import { gemmaStatus, type GemmaStatus } from './gemma';
import { getPrefs, speechStatus, updatePrefs, type SpeechStatus } from './native';
import { appQuality, checkPc, choiceToStore, describePc, secondPart, suggest, usesGemma, type Pc } from './pc';
import type { Downloads, Part, Wanted } from './setup-downloads';
import { translatorStatus, type TranslatorStatus } from './translator';

/**
 * The app's guided setup: the extension's questions, without the one about where, then what this PC needs for them,
 * shown before it's fetched. It starts from the current choices and changes nothing until its last button.
 */

type Step = 'read' | 'listen' | 'quality' | 'computer' | 'summary';
const STEPS: Step[] = ['read', 'listen', 'quality', 'computer', 'summary'];
const COUNTED: Record<Step, string> = { read: '1 of 3', listen: '2 of 3', quality: '3 of 3', computer: 'Optional', summary: 'Your setup' };

interface Answers {
  settings: Settings;
  secrets: Secrets;
  checkPc: boolean;
  /** Null until the switch is used: the PC check's suggestion, or what's set now. */
  gemma: boolean | null;
  second: boolean | null;
  /** Downloads the viewer unticked. */
  without: ReadonlySet<Part>;
}

export interface SetupProps {
  settings: Settings;
  secrets: Secrets;
  /** Stores what the setup asked about, and starts the downloads. */
  finish: (patch: Partial<Settings>, secrets: Partial<Secrets>, wanted: Wanted) => void;
  /** Closed without changing anything. */
  leave: () => void;
}

function Card({ counted, title, children }: { counted: string; title: string; children: ComponentChildren }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The keyboard and screen readers start each step at its question.
  useEffect(() => heading.current?.focus(), [counted]);
  return (
    <section class="setup" aria-labelledby="setup-title">
      <p class="setup-head muted small">
        <Logo size={22} />
        <span>Glossa setup</span>
        <span class="spacer" />
        <span>{counted}</span>
      </p>
      <h1 id="setup-title" ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {children}
    </section>
  );
}

/** One line of the summary: what it is, a box to leave it out, and what it means. */
function Item({ label, title, size, installed, checked, change, children }: {
  label: string;
  title: string;
  size?: string;
  installed: boolean;
  checked: boolean;
  change: (on: boolean) => void;
  children?: ComponentChildren;
}) {
  return (
    <div class="bundle-item">
      <span class="bundle-label">{label}</span>
      <div>
        {installed ? (
          <span>{title}</span>
        ) : (
          <label class="switch">
            <input type="checkbox" checked={checked} onChange={(event) => change(event.currentTarget.checked)} />
            <span>{title}</span>
          </label>
        )}
        <span class="muted small block">
          {size && !installed ? `${size}, once. ` : ''}
          {children}
        </span>
        {installed && <span class="ok small block">Downloaded already.</span>}
      </div>
    </div>
  );
}

/** What the setup needs to know about what's here. */
interface Here {
  speech: SpeechStatus;
  gemma: GemmaStatus | null;
}

export function Setup({ settings, secrets, finish, leave }: SetupProps) {
  const [step, setStep] = useState<Step>('read');
  const [answers, setAnswers] = useState<Answers>(() => ({ settings, secrets, checkPc: false, gemma: null, second: null, without: new Set() }));
  const [here, setHere] = useState<Here | null>(null);
  const [pc, setPc] = useState<Pc | null>(null);
  const [translator, setTranslator] = useState<TranslatorStatus | null>(null);
  const [lookError, setLookError] = useState<string | null>(null);
  const [translatorError, setTranslatorError] = useState<string | null>(null);

  const draft = answers.settings;
  const language = draft.spokenLanguage;
  const pair = { sourceLanguage: apiLanguage(language), targetLanguage: apiLanguage(draft.nativeLanguage) };
  const translates = !!language && pair.sourceLanguage !== pair.targetLanguage;

  useEffect(() => {
    void Promise.all([speechStatus(), gemmaStatus().catch(() => null)]).then(
      ([speech, gemma]) => setHere({ speech, gemma }),
      (error: unknown) => setLookError(errorMessage(error)),
    );
  }, []);
  useEffect(() => {
    setTranslator(null);
    setTranslatorError(null);
    if (translates) void translatorStatus(pair).then(setTranslator, (error: unknown) => setTranslatorError(errorMessage(error)));
  }, [pair.sourceLanguage, pair.targetLanguage, translates]);

  const set = (patch: Partial<Settings>) => setAnswers((now) => ({ ...now, settings: { ...now.settings, ...patch } }));
  const answer = (patch: Partial<Answers>) => setAnswers((now) => ({ ...now, ...patch }));
  const setSecret = (patch: (now: Answers) => Partial<Secrets>) => setAnswers((now) => ({ ...now, secrets: { ...now.secrets, ...patch(now) } }));
  const include = (part: Part, on: boolean) =>
    setAnswers((now) => ({ ...now, without: new Set(on ? [...now.without].filter((one) => one !== part) : [...now.without, part]) }));

  const go = (by: 1 | -1) => setStep(STEPS[STEPS.indexOf(step) + by]!);
  const toSummary = (check: boolean) => {
    setStep('summary');
    if (!check) return setPc(null);
    // Without an answer, the usual is suggested.
    void checkPc().then(setPc, () => setPc(null));
  };

  const quality = appQuality(draft);
  const suggestion = pc && suggest(pc);
  const gemma = here?.gemma?.supported ? here.gemma : null;
  const gemmaOn = !!gemma && quality === 'private' && (answers.gemma ?? (usesGemma(settings) || !!suggestion?.gemma));
  // Without a language, there's no telling which model would check it.
  const part = language ? secondPart(language) : null;
  const secondMissing = !here || !part ? 0 : part === 'japanese' ? here.speech.japaneseMissingBytes : here.speech.secondMissingBytes;
  const secondOn = !!part && (answers.second ?? ((getPrefs().second && secondMissing === 0) || !!suggestion?.second));
  const stored = choiceToStore(draft, settings, gemmaOn, answers.gemma === false);
  // The built-in translator also steps in when Gemma can't run.
  const builtIn = translates && (stored.translator === 'browser' || gemmaOn);

  const speechMissing = here?.speech.missingBytes ?? 0;
  const wanted: Wanted = {
    language,
    speech: !!here?.speech.supported && speechMissing > 0 && !answers.without.has('speech'),
    // The second model is of no use without the first.
    second: secondOn && secondMissing > 0 && !!here?.speech.supported && (speechMissing === 0 || !answers.without.has('speech')) ? part : null,
    translator: builtIn && translator && translator.availability !== 'unavailable' && translator.missingBytes > 0 && !answers.without.has('translator') ? pair : null,
    gemma: gemmaOn && gemma!.missingBytes > 0,
  };
  const total =
    (wanted.speech ? speechMissing : 0) +
    (wanted.second ? secondMissing : 0) +
    (wanted.translator ? translator!.missingBytes : 0) +
    (wanted.gemma ? gemma!.missingBytes : 0);
  const downloads = wanted.speech || wanted.second || wanted.translator || wanted.gemma;

  const done = (download: boolean) => {
    // Left as it is where there was nothing to ask, such as the second model for a language it doesn't know.
    if (part && (secondOn || secondMissing === 0)) updatePrefs({ second: secondOn });
    finish(
      { nativeLanguage: draft.nativeLanguage, spokenLanguage: language, ...stored },
      keysToStore(answers.secrets, secrets, { ...draft, ...stored }),
      download ? wanted : { language, speech: false, second: null, translator: null, gemma: false },
    );
  };

  const buttons = (next: () => void, skip: () => void = next) => (
    <div class="setup-buttons">
      <button class="button primary" type="button" onClick={next}>
        Next
      </button>
      {step !== 'read' && (
        <button class="button" type="button" onClick={() => go(-1)}>
          Back
        </button>
      )}
      <span class="spacer" />
      <button class="link" type="button" onClick={skip}>
        Skip
      </button>
    </div>
  );

  const languages = translates ? `${languageName(language)} to ${languageName(draft.nativeLanguage)}` : '';

  return (
    <>
      {step === 'read' && (
        <Card counted={COUNTED.read} title="What do you want to read?">
          <Field label="Translations and explanations in" hint="Filled in from Windows.">
            <LanguagePicker label="Translations and explanations in" value={draft.nativeLanguage} onPick={(nativeLanguage) => set({ nativeLanguage })} />
          </Field>
          {buttons(() => go(1), () => (set({ nativeLanguage: settings.nativeLanguage }), go(1)))}
        </Card>
      )}

      {step === 'listen' && (
        <Card counted={COUNTED.listen} title="What do you listen to?">
          <Field label="Language you listen to" hint="Glossa writes it down from the sound of any app, on this PC. You can change it any time.">
            <LanguagePicker label="Language you listen to" value={language} onPick={(spokenLanguage) => set({ spokenLanguage })} />
          </Field>
          {buttons(() => go(1), () => (set({ spokenLanguage: settings.spokenLanguage }), go(1)))}
        </Card>
      )}

      {step === 'quality' && (
        <Card counted={COUNTED.quality} title="What matters more to you?">
          <QualityChoices
            // Gemma runs on this PC, so with it the choice is still "Free and private".
            settings={quality === 'private' ? { ...draft, translator: 'browser', ai: { ...draft.ai, provider: 'none' } } : draft}
            secrets={answers.secrets}
            own={appQuality(settings) === 'own'}
            choose={(choice) => set(choice === 'own' ? { translator: settings.translator, ai: settings.ai } : chooseQuality(draft, answers.secrets, choice))}
          >
            <AiServiceSetup
              ai={draft.ai}
              apiKey={answers.secrets.openaiCompatibleApiKey}
              usableKey={keyFor('openaiCompatible', answers.secrets, draft.ai.baseUrl)}
              changeAi={(patch) => setAnswers((now) => ({ ...now, settings: { ...now.settings, ai: { ...now.settings.ai, ...patch } } }))}
              changeApiKey={(key) => setSecret((now) => typedKey('openaiCompatible', key, now.settings.ai.baseUrl))}
              anthropicKey={answers.secrets.anthropicApiKey}
              changeAnthropicKey={(anthropicApiKey) => setSecret(() => ({ anthropicApiKey }))}
            />
          </QualityChoices>
          {buttons(() => go(1), () => (set({ translator: settings.translator, ai: settings.ai }), go(1)))}
        </Card>
      )}

      {step === 'computer' && (
        <Card counted={COUNTED.computer} title="Shall Glossa check this PC?">
          <p>It looks at the graphics card, memory and processor, and suggests what fits them. Nothing about your PC is sent anywhere.</p>
          <div class="choices">
            <Choice name="computer" checked={answers.checkPc} onSelect={() => answer({ checkPc: true })} title="Check my PC" description="You can change every suggestion." />
            <Choice name="computer" checked={!answers.checkPc} onSelect={() => answer({ checkPc: false })} title="No, suggest the usual" description="Fine for most PCs." />
          </div>
          {buttons(() => toSummary(answers.checkPc), () => toSummary(false))}
        </Card>
      )}

      {step === 'summary' && (
        <Card
          counted={COUNTED.summary}
          title={`Shown in ${languageName(draft.nativeLanguage)}, ${quality === 'private' ? 'free and private' : quality === 'online' ? 'with an online AI' : 'with your own choices'}`}
        >
          {pc && (
            <p class="muted small">
              Found: {describePc(pc)}.{suggestion?.littleMemory && ' That’s too little memory for Gemma, so it isn’t suggested.'}
            </p>
          )}
          {!here ? (
            lookError ? <p class="error">Couldn’t look at what’s on this PC: {lookError}</p> : <p class="muted">Looking at what’s here…</p>
          ) : (
            <div class="bundle">
              {here.speech.supported ? (
                <Item
                  label="Speech"
                  title="Speech recognition"
                  size={megabytes(speechMissing)}
                  installed={speechMissing === 0}
                  checked={!answers.without.has('speech')}
                  change={(on) => include('speech', on)}
                >
                  Writes down what plays on this PC. The sound is never saved or sent anywhere.
                </Item>
              ) : (
                <p class="error">Listening to the PC’s sound only works on Windows so far.</p>
              )}
              {part && here.speech.supported && (speechMissing === 0 || !answers.without.has('speech')) && (
                <Item
                  label="Better lines"
                  title="Check each sentence a second time"
                  size={secondMissing > 0 ? megabytes(secondMissing) : undefined}
                  installed={false}
                  checked={secondOn}
                  change={(on) => answer({ second: on })}
                >
                  Fewer mistakes. Needs about {part === 'japanese' ? '2 GB' : '1 GB'} more memory.
                </Item>
              )}
              {gemma && quality === 'private' && (
                <Item
                  label="AI"
                  title="Translate and explain with Gemma"
                  size={gemma.missingBytes > 0 ? gigabytes(gemma.missingBytes) : undefined}
                  installed={false}
                  checked={gemmaOn}
                  change={(on) => answer({ gemma: on })}
                >
                  Google’s free AI, on this PC. Much better than the built-in translator, above all for Japanese. Best with a graphics card of 6 GB or more.
                </Item>
              )}
              {builtIn && translator && translator.availability !== 'unavailable' && (
                <Item
                  label="Translation"
                  title={`Built in: ${languages}`}
                  size={megabytes(translator.missingBytes)}
                  installed={translator.missingBytes === 0}
                  checked={!answers.without.has('translator')}
                  change={(on) => include('translator', on)}
                >
                  {gemmaOn ? 'Steps in when Gemma can’t run.' : 'Free, and stays on this PC.'}
                </Item>
              )}
              {builtIn && translatorError && <p class="error">Couldn’t look at the built-in translator: {translatorError}</p>}
              {builtIn && translator?.availability === 'unavailable' && (
                <p class="error">
                  {translator.problem ?? `The built-in translator doesn’t know ${languages}.`} {gemmaOn ? 'Gemma translates instead.' : 'Choose Gemma or “Best translations”.'}
                </p>
              )}
            </div>
          )}
          {!language && <p class="muted small">You didn’t name a language. Pick it under Watching, and Glossa shows what else to download.</p>}
          {quality === 'online' && !hasKey(draft.ai, answers.secrets) && (
            <p class="muted small">No key yet, so nothing is translated. Go back to add it, or add it later in Settings.</p>
          )}
          <div class="setup-buttons">
            <button class="button primary" type="button" disabled={!here || (builtIn && !translator && !translatorError)} onClick={() => done(true)}>
              {downloads ? `Download and finish (${total >= 1e9 ? gigabytes(total) : megabytes(total)})` : 'Finish'}
            </button>
            {downloads && (
              <button class="button" type="button" onClick={() => done(false)}>
                Finish without downloading
              </button>
            )}
            <button class="button" type="button" onClick={() => go(-1)}>
              Back
            </button>
          </div>
        </Card>
      )}

      <p class="setup-close">
        <button class="link muted small" type="button" onClick={leave}>
          Close the setup and keep things as they are
        </button>
      </p>
    </>
  );
}

const NAMES: Record<Part, string> = { speech: 'Speech recognition', second: 'Second check', translator: 'Built-in translator', gemma: 'Gemma' };

/** The setup's last page: how far the downloads are. Leaving it doesn't stop them. */
export function Downloading({ downloads, language, leave }: { downloads: Downloads; language: string; leave: () => void }) {
  const parts = Object.entries(downloads) as [Part, NonNullable<Downloads[Part]>][];
  const running = parts.some(([, state]) => state.step !== 'done' && state.step !== 'failed');
  const failed = parts.some(([, state]) => state.step === 'failed');
  const [speech, setSpeech] = useState<SpeechStatus | null>(null);
  useEffect(() => {
    if (!running) void speechStatus().then(setSpeech, () => {});
  }, [running]);
  const next = running
    ? 'Keep Glossa running. Closing this window may leave out what is still waiting.'
    : !speech
      ? ''
      : speech.listening
        ? 'Play something, and the subtitles appear over it.'
        : !language
          ? 'Choose the language you listen to under Watching to get subtitles.'
          : speech.ready
            ? 'Press “Start listening” under Watching when you want subtitles.'
            : 'Subtitles need the speech download, under Watching.';
  return (
    <Card counted="Downloading" title={running ? 'Getting things ready' : failed ? 'Almost ready' : 'All set'}>
      <div class="bundle">
        {parts.map(([part, { step, progress, error }]) => (
          <div class="bundle-item" key={part}>
            <span class="bundle-label">{NAMES[part]}</span>
            <div>
              {step === 'waiting' && <span class="muted">Waiting for the one above.</span>}
              {step === 'downloading' && (
                <div class="progress">
                  <progress value={progress ? progress.done : undefined} max={progress?.total || 1} />
                  <span class="muted small">{progress ? `${megabytes(progress.done)} of ${megabytes(progress.total)}` : 'Downloading…'}</span>
                </div>
              )}
              {step === 'trying' && <span class="muted">Trying how fast it is on this PC…</span>}
              {step === 'done' && <span class="ok">Ready.</span>}
              {error && <span class="error small block">{error} You can start it again in Settings.</span>}
            </div>
          </div>
        ))}
      </div>
      <p class="muted small">{next}</p>
      <div class="setup-buttons">
        <button class="button primary" type="button" onClick={leave}>
          {running ? 'Go to the settings meanwhile' : 'Done'}
        </button>
      </div>
    </Card>
  );
}
