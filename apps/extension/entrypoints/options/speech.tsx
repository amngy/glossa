import { browser } from '#imports';
import { useEffect } from 'preact/hooks';
import { LanguagePicker } from '@/components/LanguagePicker';
import type { Settings } from '@/lib/settings';
import { clearTranscripts, MAX_TRANSCRIPTS, watchTranscriptCount } from '@/lib/transcript-store';
import { Field, Section, Switch } from './field';
import { useKept } from './kept';
import { ChromeSpeechSetup } from './packs';

function SavedTranscripts() {
  const [count, setCount] = useKept('transcripts', 0);
  useEffect(() => watchTranscriptCount(setCount), []);
  return (
    <div class="row">
      <span class="muted small">
        Lines written from YouTube videos are kept in this browser for the last {MAX_TRANSCRIPTS} videos, so watching again shows them at once.
      </span>
      <button
        class="button"
        disabled={count === 0}
        onClick={() => {
          if (confirm(`Delete the saved transcripts of ${count} videos?`)) void clearTranscripts();
        }}
      >
        Delete saved transcripts ({count})
      </button>
    </div>
  );
}

/** The advanced settings for videos without subtitles. Their downloads are under "Your downloads". */
export function SpeechSettings({ settings, change }: { settings: Settings; change: (patch: Partial<Settings>) => void }) {
  const language = settings.spokenLanguage;
  return (
    <Section title="Videos without subtitles">
      <Field label="Language spoken in the videos">
        <LanguagePicker label="Language spoken in the videos" value={language} onPick={(spokenLanguage) => change({ spokenLanguage })} detect />
      </Field>
      <Switch
        label="Write lines before they’re spoken (experimental)"
        hint="Works on YouTube, and on pages that play a plain video file."
        checked={settings.lookAhead}
        onChange={(lookAhead) => change({ lookAhead })}
      />
      {settings.lookAhead && (
        <>
          <Switch
            label="Pause for a moment when the next line isn’t ready"
            hint="1.5 seconds at most."
            checked={settings.waitForLines}
            onChange={(waitForLines) => change({ waitForLines })}
          />
          <Field label="Play live streams" hint="A delay gives Glossa sound to read ahead.">
            <select value={settings.liveDelay} onChange={(event) => change({ liveDelay: Number(event.currentTarget.value) })}>
              <option value={0}>Without a delay</option>
              <option value={10}>10 seconds late</option>
              <option value={20}>20 seconds late</option>
              <option value={30}>30 seconds late</option>
            </select>
          </Field>
        </>
      )}
      <Switch
        label="Translate the line before too"
        hint="It stays above the current line."
        checked={settings.translatePrevious}
        onChange={(translatePrevious) => change({ translatePrevious })}
      />
      {/* Only an AI model translates the pieces well enough. */}
      {settings.translator === 'ai' && (
        <Field
          label="Word-by-word translation for Japanese, Korean and Hindi"
          hint="These languages put the verb last, so the full translation comes only when the sentence ends."
        >
          <select value={settings.sourceGloss} onChange={(event) => change({ sourceGloss: event.currentTarget.value as Settings['sourceGloss'] })}>
            <option value="pending">Until the full translation is there</option>
            <option value="always">Always</option>
            <option value="off">Never</option>
          </select>
        </Field>
      )}
      {browser.offscreen && <ChromeSpeechSetup enabled={settings.chromeSpeech} language={language} onToggle={(chromeSpeech) => change({ chromeSpeech })} />}
      <SavedTranscripts />
    </Section>
  );
}
