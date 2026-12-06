/**
 * A pool of Web Workers that share out a sun-hours run.
 *
 * - One worker per logical core, minus one for the UI (at least one).
 * - The shadow-casting geometry (the "context") is sent to each worker once,
 *   as a serialised MeshBVH plus its positions, in transferable buffers
 *   (moved, not copied, across the thread boundary; each worker gets its
 *   own copy because SharedArrayBuffer needs cross-origin isolation, which
 *   the app does not enable).
 * - The cells are cut into chunks (about 8 per worker) handed out as workers
 *   come free, so a slow chunk (e.g. a shaded courtyard) does not hold up
 *   the rest.
 * - Cancel with an AbortSignal: busy workers are terminated (the only way to
 *   stop a worker mid-calculation) and quietly recreated on the next run.
 *
 * Usage:
 *   const pool = new SunHoursPool();
 *   pool.setContext(buildContext(contextGeometries));
 *   const hours = await pool.run(
 *     { points: grid.centroids, normals: grid.normals, sun, twoSided: grid.kind !== "ground" },
 *     { onProgress: (f) => bar.value = f, signal: abort.signal });
 */
import { MeshBVH } from "three-mesh-bvh";
import type { ChunkMessage, ContextMessage, FromWorker, JobMessage, ToWorker } from "./protocol";
import type { SunVectorsInput } from "./sunhours";

/** The part of the Worker interface the pool uses (lets tests pass a fake). */
export interface WorkerLike {
  postMessage(msg: ToWorker, transfer: Transferable[]): void;
  terminate(): void;
  onmessage: ((ev: { data: FromWorker }) => void) | null;
  onerror: ((ev: { message?: string }) => void) | null;
}

export interface PoolOptions {
  /** Number of workers. Default: navigator.hardwareConcurrency - 1 (at least 1). */
  workers?: number;
  /** Worker factory; default creates the Vite module worker in worker.ts. */
  createWorker?: () => WorkerLike;
}

export interface SunHoursJob {
  /** Cell test points, xyz interleaved. */
  points: Float32Array;
  /** Unit normals, xyz interleaved. */
  normals: Float32Array;
  sun: SunVectorsInput;
  /** Default true; pass false for ground grids. */
  twoSided?: boolean;
  /** Ray start offset (m), default 0.01. */
  offset?: number;
}

export interface RunOptions {
  /** Fraction done, 0..1. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
  /** Cells per chunk; default about 8 chunks per worker. */
  chunkSize?: number;
}

export interface RunStats {
  rays: number;
  seconds: number;
}

export function defaultWorkerCount(): number {
  const n = typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Math.max(1, n - 1);
}

function defaultCreateWorker(): WorkerLike {
  return new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;
}

interface Slot { worker: WorkerLike; contextVersion: number }

export class SunHoursPool {
  readonly size: number;
  private readonly create: () => WorkerLike;
  private slots: Slot[] = [];
  private context: MeshBVH | null = null;
  private contextVersion = 0;
  private nextJobId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  /** Stats of the last finished run. */
  lastStats: RunStats | null = null;

  constructor(options: PoolOptions = {}) {
    this.size = Math.max(1, Math.floor(options.workers ?? defaultWorkerCount()));
    this.create = options.createWorker ?? defaultCreateWorker;
  }

  /**
   * Sets the shadow-casting geometry for the following runs (null = nothing
   * casts shade). Pass a BVH from buildContext() (context.ts): the pool
   * sends its plain Float32Array positions, so interleaved or quantised
   * position attributes are not supported here.
   */
  setContext(bvh: MeshBVH | null): void {
    this.context = bvh;
    this.contextVersion++;
  }

  /**
   * Computes sun hours for every cell. Runs are queued: a second call waits
   * for the first to finish. Rejects with an AbortError when cancelled.
   */
  run(job: SunHoursJob, options: RunOptions = {}): Promise<Float32Array> {
    const p = this.queue.then(() => this.runNow(job, options));
    this.queue = p.catch(() => undefined);
    return p;
  }

  /** Terminates all workers. The pool can still be used; workers are recreated on demand. */
  dispose(): void {
    for (const s of this.slots) s.worker.terminate();
    this.slots = [];
  }

  private ensureWorkers(): void {
    while (this.slots.length < this.size) this.slots.push({ worker: this.create(), contextVersion: -1 });
  }

  private sendContext(slot: Slot): void {
    let msg: ContextMessage;
    const transfer: Transferable[] = [];
    if (this.context) {
      // Fresh copies for each worker, so they can be transferred (moved).
      const bvh = MeshBVH.serialize(this.context, { cloneBuffers: true });
      const positions = (this.context.geometry.getAttribute("position").array as Float32Array).slice();
      transfer.push(...bvh.roots, positions.buffer);
      if (bvh.index) transfer.push(bvh.index.buffer);
      if (bvh.indirectBuffer) transfer.push(bvh.indirectBuffer.buffer);
      msg = { type: "context", version: this.contextVersion, bvh, positions };
    } else {
      msg = { type: "context", version: this.contextVersion, bvh: null, positions: null };
    }
    slot.worker.postMessage(msg, transfer);
    slot.contextVersion = this.contextVersion;
  }

  private runNow(job: SunHoursJob, options: RunOptions): Promise<Float32Array> {
    const total = Math.floor(job.points.length / 3);
    const out = new Float32Array(total);
    const signal = options.signal;
    if (signal?.aborted) return Promise.reject(abortError());
    if (total === 0) { options.onProgress?.(1); return Promise.resolve(out); }

    this.ensureWorkers();
    const jobId = this.nextJobId++;
    const chunkSize = Math.max(1, Math.floor(options.chunkSize ?? Math.max(64, Math.ceil(total / (this.size * 8)))));
    const chunks: { start: number; end: number }[] = [];
    for (let s = 0; s < total; s += chunkSize) chunks.push({ start: s, end: Math.min(total, s + chunkSize) });
    const chunkDone = new Float64Array(chunks.length); // cells done per chunk, for progress
    let next = 0;
    let finished = 0;
    let rays = 0;
    const t0 = Date.now();

    return new Promise<Float32Array>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        for (const s of this.slots) { s.worker.onmessage = null; s.worker.onerror = null; }
      };
      const fail = (err: unknown) => {
        if (settled) return;
        cleanup();
        this.dispose(); // workers may be mid-chunk; replace them
        reject(err);
      };
      const onAbort = () => fail(abortError());
      signal?.addEventListener("abort", onAbort);

      const report = () => {
        if (!options.onProgress) return;
        let done = 0;
        for (let i = 0; i < chunkDone.length; i++) done += chunkDone[i];
        options.onProgress(Math.min(1, done / total));
      };

      const sendNext = (slot: Slot) => {
        if (next >= chunks.length) return;
        const id = next++;
        const { start, end } = chunks[id];
        const points = job.points.slice(3 * start, 3 * end);
        const normals = job.normals.slice(3 * start, 3 * end);
        const msg: ChunkMessage = { type: "chunk", jobId, chunkId: id, points, normals };
        slot.worker.postMessage(msg, [points.buffer, normals.buffer]);
      };

      for (const slot of this.slots) {
        slot.worker.onmessage = (ev) => {
          if (settled) return;
          const m = ev.data;
          if (m.jobId !== jobId && m.type !== "error") return;
          if (m.type === "error") { fail(new Error(`sun-hours worker: ${m.message}`)); return; }
          if (m.type === "progress") { chunkDone[m.chunkId] = m.done; report(); return; }
          // result
          const { start, end } = chunks[m.chunkId];
          out.set(m.hours.subarray(0, end - start), start);
          chunkDone[m.chunkId] = end - start;
          rays += m.rays;
          finished++;
          report();
          if (finished === chunks.length) {
            cleanup();
            this.lastStats = { rays, seconds: (Date.now() - t0) / 1000 };
            resolve(out);
          } else {
            sendNext(slot);
          }
        };
        slot.worker.onerror = (ev) => fail(new Error(`sun-hours worker crashed: ${ev.message ?? "unknown error"}`));

        if (slot.contextVersion !== this.contextVersion) this.sendContext(slot);
        // Each worker gets its own copy of the sun vectors (small: 16 bytes each).
        const sunVectors = job.sun.vectors.slice(0, 3 * job.sun.count);
        const sunWeights = job.sun.weights.slice(0, job.sun.count);
        const jm: JobMessage = {
          type: "job", jobId, sunVectors, sunWeights, sunCount: job.sun.count,
          offset: job.offset ?? 0.01, twoSided: job.twoSided ?? true,
        };
        slot.worker.postMessage(jm, [sunVectors.buffer, sunWeights.buffer]);
        sendNext(slot);
      }
    });
  }
}

function abortError(): Error {
  if (typeof DOMException !== "undefined") return new DOMException("Sun-hours run cancelled", "AbortError");
  const e = new Error("Sun-hours run cancelled");
  e.name = "AbortError";
  return e;
}
