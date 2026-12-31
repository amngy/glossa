import overlayCss from '@/components/overlay/style.css?inline';
import './style.css';
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Overlay } from '@/components/overlay/Overlay';
import { initialState } from '@/components/overlay/state';
import { getSettings } from '@/lib/settings';
import { createStore } from '@/lib/store';
import { PlayerController, SUBTITLE_FILE } from './controller';
import { OPEN_SETTINGS_EVENT, startHandlers } from './handlers';
import { ContentScriptContext } from './platform';
import { SettingsPanel } from './Settings';

/** The overlay sits in a shadow root covering the viewport, and places itself over the video (like on other sites). */
const HOST_CSS = `:host { all: initial; position: fixed; inset: 0; z-index: 10; pointer-events: none; }`;

const ACCEPT = 'video/*,audio/*,.mkv,.srt,.vtt,.ass,.ssa,.ttml,.dfxp,.xml';

startHandlers();
const ctx = new ContentScriptContext();
const store = createStore(initialState(await getSettings()));
const controller = new PlayerController(ctx, store);

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

/**
 * Mounts the overlay once, in a shadow root so the page's styles and its own stay apart. Its host covers
 * the viewport; in fullscreen it moves into the fullscreen element, the only thing the browser shows then.
 */
function mountOverlay(): void {
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = `${overlayCss}\n${HOST_CSS}`;
  const container = document.createElement('div');
  shadow.append(style, container);
  controller.root = shadow;
  render(<Overlay store={store} controller={controller} />, container);
  const place = () => (document.fullscreenElement ?? document.body).append(host);
  place();
  document.addEventListener('fullscreenchange', place);
  controller.start();
}

function App() {
  const [video, setVideo] = useState<{ url: string; name: string } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const player = useRef<HTMLDivElement>(null);
  const videoElement = useRef<HTMLVideoElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  function openFiles(files: readonly File[]) {
    const videoFile = files.find((file) => !SUBTITLE_FILE.test(file.name));
    const subtitles = files.filter((file) => SUBTITLE_FILE.test(file.name));
    setMessage(null);
    if (videoFile) {
      controller.newVideo(videoFile.name.replace(/\.[^.]+$/, ''));
      setVideo((previous) => {
        if (previous) URL.revokeObjectURL(previous.url);
        return { url: URL.createObjectURL(videoFile), name: videoFile.name };
      });
      document.title = `${videoFile.name} · Glossa`;
    } else if (!video && subtitles.length) {
      setMessage('Open the video too: pick it together with its subtitle files.');
      return;
    }
    for (const file of subtitles) void controller.addSubtitleFile(file);
  }

  // Settings open from the overlay's gear button too.
  useEffect(() => {
    const open = () => setSettingsOpen(true);
    window.addEventListener(OPEN_SETTINGS_EVENT, open);
    return () => window.removeEventListener(OPEN_SETTINGS_EVENT, open);
  }, []);

  // Files opened with the installed app from the system (manifest `file_handlers`, Chrome and Edge on computers).
  useEffect(() => {
    const queue = (window as { launchQueue?: { setConsumer(consumer: (params: { files: FileSystemFileHandle[] }) => void): void } }).launchQueue;
    queue?.setConsumer(async ({ files }) => {
      if (files.length) openFiles(await Promise.all(files.map((handle) => handle.getFile())));
    });
  }, []);

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    // The player, not the video: in the video's own fullscreen nothing can be drawn over it.
    else void player.current?.requestFullscreen().catch(() => {});
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const element = videoElement.current;
      if (!element || settingsOpen || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.composedPath()[0] ?? null)) return;
      switch (event.key) {
        case ' ':
        case 'k':
          if (element.paused) void element.play();
          else element.pause();
          break;
        case 'ArrowLeft':
          element.currentTime = Math.max(0, element.currentTime - 5);
          break;
        case 'ArrowRight':
          element.currentTime += 5;
          break;
        case 'f':
          toggleFullscreen();
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [settingsOpen, video]);

  return (
    <div
      class={`app${dragging ? ' dragging' : ''}`}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => event.relatedTarget === null && setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        openFiles([...(event.dataTransfer?.files ?? [])]);
      }}
    >
      <header class="bar">
        <span class="brand">
          <img src="./icon.svg" alt="" width="22" height="22" />
          Glossa
        </span>
        {video && <span class="title">{video.name}</span>}
        <span class="spacer" />
        <button type="button" class="button primary" onClick={() => picker.current?.click()}>
          Open files
        </button>
        <button type="button" class="button" onClick={() => setSettingsOpen(true)}>
          Settings
        </button>
        <input
          ref={picker}
          type="file"
          multiple
          accept={ACCEPT}
          hidden
          onChange={(event) => {
            openFiles([...(event.currentTarget.files ?? [])]);
            event.currentTarget.value = '';
          }}
        />
      </header>

      <main class="stage">
        {video ? (
          <div ref={player} class="player" onDblClick={(event) => event.target === videoElement.current && toggleFullscreen()}>
            <video
              ref={videoElement}
              src={video.url}
              controls
              playsInline
              autoPlay
              // The video's own fullscreen would hide the subtitles; the button below makes the player fullscreen.
              {...{ controlsList: 'nofullscreen', disablePictureInPicture: true }}
            />
            <button type="button" class="fullscreen" title="Fullscreen (F)" aria-label="Fullscreen" onClick={toggleFullscreen}>
              ⛶
            </button>
          </div>
        ) : (
          <section class="welcome">
            <h1>Watch with interactive subtitles</h1>
            <p>
              Open a video and its subtitle files (.srt, .vtt, .ass or .ttml), or drop them here. Click any word in the subtitles for its
              translation and meaning.
            </p>
            <p class="hint">
              A subtitle file in your own language becomes the translation. Name files like <code>movie.ja.srt</code> so Glossa knows their
              language. Everything stays on this device.
            </p>
            <button type="button" class="button primary large" onClick={() => picker.current?.click()}>
              Open files
            </button>
            {message && <p class="error">{message}</p>}
          </section>
        )}
      </main>

      {settingsOpen && (
        <div class="sheet" role="dialog" aria-modal="true" aria-label="Settings" onClick={(event) => event.target === event.currentTarget && setSettingsOpen(false)}>
          <SettingsPanel onClose={() => setSettingsOpen(false)} />
        </div>
      )}
    </div>
  );
}

render(<App />, document.getElementById('app')!);
mountOverlay();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  void navigator.serviceWorker.register('./sw.js').catch(() => {});
}
