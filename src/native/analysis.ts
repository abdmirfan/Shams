/**
 * Sun hours and radiation rays in the native core (noor-core ray.rs,
 * milestone 3): identical results to the worker pool's ray caster
 * (test/native-core.test.ts), 2-3x faster per thread and with all threads
 * of the machine. The pool (pool.ts) keeps building the grids and the
 * blocker BVH in its worker; it hands the blocker triangles here once per
 * prepare, then sends each run's cells. When the core is missing or fails,
 * the pool runs its workers as before.
 *
 * The core issues the context's id (review S2): every run names it, and
 * the core refuses a run whose context is no longer the installed one (a
 * newer build, another pool, a reload), so the pool falls back to its
 * workers instead of casting against the wrong geometry.
 */
import { callCore, clearCoreContext, CoreError, nativeCore, own } from "./core";

export interface NativeRunStats {
  rays: number;
  seconds: number;
  /** Ray offset the core used (m; the nominal one or the precision floor). */
  offset?: number;
}

/** One shading context in the core, tied to a pool's context version. */
export class NativeRays {
  /** The core's id of this pool's context, or null (none, failed, cancelled). */
  private ready: Promise<number | null> = Promise.resolve(null);
  private version = -1;

  /** True when the desktop core is there (asked once). */
  static available(): Promise<boolean> {
    return nativeCore().then((i) => i !== null);
  }

  /**
   * Builds the context from the blocker triangle soup (world space, 9 floats
   * per triangle, as context.ts mergePositions makes it); null = nothing
   * casts shade. Runs in the background; the next run waits for it. The
   * signal stops the build (review N10).
   */
  setContext(version: number, positions: Float32Array | null, signal?: AbortSignal): void {
    this.clear();
    this.version = version;
    const pos = positions ?? new Float32Array(0);
    this.ready = callCore("core_set_context", {}, { positions: pos }, { signal })
      .then((d) => {
        const id = d.meta.contextId;
        if (typeof id !== "number") throw new Error("core_set_context: no context id");
        return id;
      })
      .catch((e) => {
        if (!(e instanceof CoreError && e.code === "cancelled")) console.warn("[Noor] native shading context failed; rays run in the analysis workers.", e);
        return null;
      });
  }

  /** Forgets the context and frees it in the core (the pool's geometry changed or was released; review S5). */
  clear(): void {
    const was = this.ready;
    this.version = -1;
    this.ready = Promise.resolve(null);
    void was.then((id) => { if (id !== null) return clearCoreContext(id); });
  }

  /** The core's context id for runs of `version`, or null (use the workers). */
  private async contextFor(version: number): Promise<number | null> {
    if (version !== this.version) return null;
    return this.ready;
  }

  /** Sun hours per cell; null when the core cannot do it (use the workers). */
  async sunHours(version: number, job: { points: Float32Array; normals: Float32Array; sun: { count: number; vectors: Float32Array; weights: Float32Array }; twoSided?: boolean; offset?: number; maxAbs?: number },
    opts: { onProgress?: (f: number) => void; signal?: AbortSignal }): Promise<{ hours: Float32Array; stats: NativeRunStats } | null> {
    const contextId = await this.contextFor(version);
    if (contextId === null) return null;
    return this.call("core_sun_hours", { contextId, offset: job.offset ?? 0.01, twoSided: job.twoSided ?? true, ...maxAbsMeta(job.maxAbs) },
      { points: job.points, normals: job.normals, sun: job.sun.vectors.subarray(0, 3 * job.sun.count), weights: job.sun.weights.subarray(0, job.sun.count) },
      "hours", opts) as Promise<{ hours: Float32Array; stats: NativeRunStats } | null>;
  }

  /** Radiation visibility bits; null when the core cannot do it. */
  async visibility(version: number, job: { points: Float32Array; normals: Float32Array; dirs: { count: number; vectors: Float32Array }; twoSided?: boolean; offset?: number; maxAbs?: number },
    opts: { onProgress?: (f: number) => void; signal?: AbortSignal }): Promise<{ bits: Uint32Array; stats: NativeRunStats } | null> {
    const contextId = await this.contextFor(version);
    if (contextId === null) return null;
    return this.call("core_visibility", { contextId, offset: job.offset ?? 0.1, twoSided: job.twoSided ?? true, ...maxAbsMeta(job.maxAbs) },
      { points: job.points, normals: job.normals, dirs: job.dirs.vectors.subarray(0, 3 * job.dirs.count) },
      "bits", opts) as Promise<{ bits: Uint32Array; stats: NativeRunStats } | null>;
  }

  /**
   * First-hit distance per ray (MRT and view rays; the core's port of urban/mrtrays.ts
   * makeClosestHit, same arithmetic). Without `pairs`, every origin is cast along every
   * direction and `dist[o * dirs + d]` is origin-major; with it, ray i is origin i along
   * direction i. Infinity = no hit. Null when the core cannot do it (use the workers).
   */
  async closestHits(version: number, job: { origins: Float32Array; dirs: Float32Array; pairs?: boolean },
    opts: { onProgress?: (f: number) => void; signal?: AbortSignal }): Promise<{ dist: Float32Array; stats: NativeRunStats } | null> {
    const contextId = await this.contextFor(version);
    if (contextId === null) return null;
    return this.call("core_closest", { contextId, pairs: job.pairs ?? false },
      { origins: job.origins, dirs: job.dirs },
      "dist", opts) as Promise<{ dist: Float32Array; stats: NativeRunStats } | null>;
  }

  private async call(cmd: string, meta: Record<string, unknown>, arrays: Record<string, Float32Array>, out: "hours" | "bits" | "dist",
    opts: { onProgress?: (f: number) => void; signal?: AbortSignal }) {
    try {
      const d = await callCore(cmd, meta, arrays, {
        signal: opts.signal,
        onProgress: (_s, f) => { if (f != null) opts.onProgress?.(f); },
      });
      const arr = d.arrays[out];
      if (!arr) throw new Error(`${cmd}: no ${out}`);
      opts.onProgress?.(1);
      const offset = typeof d.meta.offset === "number" ? d.meta.offset : undefined;
      return { [out]: own(arr), stats: { rays: Number(d.meta.rays ?? 0), seconds: Number(d.meta.seconds ?? 0), offset } };
    } catch (e) {
      if ((e instanceof CoreError && e.code === "cancelled") || opts.signal?.aborted) throw abortError();
      console.warn(`[Noor] native ${cmd} failed; using the analysis workers.`, e);
      return null;
    }
  }
}

/** The whole grid's largest coordinate (review N1), so a run in chunks uses one ray offset. */
const maxAbsMeta = (m: number | undefined) => (m !== undefined && Number.isFinite(m) ? { maxAbs: m } : {});

function abortError(): Error {
  if (typeof DOMException !== "undefined") return new DOMException("Analysis run cancelled", "AbortError");
  const e = new Error("Analysis run cancelled");
  e.name = "AbortError";
  return e;
}
