/**
 * The annual combine in the analysis workers (the AnnualReducer runAnnual uses in the app).
 *
 * `pool.call` runs one worker-core.ts call at a time on one worker; the sky tables stay in that worker
 * between chunks. The analysis pool is shared: a cancel or a crash of any other study on it (sun hours,
 * PV, ...) recreates its workers, and the tables go with them while Radiance traces the next chunk. So
 * the raw sky files (2 × 15.3 MB) stay here for the length of the run: when a chunk finds no tables,
 * the setup is sent again and the same chunk is retried. The chunk's coefficients are therefore sent
 * as copies (a chunk is at most 14 MB), not moved, so a retry still has them.
 * Per-sensor metrics are collected here: 6 float arrays of the sensor count, nothing of sensors × 8760.
 */
import type { SunHoursPool } from "../analysis/pool";
import type { AnnualReducer, ChunkCoefficients, SkyFiles } from "./annual";
import { emptyMetrics, type MetricSettings, type Occupancy, type PointMetrics } from "./metrics";
import { storeMetrics, type BlindsSetup, type BlindsSummary } from "./reduce";

let keySeq = 0;

/** Times a chunk is sent again after the pool lost the tables (another study may cancel in between). */
const RETRIES = 3;
const TABLES_GONE = /run tables not in this worker/;

export interface PoolReducer extends AnnualReducer {
  /** The metrics collected so far (complete after runAnnual returns). */
  readonly metrics: PointMetrics;
  /** Times the sky tables were sent again because the pool had recreated its workers. */
  readonly resent: number;
  /** Frees the worker's tables and the raw sky files (call in a finally block). */
  release(): Promise<void>;
}

export function poolReducer(pool: Pick<SunHoursPool, "call" | "callAll">, o: { sensors: number; occupancy: Occupancy; metrics: MetricSettings; blinds?: BlindsSetup; signal?: AbortSignal }): PoolReducer {
  const key = ++keySeq;
  const metrics = emptyMetrics(o.sensors);
  let sky: SkyFiles | null = null;
  let resent = 0;
  const setup = () => pool.call<{ sunCount: number; litHours: number }>("dayReduceSetup", { key, sky, occupancy: o.occupancy, metrics: o.metrics, blinds: o.blinds }, { signal: o.signal });
  // With blinds the trigger counts and the schedule live in the worker with the tables: a worker that
  // lost them (the pool was recreated) cannot rebuild them from the sky alone, so the run fails with a
  // clear message instead of being retried with an empty schedule.
  const noRetry = (e: unknown) => {
    if (o.blinds && TABLES_GONE.test((e as Error)?.message ?? "")) throw new Error("Another analysis restarted the workers during the blind schedule; run the daylight study again.");
    throw e;
  };
  return {
    metrics,
    get resent() { return resent; },
    async setup(files: SkyFiles) {
      sky = files;
      return setup();
    },
    async trigger(first: number, count: number, sun: Float32Array[]) {
      await pool.call("dayReduceTrigger", { key, first, count, sun }, { signal: o.signal }).catch(noRetry);
    },
    async schedule() {
      return pool.call<BlindsSummary[]>("dayReduceSchedule", { key }, { signal: o.signal }).catch(noRetry);
    },
    async chunk(first: number, count: number, c: ChunkCoefficients) {
      if (o.blinds) {
        const m = await pool.call<PointMetrics>("dayReduceChunk", { key, count, c }, { signal: o.signal }).catch(noRetry);
        storeMetrics(metrics, first, m);
        return;
      }
      for (let attempt = 0; ; attempt++) {
        try {
          const m = await pool.call<PointMetrics>("dayReduceChunk", { key, count, c }, { signal: o.signal });
          storeMetrics(metrics, first, m);
          return;
        } catch (e) {
          if (!sky || attempt >= RETRIES || !TABLES_GONE.test((e as Error)?.message ?? "")) throw e;
          resent++;
          await setup();
        }
      }
    },
    release: async () => {
      sky = null;
      await pool.callAll("dayReduceRelease", {});
    },
  };
}
