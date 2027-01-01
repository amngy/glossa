import { baseLanguage } from '@glossa/core';
import { PAGE_INDEX, type WordPosition } from './state';

/** Languages written right to left, where the next word is on the left. */
const RIGHT_TO_LEFT = /^(ar|arc|ckb|dv|fa|he|iw|ku|ps|sd|ug|ur|yi)$/;

// Not the other text of a paused picture (from PAGE_INDEX down): keys move through the lines.
const wordsIn = (root: Element): HTMLElement[] => [...root.querySelectorAll<HTMLElement>('.glossa-word')].filter((word) => !(Number(word.dataset.cue) <= PAGE_INDEX));

export const positionOf = (word: HTMLElement): WordPosition => ({ cueIndex: Number(word.dataset.cue), start: Number(word.dataset.start) });

/** The word at this position. If its line is gone (a recognised line was finished, say), the closest one in the current line. */
export function findWord(root: Element, { cueIndex, start }: WordPosition): HTMLElement | undefined {
  const words = wordsIn(root);
  const inLine = words.filter((word) => positionOf(word).cueIndex === cueIndex);
  const candidates = inLine.length ? inLine : words.filter((word) => word.closest('.glossa-current'));
  return candidates.findLast((word) => positionOf(word).start <= start) ?? candidates[0];
}

/** The word closest to `from` in the row above or below, where long lines wrap or the previous line shows. */
function inNextRow(words: HTMLElement[], from: HTMLElement, down: boolean): HTMLElement | undefined {
  const box = from.getBoundingClientRect();
  const middle = (rect: DOMRect) => rect.left + rect.width / 2;
  let best: { word: HTMLElement; rowDistance: number; distance: number } | undefined;
  for (const word of words) {
    const rect = word.getBoundingClientRect();
    // From the bottom edges: readings make words of the same row differ in height at the top.
    const rowDistance = down ? rect.bottom - box.bottom : box.bottom - rect.bottom;
    if (rowDistance < box.height / 2) continue;
    const distance = Math.abs(middle(rect) - middle(box));
    const sameRow = best && Math.abs(rowDistance - best.rowDistance) < box.height / 2;
    if (!best || (sameRow ? distance < best.distance : rowDistance < best.rowDistance)) best = { word, rowDistance, distance };
  }
  return best?.word;
}

/** Where a key moves to from `from`; undefined if it isn't a key for moving, `from` itself at the end of the line. */
export function wordForKey(root: Element, from: HTMLElement, key: string, lang: string): HTMLElement | undefined {
  const words = wordsIn(root);
  const at = words.indexOf(from);
  const forward = RIGHT_TO_LEFT.test(baseLanguage(lang)) ? 'ArrowLeft' : 'ArrowRight';
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowRight':
      return words[at + (key === forward ? 1 : -1)] ?? from;
    case 'ArrowUp':
    case 'ArrowDown':
      return inNextRow(words, from, key === 'ArrowDown') ?? from;
    case 'Home':
      return words[0];
    case 'End':
      return words.at(-1);
    default:
      return undefined;
  }
}

/** `element`, or what has the focus in the overlay if that's where `element` is. The desktop app has no root around it. */
export function focusInside(root: ShadowRoot | null, element: EventTarget | null): EventTarget | null {
  return root && element === root.host ? (root.activeElement ?? element) : element;
}

/** Moves the focus from this part of the overlay to what had it before. */
export function giveFocusBack(root: ShadowRoot | null, before: Element | null, from: string): void {
  const focused = document.activeElement;
  const inOverlay = focusInside(root, focused);
  if (!(inOverlay instanceof HTMLElement) || !inOverlay.closest(from)) return; // the viewer moved it elsewhere
  // The site's player had it, usually: its shortcuts work on.
  if (before instanceof HTMLElement && before !== focused && before !== document.body) before.focus({ preventScroll: true });
  if (document.activeElement === focused) inOverlay.blur();
}
