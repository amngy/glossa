import { readFileSync } from 'node:fs';
import { contrast, mixColors, toRgb } from '@glossa/core';
import { describe, expect, it } from 'vitest';
import { lookOf } from '@/components/overlay/look';
import { chooseStyle, ownColors, SUBTITLE_STYLES } from '@/components/overlay/subtitle-styles';
import { DEFAULT_SETTINGS, type SubtitleStyle } from '@/lib/settings';

const css = readFileSync(new URL('../../extension/components/overlay/style.css', import.meta.url), 'utf8');
const block = (selector: string) => css.slice(css.indexOf(`${selector} {`)).split('}')[0]!;
const variables = (selector: string) => Object.fromEntries([...block(selector).matchAll(/(--glossa-[\w-]+): ([^;]+);/g)].map((m) => [m[1]!, m[2]!]));
const hex = (value: string) => (/^#...$/.test(value) ? value.replace(/\w/g, '$&$&') : value);

const styles = Object.keys(SUBTITLE_STYLES) as SubtitleStyle[];
const colorsOf = (style: SubtitleStyle) => ({ ...variables('.glossa-root'), ...(style === 'marble' ? {} : variables(`.glossa-style-${style}`)) }) as Record<string, string>;

describe('subtitle styles', () => {
  it.each(styles)('%s has the same two main colours in style.css', (style) => {
    const colors = colorsOf(style);
    expect(hex(colors['--glossa-text']!)).toBe(SUBTITLE_STYLES[style].text);
    expect(colors['--glossa-panel-color']).toBe(toRgb(SUBTITLE_STYLES[style].panel).join(' '));
  });

  it.each(styles.filter((style) => SUBTITLE_STYLES[style].background > 0))('%s can be read over a white and a black picture', (style) => {
    const { panel, background } = SUBTITLE_STYLES[style];
    const colors = colorsOf(style);
    for (const picture of ['#ffffff', '#000000']) {
      const current = mixColors(panel, picture, background);
      const previous = mixColors(panel, picture, background * 0.935);
      for (const name of ['text', 'translation', 'gloss', 'provisional', 'meaning']) {
        expect(contrast(hex(colors[`--glossa-${name}`]!), current), `${name} on ${picture}`).toBeGreaterThanOrEqual(4.5);
      }
      for (const name of ['text-previous', 'translation-previous']) {
        expect(contrast(hex(colors[`--glossa-${name}`]!), previous), `${name} on ${picture}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(hex(colors['--glossa-picked']!), hex(colors['--glossa-picked-text']!))).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps any own colours readable', () => {
    const picks = ['', '#000000', '#ffffff', '#808080', '#ff0000', '#ffff00', '#0000ff', '#00a060'];
    for (const subtitleStyle of styles) {
      for (const textColor of picks) {
        for (const panelColor of picks) {
          const own = ownColors({ subtitleStyle, textColor, panelColor, panelOpacity: 1 });
          const panel = panelColor || SUBTITLE_STYLES[subtitleStyle].panel;
          for (const name of ['text', 'text-previous', 'translation', 'translation-previous', 'gloss', 'provisional', 'meaning']) {
            const color = own[`--glossa-${name}`];
            if (color) expect(contrast(color, panel), `${name}: ${textColor} on ${panel}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });

  it('allows for a dark picture behind a light panel', () => {
    const own = ownColors({ subtitleStyle: 'glass', textColor: '#ffe27a', panelColor: '#f6efe0', panelOpacity: 0.7 });
    expect(contrast(own['--glossa-text']!, mixColors('#f6efe0', '#000000', 0.7))).toBeGreaterThanOrEqual(4.5);
  });

  it('leaves the default look and High contrast alone', () => {
    expect(ownColors(DEFAULT_SETTINGS)).toEqual({});
    expect(lookOf(DEFAULT_SETTINGS, false).classes).toBe(' glossa-style-marble');
    const own = { ...DEFAULT_SETTINGS, ...chooseStyle('papyrus'), panelColor: '#ff0000' };
    expect(lookOf(own, true)).toEqual({ classes: ' glossa-high-contrast', style: { '--glossa-solid': '0.96', '--glossa-scale': '1' } });
  });
});
