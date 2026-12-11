/**
 * Runs tree filtering on a visibility result in the worker pool (urban/trees.ts): the tree
 * index is built once per worker (setup), cells go out in chunks with their visibility bits.
 */
import { effectiveRayOffset } from "../analysis/sunhours";
import type { SunHoursPool } from "../analysis/pool";
import type { Tree } from "./trees";
import { fromDayOfYear } from "../solar/time";

let treeKey = 1;

export interface TreeIntegrateInput {
  pool: SunHoursPool;
  trees: readonly Tree[];
  points: Float32Array;
  normals: Float32Array;
  /** Visibility bits of all cells (runVisibility). */
  bits: Uint32Array;
  dirs: { count: number; vectors: Float32Array };
  valsOn: Float64Array;
  valsOff: Float64Array;
  cosine: boolean;
  twoSided: boolean;
  /** Nominal ray offset given to runVisibility (default 0.1). */
  offset?: number;
  /**
   * Ray offset the visibility pass actually used (pool.lastStats.offset). Preferred over `offset`:
   * the pool raises the offset for the whole scene's coordinates, not only these cells'.
   */
  rayOffset?: number;
  /** Two-sided cells: brighter face ("max", default, Radiation) or both faces ("sum", Sun Hours). */
  combine?: "max" | "sum";
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Cells per chunk (default 2048). */
  chunk?: number;
}

/** Per-cell integral with trees applied (same as the worker's integrate when there are no trees). */
export async function integrateWithTrees(a: TreeIntegrateInput): Promise<Float32Array> {
  const n = Math.floor(a.points.length / 3), W = Math.ceil(a.dirs.count / 32);
  let maxAbs = 0;
  for (let i = 0; i < a.points.length; i++) { const v = Math.abs(a.points[i]); if (v > maxAbs) maxAbs = v; }
  const offset = a.rayOffset ?? effectiveRayOffset(a.offset ?? 0.1, maxAbs);
  const key = treeKey++;
  const size = Math.max(1, a.chunk ?? 2048);
  const chunks = [];
  for (let s = 0; s < n; s += size) {
    const e = Math.min(n, s + size);
    // Factories: slices are cut just before a worker takes them.
    chunks.push(() => {
      const points = a.points.slice(3 * s, 3 * e), normals = a.normals.slice(3 * s, 3 * e), bits = a.bits.slice(W * s, W * e);
      return { args: { key, points, normals, bits }, transfer: [points.buffer, normals.buffer, bits.buffer] };
    });
  }
  const parts = await a.pool.mapChunks<Float32Array>(
    { fn: "treeSetup", args: { key, trees: a.trees, dirs: a.dirs, valsOn: a.valsOn, valsOff: a.valsOff, cosine: a.cosine, twoSided: a.twoSided, offset, combine: a.combine ?? "max" } },
    "treeIntegrate", chunks, { signal: a.signal, onProgress: a.onProgress },
  );
  const out = new Float32Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export interface SunHoursTreesInput {
  pool: SunHoursPool;
  trees: readonly Tree[];
  /** Leaf-off flag per month index 0–11 (treestore.leafOffMask). */
  leafOff: Uint8Array;
  points: Float32Array;
  normals: Float32Array;
  /** Sun vectors of the period (sunVectors): vectors, weights (hours) and hour of year. */
  sun: { count: number; vectors: Float32Array; weights: Float32Array; hoys: Float64Array };
  twoSided: boolean;
  /** As SunHoursJob.maxAbs. */
  maxAbs?: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Largest visibility-bit block per pass, bytes (default 32 MB): cells go in batches under it. */
  blockBytes?: number;
}

/**
 * Sun hours with trees (U3): the same rays as Sun Hours (visibility of every sun position, ray
 * offset 0.01 m, two-sided cells adding both faces), then each visible sun's hours multiplied by
 * the transmittance of the crowns on its path, leaf-on or leaf-off by the sun's month. The result
 * is "equivalent sun hours": 1 h of sun through a crown that passes 30 % counts 0.3 h.
 * Visibility bits are made in batches of cells so a year at 4 per hour on a big grid never holds
 * more than `blockBytes` of bits at once. Without trees, call pool.run instead (the plain path).
 */
export async function sunHoursWithTrees(a: SunHoursTreesInput): Promise<{ hours: Float32Array; rayOffset: number; rays: number }> {
  const n = Math.floor(a.points.length / 3), ns = a.sun.count;
  const valsOn = new Float64Array(ns), valsOff = new Float64Array(ns);
  for (let s = 0; s < ns; s++) {
    const { month } = fromDayOfYear(Math.floor(a.sun.hoys[s] / 24));
    if (a.leafOff[month - 1]) valsOff[s] = a.sun.weights[s]; else valsOn[s] = a.sun.weights[s];
  }
  const dirs = { count: ns, vectors: a.sun.vectors };
  const W = Math.max(1, Math.ceil(ns / 32));
  const batch = Math.max(1, Math.floor((a.blockBytes ?? 32 * 2 ** 20) / (4 * W)));
  const hours = new Float32Array(n);
  let rayOffset = 0, rays = 0;
  for (let s = 0; s < n; s += batch) {
    const e = Math.min(n, s + batch);
    const points = a.points.subarray(3 * s, 3 * e), normals = a.normals.subarray(3 * s, 3 * e);
    const span = (e - s) / n;
    const bits = await a.pool.runVisibility(
      { points, normals, dirs, twoSided: a.twoSided, offset: 0.01, maxAbs: a.maxAbs },
      { signal: a.signal, onProgress: (f) => a.onProgress?.((s / n) + 0.8 * span * f) },
    );
    const off = a.pool.lastStats?.offset ?? effectiveRayOffset(0.01, a.maxAbs ?? 0);
    rays += a.pool.lastStats?.rays ?? 0;
    rayOffset = Math.max(rayOffset, off);
    const part = await integrateWithTrees({
      pool: a.pool, trees: a.trees, points, normals, bits, dirs, valsOn, valsOff, cosine: false,
      twoSided: a.twoSided, rayOffset: off, combine: "sum", signal: a.signal,
      onProgress: (f) => a.onProgress?.((s / n) + span * (0.8 + 0.2 * f)),
    });
    hours.set(part, s);
  }
  return { hours, rayOffset, rays };
}

