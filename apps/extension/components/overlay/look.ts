import { useEffect, useState } from 'preact/hooks';
import type { Settings } from '@/lib/settings';

/** The word card and the toolbar grow with the subtitles, but don't shrink: their text is as small as it should get. */
export const controlScale = ({ fontScale }: Settings): number => Math.max(1, fontScale);

/** Below this the panel hardly helps, so the text gets a dark edge. */
const SEE_THROUGH = 0.7;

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
  return {
    classes: `${high ? ' glossa-high-contrast' : ''}${!high && settings.panelOpacity < SEE_THROUGH ? ' glossa-see-through' : ''}`,
    style: { '--glossa-solid': String(settings.panelOpacity), '--glossa-scale': String(controlScale(settings)) },
  };
}
