import { JAPANESE_READINGS } from '@/lib/packs';
import type { Settings } from '@/lib/settings';
import { Section, Segments, Switch } from './field';
import { LookPage } from './look';
import { PackRow } from './packs';

/** How the subtitles behave while watching, and how they look. */
export function SubtitlesPage({ settings, change }: { settings: Settings; change: (patch: Partial<Settings>) => void }) {
  return (
    <>
      <Section title="While you watch">
        <Segments
          label="Translation under each line"
          name="translation-display"
          value={settings.translationDisplay}
          options={[
            ['show', 'Show'],
            ['blur', 'Blur until I point at it'],
            ['hide', 'Hide'],
          ]}
          onChange={(translationDisplay) => change({ translationDisplay })}
        />
        <Switch label="Pause while the mouse is over the subtitles" checked={settings.pauseOnHover} onChange={(pauseOnHover) => change({ pauseOnHover })} />
        <Switch label="Pause after every line" checked={settings.autoPause} onChange={(autoPause) => change({ autoPause })} />
        <Switch
          label="Show how Chinese and Japanese words are read"
          hint="Pinyin over Chinese, furigana or romaji over Japanese."
          checked={settings.showReadings}
          onChange={(showReadings) => change({ showReadings })}
        />
        {settings.showReadings && (
          <div class="nested">
            <Segments
              label="For Japanese"
              name="japanese-readings"
              value={settings.japaneseReadings}
              options={[
                ['kana', 'Furigana'],
                ['romaji', 'Romaji'],
              ]}
              onChange={(japaneseReadings) => change({ japaneseReadings })}
            />
            <PackRow pack={JAPANESE_READINGS} title="Japanese dictionary" description="Needed for Japanese, not for Chinese." />
          </div>
        )}
      </Section>
      <LookPage
        settings={settings}
        change={change}
        extra={{
          about: 'word underlines',
          used: !settings.wordMeaning || settings.markNewWords,
          children: (
            <>
              <Switch label="Show the meaning under the word I pick" checked={settings.wordMeaning} onChange={(wordMeaning) => change({ wordMeaning })} />
              <Switch label="Underline words I haven’t saved or marked as known" checked={settings.markNewWords} onChange={(markNewWords) => change({ markNewWords })} />
            </>
          ),
        }}
      />
    </>
  );
}
