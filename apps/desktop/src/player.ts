/** What the player needs from the system (src-tauri/src/media.rs). */
export interface MediaControls {
  /** Pauses whatever plays on the PC. False if nothing could be paused. */
  pause(): Promise<boolean>;
  resume(): Promise<void>;
  /** Whether something Glossa paused plays again, because the viewer pressed play in the app itself. */
  resumed(): Promise<boolean>;
}

/** How often to look whether the viewer pressed play in the app. */
const RESUMED_POLL_MS = 500;

/**
 * Stands in for the `<video>` element the overlay's controller follows, for sound that can come from any
 * app. Its time is simply the clock, in seconds since Glossa started: recognised lines carry clock times
 * too. Pausing stops that time, so the line on screen stays, and asks Windows to pause the app that plays;
 * playing jumps back to now.
 */
export class PcPlayer {
  readonly playbackRate = 1;
  private readonly epoch: number;
  private stoppedAt: number | null = null;
  /** Whether the app that plays was paused; null while that isn't known yet. */
  private mediaPaused: boolean | null = null;
  private lastPoll = 0;
  /** Changes with every pause and play, so a late answer about an earlier one is dropped. */
  private turn = 0;

  constructor(
    private readonly media: MediaControls,
    private readonly now: () => number = () => Date.now(),
  ) {
    this.epoch = now();
  }

  get paused(): boolean {
    return this.stoppedAt !== null;
  }

  /** The line on screen stays, but the app plays on because it can't be paused. */
  get onlyHeld(): boolean {
    return this.paused && this.mediaPaused === false;
  }

  get currentTime(): number {
    return this.stoppedAt ?? (this.now() - this.epoch) / 1000;
  }

  pause(): void {
    if (this.paused) return;
    this.stoppedAt = this.currentTime;
    this.mediaPaused = null;
    const turn = ++this.turn;
    void this.media.pause().then(
      (paused) => {
        if (turn === this.turn) this.mediaPaused = paused;
        // The viewer moved on before the app had paused.
        else if (paused && !this.paused) void this.media.resume().catch(() => {});
      },
      () => {
        if (turn === this.turn) this.mediaPaused = false;
      },
    );
  }

  /** Shows the time of an earlier line, paused. The sound itself can't go back. */
  showTime(seconds: number): void {
    this.pause();
    this.stoppedAt = seconds;
  }

  async play(): Promise<void> {
    if (!this.paused) return;
    const wasPaused = this.mediaPaused;
    this.goOn();
    if (wasPaused) await this.media.resume().catch(() => {});
  }

  private goOn(): void {
    this.turn++;
    this.stoppedAt = null;
    this.mediaPaused = null;
  }

  /** Call regularly: follows the app when the viewer presses play there. */
  poll(): void {
    if (!this.mediaPaused || this.now() - this.lastPoll < RESUMED_POLL_MS) return;
    this.lastPoll = this.now();
    const turn = this.turn;
    void this.media.resumed().then(
      (resumed) => {
        if (resumed && turn === this.turn) this.goOn();
      },
      () => {},
    );
  }
}
