export type MediaState = 'playing' | 'paused' | 'none';

/** What the player needs from the system (src-tauri/src/media.rs). */
export interface MediaControls {
  /** Pauses whatever plays on the PC. False if nothing could be paused. */
  pause(): Promise<boolean>;
  resume(): Promise<void>;
  /** Whether something Glossa paused plays again, because the viewer pressed play in the app itself. */
  resumed(): Promise<boolean>;
  /** Whether any app plays, or none does and one is paused. */
  state(): Promise<MediaState>;
  /** Which window or browser tab is in front; empty if it's Glossa. */
  inFront(): Promise<string>;
}

/** How often to look whether the viewer pressed pause or play in the app. */
const POLL_MS = 250;

/** Without the count of new messages that some pages put before their title, which changes by itself. */
const sameWindow = (a: string, b: string) => a.replace(/\(\d+\+?\) /, '') === b.replace(/\(\d+\+?\) /, '');

/**
 * Stands in for the `<video>` element the overlay's controller follows, for sound that can come from any
 * app. Its time is the clock, in seconds since Glossa started, without the time the app was paused, so a
 * sentence cut by a pause stays together. Pausing stops that time, so the line on screen stays, and asks
 * Windows to pause the app that plays. If the app can't be paused, playing jumps to now. It also stops while
 * the viewer has paused the app itself.
 */
export class PcPlayer {
  readonly playbackRate = 1;
  private epoch: number;
  private stoppedAt: number | null = null;
  /** The time when it was paused; `stoppedAt` can be an earlier line's. */
  private pausedTime = 0;
  /** Whether the app that plays was paused; null while that isn't known yet. */
  private mediaPaused: boolean | null = null;
  /** The viewer paused the app itself, not Glossa. */
  private pausedInApp = false;
  /** What was in front when the viewer paused the app. */
  private pausedIn = '';
  /** The viewer paused the app and went on to another window, where a line would be in the way. */
  away = false;
  /** An app was seen playing since the last pause. */
  private sawPlaying = false;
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

  /** The time at which the app itself stopped, or null while it plays. */
  get appStoppedAt(): number | null {
    return this.paused && this.mediaPaused ? this.pausedTime : null;
  }

  get currentTime(): number {
    return this.stoppedAt ?? (this.now() - this.epoch) / 1000;
  }

  pause(): void {
    if (this.paused) return;
    this.stoppedAt = this.pausedTime = this.currentTime;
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
    if (this.mediaPaused) this.epoch = this.now() - this.pausedTime * 1000;
    this.stoppedAt = null;
    this.mediaPaused = null;
    this.pausedInApp = false;
    this.away = false;
    this.sawPlaying = false;
  }

  /** Call regularly: follows the app when the viewer presses pause or play there. */
  poll(): void {
    if ((this.paused && !this.mediaPaused) || this.now() - this.lastPoll < POLL_MS) return;
    this.lastPoll = this.now();
    const turn = this.turn;
    if (this.paused && !this.pausedInApp) {
      void this.media.resumed().then(
        (resumed) => {
          if (resumed && turn === this.turn) this.goOn();
        },
        () => {},
      );
      return;
    }
    void Promise.all([this.media.state(), this.media.inFront()]).then(
      ([state, inFront]) => {
        if (turn !== this.turn) return;
        if (this.paused) {
          if (state !== 'paused') this.goOn();
          else if (inFront) {
            this.pausedIn ||= inFront;
            this.away = !sameWindow(this.pausedIn, inFront);
          }
        } else if (state === 'playing') this.sawPlaying = true;
        else if (state === 'paused' && this.sawPlaying) {
          this.turn++;
          this.stoppedAt = this.pausedTime = this.currentTime;
          this.mediaPaused = true;
          this.pausedInApp = true;
          this.pausedIn = inFront;
        }
      },
      () => {},
    );
  }
}
