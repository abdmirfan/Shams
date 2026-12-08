/**
 * Sun hours and radiation rays in the native core (noor-core ray.rs,
 * milestone 3): identical results to the worker pool's ray caster
 * (test/native-core.test.ts), 2-3x faster per thread and with all threads
 * of the machine. The pool (pool.ts) keeps building the grids and the
 * blocker BVH in its worker; it hands the blocker triangles here once per
 * prepare, then sends each run's cells. When the core is missing or fails,
 * the pool runs its workers as before.
 */
import { callCore, CoreError, nativeCore } from "./core";

export interface NativeRunStats {
  rays: number;
  seconds: number;
}

/** One shading context in the core, tied to a pool's context version. */
export class NativeRays {
  private ready: Promise<boolean> = Promise.resolve(false);
  private version = -1;

  /** True when the desktop core is there (asked once). */
  static available(): Promise<boolean> {
    return nativeCore().then((i) => i !== null);
  }

  /**
   * Builds the context from the blocker triangle soup (world space, 9 floats
   * per triangle, as context.ts mergePositions makes it); null = nothing
   * casts shade. Runs in the background; the next run waits for it.
   */
  setContext(version: number, positions: Float32Array | null): void {
    this.version = version;
    const pos = positions ?? new Float32Array(0);
    this.ready = callCore("core_set_context", { version }, { positions: pos })
      .then(() => true)
      .catch((e) => {
        console.warn("[Noor] native shading context failed; rays run in the analysis workers.", e);
        return false;
      });
  }

  /** Forgets the context (the pool's geometry changed without a prepare). */
  clear(): void {
    this.version = -1;
    this.ready = Promise.resolve(false);
  }

  /** Whether runs for `version` can go to the core. */
  async usable(version: number): Promise<boolean> {
    return version === this.version && (await this.ready);
  }

  /** Sun hours per cell; null when the core cannot do it (use the workers). */
  async sunHours(version: number, job: { points: Float32Array; normals: Float32Array; sun: { count: number; vectors: Float32Array; weights: Float32Array }; twoSided?: boolean; offset?: number },
    opts: { onProgress?: (f: number) => void; signal?: AbortSignal }): Promise<{ hours: Float32Array; stats: NativeRunStats } | null> {
    if (!(await this.usable(version))) return null;
    return this.call("core_sun_hours", version, { offset: job.offset ?? 0.01, twoSided: job.twoSided ?? true },
      { points: job.points, normals: job.normals, sun: job.sun.vectors.subarray(0, 3 * job.sun.count), weights: job.sun.weights.subarray(0, job.sun.count) },
      "hours", opts) as Promise<{ hours: Float32Array; stats: NativeRunStats } | null>;
  }

  /** Radiation visibility bits; null when the core cannot do it. */
  async visibility(version: number, job: { points: Float32Array; normals: Float32Array; dirs: { count: number; vectors: Float32Array }; twoSided?: boolean; offset?: number },
    opts: { onProgress?: (f: number) => void; signal?: AbortSignal }): Promise<{ bits: Uint32Array; stats: NativeRunStats } | null> {
    if (!(await this.usable(version))) return null;
    return this.call("core_visibility", version, { offset: job.offset ?? 0.1, twoSided: job.twoSided ?? true },
      { points: job.points, normals: job.normals, dirs: job.dirs.vectors.subarray(0, 3 * job.dirs.count) },
      "bits", opts) as Promise<{ bits: Uint32Array; stats: NativeRunStats } | null>;
  }

  private async call(cmd: string, version: number, meta: Record<string, unknown>, arrays: Record<string, Float32Array>, out: "hours" | "bits",
    opts: { onProgress?: (f: number) => void; signal?: AbortSignal }) {
    try {
      const d = await callCore(cmd, { ...meta, version }, arrays, {
        signal: opts.signal,
        onProgress: (_s, f) => { if (f != null) opts.onProgress?.(f); },
      });
      const arr = d.arrays[out];
      if (!arr) throw new Error(`${cmd}: no ${out}`);
      opts.onProgress?.(1);
      return { [out]: arr.slice(), stats: { rays: Number(d.meta.rays ?? 0), seconds: Number(d.meta.seconds ?? 0) } };
    } catch (e) {
      if ((e instanceof CoreError && e.code === "cancelled") || opts.signal?.aborted) throw abortError();
      console.warn(`[Noor] native ${cmd} failed; using the analysis workers.`, e);
      return null;
    }
  }
}

function abortError(): Error {
  if (typeof DOMException !== "undefined") return new DOMException("Analysis run cancelled", "AbortError");
  const e = new Error("Analysis run cancelled");
  e.name = "AbortError";
  return e;
}
