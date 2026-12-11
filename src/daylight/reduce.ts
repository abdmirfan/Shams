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
import { sensorZones, TRIGGER_LUX, TRIGGER_SHARE } from "./blinds";
import type { GlassTriangles } from "./model";

const HOURS = 8760;
const W = [0.265, 0.67, 0.065];

/** Window groups of an annual run with operable blinds (blinds.ts). */
export interface BlindsSetup {
  /** Groups with exterior glass, in the order of the per-group coefficients (1..9). */
  groups: number[];
  /** Sensor points in the north-up frame (for the zones). */
  sensors: Float64Array;
  /** Glass triangles (north-up) and the group of each. */
  glass: GlassTriangles;
  glassGroup: Uint8Array;
}

/** Blind schedule of a run: per group, which hours the blinds are closed, and what the trigger counted. */
export interface BlindsState {
  groups: number[];
  /** Group of each sensor's area (the group of its nearest exterior glass), per sensor. */
  zone: Uint8Array;
  /** Sensors in each group's area (all sensors for a group that is nobody's nearest). */
  zoneSize: number[];
  /** Per group, per hour: sensors of its area with direct sun through it above TRIGGER_LUX. */
  count: Int32Array[];
  /** Per group, per hour: 1 = closed (set by reduceSchedule). */
  closed: Uint8Array[] | null;
}

/** What the schedule did: per group, its area and the share of occupied hours its blinds were closed. */
export interface BlindsSummary { group: number; zoneSensors: number; closedShare: number; closedHours: number }

export interface ReduceSetup {
  sky: SkyFiles;
  occupancy: Occupancy;
  metrics: MetricSettings;
  blinds?: BlindsSetup;
}

export interface ReduceState {
  skyTables: SkyMatrices;
  /** Luminance skies of the grey path, made once per run (not per chunk). */
  lum: SkyLuminance;
  sunHour: Int32Array;
  sunRad: Float32Array;
  occ: Int32Array;
  metrics: MetricSettings;
  blinds: BlindsState | null;
}

export function reduceSetup(a: ReduceSetup): { state: ReduceState; sunCount: number; litHours: number } {
  const { sky, sunHour, sunRad } = buildSky(a.sky);
  const occ = occupiedHours(a.occupancy);
  if (!occ.length) throw new Error("The occupied hours are empty");
  let blinds: BlindsState | null = null;
  if (a.blinds && a.blinds.groups.length) {
    const zone = sensorZones(a.blinds.sensors, a.blinds.glass, a.blinds.glassGroup);
    const n = zone.length;
    const zoneSize = a.blinds.groups.map((g) => { let c = 0; for (const z of zone) if (z === g) c++; return c || n; });
    blinds = { groups: a.blinds.groups, zone, zoneSize, count: a.blinds.groups.map(() => new Int32Array(HOURS)), closed: null };
  }
  return { state: { skyTables: sky, lum: skyLuminance(sky), sunHour, sunRad, occ, metrics: a.metrics, blinds }, sunCount: sunHour.length, litHours: sky.lit.length };
}

/**
 * Pass A of a run with blinds: counts, per group and hour, the sensors of the group's area whose
 * direct sun through that group's glass is above TRIGGER_LUX. `sun[g]` is the chunk's sun coefficients
 * of group g (count × K × RGB, per unit sun radiance), in the order of `groups`. A group whose area is
 * empty (nobody's nearest glass) counts every sensor.
 */
export function reduceTrigger(s: ReduceState, first: number, count: number, sun: Float32Array[]): void {
  const b = s.blinds;
  if (!b) throw new Error("reduceTrigger: the run has no blinds");
  const K = s.sunHour.length;
  b.groups.forEach((g, gi) => {
    const c = sun[gi], cnt = b.count[gi], all = b.zoneSize[gi] === b.zone.length && !b.zone.includes(g);
    if (c.length !== count * K * 3) throw new Error(`reduceTrigger: group ${g} has ${c.length} sun values for ${count} sensors`);
    for (let i = 0; i < count; i++) {
      if (!all && b.zone[first + i] !== g) continue;
      const o = i * K * 3;
      for (let k = 0; k < K; k++) {
        const v = 179 * (W[0] * c[o + 3 * k] * s.sunRad[3 * k] + W[1] * c[o + 3 * k + 1] * s.sunRad[3 * k + 1] + W[2] * c[o + 3 * k + 2] * s.sunRad[3 * k + 2]);
        if (v > TRIGGER_LUX) cnt[s.sunHour[k]]++;
      }
    }
  });
}

/** Ends pass A: a group's blinds are closed in the hours where more than TRIGGER_SHARE of its area got direct sun. */
export function reduceSchedule(s: ReduceState): BlindsSummary[] {
  const b = s.blinds;
  if (!b) return [];
  b.closed = b.groups.map((_, gi) => {
    const lim = TRIGGER_SHARE * b.zoneSize[gi], cnt = b.count[gi], out = new Uint8Array(HOURS);
    for (let h = 0; h < HOURS; h++) out[h] = cnt[h] > lim ? 1 : 0;
    return out;
  });
  return b.groups.map((g, gi) => {
    let hours = 0;
    for (const h of s.occ) hours += b.closed![gi][h];
    const zoneSensors = b.zone.reduce((a, z) => a + (z === g ? 1 : 0), 0);
    return { group: g, zoneSensors, closedHours: hours, closedShare: hours / s.occ.length };
  });
}

/** Metrics of one chunk of sensors (arrays of length `count`, index 0 = the chunk's first sensor). */
export function reduceChunk(s: ReduceState, count: number, c: ChunkCoefficients): PointMetrics {
  const hourly = combineHourly({ sensors: count, sky: s.skyTables, dcTotal: c.dcTotal, dcDirect: c.dcDirect, sun: c.sun, sunHour: s.sunHour, sunRad: s.sunRad, lum: s.lum });
  if (c.groups?.length) addGroups(s, count, c, hourly);
  const out = emptyMetrics(count);
  pointMetrics(hourly, 0, count, s.occ, s.metrics, out);
  return out;
}

/**
 * Adds each window group's light to the base run's hourly illuminance: through clear glass (open
 * blinds) or through the closed blind (a diffuser: its coefficients times the total sky, no exact sun),
 * hour by hour from the schedule. Direct sun (for ASE) is always that of open blinds, as LM-83 asks.
 */
function addGroups(s: ReduceState, count: number, c: ChunkCoefficients, hourly: { total: Float32Array; sun: Float32Array }) {
  const b = s.blinds;
  if (!b?.closed) throw new Error("reduceChunk: the blind schedule is not set (reduceSchedule)");
  if (c.groups!.length !== b.groups.length) throw new Error(`reduceChunk: ${c.groups!.length} groups of coefficients for ${b.groups.length} groups`);
  const zeros = new Float32Array(c.dcTotal.length), noSuns = new Int32Array(0), noRad = new Float32Array(0);
  c.groups!.forEach((gc, gi) => {
    const open = combineHourly({ sensors: count, sky: s.skyTables, dcTotal: gc.dcTotal, dcDirect: gc.dcDirect, sun: gc.sun, sunHour: s.sunHour, sunRad: s.sunRad, lum: s.lum });
    const shut = combineHourly({ sensors: count, sky: s.skyTables, dcTotal: gc.dcClosed, dcDirect: zeros, sun: zeros, sunHour: noSuns, sunRad: noRad, lum: s.lum });
    const closed = b.closed![gi];
    for (let i = 0; i < count; i++) {
      const row = i * HOURS;
      for (let h = 0; h < HOURS; h++) {
        hourly.total[row + h] += closed[h] ? shut.total[row + h] : open.total[row + h];
        hourly.sun[row + h] += open.sun[row + h];
      }
    }
  });
}

/** Copies a chunk's metrics into the whole-grid arrays. */
export function storeMetrics(into: PointMetrics, first: number, chunk: PointMetrics) {
  for (const k of Object.keys(into) as (keyof PointMetrics)[]) into[k].set(chunk[k], first);
}

/** The reducer in this thread (tests and tools): the same functions as the workers, no pool. */
export function localReducer(o: { sensors: number; occupancy: Occupancy; metrics: MetricSettings; blinds?: BlindsSetup; /** Tests: blinds that never close (checks the group decomposition). */ forceOpen?: boolean }) {
  const metrics = emptyMetrics(o.sensors);
  let state: ReduceState | null = null;
  const need = () => { if (!state) throw new Error("localReducer: setup first"); return state; };
  return {
    metrics,
    async setup(sky: SkyFiles) {
      const r = reduceSetup({ sky, occupancy: o.occupancy, metrics: o.metrics, blinds: o.blinds });
      state = r.state;
      return { sunCount: r.sunCount, litHours: r.litHours };
    },
    async chunk(first: number, count: number, c: ChunkCoefficients) { storeMetrics(metrics, first, reduceChunk(need(), count, c)); },
    async trigger(first: number, count: number, sun: Float32Array[]) { reduceTrigger(need(), first, count, sun); },
    async schedule() {
      const r = reduceSchedule(need());
      if (o.forceOpen) for (const c of need().blinds?.closed ?? []) c.fill(0);
      return r;
    },
  };
}
