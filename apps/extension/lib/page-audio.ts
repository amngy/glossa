/**
 * Hears a video from its own page, for Firefox, which has no tab capture. Before the standard `captureStream`,
 * Firefox stops playing the sound of a captured video for as long as the page is open, so Glossa plays it from then on.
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
    return 'This video comes from another server, and Firefox doesn’t let Glossa hear it. In Glossa’s settings, under Videos without subtitles → More options, turn on “Write lines before they’re spoken” and start again.';
  }
  return null;
}

/** Firefox lets a page play sound only after a click or a key press in it, or where the viewer allowed it. */
async function running(context: AudioContext): Promise<boolean> {
  if (context.state !== 'running') await Promise.race([context.resume().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1000))]);
  return (context.state as AudioContextState) === 'running';
}

/** Calls `onBlock` with the video's sound, 16 kHz mono, and the wall-clock time (ms) each block starts. Returns a function that stops it. */
export async function hearVideo(video: HTMLVideoElement, onBlock: OnBlock): Promise<() => void> {
  let capture = captures.get(video);
  if (!capture) {
    const reason = deaf(video);
    if (reason) throw new Error(reason);
    const playback = new AudioContext();
    const analysis = new AudioContext({ sampleRate: SAMPLE_RATE });
    if (!(await running(playback)) || !(await running(analysis))) {
      void playback.close();
      void analysis.close();
      throw new Error('Click the page once, then start transcribing again. Firefox lets Glossa hear the video only after a click there.');
    }
    capture = start(video, playback, analysis);
    captures.set(video, capture);
  }
  const heard = capture;
  heard.onBlock = onBlock;
  return () => {
    if (heard.onBlock === onBlock) heard.onBlock = null;
  };
}

function start(video: HTMLVideoElement, playback: AudioContext, analysis: AudioContext): Capture {
  const { captureStream, mozCaptureStream } = video as HTMLVideoElement & { captureStream?(): MediaStream; mozCaptureStream(): MediaStream };
  const stream = (captureStream ?? mozCaptureStream).call(video);
  const capture: Capture = { onBlock: null };

  const volume = playback.createGain();
  const followVolume = () => (volume.gain.value = video.muted ? 0 : video.volume);
  followVolume();
  video.addEventListener('volumechange', followVolume);
  if (!captureStream) volume.connect(playback.destination);

  // An AudioWorklet would need its script to be readable by web pages, and by that they could tell that Glossa is here.
  const recorder = analysis.createScriptProcessor(BLOCK, 1, 1);
  recorder.onaudioprocess = ({ inputBuffer }) => {
    capture.onBlock?.(inputBuffer.getChannelData(0).slice(), Date.now() - inputBuffer.duration * 1000);
  };
  recorder.connect(analysis.destination);

  // The video gets new tracks with each new source, e.g. YouTube's next video.
  const connect = (track: MediaStreamTrack) => {
    if (track.kind !== 'audio') return;
    const sound = new MediaStream([track]);
    const sources = [playback.createMediaStreamSource(sound), analysis.createMediaStreamSource(sound)] as const;
    sources[0].connect(volume);
    sources[1].connect(recorder);
    track.addEventListener('ended', () => sources.forEach((source) => source.disconnect()));
  };
  stream.getAudioTracks().forEach(connect);
  stream.addEventListener('addtrack', ({ track }) => connect(track));
  return capture;
}
