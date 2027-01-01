import { languageName } from '@glossa/core';
import { useEffect, useState } from 'preact/hooks';
import { LanguagePicker } from '@/components/LanguagePicker';
import { JAPANESE_READINGS, LANGUAGE_FINDER, PARAKEET_JAPANESE, PARAKEET_V3, PICTURE_READER, SPEECH_PACKS, VOICE_PACK } from '@/lib/packs';
import type { Settings } from '@/lib/settings';
import { usesBuiltInTranslator } from '@/lib/setup';
import { downloadLanguages } from '@/lib/setup-state';
import { LanguageDownloads } from './bundle';
import { More, Section } from './field';
import { useKept } from './kept';
import { PackRow, usePackInstalled } from './packs';

/**
 * What's downloaded, by language: those named in the setup, the one listened to last, and any added here. `from` is the
 * one a video page asked for.
 */
export function YourDownloads({ settings, from, translation }: { settings: Settings; from: string; translation?: boolean }) {
  const [added, setAdded] = useState('');
  const [known, setKnown] = useKept<string[]>('download-languages', []);
  useEffect(() => {
    void downloadLanguages.getValue().then(setKnown);
    return downloadLanguages.watch((now) => setKnown(now ?? []));
  }, []);
  const japanesePack = usePackInstalled(PARAKEET_JAPANESE);
  const dictionary = usePackInstalled(JAPANESE_READINGS);
  const older = usePackInstalled(PARAKEET_V3);
  const languages = [...new Set([from, added, settings.usualLanguage, settings.spokenLanguage, ...known, japanesePack || dictionary ? 'ja' : ''].filter(Boolean))];

  return (
    <Section title="Your downloads" intro="Each is fetched once, then works offline.">
      {languages.map((language) => (
        <div key={language} class="language-downloads">
          <h3>{languageName(language)}</h3>
          <LanguageDownloads
            language={language}
            native={settings.nativeLanguage}
            slow={settings.slowComputer}
            builtIn={usesBuiltInTranslator(settings)}
            only={translation && language === from ? 'translator' : undefined}
          />
        </div>
      ))}
      <PackRow pack={LANGUAGE_FINDER} />
      <div class="field">
        <span class="field-label">Add a language</span>
        <LanguagePicker label="Add a language" value="" onPick={setAdded} />
      </div>
      <h3>Extras</h3>
      <PackRow pack={VOICE_PACK} title="Extra voice" description="Reads words aloud when your computer has no voice for the language. 31, including Japanese, but not Chinese." />
      <PackRow pack={PICTURE_READER} title="Subtitle reader" description="Makes subtitles clickable that are part of the picture." />
      <More label="One by one" about="every speech pack and dictionary, to add or remove" used={false}>
        {SPEECH_PACKS.filter((pack) => pack !== PARAKEET_V3 || older).map((pack) => (
          <PackRow key={pack.id} pack={pack} />
        ))}
        <PackRow pack={JAPANESE_READINGS} />
      </More>
    </Section>
  );
}
