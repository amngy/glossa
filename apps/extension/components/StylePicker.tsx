import '@/components/overlay/style.css';
import './style-picker.css';
import { lookOf } from '@/components/overlay/look';
import { chooseStyle, SUBTITLE_STYLES } from '@/components/overlay/subtitle-styles';
import { DEFAULT_SETTINGS, type Settings, type SubtitleStyle } from '@/lib/settings';

const TEXT_COLORS = { White: '#ffffff', Yellow: '#ffe27a', Green: '#b5e48c', Teal: '#8fe0d6', Pink: '#f7b2c4' };
const PANEL_COLORS = { Black: '#000000', Navy: '#08122c', Grey: '#2b2b2e', Brown: '#2a1a12', Cream: '#f6efe0' };

/** A line in the given settings' look, over something bright and something dark. */
function Preview({ settings }: { settings: Settings }) {
  const look = lookOf({ ...settings, fontScale: 1 }, false);
  return (
    <span class="style-preview" aria-hidden="true">
      <span class={`glossa-root${look.classes}`} style={{ '--glossa-font-size': '15px', ...look.style }}>
        <span class="glossa-subs">
          <span class="glossa-current">
            <span class="glossa-line">Guten Abend!</span>
            <span class="glossa-translation">Good evening!</span>
          </span>
        </span>
      </span>
    </span>
  );
}

function ColorChoice({ label, own, value, colors, onChange }: {
  label: string;
  /** The style's own color. */
  own: string;
  value: string;
  colors: Record<string, string>;
  onChange: (color: string) => void;
}) {
  const custom = value !== '' && !Object.values(colors).includes(value);
  return (
    <div class="style-colors" role="group" aria-label={label}>
      <span class="field-label">{label}</span>
      <div class="style-swatches">
        <button type="button" class="style-own" aria-pressed={value === ''} onClick={() => onChange('')}>
          <span class="style-swatch" style={{ background: own }} />
          Style’s own
        </button>
        {Object.entries(colors).map(([name, color]) => (
          <button key={color} type="button" class="style-swatch" style={{ background: color }} title={name} aria-label={name} aria-pressed={value === color} onClick={() => onChange(color)} />
        ))}
        <label class={`style-any${custom ? ' style-any-on' : ''}`}>
          <input type="color" value={value || own} onInput={(event) => onChange(event.currentTarget.value)} />
          Any color
        </label>
      </div>
    </div>
  );
}

interface PickerProps {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
}

/** The viewer's own colors, instead of the style's. */
export function OwnColors({ settings, onChange }: PickerProps) {
  const style = SUBTITLE_STYLES[settings.subtitleStyle];
  /** A panel color would do nothing with no panel, as in Cinema. */
  const choosePanel = (panelColor: string) => onChange(panelColor && settings.panelOpacity === 0 ? { panelColor, panelOpacity: 0.8 } : { panelColor });
  return (
    <>
      <ColorChoice label="Text" own={style.text} value={settings.textColor} colors={TEXT_COLORS} onChange={(textColor) => onChange({ textColor })} />
      <ColorChoice label="Panel" own={style.panel} value={settings.panelColor} colors={PANEL_COLORS} onChange={choosePanel} />
      <p class="muted field-hint">
        Glossa makes a color lighter or darker if it can’t be read on the panel. Picking a style brings its own colors back.
      </p>
    </>
  );
}

/** Picks the look of the subtitle lines, with the viewer's own colors folded away unless the page has its own place for them. */
export function StylePicker({ settings, onChange, colors = true }: PickerProps & { colors?: boolean }) {
  const styles = Object.entries(SUBTITLE_STYLES) as [SubtitleStyle, (typeof SUBTITLE_STYLES)[SubtitleStyle]][];
  return (
    <>
      <fieldset class="styles">
        <legend class="field-label">Style</legend>
        {styles.map(([id, { label }]) => {
          const chosen = id === settings.subtitleStyle;
          return (
            <label key={id} class="style">
              {/* The chosen one shows the viewer's own changes too. */}
              <Preview settings={chosen ? settings : { ...DEFAULT_SETTINGS, ...chooseStyle(id) }} />
              <span class="style-name">
                <input type="radio" name="subtitle-style" checked={chosen} onChange={() => onChange(chooseStyle(id))} />
                {label}
              </span>
            </label>
          );
        })}
      </fieldset>
      {colors && (
        <details class="style-own-colors">
          <summary>Your own colors</summary>
          <OwnColors settings={settings} onChange={onChange} />
        </details>
      )}
    </>
  );
}
