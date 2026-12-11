/**
 * Main-thread side of the future-climate worker. One job at a time; a new job cancels the
 * running one (the worker is terminated). Only where Web Workers do not exist at all (Node tests)
 * does the job run in place after one yield. In the app, a worker that cannot start or fails
 * rejects with FutureWorkerError (the panel shows it); the job is never moved to the UI thread.
 */
import type { FutureJob, FutureOutcome, ProjectFutureJob, ProjectFutureResult } from "./run";

/**
 * The in-place runner, for Node tests only. Imported by a name Vite does not follow, so the
 * app bundle carries run.ts and the 1.3 MB delta table only in the worker chunk.
 */
const RUN_MODULE = "./run";
const inPlace = (job: FutureJob | ProjectFutureJob): Promise<unknown> =>
  import(/* @vite-ignore */ RUN_MODULE).then((m: typeof import("./run")): Promise<unknown> => ("kind" in job && job.kind === "project" ? m.runProjectJob(job) : m.runFutureJob(job as FutureJob)));

export class CancelledError extends Error {
  constructor() { super("cancelled"); this.name = "CancelledError"; }
}

export class FutureWorkerError extends Error {
  constructor(why: string) { super(`future-climate worker failed: ${why}`); this.name = "FutureWorkerError"; }
}

type Pending = { id: number; resolve: (v: unknown) => void; reject: (e: Error) => void };

export class FutureClient {
  private worker: Worker | null = null;
  private readonly noWorkers = typeof Worker === "undefined";
  private pending: Pending | null = null;
  private seq = 0;

  run(job: FutureJob): Promise<FutureOutcome> {
    return this.post(job) as Promise<FutureOutcome>;
  }

  /** Builds or rebuilds the project's future weather file (run.ts runProjectJob); RangeError when a recipe cannot be rebuilt. */
  runProject(job: ProjectFutureJob): Promise<ProjectFutureResult> {
    return this.post(job) as Promise<ProjectFutureResult>;
  }

  private post(job: FutureJob | ProjectFutureJob): Promise<unknown> {
    this.cancel();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject };
      if (!this.noWorkers) {
        let w: Worker;
        try { w = this.getWorker(); } catch (e) {
          this.pending = null;
          reject(new FutureWorkerError(e instanceof Error ? e.message : String(e)));
          return;
        }
        w.postMessage({ id, job });
        return;
      }
      setTimeout(() => {
        if (this.pending?.id !== id) return;
        this.pending = null;
        inPlace(job).then(resolve, reject);
      }, 0);
    });
  }

  cancel() {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    this.worker?.terminate();
    this.worker = null;
    p.reject(new CancelledError());
  }

  dispose() { this.cancel(); }

  /** The worker, created on first use; throws when it cannot be created. */
  private getWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "noor-future" });
    w.onmessage = (ev: MessageEvent<{ id: number; result?: unknown; error?: string; name?: string }>) => {
      const p = this.pending;
      if (!p || p.id !== ev.data.id) return;
      this.pending = null;
      if (ev.data.error != null) p.reject(ev.data.name === "RangeError" ? new RangeError(ev.data.error) : new Error(ev.data.error));
      else p.resolve(ev.data.result);
    };
    w.onerror = (ev) => {
      ev.preventDefault?.();
      console.error("future-climate worker failed", ev.message ?? ev);
      const p = this.pending;
      this.pending = null;
      this.worker = null; // the next job tries a new worker
      w.terminate();
      p?.reject(new FutureWorkerError(ev.message || "error event"));
    };
    this.worker = w;
    return w;
  }
}
