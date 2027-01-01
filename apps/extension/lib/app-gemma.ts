import type { ChatModel, ChatOptions } from '@glossa/core';
import type { AppGemmaState, AppGemmaStatus } from './app-gemma-status';
import { getConsent } from './consent';

/**
 * Gemma, the AI model that Glossa's Windows app downloads and runs, for this extension. The app's program answers
 * (apps/desktop/src-tauri/src/gemma/browser.rs), also while the app is closed; nothing leaves the computer. Only the
 * background worker talks to it. Lines that can't wait go to the built-in translator meanwhile (line-translations.ts).
 */

/** What the viewer can do about it. */
const ADVICE: Partial<Record<AppGemmaState, string>> = {
  'no-permission': 'Glossa may not talk to its Windows app yet. Allow it in Glossa’s settings.',
  'no-app': 'Glossa’s Windows app wasn’t found. Install it and open it once, then try again.',
  'old-app': 'Glossa’s Windows app is too old to share Gemma. Get the newest version and open it once, then try again.',
  unsupported: 'Gemma can’t run on this computer. Choose another AI model in Glossa’s settings.',
  missing: 'Gemma isn’t downloaded yet. Open Glossa’s Windows app, go to its settings and download Gemma there.',
};

/** An error that `state` explains. */
class NotThere extends Error {
  constructor(readonly state: AppGemmaState) {
    super(ADVICE[state]);
  }
}

type Reply =
  | ({ type: 'gemma'; id: number } & AppGemmaStatus)
  | { type: 'answer'; id: number; text: string }
  | { type: 'failed'; id: number; message: string }
  /** An older app's answer to anything it doesn't know. */
  | { type: 'error'; message: string };

/** The app's program ends, and Gemma with it if the app doesn't use it, after this long without a question. */
const IDLE_MS = 10 * 60_000;
/** The same if it was only asked how Gemma is. */
const LOOKED_MS = 5_000;
const STATUS_MS = 15_000;
/** A subtitle is no use later than this, if something else can translate it. */
const LATE_MS = 4_000;
/** For several lines in one request, asked for ahead of time. */
const LINES_LATE_MS = 10_000;
/** After an answer that came too late, lines don't try again for this long. */
const BUSY_MS = 10_000;
const BUSY = 'Gemma is busy, so the built-in translator helps out.';
/** Lines ask for Gemma all the time. After a failure it isn't loaded again at once. */
const RETRY_MS = 60_000;

/** The app's program, as native-app.ts starts it. */
export interface AppProgram {
  mayAsk: () => Promise<boolean>;
  connect: () => ProgramPort;
}

interface ProgramPort {
  postMessage(message: object): void;
  disconnect(): void;
  onMessage: { addListener(listener: (message: unknown) => void): void };
  onDisconnect: { addListener(listener: () => void): void };
}

export class AppGemma {
  private port: ProgramPort | null = null;
  private answered = false;
  private readonly waiting = new Map<number, { resolve: (reply: Reply) => void; reject: (error: Error) => void }>();
  private lastId = 0;
  private asked = false;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private failedAt = -Infinity;
  private lateAt = -Infinity;

  /** It's what Ollama calls the same model, and how the prompts know it. */
  readonly model: ChatModel = { name: 'gemma4:e4b', complete: (system, prompt, options) => this.complete(system, prompt, options) };

  constructor(private readonly program: AppProgram) {}

  async status(): Promise<AppGemmaStatus> {
    return this.look('gemma-status', AbortSignal.timeout(STATUS_MS));
  }

  /** Loads it, which takes seconds. */
  async load(): Promise<AppGemmaStatus> {
    this.asked = true;
    try {
      const status = await this.look('gemma-load');
      this.failedAt = -Infinity;
      return status;
    } catch (error) {
      this.failedAt = Date.now();
      throw error;
    }
  }

  /**
   * Gemma for a line or, with `word`, a clicked word, where the built-in translator can step in: only if it can answer
   * right away, and for lines quickly enough. Throws what to tell the viewer otherwise, and has it loaded.
   */
  async quick(word: boolean, late = LATE_MS): Promise<ChatModel> {
    const { state, slow, problem } = await this.status();
    if (ADVICE[state]) throw new NotThere(state);
    if (slow && !word) throw new Error('Gemma is too slow for subtitles on this PC, so the built-in translator does them.');
    if (state !== 'loaded') {
      if (state === 'ready' && Date.now() - this.failedAt > RETRY_MS) void this.load().catch(() => {});
      throw new Error(problem ? `The built-in translator does the subtitles. ${problem}` : 'Gemma is loading. Until then the built-in translator does the subtitles.');
    }
    if (!word && Date.now() - this.lateAt < BUSY_MS) throw new Error(BUSY);
    return {
      name: this.model.name,
      complete: (system, prompt, options) =>
        this.complete(system, prompt, { ...options, signal: AbortSignal.timeout(late) }).catch((error: unknown) => {
          if (!(error instanceof DOMException)) throw error;
          this.lateAt = Date.now();
          throw new Error(BUSY);
        }),
    };
  }

  /** For several lines in one request; null where they're better asked for one by one. */
  readonly quickForLines = (): Promise<ChatModel | null> => this.quick(false, LINES_LATE_MS).catch(() => null);

  /** Lets go of the app's program, for example when another model was chosen. */
  close(): void {
    clearTimeout(this.idle);
    const { port } = this;
    this.port = null;
    this.asked = false;
    port?.disconnect();
    this.fail(new Error('Gemma isn’t in use any more.'));
  }

  private async complete(system: string, prompt: string, { temperature, signal }: ChatOptions = {}): Promise<string> {
    this.asked = true;
    const reply = await this.send({ type: 'gemma-ask', system, prompt, temperature }, signal);
    if (reply.type !== 'answer') throw new Error('Unexpected answer from Glossa’s Windows app.');
    return reply.text;
  }

  private async look(type: 'gemma-status' | 'gemma-load', signal?: AbortSignal): Promise<AppGemmaStatus> {
    try {
      const reply = await this.send({ type }, signal);
      if (reply.type !== 'gemma') throw new Error('Unexpected answer from Glossa’s Windows app.');
      const { state, ms, slow, problem } = reply;
      return { state, ms, slow, problem };
    } catch (error) {
      if (error instanceof NotThere) return { state: error.state };
      throw error instanceof DOMException ? new Error('Glossa’s Windows app didn’t answer.') : error;
    }
  }

  private async send(message: object, signal?: AbortSignal): Promise<Reply> {
    // No page is answered before the viewer agrees; this is for the settings, which can ask earlier.
    if ((await getConsent()) !== 'agreed') throw new Error('Glossa hasn’t started yet. Agree to what it reads and sends first.');
    if (!(await this.program.mayAsk())) throw new NotThere('no-permission');
    signal?.throwIfAborted();
    const port = (this.port ??= this.open());
    const id = ++this.lastId;
    try {
      return await new Promise<Reply>((resolve, reject) => {
        this.waiting.set(id, { resolve, reject });
        signal?.addEventListener('abort', () => {
          if (!this.waiting.has(id)) return;
          reject(signal.reason);
          if (this.port === port) port.postMessage({ type: 'gemma-cancel', id });
        });
        port.postMessage({ ...message, id });
      });
    } finally {
      this.waiting.delete(id);
      this.closeWhenIdle();
    }
  }

  private open(): ProgramPort {
    const port = this.program.connect();
    this.answered = false;
    port.onMessage.addListener((message) => {
      const reply = message as Reply;
      this.answered = true;
      if (reply.type === 'error') return this.fail(new NotThere('old-app'));
      const waiting = this.waiting.get(reply.id);
      if (reply.type === 'failed') waiting?.reject(new Error(reply.message));
      else waiting?.resolve(reply);
    });
    port.onDisconnect.addListener(() => {
      if (this.port !== port) return;
      this.port = null;
      this.asked = false;
      this.fail(this.answered ? new Error('Glossa’s Windows app stopped. Try again.') : new NotThere('no-app'));
    });
    return port;
  }

  private fail(error: Error): void {
    const waiting = [...this.waiting.values()];
    this.waiting.clear();
    for (const { reject } of waiting) reject(error);
  }

  private closeWhenIdle(): void {
    clearTimeout(this.idle);
    if (this.waiting.size === 0) this.idle = setTimeout(() => this.waiting.size === 0 && this.close(), this.asked ? IDLE_MS : LOOKED_MS);
  }
}
