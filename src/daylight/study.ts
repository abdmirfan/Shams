/**
 * One daylight study from sensors and a Radiance model: daylight factor, illuminance at a moment, or the
 * annual metrics. No DOM. The panel (src/ui/analyses/daylight.ts) and the tests call this.
 *
 * Annual runs the combine and the metrics through `reducer` (workers in the app), so no step on this
 * thread depends on the sensor count or the 8 760 hours; only the per-sensor metrics are kept.
 */
import type { EpwData } from "../climate/epw";
import { shortFormulaSun } from "../analysis/sky";
import { dayOfYear, sunAt, type Moment } from "../solar/time";
import { runAnnual, type AnnualReducer } from "./annual";
import { LM83_OCCUPANCY, spatialMetrics, type Occupancy, type PointMetrics } from "./metrics";
import type { RadModel } from "./model";
import { runPointInTime, type DaylightSky, type RadExec, type RadQuality } from "./run";

export type DaylightMode = "df" | "point" | "annual";
export type PointSkyKind = "clear" | "intermediate" | "overcast" | "epw";
export type StudyStage = "sky" | "octree" | "rays" | "coefficients" | "sun" | "combine";

/** The daylight factor guideline of the summary: share of the floor with DF at or above this (%). */
export const DF_TARGET = 2;
/** Illuminance of the point-in-time summary: share of the floor at or above this (lux). */
export const LUX_TARGET = 300;

export interface PointSkyChoice {
  kind: PointSkyKind;
  moment: Moment;
}

export interface SkyPick {
  sky: DaylightSky;
  /** Hour of the year (0-based) when the sky is an EPW hour. */
  hoy: number | null;
  /** Sun at the moment: altitude and azimuth (degrees, azimuth clockwise from north). */
  altitude: number;
  azimuth: number;
}

/** The sky of a point-in-time run; throws a plain message when the sun is down or the weather hour has no light. */
export function pickSky(c: PointSkyChoice, site: { lat: number; lon: number; tz: number }, epw: EpwData | null, ground: number, messages: { sunDown: string; noEpw: string; noLight: string }): SkyPick {
  if (c.kind === "epw") {
    if (!epw) throw new Error(messages.noEpw);
    const hoy = dayOfYear(c.moment) * 24 + Math.min(23, Math.floor(c.moment.minutes / 60));
    // gendaymtx's sun for the middle of the record, in the file's own location and time zone.
    const [alt, az] = shortFormulaSun(dayOfYear(c.moment) + 1, (hoy % 24) + 0.5, epw.location.lat, epw.location.lon, epw.location.tz);
    const altitude = (alt * 180) / Math.PI, azimuth = (az * 180) / Math.PI;
    const dni = epw.dni[hoy], dhi = epw.dhi[hoy];
    if (!(altitude > 0)) throw new Error(messages.sunDown);
    if (!(Number.isFinite(dni) && Number.isFinite(dhi) && dni + dhi > 0)) throw new Error(messages.noLight);
    return { sky: { kind: "perez", altitude, azimuth, dni, dhi, groundReflectance: ground }, hoy, altitude, azimuth };
  }
  const sun = sunAt(c.moment, site.lat, site.lon, site.tz);
  if (!(sun.altitude > 0)) throw new Error(messages.sunDown);
  return { sky: { kind: "cie", type: c.kind, altitude: sun.altitude, azimuth: sun.azimuth, groundReflectance: ground }, hoy: null, altitude: sun.altitude, azimuth: sun.azimuth };
}

export interface StudyInput {
  exec: RadExec;
  jobId: string;
  model: RadModel;
  /** Sensors, model axes. */
  points: ArrayLike<number>;
  normals: ArrayLike<number>;
  northDeg: number;
  mode: DaylightMode;
  quality: RadQuality;
  ground: number;
  /** Point-in-time sky. */
  sky?: DaylightSky;
  /** Annual: weather file text, and where the combine runs (the reducer holds occupancy and thresholds). */
  epwText?: string;
  reducer?: AnnualReducer & { readonly metrics: PointMetrics };
  signal?: AbortSignal;
  onStage?: (stage: StudyStage, done: number, total: number, line?: string) => void;
}

export interface StudyOutput {
  mode: DaylightMode;
  /** Daylight factor (%) per sensor ("df"). */
  df: Float32Array | null;
  /** Illuminance (lux) per sensor ("point"). */
  lux: Float32Array | null;
  metrics: PointMetrics | null;
  commands: string[];
  sunCount: number;
  litHours: number;
}

export async function runStudy(i: StudyInput): Promise<StudyOutput> {
  const n = i.points.length / 3;
  const base = { exec: i.exec, jobId: i.jobId, modifiers: i.model.modifiers, scene: i.model.scene, points: i.points, normals: i.normals, northDeg: i.northDeg, quality: i.quality, signal: i.signal };
  if (i.mode === "annual") {
    if (!i.epwText) throw new Error("annual daylight needs the weather file text");
    if (!i.reducer) throw new Error("annual daylight needs a reducer");
    const run = await runAnnual({
      ...base, epw: i.epwText, groundReflectance: i.ground, reducer: i.reducer,
      onProgress: (stage, done, total) => i.onStage?.(stage, done, total),
    });
    return { mode: "annual", df: null, lux: null, metrics: i.reducer.metrics, commands: run.commands, sunCount: run.sunCount, litHours: run.litHours };
  }
  const sky: DaylightSky = i.mode === "df" ? { kind: "df", groundReflectance: i.ground } : i.sky!;
  if (!sky) throw new Error("point-in-time daylight needs a sky");
  const r = await runPointInTime({ ...base, sky, onProgress: (stage, line) => i.onStage?.(stage, 0, n, line) });
  return {
    mode: i.mode, df: r.df ? Float32Array.from(r.df) : null, lux: i.mode === "point" ? Float32Array.from(r.lux) : null,
    metrics: null, commands: r.commands, sunCount: 0, litHours: 0,
  };
}

// ------------------------------------------------------------------ summaries

export interface FieldStats { mean: number; min: number; max: number; share: number }

/** Area-weighted mean, min, max and the share of area with value >= target. */
export function fieldStats(v: ArrayLike<number>, areas: ArrayLike<number>, target: number): FieldStats {
  let a = 0, sum = 0, hit = 0, min = Infinity, max = -Infinity;
  for (let i = 0; i < v.length; i++) {
    if (!Number.isFinite(v[i])) continue;
    const w = areas[i];
    a += w; sum += w * v[i];
    if (v[i] >= target) hit += w;
    if (v[i] < min) min = v[i];
    if (v[i] > max) max = v[i];
  }
  return a > 0 ? { mean: sum / a, min, max, share: hit / a } : { mean: 0, min: 0, max: 0, share: 0 };
}

export interface AnnualSummary {
  da: number; cda: number; udiLow: number; udiUseful: number; udiHigh: number;
  /** Share of the floor area (0-1). */
  sda: number; ase: number;
  occupiedHours: number;
}

export function annualSummary(m: PointMetrics, areas: ArrayLike<number>, occ: Occupancy = LM83_OCCUPANCY): AnnualSummary {
  const w = (a: Float32Array) => fieldStats(a, areas, Infinity).mean;
  const sp = spatialMetrics(m, areas);
  const hours = occ.start <= occ.end ? (occ.end - occ.start) * 365 : (24 - occ.start + occ.end) * 365;
  return { da: w(m.da), cda: w(m.cda), udiLow: w(m.udiLow), udiUseful: w(m.udiUseful), udiHigh: w(m.udiHigh), sda: sp.sda, ase: sp.ase, occupiedHours: hours };
}
