/**
 * Live feedback without freezing: edits arrive at pointer-move rate (60+ per second), the
 * computation (in a worker) takes tens to hundreds of milliseconds. The scheduler waits until
 * the edits pause for `delay` ms, runs at most one job at a time, and when edits came in while
 * a job ran, runs once more with the latest input only (intermediate inputs are skipped, never
 * queued). A result for an input that is no longer the latest is dropped.
 *
 * A stale job that has already run for more than `abortAfter` ms (300) is not waited for: when
 * newer input is due, `abort` is called (the client terminates its worker, which rejects the
 * job) and the newer input starts at once. Short jobs are left to finish (restarting a worker
 * costs more than they do).
 *
 * Timers are injected so the behaviour is tested without real time.
 */
export interface Timers {
  set(f: () => void, ms: number): unknown;
  clear(h: unknown): void;
  /** Milliseconds, monotonic. */
  now?(): number;
}

const realTimers: Timers = {
  set: (f, ms) => setTimeout(f, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
};

export interface AbortOptions {
  /** Stops the running job; its promise must then reject (or resolve) soon. */
  abort: () => void;
  /** A stale job older than this is aborted when newer input is due, ms (default 300). */
  after?: number;
}

export class LiveScheduler<I, O> {
  private timer: unknown = null;
  private latest: { seq: number; input: I } | null = null;
  private running: number | null = null;
  private startedAt = 0;
  private aborting = false;
  private abortTimer: unknown = null;
  private seq = 0;
  private disposed = false;
  /** Jobs started (for tests and the status line). */
  runs = 0;
  /** Jobs aborted because newer input was due (for tests). */
  aborts = 0;

  constructor(
    private run: (input: I) => Promise<O>,
    private onResult: (out: O, input: I) => void,
    private onError: (e: unknown) => void = () => {},
    private delay = 250,
    private timers: Timers = realTimers,
    private abortOpts: AbortOptions | null = null,
  ) {}

  /** A new input: replaces any input not yet started; runs after `delay` ms without new input. */
  schedule(input: I, delay = this.delay) {
    if (this.disposed) return;
    this.latest = { seq: ++this.seq, input };
    if (this.timer != null) this.timers.clear(this.timer);
    this.timer = this.timers.set(() => {
      this.timer = null;
      this.kick();
    }, delay);
  }

  /** Something is waiting or running. */
  get busy(): boolean {
    return this.timer != null || this.running != null;
  }

  /** Drops what is waiting; a running job finishes but its result is ignored. */
  cancel() {
    if (this.timer != null) this.timers.clear(this.timer);
    this.timer = null;
    this.latest = null;
    this.seq++;
  }

  dispose() {
    this.cancel();
    if (this.abortTimer != null) this.timers.clear(this.abortTimer);
    this.abortTimer = null;
    this.disposed = true;
  }

  private kick() {
    if (!this.latest || this.disposed) return;
    if (this.running != null) {
      // Newer input is due while a job runs: abort the job if it has run long already.
      const a = this.abortOpts;
      if (a && !this.aborting && this.timers.now && this.abortTimer == null) {
        const left = (a.after ?? 300) - (this.timers.now() - this.startedAt);
        if (left <= 0) {
          this.aborting = true;
          this.aborts++;
          a.abort();
        } else {
          // Not old enough yet: look again when it is (cleared if the job ends first).
          this.abortTimer = this.timers.set(() => { this.abortTimer = null; if (this.timer == null) this.kick(); }, left + 1);
        }
      }
      return;
    }
    const job = this.latest;
    this.latest = null;
    this.running = job.seq;
    this.startedAt = this.timers.now?.() ?? 0;
    this.aborting = false;
    this.runs++;
    this.run(job.input).then(
      (out) => {
        this.running = null;
        // Newer input waiting or arrived: this result is stale.
        if (!this.disposed && job.seq === this.seq) this.onResult(out, job.input);
        this.next();
      },
      (e) => {
        this.running = null;
        if (!this.disposed && job.seq === this.seq) this.onError(e);
        this.next();
      },
    );
  }

  /** After a job: the latest input waits only if its debounce timer is not still counting. */
  private next() {
    if (this.abortTimer != null) { this.timers.clear(this.abortTimer); this.abortTimer = null; }
    if (this.latest && this.timer == null) this.kick();
  }
}
