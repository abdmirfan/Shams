/**
 * Main-thread side of the thermal-bridge worker. One job at a time; a new job cancels the
 * running one (the worker is terminated). A section takes three solves (psi, f_Rsi and the mesh
 * check). Measured under Node on the review machine (2026-12-11): 40-250 ms for the default
 * junctions above ground, about 0.5 s for the ground floor at B = 8 m, and 0.8-1.2 s for the
 * ground floor at B = 50 m (38 000-44 000 nodes, 0.25-0.5 s per solve), so it never runs on
 * the UI thread in the app. Only where Web Workers do not exist at all (Node tests) does the
 * job run in place after one yield.
 */
import type { BridgeJob, BridgeResult } from "./compute";

/** The in-place runner, for Node tests only (a name Vite does not follow, so the solver stays in the worker chunk). */
const COMPUTE_MODULE = "./compute";
const inPlace = (job: BridgeJob): Promise<BridgeResult> =>
  import(/* @vite-ignore */ COMPUTE_MODULE).then((m: typeof import("./compute")) => m.runBridge(job));

export class CancelledError extends Error {
  constructor() { super("cancelled"); this.name = "CancelledError"; }
}

export class BridgeWorkerError extends Error {
  constructor(why: string) { super(`thermal-bridge worker failed: ${why}`); this.name = "BridgeWorkerError"; }
}

type Pending = { id: number; resolve: (v: BridgeResult) => void; reject: (e: Error) => void };

export class BridgeClient {
  private worker: Worker | null = null;
  private readonly noWorkers = typeof Worker === "undefined";
  private pending: Pending | null = null;
  private seq = 0;

  run(job: BridgeJob): Promise<BridgeResult> {
    this.cancel();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject };
      if (!this.noWorkers) {
        let w: Worker;
        try { w = this.getWorker(); } catch (e) {
          this.pending = null;
          reject(new BridgeWorkerError(e instanceof Error ? e.message : String(e)));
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

  dispose() { this.cancel(); this.worker?.terminate(); this.worker = null; }

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "noor-bridges" });
    w.onmessage = (ev: MessageEvent<{ id: number | null; result?: BridgeResult; error?: string; name?: string }>) => {
      const p = this.pending;
      if (!p || (ev.data.id !== null && p.id !== ev.data.id)) return;
      this.pending = null;
      if (ev.data.name === "BridgeWorkerError") p.reject(new BridgeWorkerError(ev.data.error ?? "error"));
      else if (ev.data.error != null) p.reject(ev.data.name === "RangeError" ? new RangeError(ev.data.error) : new Error(ev.data.error));
      else p.resolve(ev.data.result!);
    };
    // A message that cannot be deserialised (structured clone failure) would otherwise leave the
    // panel on "Calculating..." for ever: reject the pending run as for a worker error.
    w.onmessageerror = () => {
      console.error("thermal-bridge worker: a message could not be deserialised");
      const p = this.pending;
      this.pending = null;
      this.worker = null;
      w.terminate();
      p?.reject(new BridgeWorkerError("message could not be deserialised"));
    };
    w.onerror = (ev) => {
      ev.preventDefault?.();
      console.error("thermal-bridge worker failed", ev.message ?? ev);
      const p = this.pending;
      this.pending = null;
      this.worker = null;
      w.terminate();
      p?.reject(new BridgeWorkerError(ev.message || "error event"));
    };
    this.worker = w;
    return w;
  }
}
