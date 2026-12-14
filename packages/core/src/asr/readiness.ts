/**
 * The readiness pause (#44): with look-ahead transcription, lines are usually ready seconds before they're
 * spoken. When one isn't (just after a start or a seek, or when recognition falls behind), playback waits
 * briefly for it instead of showing the speech without a line. The wait is capped, so a slow model never
 * stalls the video; after a wait that ran out, the next one comes only once the lines have caught up or
 * `cooldown` seconds of video have played.
 */
export interface ReadinessOptions {
  /** Longest wait, in milliseconds. */
  maxWait?: number;
  /** Seconds of video after a wait that ran out before the next wait. */
  cooldown?: number;
}

export type ReadinessAction = 'pause' | 'resume' | null;

export class ReadinessGate {
  private readonly maxWait: number;
  private readonly cooldown: number;
  /** When the current wait started (ms), or null when not waiting. */
  private waitingSince: number | null = null;
  /** No new wait before this video time, after a wait ran out; reset once the lines catch up. */
  private quietUntil = -Infinity;
  private quietFrom = -Infinity;

  constructor({ maxWait = 1500, cooldown = 10 }: ReadinessOptions = {}) {
    this.maxWait = maxWait;
    this.cooldown = cooldown;
  }

  get waiting(): boolean {
    return this.waitingSince !== null;
  }

  /**
   * Call every frame. `now` in ms, `time` the video's time, `ready` whether the line ahead is ready,
   * `playing` whether the video plays. Says whether to pause the video for a line, or to play it again.
   */
  update(now: number, time: number, ready: boolean, playing: boolean): ReadinessAction {
    // The viewer moved back before the quiet stretch, or the lines caught up: waits are allowed again.
    if (ready || time < this.quietFrom) this.quietUntil = this.quietFrom = -Infinity;
    if (this.waitingSince !== null) {
      // The viewer pressed play during the wait: leave it to them for a while.
      if (playing) {
        this.waitingSince = null;
        this.quiet(time);
        return null;
      }
      if (ready) {
        this.waitingSince = null;
        return 'resume';
      }
      if (now - this.waitingSince >= this.maxWait) {
        this.waitingSince = null;
        this.quiet(time);
        return 'resume';
      }
      return null;
    }
    if (playing && !ready && time >= this.quietUntil) {
      this.waitingSince = now;
      return 'pause';
    }
    return null;
  }

  /** Forgets a wait in progress, e.g. when the viewer paused or the track changed. Doesn't play the video. */
  cancel(): void {
    this.waitingSince = null;
  }

  private quiet(time: number): void {
    this.quietFrom = time - 1;
    this.quietUntil = time + this.cooldown;
  }
}
