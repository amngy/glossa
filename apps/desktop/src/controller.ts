import { findActiveCueIndex, findCueIndexAtOrBefore } from '@glossa/core';
import { SubtitleController } from '@/components/overlay/controller';
import type { AsrEvent } from '@/lib/asr';
import { HeldEvents } from './held';
import { PcPlayer, type MediaControls } from './player';
import { openHistoryWindow } from './windows';

/** The toolbar stays this long after the mouse last moved near the subtitles. */
const POINTER_IDLE_MS = 2500;
/** The mouse brings up the toolbar only this long after the last line: Glossa lies over everything on the screen. */
const RECENT_LINE_MS = 30_000;
/** A message (an error, why listening stopped) shows this long by itself. */
const MESSAGE_MS = 12_000;
/** As long as SubtitleController waits before the mouse counts as gone, and a little more. */
const LEAVE_MS = 350;

/** Room for the taskbar, or a player's controls, below the subtitles. */
function controlsAllowance(height: number): number {
  return Math.round(Math.max(48, height * 0.08));
}

/**
 * Shows Glossa over anything that plays on the PC. The lines come from its sound (src-tauri/src/speech),
 * as in the extension's live transcription, and the window covers the whole screen.
 */
export class DesktopController extends SubtitleController {
  private readonly held = new HeldEvents();
  private readonly player: PcPlayer;
  private pointerUntil = 0;
  private messageUntil = 0;
  private lastLineAt = -Infinity;
  /** The media clock knows that the app is paused. */
  private stopRecorded = false;
  /** The viewer went back to an earlier line. */
  private reviewing = false;
  /** Passes an event on to SubtitleController. */
  private readonly show: (event: AsrEvent) => void;

  constructor(
    ctx: ConstructorParameters<typeof SubtitleController>[0],
    store: ConstructorParameters<typeof SubtitleController>[1],
    { media, show }: { media: MediaControls; show: (event: AsrEvent) => void },
  ) {
    super(ctx, store);
    this.player = new PcPlayer(media);
    this.show = show;
  }

  /** Something from the listening side. */
  receive(event: AsrEvent): void {
    if (event.kind === 'partial' || event.kind === 'lines') this.lastLineAt = performance.now();
    else this.messageUntil = performance.now() + MESSAGE_MS;
    if (this.held.take(event, this.player.onlyHeld, !!this.store.get().live)) this.show(event);
  }

  /** What plays on the PC, or the window in front, changed. */
  mediaChanged(): void {
    this.wake();
  }

  /** The mouse moved, at this place in the window (it's click-through, so this comes from polling the cursor). */
  pointerMoved(x: number, y: number): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const { settings, playerHeight } = this.store.get();
    const bottom = height - Math.max(0, controlsAllowance(height) + (settings.subtitlePosition / 100) * height);
    const near = Math.abs(x - width / 2) < width * 0.35 && y < bottom + 40 && y > bottom - Math.max(180, playerHeight * 0.22);
    const recent = this.player.paused || performance.now() - this.lastLineAt < RECENT_LINE_MS;
    if (near && recent) this.pointerUntil = performance.now() + POINTER_IDLE_MS;
  }

  protected onStart(): void {}

  protected updateFrame(): HTMLVideoElement | null {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const state = this.store.get();
    const box = state.box;
    const now = performance.now();
    const player = this.player;
    player.follow(this.transcribing);
    // Lines are placed by the clock, which goes on while the app is paused.
    const stopped = player.appStoppedAt;
    if (stopped !== null && !this.stopRecorded) this.clock.record(Date.now(), stopped, 0);
    this.stopRecorded = stopped !== null;
    // Pausing after a line has no use when the app plays on: only a reader holds the line then.
    if (player.onlyHeld && !state.hovering && !state.card && !state.picking && !this.reviewing) void player.play();
    if (!player.paused) {
      this.reviewing = false;
      for (const event of this.held.release()) this.show(event);
    }
    this.store.set({
      active: !player.away && (this.transcribing || !!state.track || now < this.messageUntil),
      box: box && box.width === width && box.height === height ? box : { left: 0, top: 0, width, height },
      playerHeight: height,
      controlsHeight: controlsAllowance(height),
      toScreenEdge: true,
      controlsVisible: now < this.pointerUntil || now < this.messageUntil || (this.reviewing && player.paused),
    });
    // The controller only reads `currentTime`, `paused`, `playbackRate`, `play` and `pause` here.
    return player as unknown as HTMLVideoElement;
  }

  // ------------------------------------------------------ going back and forth

  // The sound can't be rewound, so these show an earlier line until the mouse leaves or the newest is reached.

  private showCue(index: number): void {
    const cue = this.store.get().track?.cues[index];
    if (!cue) return;
    this.closeCard(false);
    this.reviewing = true;
    this.player.showTime(cue.start + 0.01);
    this.wake();
  }

  private currentIndex(): number {
    const cues = this.store.get().track?.cues ?? [];
    const time = this.player.currentTime;
    const active = findActiveCueIndex(cues, time);
    return active !== -1 ? active : findCueIndexAtOrBefore(cues, time);
  }

  override previousLine(): void {
    const { live, displayIndex } = this.store.get();
    const index = this.currentIndex();
    // With nothing on screen, or a line still being spoken, the line before is the last finished one.
    this.showCue(Math.max(0, live || displayIndex === -1 ? index : index - 1));
  }

  override replayLine(): void {
    this.showCue(Math.max(0, this.currentIndex()));
  }

  override nextLine(): void {
    const next = this.currentIndex() + 1;
    if (this.player.paused && next < (this.store.get().track?.cues.length ?? 0)) this.showCue(next);
    else void this.player.play();
  }

  override hoverEnd(): void {
    super.hoverEnd();
    if (!this.reviewing) return;
    this.ctx.setTimeout(() => {
      const { hovering, card } = this.store.get();
      if (this.reviewing && !hovering && !card) void this.player.play();
    }, LEAVE_MS);
  }

  // --------------------------------------------------- lookup by keyboard

  /** The shortcut was pressed: starts picking a word, in the last line if none is on screen, or stops. */
  async toggleLookup(): Promise<void> {
    const { picking, live, displayIndex } = this.store.get();
    if (picking) return this.stopPicking();
    if (!live && displayIndex === -1) {
      this.replayLine();
      // The line shows with the next frame.
      await new Promise((resolve) => this.ctx.requestAnimationFrame(() => this.ctx.requestAnimationFrame(resolve)));
    }
    this.startPicking();
  }

  /** After an earlier line, back to now. */
  override stopPicking(resume = true): void {
    const { picking, hovering } = this.store.get();
    super.stopPicking(resume);
    if (picking && resume && this.reviewing && !hovering) void this.player.play();
  }

  /** The settings window opens beside the overlay, which would hide it behind an open card. */
  override openSettings(): void {
    this.closeCard(false);
    super.openSettings();
  }

  /** The overlay never takes the keyboard from the app that plays, so questions are asked in the history window. */
  override toggleAsk(): void {
    this.openHistory();
  }

  override openHistory(): void {
    this.closeCard(false);
    void openHistoryWindow();
  }

  /** The viewer cleared the history: what's still held back for the overlay was heard before that too. */
  clearLines(): void {
    this.held.release();
    this.forgetLines();
  }

  /** There is one track, the lines heard. */
  selectTrack(): void {}

  protected source(): { url: string; title: string } {
    return { url: '', title: 'PC audio' };
  }
}
