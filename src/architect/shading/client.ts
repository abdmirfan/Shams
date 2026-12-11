/**
 * Main-thread side of the shading designer's worker (worker.ts, compute.ts).
 *
 * One ComputeClient runs one job at a time. A new job cancels the one still running: the worker
 * is terminated at once (a stale summary of 40 louvres must not delay the next one) and a fresh
 * worker takes the new job; the cancelled promise rejects with CancelledError. Where Web Workers
 * do not exist (Node tests) or cannot start, jobs run in place after one yield.
 */
import { runJob, type Job, type JobError, type SizeJob, type UpdateJob, type UpdateResult } from "./compute";
import type { SizeOutcome } from "./settings";

export class CancelledError extends Error {
  constructor() { super("cancelled"); this.name = "CancelledError"; }
}

type Pending = { id: number; resolve: (v: unknown) => void; reject: (e: Error) => void };

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

export class ComputeClient {
  private worker: Worker | null = null;
  private broken = typeof Worker === "undefined";
  private pending: Pending | null = null;
  private seq = 0;

  run(job: UpdateJob): Promise<UpdateResult>;
  run(job: SizeJob): Promise<SizeOutcome>;
  run(job: Job): Promise<unknown> {
    this.cancel();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject };
      const w = this.getWorker();
      if (w) {
        w.postMessage({ id, job });
        return;
      }
      void tick().then(() => {
        if (this.pending?.id !== id) return; // cancelled meanwhile
        this.pending = null;
        try { resolve(runJob(job)); } catch (e) { reject(e as Error); }
      });
    });
  }

  /** Stops the running job (its promise rejects with CancelledError). */
  cancel() {
    const p = this.pending;
    if (!p) return;
    this.pending = null;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    p.reject(new CancelledError());
  }

  dispose() {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }

  private getWorker(): Worker | null {
    if (this.broken) return null;
    if (this.worker) return this.worker;
    try {
      const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "noor-shading" });
      w.onmessage = (ev: MessageEvent<{ id: number; result?: unknown; error?: JobError }>) => {
        const p = this.pending;
        if (!p || p.id !== ev.data.id) return;
        this.pending = null;
        const err = ev.data.error;
        if (err) p.reject(err.range ? new RangeError(err.message) : new Error(err.message));
        else p.resolve(ev.data.result);
      };
      w.onerror = (ev) => {
        ev.preventDefault?.();
        const p = this.pending;
        this.pending = null;
        w.terminate();
        if (this.worker === w) this.worker = null;
        p?.reject(new Error(`shading worker failed: ${ev.message || "unknown error"}`));
      };
      this.worker = w;
      return w;
    } catch {
      this.broken = true;
      return null;
    }
  }
}
