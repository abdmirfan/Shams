/**
 * Annual daylight, the heavy half: sky tables, the coefficient combine and the per-sensor metrics.
 *
 * runAnnual (annual.ts) hands this the raw sky files once (`reduceSetup`) and each sensor chunk's
 * coefficients (`reduceChunk`). Both run in an analysis worker (worker-core.ts CALLS dayReduceSetup /
 * dayReduceChunk), so the UI thread only moves bytes. Only the per-sensor metrics come back; the
 * sensors × 8760 hourly illuminance of a chunk lives in the worker for the length of one call and is
 * dropped, so memory is bounded by the chunk (250 sensors: 18 MB), never by the whole grid.
 *
 * The same functions run in-process in tests (no worker), with the same numbers.
 */
import { buildSky, combineHourly, skyLuminance, type ChunkCoefficients, type SkyFiles, type SkyLuminance, type SkyMatrices } from "./annual";
import { emptyMetrics, occupiedHours, pointMetrics, type MetricSettings, type Occupancy, type PointMetrics } from "./metrics";

export interface ReduceSetup {
  sky: SkyFiles;
  occupancy: Occupancy;
  metrics: MetricSettings;
}

export interface ReduceState {
  skyTables: SkyMatrices;
  /** Luminance skies of the grey path, made once per run (not per chunk). */
  lum: SkyLuminance;
  sunHour: Int32Array;
  sunRad: Float32Array;
  occ: Int32Array;
  metrics: MetricSettings;
}

export function reduceSetup(a: ReduceSetup): { state: ReduceState; sunCount: number; litHours: number } {
  const { sky, sunHour, sunRad } = buildSky(a.sky);
  const occ = occupiedHours(a.occupancy);
  if (!occ.length) throw new Error("The occupied hours are empty");
  return { state: { skyTables: sky, lum: skyLuminance(sky), sunHour, sunRad, occ, metrics: a.metrics }, sunCount: sunHour.length, litHours: sky.lit.length };
}

/** Metrics of one chunk of sensors (arrays of length `count`, index 0 = the chunk's first sensor). */
export function reduceChunk(s: ReduceState, count: number, c: ChunkCoefficients): PointMetrics {
  const hourly = combineHourly({ sensors: count, sky: s.skyTables, dcTotal: c.dcTotal, dcDirect: c.dcDirect, sun: c.sun, sunHour: s.sunHour, sunRad: s.sunRad, lum: s.lum });
  const out = emptyMetrics(count);
  pointMetrics(hourly, 0, count, s.occ, s.metrics, out);
  return out;
}

/** Copies a chunk's metrics into the whole-grid arrays. */
export function storeMetrics(into: PointMetrics, first: number, chunk: PointMetrics) {
  for (const k of Object.keys(into) as (keyof PointMetrics)[]) into[k].set(chunk[k], first);
}
