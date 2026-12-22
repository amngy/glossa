import type { AsrEvent } from '@/lib/asr';

/**
 * Keeps back what is said while the viewer reads a line and the app that plays couldn't be paused, so the
 * words under the mouse don't change. The line being spoken still gets to its end first.
 */
export class HeldEvents {
  private waiting: AsrEvent[] = [];

  /** Whether to show `event` now. If not, it's kept for `release`. */
  take(event: AsrEvent, holding: boolean, lineOpen: boolean): boolean {
    const speech = event.kind === 'partial' || event.kind === 'lines';
    if (!speech || (!holding && this.waiting.length === 0) || (lineOpen && this.waiting.length === 0)) return true;
    // Only the newest guess at a line matters.
    if (event.kind === 'partial' && this.waiting.at(-1)?.kind === 'partial') this.waiting.pop();
    this.waiting.push(event);
    return false;
  }

  /** Everything kept back, in order. */
  release(): AsrEvent[] {
    return this.waiting.splice(0);
  }
}
