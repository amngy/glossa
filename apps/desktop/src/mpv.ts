/**
 * A client for mpv's JSON IPC (https://mpv.io/manual/master/#json-ipc). The connection itself (a Unix
 * socket, or a named pipe on Windows) is opened by the Rust side, which passes lines both ways; this file
 * only speaks the protocol, so it can be tested without mpv.
 */

/** Moves lines between this page and mpv. */
export interface MpvTransport {
  send(line: string): Promise<void>;
}

interface Reply {
  request_id?: number;
  error?: string;
  data?: unknown;
  event?: string;
  id?: number;
  name?: string;
}

type PropertyListener = (value: unknown) => void;

export class MpvClient {
  private nextRequest = 1;
  private nextObserver = 1;
  private readonly pending = new Map<number, { resolve: (data: unknown) => void; reject: (error: Error) => void }>();
  private readonly observers = new Map<number, PropertyListener>();
  private readonly eventListeners = new Set<(event: string) => void>();

  constructor(private readonly transport: MpvTransport) {}

  /** Feeds one line that mpv sent. */
  receive(line: string): void {
    let message: Reply;
    try {
      message = JSON.parse(line) as Reply;
    } catch {
      return;
    }
    if (message.request_id !== undefined && this.pending.has(message.request_id)) {
      const request = this.pending.get(message.request_id)!;
      this.pending.delete(message.request_id);
      if (message.error === 'success') request.resolve(message.data);
      else request.reject(new Error(`mpv: ${message.error ?? 'no reply'}`));
      return;
    }
    if (message.event === 'property-change' && message.id !== undefined) {
      this.observers.get(message.id)?.(message.data);
      return;
    }
    if (message.event) for (const listener of this.eventListeners) listener(message.event);
  }

  /** The connection closed: requests still waiting fail. */
  close(): void {
    for (const request of this.pending.values()) request.reject(new Error('mpv closed the connection.'));
    this.pending.clear();
    this.observers.clear();
  }

  command(...args: unknown[]): Promise<unknown> {
    const id = this.nextRequest++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.transport.send(JSON.stringify({ command: args, request_id: id })).catch((error: unknown) => {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  get(name: string): Promise<unknown> {
    return this.command('get_property', name);
  }

  set(name: string, value: unknown): Promise<unknown> {
    return this.command('set_property', name, value);
  }

  /** Calls `listener` with the property's value now and whenever it changes. */
  observe(name: string, listener: PropertyListener): void {
    const id = this.nextObserver++;
    this.observers.set(id, listener);
    void this.command('observe_property', id, name).catch(() => this.observers.delete(id));
  }

  /** mpv events without data, such as `seek`, `file-loaded` and `end-file`. */
  onEvent(listener: (event: string) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }
}

/** An entry of mpv's `track-list` property. */
export interface MpvTrack {
  id: number;
  type: 'video' | 'audio' | 'sub' | string;
  title?: string;
  lang?: string;
  selected?: boolean;
  external?: boolean;
  'external-filename'?: string;
  codec?: string;
}

export function subtitleTracks(value: unknown): MpvTrack[] {
  if (!Array.isArray(value)) return [];
  return value.filter((track): track is MpvTrack => typeof track === 'object' && track !== null && (track as MpvTrack).type === 'sub');
}

/**
 * Where an external subtitle file is on disk. mpv reports the name as it was given, which may be relative
 * to the folder mpv was started in. Returns null for URLs (http, Stremio's server), which aren't read.
 */
export function subtitlePath(fileName: string, workingDirectory: string): string | null {
  if (/^file:\/\//i.test(fileName)) {
    // file:///C:/x on Windows, file:///home/x elsewhere.
    return decodeURIComponent(fileName.replace(/^file:\/\/(localhost)?/i, '')).replace(/^\/([a-z]:)/i, '$1');
  }
  if (/^[a-z][a-z0-9+.-]+:\/\//i.test(fileName)) return null;
  if (/^(\/|[a-z]:[\\/]|\\\\)/i.test(fileName)) return fileName;
  if (!workingDirectory) return fileName;
  const separator = workingDirectory.includes('\\') && !workingDirectory.includes('/') ? '\\' : '/';
  return `${workingDirectory.replace(/[\\/]+$/, '')}${separator}${fileName.replace(/^\.[\\/]/, '')}`;
}
