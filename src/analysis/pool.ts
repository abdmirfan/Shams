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
import type { ChunkMessage, ContextCopy, ContextMessage, FromWorker, JobMessage, PartRef, ToWorker, VisibilityJobMessage } from "./protocol";
import type { AnalysisGrid } from "./grid";
import { drawGrid, type DrawArrays, type PrepareInput, type PrepareStage } from "./prepare";
import type { SunVectorsInput } from "./sunhours";
import { wordsPerCell } from "./radiation";
import { NativeRays } from "../native/analysis";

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
  /** prepare(): arrays above this size go to the worker in pieces of this size (default 4 MB). */
  partBytes?: number;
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

/** A radiation visibility run (radiation.ts): one bit per cell and direction. */
export interface VisibilityJob {
  points: Float32Array;
  normals: Float32Array;
  /** Ray directions, model axes, xyz interleaved (radiationDirections()). */
  dirs: { count: number; vectors: Float32Array };
  /** Default true; pass false for ground grids. */
  twoSided?: boolean;
  /** Ray start offset (m), default 0.1. */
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

interface Slot { worker: WorkerLike; contextVersion: number; /** Key of the grids kept by the worker for draw(). */ drawKey?: number }

export class SunHoursPool {
  readonly size: number;
  private readonly create: () => WorkerLike;
  private readonly partBytes: number;
  private slots: Slot[] = [];
  private context: MeshBVH | null = null;
  /** Serialised context made by prepare() in a worker; kept to send to workers created later. */
  private contextCopy: ContextCopy | null = null;
  private contextVersion = 0;
  private drawKeys = new WeakMap<object, number>();
  private nextDrawKey = 1;
  private nextPartKey = 1;
  private nextJobId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  /** Stats of the last finished run. */
  lastStats: RunStats | null = null;
  /** Desktop app: rays in the native core (src/native/analysis.ts), same results; the workers are the fallback. */
  private native = new NativeRays();

  constructor(options: PoolOptions = {}) {
    this.size = Math.max(1, Math.floor(options.workers ?? defaultWorkerCount()));
    this.create = options.createWorker ?? defaultCreateWorker;
    this.partBytes = options.partBytes ?? 4 << 20;
  }

  /**
   * Sets the shadow-casting geometry for the following runs (null = nothing
   * casts shade). Pass a BVH from buildContext() (context.ts): the pool
   * sends its plain Float32Array positions, so interleaved or quantised
   * position attributes are not supported here.
   */
  setContext(bvh: MeshBVH | null): void {
    this.context = bvh;
    this.contextCopy = null;
    this.contextVersion++;
    this.native.clear();
  }

  /**
   * Builds the blocker BVH and the grids in a worker (prepare.ts) and makes
   * that BVH the context of every worker for the following runs. The UI
   * thread only copies the mesh arrays into the message. Queued like run().
   */
  prepare(input: PrepareInput, options: { signal?: AbortSignal; onStage?: (s: PrepareStage) => void } = {}): Promise<{ grids: AnalysisGrid[]; maxAbs: number }> {
    return this.enqueue(async () => {
      this.ensureWorkers();
      const version = ++this.contextVersion;
      this.context = null;
      this.contextCopy = null;
      this.native.clear();
      // With the native core the other workers get the context only if a run falls back to them (sendContext).
      const nativeOn = await NativeRays.available();
      const [first, ...rest] = this.slots;
      let sent: { input: PrepareInput; refs: PartRef[] };
      try {
        sent = await this.sendInParts(first.worker, input, options.signal);
      } catch (e) {
        this.dispose(); // parts already sent are dropped with the worker
        throw e;
      }
      return this.request<{ grids: AnalysisGrid[]; maxAbs: number }>(first, (jobId) => [{ type: "prepare", jobId, version, copies: nativeOn ? 1 : rest.length + 1, input: sent.input, refs: sent.refs }, []], options.signal, (m) => {
        if (m.type === "stage") { options.onStage?.(m.stage); return undefined; }
        if (m.type !== "prepared") return undefined;
        first.contextVersion = version;
        if (nativeOn) {
          this.contextCopy = m.contexts[0] ?? null;
          this.native.setContext(version, this.contextCopy?.positions ?? null);
          return { value: { grids: m.grids, maxAbs: m.maxAbs } };
        }
        // One copy per other worker (moved, not copied, on this thread) and one kept for workers made later.
        rest.forEach((slot, i) => {
          const c = m.contexts[i];
          const msg: ContextMessage = { type: "context", version, bvh: c?.bvh ?? null, positions: c?.positions ?? null };
          slot.worker.postMessage(msg, c ? contextTransfer(c) : []);
          slot.contextVersion = version;
        });
        this.contextCopy = m.contexts[rest.length] ?? null;
        return { value: { grids: m.grids, maxAbs: m.maxAbs } };
      });
    });
  }

  /** Runs one of worker-core.ts CALLS (sky, draw, integrate) in a worker. Queued like run(). */
  call<T>(fn: string, args: unknown, options: { signal?: AbortSignal; transfer?: Transferable[] } = {}): Promise<T> {
    return this.enqueue(() => {
      this.ensureWorkers();
      return this.request<T>(this.slots[0], (jobId) => [{ type: "call", jobId, fn, args }, options.transfer ?? []], options.signal,
        (m) => (m.type === "callResult" ? { value: m.value as T } : undefined));
    });
  }

  /** One message to one worker and its answer (`accept` returns the value when the answer has come). */
  private request<T>(slot: Slot, make: (jobId: number) => [ToWorker, Transferable[]], signal: AbortSignal | undefined,
    accept: (m: FromWorker) => { value: T } | undefined): Promise<T> {
    if (signal?.aborted) return Promise.reject(abortError());
    const jobId = this.nextJobId++;
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        slot.worker.onmessage = null;
        slot.worker.onerror = null;
      };
      const fail = (err: unknown) => {
        if (settled) return;
        cleanup();
        this.dispose(); // the worker may be mid-job; replace it (and drop contexts now out of step)
        reject(err);
      };
      const onAbort = () => fail(abortError());
      signal?.addEventListener("abort", onAbort);
      slot.worker.onmessage = (ev) => {
        if (settled) return;
        const m = ev.data;
        if (m.type === "error") { fail(new Error(m.message)); return; }
        if (m.jobId !== jobId) return;
        const r = accept(m);
        if (r) { cleanup(); resolve(r.value); }
      };
      slot.worker.onerror = (ev) => fail(new Error(`analysis worker crashed: ${ev.message ?? "unknown error"}`));
      const [msg, transfer] = make(jobId);
      slot.worker.postMessage(msg, transfer);
    });
  }

  /**
   * Computes sun hours for every cell. Runs are queued: a second call waits
   * for the first to finish. Rejects with an AbortError when cancelled.
   */
  run(job: SunHoursJob, options: RunOptions = {}): Promise<Float32Array> {
    return this.enqueue(async () => {
      const t0 = Date.now();
      const n = await this.native.sunHours(this.contextVersion, job, options);
      if (!n) return this.runNow(job, options);
      this.lastStats = { rays: n.stats.rays, seconds: (Date.now() - t0) / 1000 };
      return n.hours;
    });
  }

  /**
   * Radiation visibility bits for every cell (wordsPerCell(dirs.count) words
   * per cell, radiation.ts). Queued like run().
   */
  runVisibility(job: VisibilityJob, options: RunOptions = {}): Promise<Uint32Array> {
    return this.enqueue(async () => {
      const t0 = Date.now();
      const n = await this.native.visibility(this.contextVersion, job, options);
      if (n) {
        this.lastStats = { rays: n.stats.rays, seconds: (Date.now() - t0) / 1000 };
        return n.bits;
      }
      const W = wordsPerCell(job.dirs.count);
      return this.runChunks<Uint32Array>(job.points, job.normals, options, W, (n) => new Uint32Array(n * W),
        (jobId) => {
          const dirs = job.dirs.vectors.slice(0, 3 * job.dirs.count);
          const m: VisibilityJobMessage = { type: "visJob", jobId, dirs, dirCount: job.dirs.count, offset: job.offset ?? 0.1, twoSided: job.twoSided ?? true };
          return [m, [dirs.buffer]];
        });
    });
  }

  /**
   * Sends the large mesh arrays of a prepare in 4 MB pieces, giving the UI a turn
   * every few pieces: one structured clone of a 5M-triangle model took ~0.4 s on
   * the UI thread. Small arrays stay in the prepare message. Shared arrays go once.
   */
  private async sendInParts(worker: WorkerLike, input: PrepareInput, signal?: AbortSignal): Promise<{ input: PrepareInput; refs: PartRef[] }> {
    const PIECE = this.partBytes, INLINE = this.partBytes;
    const keys = new Map<ArrayBufferView, number>();
    const refs: PartRef[] = [];
    let t0 = performance.now();
    const send = async (arr: Float32Array | Uint32Array | Uint16Array): Promise<number> => {
      const known = keys.get(arr);
      if (known) return known;
      const key = this.nextPartKey++;
      keys.set(arr, key);
      const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      for (let off = 0; off < bytes.length; off += PIECE) {
        const piece = bytes.slice(off, off + PIECE);
        worker.postMessage({ type: "part", key, byteLength: bytes.length, offset: off, data: piece.buffer }, [piece.buffer]);
        if (performance.now() - t0 > 8) {
          await new Promise((r) => setTimeout(r, 0));
          if (signal?.aborted) throw abortError();
          t0 = performance.now();
        }
      }
      return key;
    };
    const meshes = [];
    for (let i = 0; i < input.meshes.length; i++) {
      const m = { ...input.meshes[i] };
      if (m.position.byteLength > INLINE) {
        refs.push({ mesh: i, field: "position", key: await send(m.position), kind: "f32" });
        m.position = new Float32Array(0);
      }
      if (m.index && m.index.byteLength > INLINE) {
        refs.push({ mesh: i, field: "index", key: await send(m.index), kind: m.index instanceof Uint16Array ? "u16" : "u32" });
        m.index = null;
      }
      meshes.push(m);
    }
    return { input: { ...input, meshes }, refs };
  }

  /**
   * Result mesh arrays (worker-core draw). The grids go to the worker once per
   * result and stay there, so a redraw (smooth on/off, a cached-rays rerun)
   * sends only the values: the grids of a 500k-triangle model took ~90 ms to
   * copy into each message.
   */
  draw(grids: AnalysisGrid[], values: Float32Array[], smooth: boolean, options: { signal?: AbortSignal } = {}): Promise<DrawArrays[]> {
    let key = this.drawKeys.get(grids);
    if (!key) { key = this.nextDrawKey++; this.drawKeys.set(grids, key); }
    const k = key;
    return this.enqueue(() => {
      this.ensureWorkers();
      const slot = this.slots[0];
      const send = slot.drawKey !== k;
      return this.request<DrawArrays[]>(slot, (jobId) => [{ type: "call", jobId, fn: "draw", args: { key: k, grids: send ? grids.map(drawGrid) : undefined, values, smooth } }, []], options.signal, (m) => {
        if (m.type !== "callResult") return undefined;
        slot.drawKey = k;
        return { value: m.value as DrawArrays[] };
      });
    });
  }

  private enqueue<T>(f: () => Promise<T>): Promise<T> {
    const p = this.queue.then(f);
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
    if (this.contextCopy) {
      // A worker made after prepare() (e.g. after a Cancel): structured-cloned from the kept copy.
      msg = { type: "context", version: this.contextVersion, bvh: this.contextCopy.bvh, positions: this.contextCopy.positions };
    } else if (this.context) {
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
    return this.runChunks<Float32Array>(job.points, job.normals, options, 1, (n) => new Float32Array(n), (jobId) => {
      // Each worker gets its own copy of the sun vectors (small: 16 bytes each).
      const sunVectors = job.sun.vectors.slice(0, 3 * job.sun.count);
      const sunWeights = job.sun.weights.slice(0, job.sun.count);
      const jm: JobMessage = {
        type: "job", jobId, sunVectors, sunWeights, sunCount: job.sun.count,
        offset: job.offset ?? 0.01, twoSided: job.twoSided ?? true,
      };
      return [jm, [sunVectors.buffer, sunWeights.buffer]];
    });
  }

  /**
   * Shares cells out in chunks. `perCell` = output values per cell;
   * `jobMessage` makes the per-worker job settings (called once per worker,
   * so its buffers can be transferred).
   */
  private runChunks<T extends Float32Array | Uint32Array>(
    points: Float32Array,
    normals: Float32Array,
    options: RunOptions,
    perCell: number,
    alloc: (cells: number) => T,
    jobMessage: (jobId: number) => [ToWorker, Transferable[]],
  ): Promise<T> {
    const total = Math.floor(points.length / 3);
    const out = alloc(total);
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

    return new Promise<T>((resolve, reject) => {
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
        const p = points.slice(3 * start, 3 * end);
        const n = normals.slice(3 * start, 3 * end);
        const msg: ChunkMessage = { type: "chunk", jobId, chunkId: id, points: p, normals: n };
        slot.worker.postMessage(msg, [p.buffer, n.buffer]);
      };

      for (const slot of this.slots) {
        slot.worker.onmessage = (ev) => {
          if (settled) return;
          const m = ev.data;
          if (m.jobId !== jobId && m.type !== "error") return;
          if (m.type === "error") { fail(new Error(`analysis worker: ${m.message}`)); return; }
          if (m.type === "progress") { chunkDone[m.chunkId] = m.done; report(); return; }
          if (m.type !== "result" && m.type !== "visResult") return;
          // result
          const { start, end } = chunks[m.chunkId];
          const data = m.type === "visResult" ? m.bits : m.hours;
          out.set(data.subarray(0, (end - start) * perCell) as never, start * perCell);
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
        slot.worker.onerror = (ev) => fail(new Error(`analysis worker crashed: ${ev.message ?? "unknown error"}`));

        if (slot.contextVersion !== this.contextVersion) this.sendContext(slot);
        const [jm, transfer] = jobMessage(jobId);
        slot.worker.postMessage(jm, transfer);
        sendNext(slot);
      }
    });
  }
}

function contextTransfer(c: ContextCopy): Transferable[] {
  const t: Transferable[] = [...c.bvh.roots, c.positions.buffer];
  if (c.bvh.index) t.push(c.bvh.index.buffer);
  if (c.bvh.indirectBuffer) t.push(c.bvh.indirectBuffer.buffer);
  return t;
}

function abortError(): Error {
  if (typeof DOMException !== "undefined") return new DOMException("Analysis run cancelled", "AbortError");
  const e = new Error("Analysis run cancelled");
  e.name = "AbortError";
  return e;
}
