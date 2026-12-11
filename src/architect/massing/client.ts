/**
 * UI-thread side of the massing worker. One job at a time (the scheduler makes sure); the
 * climate text is sent once per climate (the worker keeps it), or again when the worker asks.
 * Where Web Workers do not exist at all (Node tests) the job runs in place after one yield;
 * in the app a worker that cannot start rejects (never computes on the UI thread).
 */
import type { MassCore, MassJob, MassReply } from "./compute";
import type { SolarResult } from "./solar";

/** Imported by a name Vite does not follow, so compute.ts stays in the worker chunk. */
const COMPUTE_MODULE = "./compute";

export class MassWorkerError extends Error {
  constructor(why: string) { super(`massing worker failed: ${why}`); this.name = "MassWorkerError"; }
}

export class MassAbortedError extends Error {
  constructor() { super("aborted"); this.name = "AbortError"; }
}

export type MassRequest = Omit<MassJob, "id" | "text">;

export class MassClient {
  private worker: Worker | null = null;
  private local: MassCore | null = null;
  private sentKey: string | null = null;
  private seq = 0;
  private pending = new Map<number, { job: MassJob; text: () => Promise<string | null>; resolve: (r: SolarResult) => void; reject: (e: Error) => void }>();

  /** `text` is asked only when the worker does not hold this climate yet. */
  async compute(req: MassRequest, text: () => Promise<string | null>): Promise<SolarResult> {
    const id = ++this.seq;
    const job: MassJob = { ...req, id };
    if (this.sentKey !== req.climateKey) {
      const t = await text();
      if (t == null) throw new Error("no climate file");
      job.text = t;
    }
    if (typeof Worker === "undefined") {
      await new Promise((r) => setTimeout(r, 0));
      if (!this.local) {
        const m = (await import(/* @vite-ignore */ COMPUTE_MODULE)) as typeof import("./compute");
        this.local = new m.MassCore();
      }
      return this.finish(this.local.run(job), job, text);
    }
    return new Promise((resolve, reject) => {
      this.pending.set(id, { job, text, resolve, reject });
      try {
        this.getWorker().postMessage(job);
        if (job.text != null) this.sentKey = job.climateKey;
      } catch (e) {
        this.pending.delete(id);
        reject(new MassWorkerError(e instanceof Error ? e.message : String(e)));
      }
    });
  }

  private async finish(r: MassReply, job: MassJob, text: () => Promise<string | null>): Promise<SolarResult> {
    if ("result" in r) { if (job.text != null) this.sentKey = job.climateKey; return r.result; }
    if ("error" in r) throw new Error(r.error);
    // The worker lost the climate (or has another): send it again once.
    this.sentKey = null;
    const t = await text();
    if (t == null) throw new Error("no climate file");
    const again = this.local!.run({ ...job, text: t });
    if ("result" in again) { this.sentKey = job.climateKey; return again.result; }
    throw new Error("error" in again ? again.error : "climate not accepted");
  }

  /**
   * Stops the running job now: the worker is terminated (a fresh one starts with the next job
   * and is sent the climate again) and every pending job rejects with MassAbortedError. In Node
   * (no Worker) jobs run in one piece and cannot be stopped: nothing happens.
   */
  abort() {
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    this.sentKey = null;
    for (const p of this.pending.values()) p.reject(new MassAbortedError());
    this.pending.clear();
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error("disposed"));
    this.pending.clear();
  }

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "noor-massing" });
    w.onmessage = (ev: MessageEvent<MassReply>) => {
      const p = this.pending.get(ev.data.id);
      if (!p) return;
      const r = ev.data;
      if ("result" in r) { this.pending.delete(r.id); p.resolve(r.result); return; }
      if ("error" in r) { this.pending.delete(r.id); p.reject(new Error(r.error)); return; }
      // needText: resend with the climate file.
      this.sentKey = null;
      void p.text().then((t) => {
        if (t == null) { this.pending.delete(r.id); p.reject(new Error("no climate file")); return; }
        p.job.text = t;
        w.postMessage(p.job);
        this.sentKey = p.job.climateKey;
      }, (e) => { this.pending.delete(r.id); p.reject(e instanceof Error ? e : new Error(String(e))); });
    };
    w.onerror = (ev) => {
      ev.preventDefault?.();
      const err = new MassWorkerError(ev.message || "worker error");
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
      this.worker = null;
      this.sentKey = null;
      w.terminate();
    };
    this.worker = w;
    return w;
  }
}
