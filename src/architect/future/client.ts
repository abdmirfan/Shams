/**
 * Main-thread side of the future-climate worker. One job at a time; a new job cancels the
 * running one (the worker is terminated). Where Web Workers do not exist (Node tests) or cannot
 * start, the job runs in place after one yield.
 */
import { runFutureJob, type FutureJob, type FutureOutcome } from "./run";

export class CancelledError extends Error {
  constructor() { super("cancelled"); this.name = "CancelledError"; }
}

type Pending = { id: number; resolve: (v: FutureOutcome) => void; reject: (e: Error) => void };

export class FutureClient {
  private worker: Worker | null = null;
  private broken = typeof Worker === "undefined";
  private pending: Pending | null = null;
  private seq = 0;

  run(job: FutureJob): Promise<FutureOutcome> {
    this.cancel();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject };
      const w = this.getWorker();
      if (w) { w.postMessage({ id, job }); return; }
      setTimeout(() => {
        if (this.pending?.id !== id) return;
        this.pending = null;
        runFutureJob(job).then(resolve, reject);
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

  private getWorker(): Worker | null {
    if (this.broken) return null;
    if (this.worker) return this.worker;
    try {
      const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "noor-future" });
      w.onmessage = (ev: MessageEvent<{ id: number; result?: FutureOutcome; error?: string }>) => {
        const p = this.pending;
        if (!p || p.id !== ev.data.id) return;
        this.pending = null;
        if (ev.data.error != null) p.reject(new Error(ev.data.error));
        else p.resolve(ev.data.result!);
      };
      w.onerror = (ev) => {
        ev.preventDefault?.();
        this.broken = true; // fall back to in-place for this and later jobs
        const p = this.pending;
        this.pending = null;
        this.worker = null;
        p?.reject(new Error("future-climate worker failed"));
      };
      this.worker = w;
      return w;
    } catch {
      this.broken = true;
      return null;
    }
  }
}
