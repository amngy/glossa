export interface LineQueueOptions {
  /** Most lines in one request. */
  together: number;
  /** Most requests at a time. */
  parallel: number;
}

/**
 * Lines waiting for the AI model, by their place in the track. The line on screen goes first and alone, since it's
 * waited for; the ones to come go in groups, which costs a fraction of one request per line. A line that can't be
 * grouped goes alone too.
 */
export class LineQueue {
  private readonly waiting = new Set<number>();
  private running = 0;
  private scheduled = false;

  constructor(
    private readonly options: LineQueueOptions,
    /** The line on screen, or the next one. */
    private readonly current: () => number,
    /** Translates these lines. Must not fail. */
    private readonly run: (lines: number[]) => Promise<void>,
    private readonly canGroup: (line: number) => boolean = () => true,
  ) {}

  /** Lines added in the same moment are grouped. */
  add(line: number): void {
    this.waiting.add(line);
    this.schedule();
  }

  /** Gives up on waiting lines outside `first` to `last`, after a jump. Returns them. */
  keepOnly(first: number, last: number): number[] {
    const dropped = [...this.waiting].filter((line) => line < first || line > last);
    for (const line of dropped) this.waiting.delete(line);
    return dropped;
  }

  clear(): void {
    this.waiting.clear();
  }

  private schedule(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      while (this.running < this.options.parallel && this.waiting.size > 0) {
        this.running++;
        void this.run(this.take()).finally(() => {
          this.running--;
          this.schedule();
        });
      }
    });
  }

  private take(): number[] {
    const current = this.current();
    const inOrder = [...this.waiting].sort((a, b) => a - b);
    const first = inOrder.find((line) => line >= current) ?? inOrder[0]!;
    const lines = [first];
    this.waiting.delete(first);
    if (first === current || !this.canGroup(first)) return lines;
    for (let next = first + 1; lines.length < this.options.together && this.waiting.has(next) && this.canGroup(next); next++) {
      this.waiting.delete(next);
      lines.push(next);
    }
    return lines;
  }
}
