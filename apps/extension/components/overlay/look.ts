import { useEffect, useState } from 'preact/hooks';
import type { Settings } from '@/lib/settings';
import { ownColors, SEE_THROUGH } from './subtitle-styles';

/** The word card and the toolbar grow with the subtitles, but don't shrink: their text is as small as it should get. */
export const controlScale = ({ fontScale }: Settings): number => Math.max(1, fontScale);

const moreContrast = globalThis.matchMedia?.('(prefers-contrast: more)');

/** The classes and variables on `.glossa-root` that follow from the viewer's settings, and from the system's for contrast. */
export function useLook(settings: Settings): { classes: string; style: Record<string, string> } {
  const [system, setSystem] = useState(!!moreContrast?.matches);
  useEffect(() => {
    const update = () => setSystem(!!moreContrast?.matches);
    moreContrast?.addEventListener('change', update);
    return () => moreContrast?.removeEventListener('change', update);
  }, []);
  const high = settings.highContrast || system;
  return lookOf(settings, high);
}

export function lookOf(settings: Settings, high: boolean): { classes: string; style: Record<string, string> } {
  const style = { '--glossa-solid': String(settings.panelOpacity), '--glossa-scale': String(controlScale(settings)) };
  // High contrast replaces the style and the viewer's own colours.
  if (high) return { classes: ' glossa-high-contrast', style };
  return {
    classes: ` glossa-style-${settings.subtitleStyle}${settings.panelOpacity < SEE_THROUGH ? ' glossa-see-through' : ''}`,
    style: { ...style, ...ownColors(settings) },
  };
}
