/**
 * Ground surface-temperature run (U4) on the worker pool: the sky patches' and the hourly sun's
 * visibility from every ground cell (the ray engine), then per cell the hourly shortwave and the
 * 1-D model (groundcells.ts in the workers). The run starts `spinupDays` before the chosen day
 * with the real weather of those days, and returns the chosen day's 24 hours.
 */
import type { SunHoursPool } from "../analysis/pool";
import { radiationDirections } from "../analysis/radiation";
import { forEachSkyHour, skyPatches } from "../analysis/sky";
import { dayOfYear, fromDayOfYear, toModelAxes } from "../solar/time";
import type { GroundCellsResult, GroundSetup } from "./groundcells";
import { TERRAIN, type GroundOptions, type GroundProfile } from "./groundtemp";
import type { GlassSet } from "./glass";
import type { Tree } from "./trees";

export interface GroundRunWeather {
  location: { lat: number; lon: number; tz: number };
  dryBulb: ArrayLike<number>;
  rh: ArrayLike<number>;
  pressure: ArrayLike<number>;
  windSpeed: ArrayLike<number>;
  horIR: ArrayLike<number>;
  dni: ArrayLike<number>;
  dhi: ArrayLike<number>;
  ghi?: ArrayLike<number>;
  /** Direction the wind comes from, degrees clockwise from north (walls: windward or leeward). */
  windDir?: ArrayLike<number>;
}

export interface GroundRunInput {
  pool: SunHoursPool;
  /**
   * Cells: points, normals, profile index per cell. Ground cells face up; wall and roof cells
   * (profiles with an inside boundary) may face any way.
   */
  cells: { points: Float32Array; normals: Float32Array; profile: Uint8Array };
  profiles: GroundProfile[];
  weather: GroundRunWeather;
  north: number;
  /** The day returned (month 1–12, day). */
  month: number;
  day: number;
  /** Days of real weather before it (default 30, at most 60). */
  spinupDays?: number;
  terrain?: keyof typeof TERRAIN;
  trees?: readonly Tree[];
  /** Leaf-off flag per month index 0–11. */
  leafOff?: Uint8Array;
  /** As SunHoursJob.maxAbs. */
  maxAbs?: number;
  /** Ground level (m, model z): the wind on a wall or roof cell is taken at its height above it. */
  groundZ?: number;
  /** Albedo of the open ground, for the sunlight it reflects onto walls (EnergyPlus convention, default 0.2). */
  groundAlbedo?: number;
  /**
   * Also run one open cell of this profile: flat, the whole sky and the sun in view, no trees (the
   * open-ground reference of outdoor comfort). Its 24 hours come back as `open`.
   */
  openProfile?: number;
  /** The model's glass, left out of the visibility occluder: sun and sky through it at τ_sol (glass.ts). */
  glass?: GlassSet | null;
  /** Per cell, 24 hours of day: longwave of the surroundings above air temperature (coupling pass, GroundOptions.lwExtra). */
  lwExtra?: Float32Array;
  /** Return the visibility bits (GroundRunResult.visibility), for a later run of some of the cells. */
  keepVisibility?: boolean;
  /** Visibility bits of exactly these cells from an earlier run of the same day and model: nothing traced. */
  visibility?: GroundVisibility;
  signal?: AbortSignal;
  onProgress?: (stage: "sky" | "sun" | "model", fraction: number) => void;
}

export interface GroundRunResult extends Omit<GroundCellsResult, "runs"> {
  /** Hours per cell in `surface` (24). */
  hours: number;
  /** Air temperature of the day's hours °C (hour-end values of the climate file). */
  air: Float32Array;
  /** Deep-soil temperature used °C. */
  bottomT: number;
  runs: number;
  rayOffset: number;
  /** The open cell's surface temperature and irradiance (openProfile). */
  open?: { surface: Float32Array; irradiance: Float32Array };
  /** With keepVisibility: the sky and sun bits per cell. */
  visibility?: GroundVisibility;
}

/** Sky-patch and sun bits of a run's cells, skyWords and sunWords 32-bit words per cell. */
export interface GroundVisibility {
  sky: Uint32Array;
  sun: Uint32Array;
  skyWords: number;
  sunWords: number;
  /** Ray offset the bits were traced with (m). */
  offset: number;
}

/** The visibility bits of some of the cells (indices into the run's cells), in that order. */
export function visibilityRows(v: GroundVisibility, rows: ArrayLike<number>): GroundVisibility {
  const sky = new Uint32Array(rows.length * v.skyWords), sun = new Uint32Array(rows.length * v.sunWords);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    sky.set(v.sky.subarray(r * v.skyWords, (r + 1) * v.skyWords), i * v.skyWords);
    sun.set(v.sun.subarray(r * v.sunWords, (r + 1) * v.sunWords), i * v.sunWords);
  }
  return { sky, sun, skyWords: v.skyWords, sunWords: v.sunWords, offset: v.offset };
}

const finite = (v: number, d: number) => (Number.isFinite(v) ? v : d);

/**
 * Start-up. The column starts from a straight line between the air and the bottom temperature, the
 * first run day is repeated up to GROUND_WARMUP_DAYS times (as EnergyPlus warms up), then the file's
 * weather runs for GROUND_SPINUP_DAYS before the day shown. Against a 300-day run (Baghdad, five
 * materials, four seasons) this is within 0.04 K; 10 days without warm-up were up to 0.8 K off and
 * 30 days without it 0.1 K (groundtemp.test.ts). Warm-up costs 1-D time only, no rays.
 */
export const GROUND_SPINUP_DAYS = 30;
export const GROUND_WARMUP_DAYS = 20;

let groundKey = 1;

export async function runGroundTemperature(a: GroundRunInput): Promise<GroundRunResult> {
  const n = a.cells.profile.length;
  const spin = Math.min(60, Math.max(0, Math.round(a.spinupDays ?? GROUND_SPINUP_DAYS)));
  const outDoy = dayOfYear({ month: a.month, day: a.day }); // 0-based, like fromDayOfYear
  const startDoy = (((outDoy - spin) % 365) + 365) % 365;
  const H = 24 * (spin + 1);
  const hoyOf = (h: number) => (startDoy * 24 + h) % 8760;
  const w = a.weather;
  // Weather of the run hours.
  const tAir = new Float64Array(H), rh = new Float64Array(H), pr = new Float64Array(H), wind = new Float64Array(H), ir = new Float64Array(H), day = new Float64Array(H);
  let missingIr = 0;
  // Wind direction (from), as a horizontal unit vector in model axes; zero when calm or unknown.
  const windFrom = new Float32Array(2 * H);
  for (let h = 0; h < H; h++) {
    const y = hoyOf(h);
    tAir[h] = finite(w.dryBulb[y], NaN);
    rh[h] = finite(w.rh[y], 50);
    pr[h] = finite(w.pressure[y], 101325);
    wind[h] = Math.max(0, finite(w.windSpeed[y], 0));
    ir[h] = w.horIR[y];
    if (!Number.isFinite(ir[h])) missingIr++;
    const wd = w.windDir?.[y];
    if (wind[h] > 0 && wd !== undefined && Number.isFinite(wd) && wd >= 0 && wd <= 360) {
      const t = (wd * Math.PI) / 180, v = toModelAxes([Math.sin(t), Math.cos(t), 0], a.north);
      windFrom[2 * h] = v[0]; windFrom[2 * h + 1] = v[1];
    }
    if (!Number.isFinite(tAir[h])) throw new Error("The climate file has missing air temperatures in the run period.");
  }
  if (missingIr) throw new Error("The climate file has no sky infrared radiation for the run period: the ground temperature needs it.");
  let mean = 0, cnt = 0;
  for (let y = 0; y < 8760; y++) { const v = w.dryBulb[y]; if (Number.isFinite(v)) { mean += v; cnt++; } }
  const bottomT = mean / Math.max(1, cnt);
  // Sky and sun per run hour.
  const patches = skyPatches(1), P = patches.count;
  const runIndex = new Map<number, number>();
  for (let h = 0; h < H; h++) runIndex.set(hoyOf(h), h);
  const diffuse = new Float32Array(H * P);
  // Unobstructed global horizontal of the same sky (sunlight reflected by the ground onto walls).
  const ghi = new Float32Array(H);
  const sunV: number[] = [], sunH: number[] = [], dniL: number[] = [];
  const s0 = fromDayOfYear(startDoy), s1 = fromDayOfYear(outDoy);
  forEachSkyHour({ location: w.location, dni: w.dni, dhi: w.dhi, ghi: w.ghi } as never,
    { startMonth: s0.month, startDay: s0.day, endMonth: s1.month, endDay: s1.day, startHour: 0, endHour: 23 }, { density: 1 }, (hr) => {
      const h = runIndex.get(hr.hoy);
      if (h === undefined) return;
      if (hr.dhi > 0) for (let p = 0; p < P; p++) { diffuse[h * P + p] = hr.diffuse[p]; ghi[h] += hr.diffuse[p] * Math.max(0, patches.altitude[p] > 0 ? Math.sin(patches.altitude[p]) : 0); }
      if (hr.alt > 0 && hr.dni > 1e-4) ghi[h] += hr.dni * Math.sin(hr.alt);
      if (hr.alt > 0) day[h] = 1;
      if (hr.alt > 0 && hr.dni > 1e-4) {
        const v = toModelAxes(hr.sun, a.north);
        sunV.push(v[0], v[1], v[2]); sunH.push(h); dniL.push(hr.dni);
      }
    });
  const dirs = radiationDirections(patches, a.north);
  const skyDirs = { count: P, vectors: dirs.vectors.slice(0, 3 * P) };
  const sunDirs = { count: sunH.length, vectors: Float32Array.from(sunV) };
  // Visibility (radiation offset 0.1 m, one-sided: the ground's upper face).
  const job = { points: a.cells.points, normals: a.cells.normals, twoSided: false, maxAbs: a.maxAbs };
  const Wp = Math.ceil(P / 32), Ws = Math.max(1, Math.ceil(sunDirs.count / 32));
  if (a.visibility && (a.visibility.skyWords !== Wp || a.visibility.sunWords !== Ws || a.visibility.sky.length !== n * Wp))
    throw new Error("runGroundTemperature: the visibility given is of another day or other cells");
  const skyBits = a.visibility ? a.visibility.sky
    : await a.pool.runVisibility({ ...job, dirs: skyDirs }, { signal: a.signal, onProgress: (f) => a.onProgress?.("sky", f) });
  const offset = a.visibility ? a.visibility.offset : a.pool.lastStats?.offset ?? 0.1;
  const sunBits = a.visibility ? a.visibility.sun : sunDirs.count
    ? await a.pool.runVisibility({ ...job, dirs: sunDirs }, { signal: a.signal, onProgress: (f) => a.onProgress?.("sun", f) })
    : new Uint32Array(n);
  const leafOff = new Uint8Array(H);
  if (a.leafOff) for (let h = 0; h < H; h++) leafOff[h] = a.leafOff[fromDayOfYear(Math.floor(hoyOf(h) / 24)).month - 1];
  const options: GroundOptions = { bottomT, terrain: TERRAIN[a.terrain ?? "suburbs"], warmupDays: GROUND_WARMUP_DAYS };
  const setup: GroundSetup = {
    profiles: a.profiles, hours: H,
    weather: { tAir, rh, pressure: pr, wind, ir, day, tAir0: finite(w.dryBulb[(hoyOf(0) + 8759) % 8760], tAir[0]) },
    options, patchVectors: skyDirs.vectors, solidAngle: Float64Array.from(patches.solidAngle), diffuse,
    sunVectors: sunDirs.vectors, sunHour: Int32Array.from(sunH), dni: Float32Array.from(dniL), leafOff,
    outStart: 24 * spin, outHours: 24, offset,
    windFrom, ghi, groundAlbedo: a.groundAlbedo ?? 0.2, groundZ: a.groundZ ?? 0, glass: a.glass ?? null,
  };
  const key = groundKey++;
  const size = 512;
  const chunks = [];
  for (let s = 0; s < n; s += size) {
    const e = Math.min(n, s + size);
    chunks.push(() => {
      const args = {
        key, points: a.cells.points.slice(3 * s, 3 * e), normals: a.cells.normals.slice(3 * s, 3 * e),
        skyBits: skyBits.slice(Wp * s, Wp * e), sunBits: sunDirs.count ? sunBits.slice(Ws * s, Ws * e) : new Uint32Array((e - s) * Ws),
        profile: a.cells.profile.slice(s, e), ...(a.lwExtra ? { lwExtra: a.lwExtra.slice(24 * s, 24 * e) } : {}),
      };
      return { args, transfer: [args.points.buffer, args.normals.buffer, args.skyBits.buffer, args.sunBits.buffer, args.profile.buffer, ...(args.lwExtra ? [args.lwExtra.buffer] : [])] };
    });
  }
  if (a.openProfile !== undefined) {
    // Far from everything (no tree on its rays), every sky patch and sun bit set: nothing traced.
    const prof = a.openProfile;
    chunks.push(() => {
      const args = {
        key, points: Float32Array.of(1e6, 1e6, a.groundZ ?? 0), normals: Float32Array.of(0, 0, 1),
        skyBits: new Uint32Array(Wp).fill(0xffffffff), sunBits: new Uint32Array(Ws).fill(0xffffffff), profile: Uint8Array.of(prof),
      };
      return { args, transfer: [args.points.buffer, args.normals.buffer, args.skyBits.buffer, args.sunBits.buffer, args.profile.buffer] };
    });
  }
  let parts: GroundCellsResult[];
  try {
    parts = await a.pool.mapChunks<GroundCellsResult>(
      { fn: "groundSetup", args: { key, setup, trees: a.trees?.length ? a.trees : null } }, "groundChunk", chunks,
      { signal: a.signal, onProgress: (f) => a.onProgress?.("model", f) },
    );
  } finally {
    // Free the workers' copy of the setup also when the run fails or is cancelled.
    await a.pool.callAll("groundRelease", {}).catch(() => undefined);
  }
  let open: GroundRunResult["open"];
  if (a.openProfile !== undefined) {
    const p = parts.pop()!;
    open = { surface: p.surface, irradiance: p.irradiance };
  }
  const surface = new Float32Array(n * 24), irradiance = new Float32Array(n * 24), skyView = new Float32Array(n), absorbed = new Float32Array(n);
  let o = 0, runs = 0;
  for (const p of parts) {
    surface.set(p.surface, o * 24); irradiance.set(p.irradiance, o * 24); skyView.set(p.skyView, o); absorbed.set(p.absorbed, o);
    o += p.skyView.length; runs += p.runs;
  }
  const air = Float32Array.from({ length: 24 }, (_, i) => tAir[24 * spin + i]);
  if (open) runs += 1;
  return {
    surface, irradiance, skyView, absorbed, hours: 24, air, bottomT, runs, rayOffset: offset, open,
    ...(a.keepVisibility ? { visibility: { sky: skyBits, sun: sunDirs.count ? sunBits : new Uint32Array(n * Ws), skyWords: Wp, sunWords: Ws, offset } } : {}),
  };
}
