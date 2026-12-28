import { mixColors, readableOn, strongestOn, toRgb } from '@glossa/core';
import type { Settings, SubtitleStyle } from '@/lib/settings';

/**
 * The looks to choose from. Their colours are in style.css (`.glossa-style-…`); `text` and `panel` repeat the two
 * that the viewer's own colours are worked out from. Choosing a style also sets Background to its `background`.
 */
export const SUBTITLE_STYLES: Record<SubtitleStyle, { label: string; background: number; text: string; panel: string }> = {
  marble: { label: 'Marble', background: 0.92, text: '#ffffff', panel: '#08122c' },
  glass: { label: 'Glass', background: 0.7, text: '#ffffff', panel: '#0c0d10' },
  cinema: { label: 'Cinema', background: 0, text: '#ffffff', panel: '#000000' },
  papyrus: { label: 'Papyrus', background: 0.96, text: '#2a1f14', panel: '#f6efe0' },
  vase: { label: 'Vase', background: 0.9, text: '#f3cfae', panel: '#120c09' },
};

/** With a fainter panel than this, the text gets an edge. */
export const SEE_THROUGH = 0.7;

/** What changes when the viewer picks a style: all of its look, so it always comes out as its picture shows it. */
export const chooseStyle = (subtitleStyle: SubtitleStyle): Pick<Settings, 'subtitleStyle' | 'panelOpacity' | 'textColor' | 'panelColor'> => ({
  subtitleStyle,
  panelOpacity: SUBTITLE_STYLES[subtitleStyle].background,
  textColor: '',
  panelColor: '',
});

/**
 * The variables of style.css that follow from the viewer's own text and panel colour. The other colours are worked
 * out from those two, and all are made lighter or darker where they couldn't be read on the panel, even with the
 * worst picture shining through it.
 */
export function ownColors({ subtitleStyle, textColor, panelColor, panelOpacity }: Pick<Settings, 'subtitleStyle' | 'textColor' | 'panelColor' | 'panelOpacity'>): Record<string, string> {
  if (!textColor && !panelColor) return {};
  const style = SUBTITLE_STYLES[subtitleStyle];
  const panel = panelColor || style.panel;
  const end = strongestOn(panel);
  // Below SEE_THROUGH the text has an edge in the panel's shade, so it needn't rely on the panel alone.
  const behind = mixColors(panel, end, Math.max(panelOpacity, SEE_THROUGH));
  const readable = (color: string, ratio?: number) => readableOn(color, behind, ratio, end);
  const text = readable(textColor || style.text);
  const fainter = (share: number) => readable(mixColors(text, panel, share));
  const colors: Record<string, string> = {
    '--glossa-text': text,
    '--glossa-text-previous': fainter(0.66),
    '--glossa-translation': fainter(0.82),
    '--glossa-translation-previous': fainter(0.64),
    '--glossa-gloss': fainter(0.74),
    '--glossa-provisional': fainter(0.7),
  };
  if (!panelColor) return colors;

  const onDark = end === '#ffffff';
  return {
    ...colors,
    '--glossa-panel-color': toRgb(panel).join(' '),
    '--glossa-edge': onDark ? '#000' : '#fff',
    '--glossa-hover': onDark ? 'rgb(255 255 255 / 0.24)' : 'rgb(0 0 0 / 0.14)',
    '--glossa-accent-light': readable(onDark ? '#9dbcff' : '#1746b0'),
    '--glossa-saved': readable(onDark ? '#ff7a62' : '#c22f19', 3),
    '--glossa-meaning': readable(onDark ? '#ffb3a3' : '#a8290f'),
    '--glossa-picked': onDark ? '#f4f6f7' : '#1746b0',
    '--glossa-picked-text': onDark ? '#1746b0' : '#fff',
  };
}
