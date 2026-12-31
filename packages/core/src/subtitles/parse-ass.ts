import { cleanCueText, cut } from './clean';
import { mergeOverlappingCues } from './overlaps';
import { parseTimestamp } from './parse-text';
import type { Cue } from './types';

/**
 * Parses the dialogue of an ASS/SSA file (Crunchyroll's format). Override tags ("{\i1}") are dropped and
 * "\N" becomes a line break. Signs (lines placed with \pos or \move, or styled "Sign" or "…Title") and
 * vector drawings (\p1) are skipped: they translate on-screen text, not speech.
 */
export function parseAssSubtitles(input: string): Cue[] {
  const cues: Cue[] = [];
  let section = '';
  // Where each field is in a line; -1 if the file doesn't have it.
  let at = { text: -1, start: -1, end: -1, style: -1 };
  for (const raw of input.replace(/^﻿/, '').split(/\r\n?|\n/)) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      section = line.toLowerCase();
      continue;
    }
    if (section !== '[events]') continue;
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const kind = line.slice(0, colon).toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (kind === 'format') {
      const format = value.split(',').map((field) => field.trim().toLowerCase());
      at = { text: format.indexOf('text'), start: format.indexOf('start'), end: format.indexOf('end'), style: format.indexOf('style') };
      continue;
    }
    if (kind !== 'dialogue' || at.text === -1) continue;

    // Text is the last field and may contain commas.
    const fields = value.split(',');
    const text = fields.slice(at.text).join(',');
    const start = parseTimestamp(fields[at.start] ?? '');
    const end = parseTimestamp(fields[at.end] ?? '');
    if (start === null || end === null || end <= start) continue;
    if (/\{[^{}]*\\(pos|move)\(|\{[^{}]*\\p[1-9]/.test(text) || /sign|title/i.test(fields[at.style] ?? '')) continue;

    const plain = cleanCueText(
      cut(text, /\{/g, /\}/g)
        .replace(/\\[Nn]/g, '\n')
        .replace(/\\h/g, ' '),
    );
    if (plain) cues.push({ start, end, text: plain });
  }
  return mergeOverlappingCues(cues.sort((a, b) => a.start - b.start));
}
