import type { Cue } from './types';

function timestamp(seconds: number): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor(ms / 60000) % 60;
  const s = Math.floor(ms / 1000) % 60;
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

/**
 * Writes cues as a WebVTT file, e.g. to save a transcript. Blank lines inside a cue would end it, so
 * they're dropped, and "-->" would read as a timing line, so it's spaced out. Empty cues are left out.
 */
export function formatWebVtt(cues: readonly Cue[]): string {
  const clean = (text: string) =>
    text
      .replace(/-->/g, '- ->')
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .join('\n');
  const blocks = cues
    .map((cue) => {
      const text = clean(cue.text);
      return text && `${timestamp(cue.start)} --> ${timestamp(Math.max(cue.end, cue.start))}\n${text}`;
    })
    .filter(Boolean);
  return `WEBVTT\n\n${blocks.join('\n\n')}\n`;
}
