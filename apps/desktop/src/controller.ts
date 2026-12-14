import { languageFromFileName, languageFromSubtitleCode, languageName, type SubtitleTrack } from '@glossa/core';
import { fallbackLanguage, SubtitleController } from '@/components/overlay/controller';
import type { TrackOption } from '@/components/overlay/state';
import { MpvClient, subtitlePath, subtitleTracks, type MpvTrack } from './mpv';
import { MpvPlayer, ShownLines } from './player';
import { readFileFromDisk } from './native';

/** `TrackOption.key` of a subtitle file the viewer loaded. */
const FILE_KEY = 'file';
/** The toolbar stays this long after the mouse last moved over the video. */
const POINTER_IDLE_MS = 2500;
/** mpv sends `sub-text`, `sub-start` and `sub-end` one after the other; a line is taken once they've all come. */
const SETTLE_MS = 40;

const trackKey = (track: MpvTrack) => `mpv-${track.id}`;

function trackLanguage(track: MpvTrack): string | null {
  return (track.lang && languageFromSubtitleCode(track.lang)) || (track['external-filename'] && languageFromFileName(track['external-filename'])) || null;
}

function trackName(track: MpvTrack): string {
  const lang = trackLanguage(track);
  const file = track['external-filename']?.replace(/^.*[\\/]/, '');
  const name = track.title || (lang ? languageName(lang) : file) || `Track ${track.id}`;
  return track.external ? name : `${name} (in the video)`;
}

/** Room for mpv's on-screen controller below the subtitles. */
function controlsAllowance(height: number): number {
  return Math.round(Math.max(48, height * 0.08));
}

/**
 * Shows Glossa over mpv. The window lies over mpv's (see src-tauri/src/follow.rs), so the video fills it.
 * Lines come from the subtitle file mpv is showing, read from disk; from a track inside the video, line
 * by line as mpv shows them; or from a file the viewer loads.
 */
export class DesktopController extends SubtitleController {
  private mpv: MpvClient | null = null;
  private player: MpvPlayer | null = null;
  private connected = false;
  private pointerUntil = 0;
  private mpvTracks: MpvTrack[] = [];
  private workingDirectory = '';
  private mediaPath = '';
  private mediaTitle = '';
  private loaded: { key: string; track: SubtitleTrack; guessed: boolean } | null = null;
  /** Lines of a track Glossa can't read as a file, collected as mpv shows them. */
  private readonly shown = new ShownLines();
  private settleTimer: number | undefined;
  /** The track whose lines are taken as mpv shows them, rather than read from its file. */
  private liveKey: string | null = null;
  /** Bumped on every track change, so a file still loading for an old one is dropped. */
  private loadGeneration = 0;
  /** mpv's own subtitles are hidden while Glossa shows them. */
  private hidingMpvSubtitles = false;

  /** Hooks up a fresh connection to mpv. */
  attach(mpv: MpvClient): void {
    this.mpv = mpv;
    const player = new MpvPlayer(mpv);
    this.player = player;
    this.connected = true;
    this.hidingMpvSubtitles = false;
    mpv.observe('time-pos', (value) => typeof value === 'number' && player.reportPosition(value));
    mpv.observe('pause', (value) => player.reportPaused(value !== false));
    mpv.observe('speed', (value) => typeof value === 'number' && player.reportSpeed(value));
    mpv.observe('working-directory', (value) => (this.workingDirectory = typeof value === 'string' ? value : ''));
    mpv.observe('path', (value) => this.onMedia(typeof value === 'string' ? value : ''));
    mpv.observe('media-title', (value) => (this.mediaTitle = typeof value === 'string' ? value : ''));
    mpv.observe('track-list', (value) => this.onTrackList(subtitleTracks(value)));
    for (const name of ['sub-text', 'sub-start', 'sub-end'] as const) {
      mpv.observe(name, (value) => {
        this.shown.report(name, value);
        clearTimeout(this.settleTimer);
        this.settleTimer = this.ctx.setTimeout(() => this.onShownLine(), SETTLE_MS);
      });
    }
    this.store.set({ status: 'idle', error: undefined });
    this.syncMpvSubtitles();
  }

  /** The connection to mpv closed (mpv quit). */
  detach(message: string): void {
    this.connected = false;
    this.mpv = null;
    this.player = null;
    this.mpvTracks = [];
    this.mediaPath = '';
    this.shown.clear();
    this.setTrack(undefined, { trackKey: null, tracks: this.trackOptions(), status: 'error', error: message });
  }

  /** The mouse moved over the window (it's click-through, so this comes from the Rust side's cursor position). */
  pointerMoved(): void {
    this.pointerUntil = performance.now() + POINTER_IDLE_MS;
  }

  /** The settings window opens beside the overlay, which would hide it behind an open card. */
  override openSettings(): void {
    this.closeCard(false);
    super.openSettings();
  }

  togglePause(): void {
    const player = this.player;
    if (!player) return;
    if (player.paused) void player.play();
    else player.pause();
  }

  protected onStart(): void {
    this.store.set({ canLoadFile: true, active: true, status: 'error', error: 'Waiting for mpv…' });
    // Clicking the overlay takes the keyboard from mpv; the space bar should still pause.
    this.ctx.addEventListener(document, 'keydown', (event: KeyboardEvent) => {
      if (event.key !== ' ' || event.ctrlKey || event.metaKey || event.altKey) return;
      event.preventDefault();
      this.togglePause();
    });
    this.ctx.onInvalidated(() => this.showMpvSubtitles(true));
  }

  protected updateFrame(): HTMLVideoElement | null {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const state = this.store.get();
    const box = state.box;
    this.store.set({
      active: true,
      box: box && box.width === width && box.height === height ? box : { left: 0, top: 0, width, height },
      playerHeight: height,
      controlsHeight: controlsAllowance(height),
      // Without mpv there's nothing else to see, so the message stays.
      controlsVisible: !this.connected || performance.now() < this.pointerUntil,
    });
    // The controller only reads `currentTime`, `paused`, `playbackRate`, `play` and `pause`.
    return this.player as unknown as HTMLVideoElement | null;
  }

  protected source(time: number): { url: string; title: string } {
    const url = /^[a-z][a-z0-9+.-]+:\/\//i.test(this.mediaPath) || !this.mediaPath ? this.mediaPath : `file://${this.mediaPath.replace(/\\/g, '/')}`;
    const at = url.startsWith('http') ? `#t=${Math.floor(time)}` : '';
    return { url: url + at, title: this.mediaTitle || this.mediaPath.replace(/^.*[\\/]/, '') };
  }

  // ----------------------------------------------------------------- tracks

  private onMedia(path: string): void {
    if (path === this.mediaPath) return;
    this.mediaPath = path;
    this.shown.clear();
    this.loaded = null;
    this.setTrack(undefined, { trackKey: null, tracks: [] });
  }

  private onTrackList(tracks: MpvTrack[]): void {
    this.mpvTracks = tracks;
    const selected = tracks.find((track) => track.selected);
    const { trackKey: current } = this.store.get();
    this.store.set({ tracks: this.trackOptions() });
    // A file the viewer loaded stays until they pick another track.
    if (current === FILE_KEY) return;
    if (!selected) {
      if (current) this.setTrack(undefined, { trackKey: null });
      this.store.set({ status: tracks.length ? 'idle' : 'no-subtitles' });
      return;
    }
    if (current !== trackKey(selected)) void this.useMpvTrack(selected);
  }

  private trackOptions(): TrackOption[] {
    const options = this.mpvTracks.map((track) => ({ key: trackKey(track), name: trackName(track) }));
    if (this.loaded) options.push({ key: FILE_KEY, name: this.loaded.track.label ?? 'Subtitle file' });
    return options;
  }

  selectTrack(key: string): void {
    if (key === FILE_KEY && this.loaded) {
      this.loadGeneration++;
      this.liveKey = null;
      this.setTrack(this.loaded.track, { trackKey: FILE_KEY, languageGuessed: this.loaded.guessed });
      this.syncMpvSubtitles();
      return;
    }
    const track = this.mpvTracks.find((t) => trackKey(t) === key);
    // mpv switches, and its new track-list brings Glossa along.
    if (track) void this.mpv?.set('sid', track.id).catch(() => {});
    if (track?.selected) void this.useMpvTrack(track);
  }

  private async useMpvTrack(track: MpvTrack): Promise<void> {
    const generation = ++this.loadGeneration;
    const key = trackKey(track);
    this.liveKey = null;
    const lang = trackLanguage(track);
    this.setTrack(undefined, { trackKey: key, status: 'loading' });
    const path = track.external && track['external-filename'] ? subtitlePath(track['external-filename'], this.workingDirectory) : null;
    if (path) {
      try {
        const file = await readFileFromDisk(path);
        if (generation !== this.loadGeneration) return;
        const read = await this.readSubtitleFile(file);
        if (generation !== this.loadGeneration) return;
        if (read) {
          this.setTrack({ ...read, lang: lang ?? read.lang, label: trackName(track) }, { trackKey: key, languageGuessed: !lang });
          this.syncMpvSubtitles();
          return;
        }
      } catch {
        // Unreadable (a format Glossa doesn't parse, no permission): fall back to the lines mpv shows.
      }
    }
    if (generation !== this.loadGeneration) return;
    // A track inside the video (or a URL): take its lines as mpv shows them.
    this.shown.clear();
    this.liveKey = key;
    this.setTrack(
      { lang: lang ?? fallbackLanguage(), label: trackName(track), cues: [] },
      { trackKey: key, languageGuessed: !lang, status: 'ready' },
    );
    this.onShownLine();
    this.syncMpvSubtitles();
  }

  private onShownLine(): void {
    if (!this.shown.settle()) return;
    const { trackKey: key, track } = this.store.get();
    if (track && key !== null && key === this.liveKey) this.extendTrack(this.shown.all);
  }

  override loadFile(file: File): void {
    void this.readFile(file);
  }

  private async readFile(file: File): Promise<void> {
    const track = await this.readSubtitleFile(file);
    if (!track) return;
    this.loaded = { key: FILE_KEY, track, guessed: true };
    this.store.set({ tracks: this.trackOptions() });
    this.selectTrack(FILE_KEY);
  }

  override setTrackLanguage(lang: string): void {
    const { track, trackKey: key } = this.store.get();
    if (!track) return;
    const next = { ...track, lang };
    if (key === FILE_KEY && this.loaded) this.loaded.track = next;
    this.setTrack(next, { trackKey: key, languageGuessed: true });
  }

  protected override onEnabledChanged(): void {
    this.syncMpvSubtitles();
  }

  // ------------------------------------------------------ mpv's own subtitles

  /** mpv draws no subtitles while Glossa shows a track, and its own again otherwise. */
  private syncMpvSubtitles(): void {
    const { settings, track } = this.store.get();
    this.showMpvSubtitles(!(settings.enabled && track));
  }

  private showMpvSubtitles(show: boolean): void {
    if (!this.mpv || this.hidingMpvSubtitles === !show) return;
    this.hidingMpvSubtitles = !show;
    // `sub-text` still changes while they're hidden.
    void this.mpv.set('sub-visibility', show).catch(() => {});
  }
}
