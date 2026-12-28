import { endsSentence, joinRows, startsSpeaker } from '../asr/sentences';
import type { Cue } from './types';

/** Longest pause (seconds) inside one sentence. */
const MAX_GAP = 1;

/** Whether nothing says that the sentence of line `i` ends there. */
function goesOn(cues: readonly Cue[], i: number): boolean {
  const cue = cues[i];
  const next = cues[i + 1];
  return !!cue && !!next && !endsSentence(cue.text) && next.start - cue.end < MAX_GAP && !startsSpeaker(next.text) && !joinRows(cue.text).includes('\n');
}

/**
 * Whether a line is only part of a sentence, or may be: in a track without full stops, every line may. Such a line is
 * translated by itself. The viewer reads its translation next to it, and a sentence translated as a whole says things
 * in another order: "In today's episode," got the words of the lines after it.
 */
export function isPartOfSentence(cues: readonly Cue[], index: number): boolean {
  return goesOn(cues, index) || goesOn(cues, index - 1);
}
