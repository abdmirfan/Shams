/**
 * Runs tree filtering on a visibility result in the worker pool (urban/trees.ts): the tree
 * index is built once per worker (setup), cells go out in chunks with their visibility bits.
 */
import { effectiveRayOffset } from "../analysis/sunhours";
import type { SunHoursPool } from "../analysis/pool";
import type { Tree } from "./trees";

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
  const offset = effectiveRayOffset(a.offset ?? 0.1, maxAbs);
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
    { fn: "treeSetup", args: { key, trees: a.trees, dirs: a.dirs, valsOn: a.valsOn, valsOff: a.valsOff, cosine: a.cosine, twoSided: a.twoSided, offset } },
    "treeIntegrate", chunks, { signal: a.signal, onProgress: a.onProgress },
  );
  const out = new Float32Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
