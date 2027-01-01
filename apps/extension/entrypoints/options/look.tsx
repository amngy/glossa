import type { ComponentChildren } from 'preact';
import { OwnColors, StylePicker } from '@/components/StylePicker';
import { chooseStyle } from '@/components/overlay/subtitle-styles';
import { MAX_SUBTITLE_POSITION, type Settings } from '@/lib/settings';
import { Field, More, Section, Segments, Switch } from './field';

/** How the subtitles look: the same page in the extension and in the desktop app. */

const SIZES = [
  [0.8, 'Small'],
  [1, 'Normal'],
  [1.3, 'Large'],
  [1.6, 'Very large'],
] as const;

export function LookPage({
  settings,
  change,
  extra,
}: {
  settings: Settings;
  change: (patch: Partial<Settings>) => void;
  /** More switches that few people need, listed with the colours. */
  extra?: { about: string; used: boolean; children: ComponentChildren };
}) {
  const style = chooseStyle(settings.subtitleStyle);
  const ownSize = !SIZES.some(([size]) => size === settings.fontScale);
  const used = !!settings.textColor || !!settings.panelColor || settings.panelOpacity !== style.panelOpacity || settings.subtitlePosition > 0 || ownSize;
  return (
    <>
      <Section title="Subtitles">
        <StylePicker settings={settings} onChange={change} colors={false} />
        <Segments label="Size" name="size" value={settings.fontScale} options={SIZES} onChange={(fontScale) => change({ fontScale })} />
        <More about={`Your own colors, background, position, exact size${extra ? `, ${extra.about}` : ''}`} used={used || !!extra?.used}>
          {extra?.children}
          <OwnColors settings={settings} onChange={change} />
          <Field label={`Background: ${Math.round(settings.panelOpacity * 100)}%`} hint="How solid the panel behind the subtitles is.">
            <input type="range" min="0" max="1" step="0.02" value={settings.panelOpacity} onInput={(event) => change({ panelOpacity: Number(event.currentTarget.value) })} />
          </Field>
          <Field
            label={`Position: ${settings.subtitlePosition > 0 ? `raised ${Math.round(settings.subtitlePosition)}%` : 'bottom'}`}
            hint="Move the subtitles up if the video has its own in the picture. You can also drag them by the Glossa label above the line."
          >
            <input
              type="range"
              min="0"
              max={MAX_SUBTITLE_POSITION}
              step="1"
              value={settings.subtitlePosition}
              onInput={(event) => change({ subtitlePosition: Number(event.currentTarget.value) })}
            />
          </Field>
          <Field label={`Exact size: ${Math.round(settings.fontScale * 100)}%`} hint="Above 100%, the word card and the toolbar grow too.">
            <input type="range" min="0.6" max="1.8" step="0.1" value={settings.fontScale} onInput={(event) => change({ fontScale: Number(event.currentTarget.value) })} />
          </Field>
        </More>
      </Section>

      <Section title="Accessibility">
        <Switch
          label="High contrast"
          hint="Black and white instead of the style. Also on when your system asks for more contrast."
          checked={settings.highContrast}
          onChange={(highContrast) => change({ highContrast })}
        />
        <Field label="Screen reader" hint="Reads each new line by itself. It talks over the video, so “Pause after every line” helps.">
          <select value={settings.announceLines} onChange={(event) => change({ announceLines: event.currentTarget.value as Settings['announceLines'] })}>
            <option value="off">Don’t read new lines</option>
            <option value="original">Read each new line</option>
            <option value="translation">Read each new line’s translation</option>
          </select>
        </Field>
      </Section>
    </>
  );
}
