/**
 * One daylight study from sensors and a Radiance model: daylight factor, illuminance at a moment, or the
 * annual metrics. No DOM. The panel (src/ui/analyses/daylight.ts) and the tests call this.
 *
 * Annual runs the combine and the metrics through `reducer` (workers in the app), so no step on this
 * thread depends on the sensor count or the 8 760 hours; only the per-sensor metrics are kept.
 *
 * The scene is written into the job folder once. With `screen`, the floor cells that are not room floors
 * (open to the sky, or with less than the headroom above them) are found first in the same folder
 * (screen.ts) and get no sensor; the output says which cells are sensors and how many were left out.
 */
import type { EpwData } from "../climate/epw";
import { shortFormulaSun } from "../analysis/sky";
import { dayOfYear, sunAt, type Moment } from "../solar/time";
import { runAnnual, type AnnualReducer } from "./annual";
import { LM83_OCCUPANCY, spatialMetrics, type Occupancy, type PointMetrics } from "./metrics";
import { floorSensors, type RadModel } from "./model";
import { cleanupJob, runPointInTime, writeScene, type DaylightSky, type RadExec, type RadQuality } from "./run";
import { screenFloor, type FloorScreen } from "./screen";

export type DaylightMode = "df" | "point" | "annual";
export type PointSkyKind = "clear" | "intermediate" | "overcast" | "epw";
export type StudyStage = "screen" | "sky" | "octree" | "rays" | "coefficients" | "sun" | "combine";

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
    const date = { month: c.moment.month, day: c.moment.day, hour: (hoy % 24) + 0.5, lat: epw.location.lat, lon: epw.location.lon, tz: epw.location.tz };
    return { sky: { kind: "perez", altitude, azimuth, dni, dhi, groundReflectance: ground, date }, hoy, altitude, azimuth };
  }
  const sun = sunAt(c.moment, site.lat, site.lon, site.tz);
  if (!(sun.altitude > 0)) throw new Error(messages.sunDown);
  return { sky: { kind: "cie", type: c.kind, altitude: sun.altitude, azimuth: sun.azimuth, groundReflectance: ground }, hoy: null, altitude: sun.altitude, azimuth: sun.azimuth };
}

export interface StudyInput {
  exec: RadExec;
  jobId: string;
  model: RadModel;
  /** Floor cells: centres (model axes, the grid's centroids) and areas (m²). */
  cells: ArrayLike<number>;
  count: number;
  areas?: ArrayLike<number> | null;
  /** Work plane above the floor (m): the sensors sit this far above the cell centres, facing up. */
  height: number;
  /** Leave out the cells that are not room floors (screen.ts); `keepOpen` keeps those open to the sky. Omitted: every cell is a sensor. */
  screen?: { keepOpen: boolean };
  /** Called with the screen's result before any light is traced; may throw (no floor left, too many sensors). */
  onScreen?: (s: FloorScreen) => void;
  northDeg: number;
  mode: DaylightMode;
  quality: RadQuality;
  ground: number;
  /** Point-in-time sky. */
  sky?: DaylightSky;
  /** Annual: weather file text, and where the combine runs (the reducer holds occupancy and thresholds), made for the sensor count. */
  epwText?: string;
  reducer?: (sensors: number) => AnnualReducer & { readonly metrics: PointMetrics };
  signal?: AbortSignal;
  onStage?: (stage: StudyStage, done: number, total: number, line?: string) => void;
}

export interface StudyOutput {
  mode: DaylightMode;
  /** Which floor cells are sensors (null: all); the values below are for those, in cell order. */
  screen: FloorScreen | null;
  /** Sensor positions (model axes, with the work-plane height). */
  points: Float64Array;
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
  // runPointInTime and runAnnual remove the job folder however they end; until one of them has the
  // job (writing the scene, the screen), a failure or a cancel removes it here.
  const job = { handedOver: false };
  try {
    return await study(i, job);
  } finally {
    if (!job.handedOver) await cleanupJob(i.exec, i.jobId);
  }
}

async function study(i: StudyInput, job: { handedOver: boolean }): Promise<StudyOutput> {
  if (i.mode === "annual" && !i.epwText) throw new Error("annual daylight needs the weather file text");
  if (i.mode === "annual" && !i.reducer) throw new Error("annual daylight needs a reducer");
  const sky: DaylightSky | undefined = i.mode === "df" ? { kind: "df", groundReflectance: i.ground } : i.mode === "point" ? i.sky : undefined;
  if (i.mode === "point" && !sky) throw new Error("point-in-time daylight needs a sky");
  const log: string[] = [];
  if (i.screen) i.onStage?.("screen", 0, i.count);
  // The scene is written once, for the screen and the study.
  const sceneFiles = await writeScene(i, i.model.scene);
  let screen: FloorScreen | null = null;
  let cells = i.cells, count = i.count;
  if (i.screen) {
    screen = await screenFloor({
      exec: i.exec, jobId: i.jobId, signal: i.signal, modifiers: i.model.modifiers, sceneFiles,
      cells: i.cells, count: i.count, areas: i.areas, northDeg: i.northDeg, height: i.height, keepOpen: i.screen.keepOpen,
    }, log);
    i.onScreen?.(screen);
    if (screen.kept < i.count) {
      const kc = new Float32Array(3 * screen.kept);
      for (let c = 0, j = 0; c < i.count; c++) if (screen.keep[c]) { kc[3 * j] = i.cells[3 * c]; kc[3 * j + 1] = i.cells[3 * c + 1]; kc[3 * j + 2] = i.cells[3 * c + 2]; j++; }
      cells = kc; count = screen.kept;
    }
  }
  if (count === 0) throw new Error("no floor cell is left to put a sensor on");
  const { points, normals } = floorSensors(cells, count, i.height);
  const base = { exec: i.exec, jobId: i.jobId, modifiers: i.model.modifiers, scene: i.model.scene, sceneFiles, points, normals, northDeg: i.northDeg, quality: i.quality, signal: i.signal };
  if (i.mode === "annual") {
    const reducer = i.reducer!(count);
    job.handedOver = true;
    const run = await runAnnual({
      ...base, epw: i.epwText!, groundReflectance: i.ground, reducer,
      onProgress: (stage, done, total) => i.onStage?.(stage, done, total),
    });
    return { mode: "annual", screen, points, df: null, lux: null, metrics: reducer.metrics, commands: [...log, ...run.commands], sunCount: run.sunCount, litHours: run.litHours };
  }
  job.handedOver = true;
  const r = await runPointInTime({ ...base, sky: sky!, onProgress: (stage, line) => i.onStage?.(stage, 0, count, line) });
  return {
    mode: i.mode, screen, points, df: r.df ? Float32Array.from(r.df) : null, lux: i.mode === "point" ? Float32Array.from(r.lux) : null,
    metrics: null, commands: [...log, ...r.commands], sunCount: 0, litHours: 0,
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
