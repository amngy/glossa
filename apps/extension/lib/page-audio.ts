/**
 * Hears a video from its own page: for Firefox, which has no tab capture, and on YouTube in Chrome, whose tab capture
 * can't start by itself. Before the standard `captureStream`, Firefox stops playing the sound of a captured video for
 * as long as the page is open, so Glossa plays it from then on.
 */

/** Whisper's input rate. */
const SAMPLE_RATE = 16000;
/** A quarter of a second. */
const BLOCK = 4096;

type OnBlock = (samples: Float32Array, startWall: number) => void;

interface Capture {
  onBlock: OnBlock | null;
}

/**
 * Captured videos of this page. They're captured once, also when a new copy of Glossa takes over the page, so they're
 * kept where all copies find them.
 */
const page = globalThis as { glossaCaptures?: WeakMap<HTMLVideoElement, Capture> };
const captures = (page.glossaCaptures ??= new WeakMap());

/** Why this video can't be heard, or null. Asked before capturing, since a capture without sound would silence it. */
function deaf(video: HTMLVideoElement): string | null {
  if (video.mediaKeys) return 'This video is protected (DRM), so Glossa can’t hear it.';
  const { protocol, origin } = new URL(video.currentSrc || location.href, location.href);
  if (/^https?:$/.test(protocol) && origin !== location.origin && !video.crossOrigin) {
    return 'This video comes from another server, and the browser doesn’t let Glossa hear it. In Glossa’s settings, under Videos without subtitles → More options, turn on “Write lines before they’re spoken” and start again.';
  }
  return null;
}

/** Browsers let a page use sound only after a click or a key press in it, or where the viewer allowed it. */
async function running(context: AudioContext): Promise<boolean> {
  if (context.state !== 'running') await Promise.race([context.resume().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1000))]);
  return (context.state as AudioContextState) === 'running';
}

/** The next click or key press in the page, or `context` running after all, or `signal`. */
function gesture(context: AudioContext, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = new AbortController();
    const finish = () => {
      done.abort();
      resolve();
    };
    for (const type of ['pointerup', 'keydown']) window.addEventListener(type, finish, { capture: true, passive: true, signal: done.signal });
    context.addEventListener('statechange', finish, { signal: done.signal });
    signal.addEventListener('abort', finish, { signal: done.signal });
  });
}

/**
 * Calls `onBlock` with the video's sound, 16 kHz mono, and the wall-clock time (ms) each block starts, until `signal`.
 * Where the browser wants a click first, it calls `onWait` and waits for one.
 */
export async function hearVideo(video: HTMLVideoElement, onBlock: OnBlock, signal: AbortSignal, onWait: () => void): Promise<void> {
  let capture = captures.get(video);
  if (!capture) {
    const reason = deaf(video);
    if (reason) throw new Error(reason);
    const analysis = new AudioContext({ sampleRate: SAMPLE_RATE });
    while (!(await running(analysis)) && !signal.aborted) {
      onWait();
      await gesture(analysis, signal);
    }
    // Another start may have captured it meanwhile.
    capture = captures.get(video);
    if (signal.aborted || capture) void analysis.close();
    if (signal.aborted) return;
    capture ??= start(video, analysis);
    captures.set(video, capture);
  }
  const heard = capture;
  heard.onBlock = onBlock;
  signal.addEventListener('abort', () => {
    if (heard.onBlock === onBlock) heard.onBlock = null;
  });
}

function start(video: HTMLVideoElement, analysis: AudioContext): Capture {
  const { captureStream, mozCaptureStream } = video as HTMLVideoElement & { captureStream?(): MediaStream; mozCaptureStream(): MediaStream };
  const stream = (captureStream ?? mozCaptureStream).call(video);
  const capture: Capture = { onBlock: null };

  const playback = captureStream ? null : new AudioContext();
  const volume = playback?.createGain();
  if (playback && volume) {
    const followVolume = () => (volume.gain.value = video.muted ? 0 : video.volume);
    followVolume();
    video.addEventListener('volumechange', followVolume);
    volume.connect(playback.destination);
  }

  // An AudioWorklet would need its script to be readable by web pages, and by that they could tell that Glossa is here.
  const recorder = analysis.createScriptProcessor(BLOCK, 1, 1);
  recorder.onaudioprocess = ({ inputBuffer }) => {
    // An array of Glossa's own: in Firefox, `getChannelData` gives one of the page's, whose bytes can't be read here.
    const samples = new Float32Array(inputBuffer.length);
    inputBuffer.copyFromChannel(samples, 0);
    capture.onBlock?.(samples, Date.now() - inputBuffer.duration * 1000);
  };
  recorder.connect(analysis.destination);

  // The video gets new tracks with each new source, e.g. YouTube's next video.
  const connect = (track: MediaStreamTrack) => {
    if (track.kind !== 'audio') {
      // Chrome copies every picture for it as long as it runs.
      if (!import.meta.env.FIREFOX) track.stop();
      return;
    }
    const sound = new MediaStream([track]);
    const sources = [analysis.createMediaStreamSource(sound)];
    sources[0]!.connect(recorder);
    if (playback && volume) {
      const heard = playback.createMediaStreamSource(sound);
      heard.connect(volume);
      sources.push(heard);
    }
    track.addEventListener('ended', () => sources.forEach((source) => source.disconnect()));
  };
  stream.getTracks().forEach(connect);
  stream.addEventListener('addtrack', ({ track }) => connect(track));
  return capture;
}
