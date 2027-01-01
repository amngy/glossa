import { browser } from '#imports';
import { languageName } from '@glossa/core';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { LanguagePicker } from '@/components/LanguagePicker';
import { Logo } from '@/components/Logo';
import { hasReadings } from '@/lib/bundles';
import { OPENAI_PRESETS } from '@/lib/ai-presets';
import { requiredOrigins } from '@/lib/permissions';
import { keyFor, typedKey, type Secrets, type Settings } from '@/lib/settings';
import { chooseQuality, describeComputer, isSlow, qualityOf, readComputer, usesBuiltInTranslator, type Computer, type Quality } from '@/lib/setup';
import { AiServiceSetup } from './ai-server';
import { canDownload, downloadAll, ItemList, useBundle } from './bundle';
import { AppGemmaSetup } from './app-gemma';
import { Choice, Field, Switch } from './field';
import { hasKey, QualityChoices } from './quality';

/**
 * The guided setup: a few questions, then what they need, shown before it's fetched. It starts from the current
 * choices and changes nothing until its last button. Every question can be skipped.
 */

type Step = 'read' | 'watch' | 'quality' | 'computer' | 'summary';
const STEPS: Step[] = ['read', 'watch', 'quality', 'computer', 'summary'];
const COUNTED: Partial<Record<Step, string>> = { read: '1 of 3', watch: '2 of 3', quality: '3 of 3', computer: 'Optional', summary: 'Your setup' };

type Subtitles = 'usually' | 'often-not' | '';

interface Answers {
  settings: Settings;
  secrets: Secrets;
  sites: { youtube: boolean; streaming: boolean; other: boolean };
  subtitles: Subtitles;
  /** Start by itself on YouTube videos without subtitles. */
  autoStart: boolean;
  checkComputer: boolean;
}

const serviceName = ({ provider, baseUrl }: Settings['ai']): string =>
  provider === 'anthropic' ? 'Claude' : (OPENAI_PRESETS.find((preset) => preset.baseUrl === baseUrl)?.label ?? 'your AI service');

function summaryOf(quality: Quality, { ai }: Settings): string {
  if (quality === 'private') return 'free and private';
  if (quality === 'gemma') return 'with Gemma on this PC';
  return quality === 'online' ? `with ${serviceName(ai)}` : 'with your own choices';
}

export interface SetupProps {
  settings: Settings;
  secrets: Secrets;
  /** First start after adding Glossa, not "Run setup again". */
  firstRun: boolean;
  change: (patch: Partial<Settings>) => void;
  changeSecret: (patch: Partial<Secrets>) => void;
  /** Finished or closed. */
  leave: () => void;
}

function Card({ step, title, children }: { step: Step; title: string; children: ComponentChildren }) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The keyboard and screen readers start each step at its question.
  useEffect(() => heading.current?.focus(), [step]);
  return (
    <section class="setup" aria-labelledby="setup-title">
      <p class="setup-head muted small">
        <Logo size={22} />
        <span>Glossa setup</span>
        <span class="spacer" />
        <span>{COUNTED[step]}</span>
      </p>
      <h1 id="setup-title" ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {children}
    </section>
  );
}

export function Setup({ settings, secrets, firstRun, change, changeSecret, leave }: SetupProps) {
  const [step, setStep] = useState<Step>('read');
  const [answers, setAnswers] = useState<Answers>(() => ({
    settings,
    secrets,
    sites: { youtube: true, streaming: false, other: false },
    subtitles: settings.autoTranscribe ? 'often-not' : '',
    autoStart: firstRun || settings.autoTranscribe,
    checkComputer: settings.slowComputer,
  }));
  const [computer, setComputer] = useState<Computer | null>(null);
  const [skipped, setSkipped] = useState<ReadonlySet<string> | null>(null);
  const [refused, setRefused] = useState(false);

  const draft = answers.settings;
  const answer = (patch: Partial<Answers>) => setAnswers((now) => ({ ...now, ...patch }));
  const set = (patch: Partial<Settings>) => setAnswers((now) => ({ ...now, settings: { ...now.settings, ...patch } }));
  const setAi = (patch: Partial<Settings['ai']>) => setAnswers((now) => ({ ...now, settings: { ...now.settings, ai: { ...now.settings.ai, ...patch } } }));
  const setSecret = (patch: (now: Answers) => Partial<Secrets>) => setAnswers((now) => ({ ...now, secrets: { ...now.secrets, ...patch(now) } }));

  const go = (by: 1 | -1) => setStep(STEPS[STEPS.indexOf(step) + by]!);
  const toSummary = () => {
    const found = answers.checkComputer ? readComputer() : null;
    setComputer(found);
    set({ slowComputer: !!found && isSlow(found) });
    setSkipped(null);
    setStep('summary');
  };

  const language = draft.usualLanguage;
  const oftenNot = answers.subtitles === 'often-not';
  // Videos that often have no subtitles are listened to, and their language is heard first.
  const shown = useBundle({ language, finder: oftenNot, native: draft.nativeLanguage, slow: draft.slowComputer, builtIn: usesBuiltInTranslator(draft) });
  // Speech for videos that usually have subtitles is offered, not ticked.
  const unticked = skipped ?? new Set(answers.subtitles === 'usually' ? ['speech'] : []);
  const wanted = shown.filter((item) => canDownload(item) && !unticked.has(item.id));
  const choose = (id: string, on: boolean) => setSkipped(new Set(on ? [...unticked].filter((one) => one !== id) : [...unticked, id]));
  const autoStartAsked = answers.sites.youtube && oftenNot;

  /** What's stored at the end: only what the setup asked about. */
  const store = () => {
    change({
      nativeLanguage: draft.nativeLanguage,
      usualLanguage: language,
      translator: draft.translator,
      ai: draft.ai,
      slowComputer: draft.slowComputer,
      ...(autoStartAsked && { autoTranscribe: answers.autoStart }),
      // Only for a language newly named: readings switched off since stay off.
      ...(language !== settings.usualLanguage && hasReadings(language) && { showReadings: true }),
    });
    // Only keys that were typed here: an emptied field never removes a stored one.
    const typed = answers.secrets;
    if (typed.anthropicApiKey && typed.anthropicApiKey !== secrets.anthropicApiKey) changeSecret({ anthropicApiKey: typed.anthropicApiKey });
    if (typed.openaiCompatibleApiKey && typed.openaiCompatibleApiKey !== secrets.openaiCompatibleApiKey) {
      changeSecret(typedKey('openaiCompatible', typed.openaiCompatibleApiKey, draft.ai.baseUrl));
    }
  };

  const finish = (download: boolean) => {
    setRefused(false);
    // An online service the viewer just chose needs access too; asked in the same prompt as the downloads.
    const origins = qualityOf(draft) === 'online' ? requiredOrigins(draft) : [];
    const asked = download ? downloadAll(wanted, origins) : origins.length ? browser.permissions.request({ origins }).catch(() => false) : Promise.resolve(true);
    void asked.then((granted) => {
      // Without downloading, a no only means the service isn't connected yet; Settings says so there.
      if (!granted && download) return setRefused(true);
      store();
      leave();
    });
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

  return (
    <>
      {step === 'read' && (
        <Card step={step} title="What do you want to read?">
          <Field label="Translations and explanations in" hint="Filled in from your browser.">
            <LanguagePicker label="Translations and explanations in" value={draft.nativeLanguage} onPick={(nativeLanguage) => set({ nativeLanguage })} />
          </Field>
          {buttons(() => go(1), () => (set({ nativeLanguage: settings.nativeLanguage }), go(1)))}
        </Card>
      )}

      {step === 'watch' && (
        <Card step={step} title="What will you watch?">
          <fieldset class="setup-group">
            <legend class="visually-hidden">Where you watch</legend>
            {(
              [
                ['youtube', 'YouTube'],
                ['streaming', 'Netflix, Disney+, Prime Video'],
                ['other', 'Other websites'],
              ] as const
            ).map(([site, name]) => (
              <Switch key={site} label={name} checked={answers.sites[site]} onChange={(on) => answer({ sites: { ...answers.sites, [site]: on } })} />
            ))}
          </fieldset>
          <fieldset class="setup-group">
            <legend class="field-label">Do they have subtitles?</legend>
            <div class="choices">
              <Choice name="subtitles" checked={answers.subtitles === 'usually'} onSelect={() => answer({ subtitles: 'usually' })} title="Usually" description="" />
              <Choice
                name="subtitles"
                checked={oftenNot}
                onSelect={() => answer({ subtitles: 'often-not' })}
                title="Often not"
                description="Glossa writes them from the sound, on this computer."
              />
            </div>
          </fieldset>
          <Field label="Mostly in one language?" hint="Optional. Names what to download now.">
            <LanguagePicker label="Mostly in one language?" value={language} onPick={(usualLanguage) => set({ usualLanguage })} />
          </Field>
          {language && (
            <button class="link" type="button" onClick={() => set({ usualLanguage: '' })}>
              Not sure, or several
            </button>
          )}
          {buttons(() => go(1), () => (answer({ subtitles: '' }), set({ usualLanguage: settings.usualLanguage }), go(1)))}
        </Card>
      )}

      {step === 'quality' && (
        <Card step={step} title="What matters more to you?">
          <QualityChoices
            settings={draft}
            secrets={answers.secrets}
            own={qualityOf(settings) === 'own'}
            choose={(quality) => set(quality === 'own' ? { translator: settings.translator, ai: settings.ai } : chooseQuality(draft, answers.secrets, quality))}
          >
            <AiServiceSetup
              ai={draft.ai}
              apiKey={answers.secrets.openaiCompatibleApiKey}
              usableKey={keyFor('openaiCompatible', answers.secrets, draft.ai.baseUrl)}
              changeAi={setAi}
              changeApiKey={(key) => setSecret((now) => typedKey('openaiCompatible', key, now.settings.ai.baseUrl))}
              anthropicKey={answers.secrets.anthropicApiKey}
              changeAnthropicKey={(anthropicApiKey) => setSecret(() => ({ anthropicApiKey }))}
            />
          </QualityChoices>
          {buttons(() => go(1), () => (set({ translator: settings.translator, ai: settings.ai }), go(1)))}
        </Card>
      )}

      {step === 'computer' && (
        <Card step={step} title="Shall Glossa check this computer?">
          <p>It looks at the processor, memory and graphics card as far as the browser tells, and suggests what fits them. Nothing about your computer is sent anywhere.</p>
          <div class="choices">
            <Choice name="computer" checked={answers.checkComputer} onSelect={() => answer({ checkComputer: true })} title="Check my computer" description="You can change every suggestion." />
            <Choice name="computer" checked={!answers.checkComputer} onSelect={() => answer({ checkComputer: false })} title="No, suggest the usual" description="Fine for most computers." />
          </div>
          {buttons(toSummary, () => (set({ slowComputer: settings.slowComputer }), setComputer(null), setSkipped(null), setStep('summary')))}
        </Card>
      )}

      {step === 'summary' && (
        <Card
          step={step}
          title={`Shown in ${languageName(draft.nativeLanguage)}, ${
            summaryOf(qualityOf(draft), draft)
          }`}
        >
          {computer && describeComputer(computer) && (
            <p class="muted small">
              Found: {describeComputer(computer)}.{draft.slowComputer && ' The small speech pack suits it better.'}
            </p>
          )}
          {shown.length > 0 && (
            <>
              <h2>Downloaded now</h2>
              <ItemList items={shown} skipped={unticked} choose={choose} />
            </>
          )}
          {!language && (
            <>
              <h2>Downloaded when Glossa knows the language</h2>
              <p class="muted small">
                {oftenNot ? 'Speech: the best pack for it, about 650 MB for Japanese or European languages. ' : ''}
                {usesBuiltInTranslator(draft) ? 'Translation: built in, a small download per language. ' : ''}
                Glossa asks before it downloads.
              </p>
            </>
          )}
          {autoStartAsked && (
            <Switch
              label="Start by itself on YouTube videos without subtitles"
              hint="Uses more battery."
              checked={answers.autoStart}
              onChange={(autoStart) => answer({ autoStart })}
            />
          )}
          {(answers.sites.other || answers.sites.streaming) && (
            <p class="muted small">
              On other websites, open the video, click Glossa’s toolbar button and choose <strong>Subtitles for the video on this page</strong>.
            </p>
          )}
          {qualityOf(draft) === 'gemma' && (
            <>
              <h2>Gemma</h2>
              <AppGemmaSetup />
            </>
          )}
          {qualityOf(draft) === 'online' && !hasKey(draft.ai, answers.secrets) && (
            <p class="muted small">No key yet, so nothing is translated. Go back to add it, or add it later in Settings.</p>
          )}
          {refused && <p class="error">Your browser didn’t allow all of the downloads. Press the button again and choose Allow.</p>}
          <div class="setup-buttons">
            <button class="button primary" type="button" onClick={() => finish(wanted.length > 0)}>
              {wanted.length > 0 ? 'Download and finish' : 'Finish'}
            </button>
            {wanted.length > 0 && (
              <button class="button" type="button" onClick={() => finish(false)}>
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
