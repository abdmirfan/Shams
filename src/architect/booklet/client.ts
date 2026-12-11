/**
 * Main-thread side of the booklet worker. One job at a time; cancel() terminates the worker.
 * Only where Web Workers do not exist at all (Node tests) does the job run in place after one
 * yield; in the app a worker that cannot start rejects with BookletWorkerError (never the UI thread).
 */
import type { EpwData } from "../../climate/epw";
import type { BookletData } from "./compute";

export interface BookletResult { data: BookletData; epw: EpwData }

/** Imported by a name Vite does not follow, so the app bundle keeps compute.ts in the worker chunk only. */
const COMPUTE_MODULE = "./compute";

export class CancelledError extends Error {
  constructor() { super("cancelled"); this.name = "CancelledError"; }
}
export class BookletWorkerError extends Error {
  constructor(why: string) { super(`booklet worker failed: ${why}`); this.name = "BookletWorkerError"; }
}

export class BookletClient {
  private worker: Worker | null = null;
  private pending: { id: number; resolve: (r: BookletResult) => void; reject: (e: Error) => void } | null = null;
  private seq = 0;

  compute(text: string): Promise<BookletResult> {
    this.cancel();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject };
      if (typeof Worker === "undefined") {
        setTimeout(() => {
          if (this.pending?.id !== id) return;
          this.pending = null;
          import(/* @vite-ignore */ COMPUTE_MODULE).then((m: typeof import("./compute")) => resolve(m.computeBooklet(text)), reject);
        }, 0);
        return;
      }
      let w: Worker;
      try {
        w = this.getWorker();
      } catch (e) {
        this.pending = null;
        reject(new BookletWorkerError(e instanceof Error ? e.message : String(e)));
        return;
      }
      w.postMessage({ id, text });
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

  dispose() {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "noor-booklet" });
    w.onmessage = (ev: MessageEvent<{ id: number; result?: BookletResult; error?: string }>) => {
      const p = this.pending;
      if (!p || p.id !== ev.data.id) return;
      this.pending = null;
      if (ev.data.error != null) p.reject(new Error(ev.data.error));
      else p.resolve(ev.data.result!);
    };
    w.onerror = (ev) => {
      ev.preventDefault?.();
      const p = this.pending;
      this.pending = null;
      this.worker = null;
      w.terminate();
      p?.reject(new BookletWorkerError(ev.message || "error event"));
    };
    this.worker = w;
    return w;
  }
}
