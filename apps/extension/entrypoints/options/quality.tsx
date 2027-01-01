import type { ComponentChildren } from 'preact';
import { keyFor, type Secrets, type Settings } from '@/lib/settings';
import { onWindows, qualityOf, type Quality } from '@/lib/setup';
import { Choice } from './field';

/** Whether the chosen online service has its key. */
export const hasKey = (ai: Settings['ai'], secrets: Secrets): boolean =>
  ai.provider === 'anthropic' ? !!secrets.anthropicApiKey : !!keyFor('openaiCompatible', secrets, ai.baseUrl);

/** "Free and private", Gemma or an online AI: one choice that stands for the translator and the AI settings. */
export function QualityChoices({
  settings,
  secrets,
  own,
  choose,
  appGemma,
  children,
}: {
  settings: Settings;
  secrets: Secrets;
  /** Offer to keep what was set up by hand. */
  own: boolean;
  choose: (quality: Quality) => void;
  /**
   * The extension's way to Gemma in the Windows app: `ask` for the browser's yes, and what's shown while it's chosen.
   * None in that app itself, whose own setup offers its Gemma among the downloads.
   */
  appGemma?: { ask: () => unknown; setup: ComponentChildren };
  /** Service and key, under "Best translations". */
  children: ComponentChildren;
}) {
  const quality = qualityOf(settings);
  return (
    <div class="choices">
      <Choice
        name="quality"
        checked={quality === 'private'}
        onSelect={() => choose('private')}
        title="Free and private"
        description="Nothing you watch goes to a translator or AI. Translations are weaker than an online AI’s, above all for Japanese."
      />
      {appGemma && (onWindows() || quality === 'gemma') && (
        <Choice
          name="quality"
          checked={quality === 'gemma'}
          onSelect={() => {
            // Firefox asks; it wants the click itself.
            void appGemma.ask();
            choose('gemma');
          }}
          title="Gemma on this PC"
          description="Free and private too, and translates much better than the built-in translator, above all Japanese. It also explains words. Needs Glossa’s Windows app, a download of 4.2 GB and a good graphics card."
        >
          {appGemma.setup}
        </Choice>
      )}
      <Choice
        name="quality"
        checked={quality === 'online'}
        onSelect={() => choose('online')}
        title="Best translations"
        description="An online AI translates and explains. Lines are sent to it. You need a key from it, and it may cost money."
      >
        {children}
        {!hasKey(settings.ai, secrets) && <p class="muted small">Without its key nothing is translated.</p>}
      </Choice>
      {own && <Choice name="quality" checked={quality === 'own'} onSelect={() => choose('own')} title="My own choices" description="What is set up under Advanced." />}
    </div>
  );
}
