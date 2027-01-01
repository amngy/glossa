export const megabytes = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;
export const gigabytes = (bytes: number) => `${(bytes / 1e9).toFixed(1)} GB`;

/** In bytes. */
export interface Progress {
  done: number;
  total: number;
}

/** How far a download is, and a button that stops it. */
export function DownloadProgress({ progress, size = megabytes, stop }: { progress: Progress | null; size?: (bytes: number) => string; stop: () => Promise<void> }) {
  return (
    <div class="row">
      <progress value={progress?.done ?? 0} max={progress?.total || 1} />
      <span class="muted">{progress ? `${size(progress.done)} of ${size(progress.total)}` : 'Downloading…'}</span>
      <button class="button" type="button" onClick={() => void stop()}>
        Stop
      </button>
    </div>
  );
}
