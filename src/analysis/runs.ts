/**
 * The ray-tracing steps of a Sun Hours or Radiation run on prepared grids, shared by the tools
 * (src/ui/sunhours.ts, src/ui/radiation.ts) and the site booklet's building study
 * (src/architect/booklet/building.ts), so every caller computes the same numbers the same way.
 * Grids come from SunHoursPool.prepare; nothing here touches the screen.
 */
import type { EpwData } from "../climate/epw";
import { integrateWithTrees, sunHoursWithTrees } from "../urban/treerun";
import { leafOffMask, trees } from "../urban/treestore";
import type { AnalysisGrid } from "./grid";
import type { SunHoursPool } from "./pool";
import { directionValues, radiationDirections, type RadiationDirections } from "./radiation";
import { effectiveRayOffset } from "./sunhours";
import type { SkyDensity, SkyMatrix, SkyPeriod } from "./sky";
import type { SunVectorSet } from "./sunvectors";

/**
 * Direct sun hours on every grid: the plain path, or with the trees of the scene (U3) when there
 * are any (visibility of each sun, then the crowns' transmittance by month).
 */
export async function sunHoursOnGrids(a: {
  pool: SunHoursPool;
  grids: AnalysisGrid[];
  maxAbs: number;
  sun: SunVectorSet;
  signal?: AbortSignal;
  /** Fraction 0..1 over all grids. */
  onProgress?: (f: number) => void;
}): Promise<{ values: Float32Array[]; rayOffset: number; trees: number }> {
  const total = a.grids.reduce((n, g) => n + g.count, 0);
  const values: Float32Array[] = [];
  let done = 0;
  // The offset the runs used (the same for every grid: they share maxAbs).
  let rayOffset = effectiveRayOffset(0.01, a.maxAbs);
  const treeList = trees();
  const leafOff = leafOffMask();
  const progress = (g: AnalysisGrid) => (f: number) => a.onProgress?.((done + f * g.count) / Math.max(1, total));
  for (const g of a.grids) {
    if (treeList.length) {
      const tr = await sunHoursWithTrees({
        pool: a.pool, trees: treeList, leafOff, points: g.centroids, normals: g.normals, sun: a.sun, twoSided: g.kind !== "ground", maxAbs: a.maxAbs,
        signal: a.signal, onProgress: progress(g),
      });
      values.push(tr.hours);
      rayOffset = Math.max(rayOffset, tr.rayOffset);
    } else {
      values.push(await a.pool.run({ points: g.centroids, normals: g.normals, sun: a.sun, twoSided: g.kind !== "ground", maxAbs: a.maxAbs }, { signal: a.signal, onProgress: progress(g) }));
      rayOffset = Math.max(rayOffset, a.pool.lastStats?.offset ?? 0);
    }
    done += g.count;
  }
  return { values, rayOffset, trees: treeList.length };
}

/** Rays of a radiation run: one bit per cell and sky/ground patch. Reusable for any period of the same sky density and north angle. */
export interface RadiationTrace {
  grids: AnalysisGrid[];
  bits: Uint32Array[];
  dirs: RadiationDirections;
  rays: number;
  /** Ray start offset actually used (m). */
  rayOffset: number;
}

/** Visibility of every sky and ground patch from every cell (the expensive step of a radiation run). */
export async function radiationTrace(a: {
  pool: SunHoursPool;
  grids: AnalysisGrid[];
  maxAbs: number;
  /** Patch geometry of the sky (any period of the same density has the same patches). */
  patches: SkyMatrix["patches"];
  north: number;
  signal?: AbortSignal;
  onProgress?: (f: number) => void;
}): Promise<RadiationTrace> {
  const dirs = radiationDirections(a.patches, a.north);
  const total = a.grids.reduce((n, g) => n + g.count, 0);
  const bits: Uint32Array[] = [];
  let done = 0, rays = 0;
  let rayOffset = effectiveRayOffset(0.1, a.maxAbs);
  for (const g of a.grids) {
    const b = await a.pool.runVisibility(
      { points: g.centroids, normals: g.normals, dirs, twoSided: g.kind !== "ground", maxAbs: a.maxAbs },
      { signal: a.signal, onProgress: (f) => a.onProgress?.((done + f * g.count) / Math.max(1, total)) },
    );
    rays += a.pool.lastStats?.rays ?? 0;
    rayOffset = Math.max(rayOffset, a.pool.lastStats?.offset ?? 0);
    done += g.count;
    bits.push(b);
  }
  return { grids: a.grids, bits, dirs, rays, rayOffset };
}

/**
 * Radiation per cell for one sky (visible patches' energy × cosine), through the trees' crowns
 * when the scene has trees (the sky split into leaf-on and leaf-off months).
 */
export async function radiationOnTrace(a: {
  pool: SunHoursPool;
  trace: RadiationTrace;
  sky: SkyMatrix;
  /** Climate and sky options of `sky` (only read when there are trees, to split the sky by leaf season). */
  weather: EpwData;
  period: SkyPeriod;
  density: SkyDensity;
  reflectance: number;
  part: "total" | "direct" | "diffuse";
  /** 1 for kWh/m²; 1000 / hours for the average W/m². */
  scale: number;
  signal?: AbortSignal;
}): Promise<Float32Array[]> {
  const tr = a.trace;
  const treeList = trees();
  if (!treeList.length) {
    const vals = directionValues(a.sky, a.part);
    return a.pool.call<Float32Array[]>("integrate", {
      bits: tr.bits, normals: tr.grids.map((g) => g.normals), twoSided: tr.grids.map((g) => g.kind !== "ground"), dirs: tr.dirs, vals, scale: a.scale,
    }, { signal: a.signal });
  }
  const split = await a.pool.call<{ on: SkyMatrix; off: SkyMatrix }>("skySplit", {
    weather: a.weather, period: a.period, options: { density: a.density, groundReflectance: a.reflectance }, leafOff: leafOffMask(),
  }, { signal: a.signal });
  const scaled = (m: SkyMatrix) => { const v = directionValues(m, a.part); for (let i = 0; i < v.length; i++) v[i] *= a.scale; return v; };
  const valsOn = scaled(split.on), valsOff = scaled(split.off);
  const values: Float32Array[] = [];
  for (let gi = 0; gi < tr.grids.length; gi++) {
    const g = tr.grids[gi];
    values.push(await integrateWithTrees({
      pool: a.pool, trees: treeList, points: g.centroids, normals: g.normals, bits: tr.bits[gi], dirs: tr.dirs,
      valsOn, valsOff, cosine: true, twoSided: g.kind !== "ground", rayOffset: tr.rayOffset, signal: a.signal,
    }));
  }
  return values;
}

/** Area-weighted statistics over all cells, and the mean and area per grid kind (building surfaces / ground). */
export function gridStats(grids: AnalysisGrid[], values: Float32Array[]) {
  let min = Infinity, max = -Infinity, sum = 0, area = 0;
  const byKind: Partial<Record<AnalysisGrid["kind"], { mean: number; area: number }>> = {};
  const kindSum: Partial<Record<AnalysisGrid["kind"], { s: number; a: number }>> = {};
  grids.forEach((g, gi) => {
    const v = values[gi];
    let ks = 0, ka = 0;
    for (let i = 0; i < g.count; i++) {
      if (v[i] < min) min = v[i];
      if (v[i] > max) max = v[i];
      ks += v[i] * g.areas[i];
      ka += g.areas[i];
    }
    sum += ks;
    area += ka;
    const k = (kindSum[g.kind] ??= { s: 0, a: 0 });
    k.s += ks;
    k.a += ka;
  });
  for (const [kind, k] of Object.entries(kindSum) as [AnalysisGrid["kind"], { s: number; a: number }][]) byKind[kind] = { mean: k.a ? k.s / k.a : 0, area: k.a };
  if (!Number.isFinite(min)) { min = 0; max = 0; }
  return { min, max, mean: area ? sum / area : 0, area, byKind, cells: grids.reduce((n, g) => n + g.count, 0) };
}

/** The tools' automatic cell size from the scene radius (m): r/80, 0.25 to 2.5 m, in 0.25 m steps. */
export function autoCellSize(sceneRadius: number): number {
  const raw = Math.min(Math.max(sceneRadius / 80, 0.25), 2.5);
  return Math.max(0.25, Math.round(raw * 4) / 4);
}
