import { browser } from '#imports';
import { languageName } from '@glossa/core';
import { useEffect } from 'preact/hooks';
import { LanguagePicker } from '@/components/LanguagePicker';
import { LANGUAGE_FINDER, PARAKEET_EUROPEAN, PARAKEET_JAPANESE, PARAKEET_V3, PICTURE_READER, SPEECH_PACKS, understands, WHISPER_BASE } from '@/lib/packs';
import type { Settings } from '@/lib/settings';
import { clearTranscripts, MAX_TRANSCRIPTS, watchTranscriptCount } from '@/lib/transcript-store';
import { Field, More, Section, Switch } from './field';
import { useKept } from './kept';
import { ChromeSpeechSetup, PackRow, usePackInstalled } from './packs';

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

/** What to download for one language: the most accurate pack, and a small one beside it. */
function PacksFor({ language }: { language: string }) {
  const name = languageName(language);
  const best = [PARAKEET_EUROPEAN, PARAKEET_JAPANESE].find((pack) => understands(pack, language));
  const bestInstalled = usePackInstalled(best ?? WHISPER_BASE);
  const smallInstalled = usePackInstalled(WHISPER_BASE);
  const olderInstalled = usePackInstalled(best?.replaces ?? WHISPER_BASE) && !!best?.replaces;
  const ready = bestInstalled || olderInstalled || smallInstalled;
  return (
    <>
      {ready && <p class="ok">Ready for {name}. Open a video and press “Transcribe this video’s audio” in Glossa’s toolbar button.</p>}
      {best && (
        <PackRow
          pack={best}
          title={`Best for ${name}`}
          description={`Makes the fewest mistakes. Uses up to 1.8 GB of memory while it runs.${best === PARAKEET_EUROPEAN ? ' Also knows 24 other European languages.' : ''}`}
        />
      )}
      {(!best || !(bestInstalled || olderInstalled) || smallInstalled) && (
        <PackRow
          pack={WHISPER_BASE}
          title={best ? 'Smaller download' : `For ${name}`}
          description={best ? 'Makes more mistakes, but fits a slower computer. Knows nearly every language.' : 'Knows nearly every language.'}
        />
      )}
    </>
  );
}

/** `heard`: the language of a video that Glossa opened this page for. */
export function SpeechPage({ settings, change, heard }: { settings: Settings; change: (patch: Partial<Settings>) => void; heard?: string }) {
  const language = heard || settings.spokenLanguage;
  const best = [PARAKEET_EUROPEAN, PARAKEET_JAPANESE].find((pack) => language && understands(pack, language));
  // The older European pack isn't offered: its row is the one of the pack that replaces it.
  const others = SPEECH_PACKS.filter((pack) => pack !== PARAKEET_V3 && (!language || (pack !== best && pack !== WHISPER_BASE)));
  // The list never changes, so the hooks run in the same order each time.
  const installed = SPEECH_PACKS.filter((pack) => usePackInstalled(pack));
  const used =
    others.some((pack) => installed.includes(pack) || (!!pack.replaces && installed.includes(pack.replaces))) ||
    settings.lookAhead || settings.chromeSpeech || !settings.translatePrevious || (settings.translator === 'ai' && settings.sourceGloss !== 'pending');
  return (
    <>
      <Section title="Subtitles in the picture" intro="For videos whose subtitles are part of the image. Glossa reads them and makes the words clickable.">
        <PackRow pack={PICTURE_READER} />
      </Section>
      <Section title="Videos without subtitles" intro="Glossa can write the subtitles from the sound, on this computer. It needs one download for the language, and works offline afterwards.">
        <Field label="Language spoken in the videos">
          <LanguagePicker label="Language spoken in the videos" value={settings.spokenLanguage} onPick={(spokenLanguage) => change({ spokenLanguage })} detect />
        </Field>
        {language ? (
          <PacksFor language={language} />
        ) : (
          <>
            <PackRow pack={LANGUAGE_FINDER} title="To detect the language" description="Listens for a few seconds of speech. When it hears a language that needs a download, the video shows it." />
            <p class="muted">Or choose a language to see what it needs.</p>
          </>
        )}
      </Section>

      <More about="Lines ahead of time, word order, other downloads" used={used}>
        <h3>Lines ahead of time</h3>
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

        <h3>Translating speech</h3>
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

        {browser.offscreen && (
          <>
            <h3>Other ways to recognise speech</h3>
            <ChromeSpeechSetup enabled={settings.chromeSpeech} language={language} onToggle={(chromeSpeech) => change({ chromeSpeech })} />
          </>
        )}

        <h3>Other downloads</h3>
        {others.map((pack) => (
          <PackRow key={pack.id} pack={pack} />
        ))}

        <h3>Saved transcripts</h3>
        <SavedTranscripts />
      </More>
    </>
  );
}
