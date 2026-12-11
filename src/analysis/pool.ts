/**
 * A pool of Web Workers that share out a sun-hours run.
 *
 * - One worker per logical core, minus one for the UI (at least one), capped by
 *   the size of the shadow-casting geometry (workerLimit): each worker holds its
 *   own copy, ~90 bytes per blocker triangle, and all copies together stay under
 *   CONTEXT_BUDGET_BYTES (a 5M-triangle model gets 4 workers, not 15 on a
 *   16-thread laptop).
 * - The shadow-casting geometry (the "context") is sent to each worker once,
 *   as a serialised MeshBVH plus its positions, in transferable buffers
 *   (moved, not copied, across the thread boundary; each worker gets its
 *   own copy because SharedArrayBuffer needs cross-origin isolation, which
 *   the app does not enable).
 * - The cells are cut into chunks (about 8 per worker) handed out as workers
 *   come free, so a slow chunk (e.g. a shaded courtyard) does not hold up
 *   the rest.
 * - Cancel with an AbortSignal: busy workers are terminated (the only way to
 *   stop a worker mid-calculation) and quietly recreated on the next run. No
 *   copy of the context is kept on the UI thread: workers made after a cancel
 *   get it from a fresh prepare in a worker (the pool keeps only references to
 *   the model's own arrays for that).
 * - release() frees every worker and the references when the model changes or
 *   is closed.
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
import { cellsMaxAbs, type SunVectorsInput } from "./sunhours";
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
  /** prepare(): inline arrays stay under this in total; the rest goes in pieces of this size (default 4 MB). */
  partBytes?: number;
  /** Memory budget of all workers' context copies (default CONTEXT_BUDGET_BYTES). */
  contextBudget?: number;
}

/** A chunk of mapChunks: its arguments, or a function that makes them just before they are sent. */
export type PoolChunk = { args: unknown; transfer?: Transferable[] } | (() => { args: unknown; transfer?: Transferable[] });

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
  /**
   * Largest |coordinate| the ray offset must cover beyond these cells (prepare's maxAbs):
   * every grid of a tool then uses the same offset, the one the tool reports (review N1).
   */
  maxAbs?: number;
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
  /** As SunHoursJob.maxAbs. */
  maxAbs?: number;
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
  /** Ray start offset used (m): the nominal one, or the precision floor far from the origin. */
  offset?: number;
}

/** All workers' copies of the context together stay under this (16 GB laptops; renderer heap). */
export const CONTEXT_BUDGET_BYTES = 2 * 1024 ** 3;
/** Memory of one worker's context per blocker triangle: non-indexed positions (36 B), packed triangles (36 B), BVH (~18 B). */
export const CONTEXT_BYTES_PER_TRIANGLE = 90;
/** prepare(): inline arrays in the prepare message stay under this in total (larger: sent in parts). */
export const INLINE_BUDGET_BYTES = 4 << 20;

/** Blocker triangles of a prepare input. */
export function blockerTriangles(input: PrepareInput): number {
  let n = 0;
  for (const m of input.meshes) if (m.blocker) n += m.index ? m.index.length / 3 : m.position.length / 9;
  return Math.floor(n);
}

/** Workers for a context of `triangles` blocker triangles: at most `cores`, all copies within the budget. */
export function workerLimit(cores: number, triangles: number, budget = CONTEXT_BUDGET_BYTES): number {
  const per = Math.max(1, triangles) * CONTEXT_BYTES_PER_TRIANGLE;
  return Math.max(1, Math.min(cores, Math.floor(budget / per)));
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
  private readonly contextBudget: number;
  private slots: Slot[] = [];
  /** Workers used now: `size`, or fewer for a big context (workerLimit). */
  private limit: number;
  private context: MeshBVH | null = null;
  /**
   * The last prepare's input (references to the model's own arrays, no copy). A worker made
   * after a cancel or crash gets the context by preparing again from it, in a worker.
   */
  private lastInput: PrepareInput | null = null;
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
    this.partBytes = options.partBytes ?? INLINE_BUDGET_BYTES;
    this.contextBudget = options.contextBudget ?? CONTEXT_BUDGET_BYTES;
    this.limit = this.size;
  }

  /** Workers alive now (tests and measurements). */
  get workerCount(): number {
    return this.slots.length;
  }

  /** Workers a run uses now (size, or fewer for a big context). */
  get activeLimit(): number {
    return this.limit;
  }

  /**
   * Sets the shadow-casting geometry for the following runs (null = nothing
   * casts shade). Pass a BVH from buildContext() (context.ts): the pool
   * sends its plain Float32Array positions, so interleaved or quantised
   * position attributes are not supported here.
   */
  setContext(bvh: MeshBVH | null): void {
    this.context = bvh;
    this.lastInput = null;
    this.contextVersion++;
    this.native.clear();
    const tris = bvh ? (bvh.geometry.index ? bvh.geometry.index.count / 3 : bvh.geometry.getAttribute("position").count / 3) : 0;
    this.setLimit(workerLimit(this.size, tris, this.contextBudget));
  }

  /**
   * Frees every worker (and so every copy of the context, the kept draw grids and the
   * sent mesh parts) and the references to the model's arrays. Call when the model
   * changes or is closed. Queued after the work already asked for; the pool stays usable.
   */
  release(): Promise<void> {
    return this.enqueue(async () => {
      this.dispose();
      this.context = null;
      this.lastInput = null;
      this.contextVersion++;
      this.native.clear();
      this.limit = this.size;
    });
  }

  private setLimit(n: number) {
    this.limit = Math.max(1, Math.min(this.size, n));
    while (this.slots.length > this.limit) this.slots.pop()!.worker.terminate(); // frees their context copies
  }

  /**
   * Builds the blocker BVH and the grids in a worker (prepare.ts) and makes
   * that BVH the context of every worker for the following runs. The UI
   * thread only copies the mesh arrays into the message. Queued like run().
   */
  prepare(input: PrepareInput, options: { signal?: AbortSignal; onStage?: (s: PrepareStage) => void } = {}): Promise<{ grids: AnalysisGrid[]; maxAbs: number }> {
    return this.enqueue(() => this.prepareNow(input, options, true, false));
  }

  /** `workersOnly`: the context goes to every worker even with the native core (a run fell back to the workers). */
  private async prepareNow(input: PrepareInput, options: { signal?: AbortSignal; onStage?: (s: PrepareStage) => void }, forDraw: boolean, workersOnly: boolean): Promise<{ grids: AnalysisGrid[]; maxAbs: number }> {
    const version = ++this.contextVersion;
    this.context = null;
    this.lastInput = input;
    this.native.clear();
    // With the native core the other workers get the context only if a run falls back to them (ensureContexts).
    const nativeOn = !workersOnly && (await NativeRays.available());
    // Each worker holds a full copy of the context: no more workers than the memory budget allows.
    this.setLimit(nativeOn ? this.size : workerLimit(this.size, blockerTriangles(input), this.contextBudget));
    this.ensureWorkers();
    const [first, ...rest] = this.slots;
    let sent: { input: PrepareInput; refs: PartRef[] };
    try {
      sent = await this.sendInParts(first.worker, input, options.signal);
    } catch (e) {
      this.dispose(); // parts already sent are dropped with the worker
      throw e;
    }
    const drawKey = forDraw ? this.nextDrawKey++ : 0;
    const msg = (jobId: number): [ToWorker, Transferable[]] => [{ type: "prepare", jobId, version, copies: nativeOn ? 1 : rest.length, drawKey, input: sent.input, refs: sent.refs }, []];
    return this.request<{ grids: AnalysisGrid[]; maxAbs: number }>(first, msg, options.signal, (m) => {
      if (m.type === "stage") { options.onStage?.(m.stage); return undefined; }
      if (m.type !== "prepared") return undefined;
      first.contextVersion = version;
      if (drawKey) { first.drawKey = drawKey; this.drawKeys.set(m.grids, drawKey); }
      if (nativeOn) {
        // The core keeps its own copy; nothing stays on this thread.
        this.native.setContext(version, m.contexts[0]?.positions ?? null, options.signal);
        return { value: { grids: m.grids, maxAbs: m.maxAbs } };
      }
      // One copy per other worker, moved (not copied) on this thread; none kept here.
      rest.forEach((slot, i) => {
        const c = m.contexts[i];
        const cm: ContextMessage = { type: "context", version, bvh: c?.bvh ?? null, positions: c?.positions ?? null };
        slot.worker.postMessage(cm, c ? contextTransfer(c) : []);
        slot.contextVersion = version;
      });
      return { value: { grids: m.grids, maxAbs: m.maxAbs } };
    });
  }

  /**
   * Before a run on the workers: every worker must hold the current context. Workers made
   * after a cancel or a crash get it from a fresh prepare in a worker (from the kept
   * references to the model's arrays), never from a copy kept on this thread.
   */
  private async ensureContexts(signal?: AbortSignal): Promise<void> {
    this.ensureWorkers();
    if (this.context || this.slots.every((s) => s.contextVersion === this.contextVersion)) return;
    if (!this.lastInput) {
      // Nothing was prepared (or it was released): nothing casts shade.
      for (const s of this.slots) if (s.contextVersion !== this.contextVersion) this.sendContext(s);
      return;
    }
    await this.prepareNow(this.lastInput, { signal }, false, true);
  }

  /** Runs one of worker-core.ts CALLS (sky, draw, integrate) in a worker. Queued like run(). */
  call<T>(fn: string, args: unknown, options: { signal?: AbortSignal; transfer?: Transferable[] } = {}): Promise<T> {
    return this.enqueue(() => {
      this.ensureWorkers();
      return this.request<T>(this.slots[0], (jobId) => [{ type: "call", jobId, fn, args }, options.transfer ?? []], options.signal,
        (m) => (m.type === "callResult" ? { value: m.value as T } : undefined));
    });
  }

  /**
   * Runs `fn` (a worker-core.ts CALLS entry) on many chunks across all workers.
   * Each worker first runs `setup` once (e.g. builds a run's hourly tables and
   * keeps them under `setup.args.key`), so the large shared data is made in
   * the workers instead of being copied from the UI thread for every chunk.
   * Results come back in chunk order. Queued like run(); a cancel terminates
   * the workers (they are recreated on demand). `contexts`: the calls trace rays
   * in the workers (e.g. mrtChunk), so every worker first gets the model's
   * context, as a run without the native core does.
   */
  mapChunks<R>(setup: { fn: string; args: unknown }, fn: string, chunks: PoolChunk[],
    options: { signal?: AbortSignal; onProgress?: (fraction: number) => void; contexts?: boolean } = {}): Promise<R[]> {
    return this.enqueue(async () => {
      if (options.contexts) await this.ensureContexts(options.signal);
      this.ensureWorkers();
      const out = new Array<R>(chunks.length);
      let next = 0, done = 0;
      // The setup is structured-cloned to every worker on this thread (e.g. an envelope run's
      // triangles: ~80 ms per worker for 72 MB). Post one worker's setup per task, not all in one,
      // so the UI thread is never blocked for the whole pool at once.
      let gate: Promise<void> = Promise.resolve();
      const worker = async (slot: Slot) => {
        const turn = gate;
        let release = () => {};
        gate = new Promise<void>((r) => { release = r; });
        await turn;
        // A context kept on this thread (setContext) goes to each worker that lacks it, before the setup.
        if (options.contexts && slot.contextVersion !== this.contextVersion) this.sendContext(slot);
        const ready = this.request(slot, (jobId) => [{ type: "call", jobId, fn: setup.fn, args: setup.args }, []], options.signal,
          (m) => (m.type === "callResult" ? { value: m.value } : undefined));
        setTimeout(release, 0);
        await ready;
        while (next < chunks.length) {
          const id = next++;
          // A function makes its chunk only now (slices of big arrays, moved to the worker): no model-sized
          // copies are made up front on this thread.
          const c0 = chunks[id];
          const c = typeof c0 === "function" ? c0() : c0;
          out[id] = await this.request<R>(slot, (jobId) => [{ type: "call", jobId, fn, args: c.args }, c.transfer ?? []], options.signal,
            (m) => (m.type === "callResult" ? { value: m.value as R } : undefined));
          chunks[id] = { args: null };
          options.onProgress?.(++done / chunks.length);
        }
      };
      await Promise.all(this.slots.slice(0, Math.max(1, Math.min(this.slots.length, chunks.length))).map(worker));
      return out;
    });
  }

  /**
   * Runs one of worker-core.ts CALLS in every worker that exists now (no worker is made for it),
   * e.g. to free the tables of a finished run. Queued like run(). Best effort: a failing worker is skipped.
   */
  callAll(fn: string, args: unknown): Promise<void> {
    return this.enqueue(async () => {
      await Promise.all(this.slots.map((slot) =>
        this.request(slot, (jobId) => [{ type: "call", jobId, fn, args }, []], undefined, (m) => (m.type === "callResult" ? { value: null } : undefined)).catch(() => undefined)));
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
      // One ray offset for the whole run, however it is split (review N1).
      const maxAbs = cellsMaxAbs(job.points, finiteOr0(job.maxAbs));
      const n = await this.native.sunHours(this.contextVersion, { ...job, maxAbs }, options);
      if (!n) {
        await this.ensureContexts(options.signal);
        return this.runNow(job, maxAbs, options);
      }
      this.lastStats = { rays: n.stats.rays, seconds: (Date.now() - t0) / 1000, offset: n.stats.offset };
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
      const maxAbs = cellsMaxAbs(job.points, finiteOr0(job.maxAbs));
      const n = await this.native.visibility(this.contextVersion, { ...job, maxAbs }, options);
      if (n) {
        this.lastStats = { rays: n.stats.rays, seconds: (Date.now() - t0) / 1000, offset: n.stats.offset };
        return n.bits;
      }
      await this.ensureContexts(options.signal);
      const W = wordsPerCell(job.dirs.count);
      return this.runChunks<Uint32Array>(job.points, job.normals, options, W, (n) => new Uint32Array(n * W),
        (jobId) => {
          const dirs = job.dirs.vectors.slice(0, 3 * job.dirs.count);
          const m: VisibilityJobMessage = { type: "visJob", jobId, dirs, dirCount: job.dirs.count, offset: job.offset ?? 0.1, twoSided: job.twoSided ?? true, maxAbs };
          return [m, [dirs.buffer]];
        });
    });
  }

  /**
   * Sends the mesh arrays of a prepare in pieces of `partBytes` (4 MB), giving the UI a turn
   * every ~8 ms: one structured clone of a 5M-triangle model took ~0.4 s on the UI thread.
   * The decision is on the TOTAL: arrays stay inline in the prepare message only while all inline
   * arrays together stay under the same 4 MB, so a model in 100 layers of 1 MB each is sent in
   * pieces too (review S2). Shared arrays go once.
   */
  private async sendInParts(worker: WorkerLike, input: PrepareInput, signal?: AbortSignal): Promise<{ input: PrepareInput; refs: PartRef[] }> {
    const PIECE = this.partBytes;
    let inlineLeft = this.partBytes;
    const keys = new Map<ArrayBufferView, number>();
    const refs: PartRef[] = [];
    let t0 = performance.now();
    const breathe = async () => {
      if (performance.now() - t0 > 8) {
        await new Promise((r) => setTimeout(r, 0));
        if (signal?.aborted) throw abortError();
        t0 = performance.now();
      }
    };
    const send = async (arr: Float32Array | Uint32Array | Uint16Array): Promise<number> => {
      const known = keys.get(arr);
      if (known) return known;
      const key = this.nextPartKey++;
      keys.set(arr, key);
      const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      for (let off = 0; off < bytes.length || off === 0; off += PIECE) {
        const piece = bytes.slice(off, off + PIECE);
        worker.postMessage({ type: "part", key, byteLength: bytes.length, offset: off, data: piece.buffer }, [piece.buffer]);
        await breathe();
        if (bytes.length === 0) break;
      }
      return key;
    };
    /** Inline when it still fits the inline budget (an array already sent is a reference). */
    const fitsInline = (arr: ArrayBufferView) => {
      if (keys.has(arr)) return false;
      if (arr.byteLength > inlineLeft) return false;
      inlineLeft -= arr.byteLength;
      return true;
    };
    const meshes = [];
    for (let i = 0; i < input.meshes.length; i++) {
      const m = { ...input.meshes[i] };
      if (!fitsInline(m.position)) {
        refs.push({ mesh: i, field: "position", key: await send(m.position), kind: "f32" });
        m.position = new Float32Array(0);
      }
      if (m.index && !fitsInline(m.index)) {
        refs.push({ mesh: i, field: "index", key: await send(m.index), kind: m.index instanceof Uint16Array ? "u16" : "u32" });
        m.index = null;
      }
      meshes.push(m);
      if (signal?.aborted) throw abortError();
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
    while (this.slots.length < this.limit) this.slots.push({ worker: this.create(), contextVersion: -1 });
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

  private runNow(job: SunHoursJob, maxAbs: number, options: RunOptions): Promise<Float32Array> {
    return this.runChunks<Float32Array>(job.points, job.normals, options, 1, (n) => new Float32Array(n), (jobId) => {
      // Each worker gets its own copy of the sun vectors (small: 16 bytes each).
      const sunVectors = job.sun.vectors.slice(0, 3 * job.sun.count);
      const sunWeights = job.sun.weights.slice(0, job.sun.count);
      const jm: JobMessage = {
        type: "job", jobId, sunVectors, sunWeights, sunCount: job.sun.count,
        offset: job.offset ?? 0.01, twoSided: job.twoSided ?? true, maxAbs,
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
    const chunkSize = Math.max(1, Math.floor(options.chunkSize ?? Math.max(64, Math.ceil(total / (this.slots.length * 8)))));
    const chunks: { start: number; end: number }[] = [];
    for (let s = 0; s < total; s += chunkSize) chunks.push({ start: s, end: Math.min(total, s + chunkSize) });
    const chunkDone = new Float64Array(chunks.length); // cells done per chunk, for progress
    let next = 0;
    let finished = 0;
    let rays = 0;
    let offset: number | undefined;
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
          if (m.offset !== undefined) offset = Math.max(offset ?? 0, m.offset);
          finished++;
          report();
          if (finished === chunks.length) {
            cleanup();
            this.lastStats = { rays, seconds: (Date.now() - t0) / 1000, offset };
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

const finiteOr0 = (v: number | undefined) => (v !== undefined && Number.isFinite(v) ? Math.abs(v) : 0);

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

let shared: SunHoursPool | null = null;

/**
 * The one analysis pool of the app, shared by Sun hours and Radiation (review S3): one set of
 * workers, one copy of the context per worker, instead of one pool per tool.
 */
export function analysisPool(): SunHoursPool {
  return (shared ??= new SunHoursPool());
}

/** Frees the shared pool's workers and context (model changed or closed). Safe when none exists. */
export function releaseAnalysisPool(): Promise<void> {
  return shared ? shared.release() : Promise.resolve();
}
