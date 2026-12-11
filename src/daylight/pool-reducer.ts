/**
 * The annual combine in the analysis workers (the AnnualReducer runAnnual uses in the app).
 *
 * `pool.call` runs one worker-core.ts call at a time on one worker; the sky tables stay in that worker
 * between chunks. Arrays are moved (transferred), not copied, when they own their whole buffer.
 * Per-sensor metrics are collected here: 6 float arrays of the sensor count, nothing of sensors × 8760.
 */
import type { SunHoursPool } from "../analysis/pool";
import type { AnnualReducer, ChunkCoefficients, SkyFiles } from "./annual";
import { emptyMetrics, type MetricSettings, type Occupancy, type PointMetrics } from "./metrics";
import { storeMetrics } from "./reduce";

let keySeq = 0;

export interface PoolReducer extends AnnualReducer {
  /** The metrics collected so far (complete after runAnnual returns). */
  readonly metrics: PointMetrics;
  /** Frees the worker's tables (call in a finally block). */
  release(): Promise<void>;
}

/** Arrays that own their whole buffer can be moved to the worker; a view of a larger buffer is copied. */
const movable = (...a: ArrayBufferView[]): ArrayBuffer[] =>
  a.filter((v) => v.byteOffset === 0 && v.byteLength === v.buffer.byteLength && v.buffer instanceof ArrayBuffer).map((v) => v.buffer as ArrayBuffer);

export function poolReducer(pool: Pick<SunHoursPool, "call" | "callAll">, o: { sensors: number; occupancy: Occupancy; metrics: MetricSettings; signal?: AbortSignal }): PoolReducer {
  const key = ++keySeq;
  const metrics = emptyMetrics(o.sensors);
  return {
    metrics,
    async setup(sky: SkyFiles) {
      const args = { key, sky, occupancy: o.occupancy, metrics: o.metrics };
      return pool.call<{ sunCount: number; litHours: number }>("dayReduceSetup", args, { signal: o.signal, transfer: movable(sky.total, sky.direct) });
    },
    async chunk(first: number, count: number, c: ChunkCoefficients) {
      const m = await pool.call<PointMetrics>("dayReduceChunk", { key, count, c }, { signal: o.signal, transfer: movable(c.dcTotal, c.dcDirect, c.sun) });
      storeMetrics(metrics, first, m);
    },
    release: () => pool.callAll("dayReduceRelease", {}),
  };
}
