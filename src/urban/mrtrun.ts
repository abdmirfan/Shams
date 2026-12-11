/**
 * Mean radiant temperature run (U1 stage 3) on the worker pool: the day's sky and sun, then in the
 * workers, per person point, what each of the 290 directions sees (mrt.ts) and the hourly T_mrt.
 * The surface temperatures and irradiance of the field come from a ground/surface run
 * (groundrun.ts) of the same day.
 */
import type { SunHoursPool } from "../analysis/pool";
import { radiationDirections } from "../analysis/radiation";
import { forEachSkyHour, skyPatches } from "../analysis/sky";
import { dayOfYear, toModelAxes } from "../solar/time";
import { personPlanes, type MrtChunkResult, type MrtField, type MrtSetup } from "./mrt";
import type { GlassSet } from "./glass";
import type { Tree } from "./trees";

export interface MrtRunWeather {
  location: { lat: number; lon: number; tz: number };
  dryBulb: ArrayLike<number>;
  horIR: ArrayLike<number>;
  dni: ArrayLike<number>;
  dhi: ArrayLike<number>;
  ghi?: ArrayLike<number>;
}

export interface MrtRunInput {
  pool: SunHoursPool;
  /** Person points (model axes): the body centre, 1.1 m above the ground for a standing person. */
  persons: Float32Array;
  /** Surface cells with the day's 24 hourly temperatures and irradiance (from groundrun.ts). */
  field: MrtField;
  /** The open ground's 24 hourly surface temperatures and irradiance, for ground beyond the field. */
  open: { temp: Float32Array; irr: Float32Array; albedo: number; emissivity: number };
  weather: MrtRunWeather;
  north: number;
  month: number;
  day: number;
  groundZ: number;
  trees?: readonly Tree[];
  /** Leaf-off flag per month index 0–11. */
  leafOff?: Uint8Array;
  /** The model's glass (not in the workers' context): seen as surfaces, sun and sky through it at τ_sol. */
  glass?: GlassSet | null;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

export interface MrtRunResult {
  /** T_mrt °C, person-major (persons × 24). */
  tmrt: Float32Array;
  /** Open-sky share of the upper hemisphere per person (trees as τ). */
  skyView: Float32Array;
  /** Mean air temperature of each hour of the day °C (hh:00 to hh+1:00). */
  air: Float32Array;
  /** Share of all traced directions that hit a surface outside the field (taken at air temperature). */
  unmatchedShare: number;
}

let mrtKey = 1;

/** The worker setup of a day: sky patches, sun, sky infrared and air of its 24 hours, and the 290 directions. */
export function mrtSetupFor(a: Pick<MrtRunInput, "field" | "open" | "weather" | "north" | "month" | "day" | "groundZ" | "leafOff" | "glass">): MrtSetup {
  const H = 24;
  const w = a.weather;
  const doy = dayOfYear({ month: a.month, day: a.day });
  const tAir = new Float32Array(H), ir = new Float32Array(H);
  for (let h = 0; h < H; h++) {
    // The hour's mean air temperature: the file's values are at the end of each hour, and the
    // surface model interpolates linearly between them, so the mean of hh:00 to hh+1:00 is the
    // average of the previous and this hour's values (the same air the surfaces saw).
    const i = doy * 24 + h;
    tAir[h] = (w.dryBulb[(i + 8759) % 8760] + w.dryBulb[i]) / 2;
    ir[h] = w.horIR[i];
    if (!Number.isFinite(tAir[h])) throw new Error("The climate file has missing air temperatures on this day.");
    if (!Number.isFinite(ir[h])) throw new Error("The climate file has no sky infrared radiation on this day: the mean radiant temperature needs it.");
  }
  const patches = skyPatches(1), P = patches.count;
  const diffuse = new Float32Array(H * P);
  const sunV: number[] = [], sunH: number[] = [], dniL: number[] = [];
  forEachSkyHour({ location: w.location, dni: w.dni, dhi: w.dhi, ghi: w.ghi } as never,
    { startMonth: a.month, startDay: a.day, endMonth: a.month, endDay: a.day, startHour: 0, endHour: 23 }, { density: 1 }, (hr) => {
      const h = hr.hoy - doy * 24;
      if (h < 0 || h >= H) return;
      if (hr.dhi > 0) for (let p = 0; p < P; p++) diffuse[h * P + p] = hr.diffuse[p];
      if (hr.alt > 0 && hr.dni > 1e-4) {
        const v = toModelAxes(hr.sun, a.north);
        sunV.push(v[0], v[1], v[2]); sunH.push(h); dniL.push(hr.dni);
      }
    });
  const omega = new Float64Array(2 * P);
  omega.set(patches.solidAngle); omega.set(patches.solidAngle, P);
  return {
    field: a.field, open: a.open, groundZ: a.groundZ, hours: H, planes: personPlanes((v) => toModelAxes(v, a.north)),
    dirs: radiationDirections(patches, a.north).vectors, omega, patches: P, diffuse, ir, tAir,
    sunVectors: Float32Array.from(sunV), sunHour: Int32Array.from(sunH), dni: Float32Array.from(dniL),
    leafOff: new Uint8Array(H).fill(a.leafOff ? a.leafOff[a.month - 1] : 0), glass: a.glass ?? null,
  };
}

export async function runMeanRadiant(a: MrtRunInput): Promise<MrtRunResult> {
  const n = a.persons.length / 3, H = 24;
  const setup = mrtSetupFor(a);
  const key = mrtKey++;
  // ~290 closest-hit rays per person: chunks of 256 persons keep progress and cancel responsive.
  const size = 256;
  const chunks = [];
  for (let s = 0; s < n; s += size) {
    const e = Math.min(n, s + size);
    chunks.push(() => {
      const args = { key, points: a.persons.slice(3 * s, 3 * e) };
      return { args, transfer: [args.points.buffer] };
    });
  }
  let parts: MrtChunkResult[];
  try {
    parts = await a.pool.mapChunks<MrtChunkResult>(
      { fn: "mrtSetup", args: { key, setup, trees: a.trees?.length ? a.trees : null } }, "mrtChunk", chunks,
      { signal: a.signal, onProgress: a.onProgress, contexts: true },
    );
  } finally {
    await a.pool.callAll("mrtRelease", {}).catch(() => undefined);
  }
  const tmrt = new Float32Array(n * H), skyView = new Float32Array(n);
  let o = 0, unmatched = 0, rays = 0;
  for (const p of parts) {
    tmrt.set(p.tmrt, o * H); skyView.set(p.skyView, o);
    o += p.skyView.length; unmatched += p.unmatched; rays += p.rays;
  }
  return { tmrt, skyView, air: setup.tAir, unmatchedShare: rays ? unmatched / rays : 0 };
}

/**
 * The longwave coupling pass of the surfaces (review S3) on the pool: per surface cell and hour of
 * the day, the longwave from the surfaces it sees above air temperature W/m² (mrt.ts
 * surfaceLwExcess), traced against the same field the persons see. Cell-major (cells × 24).
 */
export async function runSurfaceLw(a: Omit<MrtRunInput, "persons" | "onProgress"> & {
  cells: { points: Float32Array; normals: Float32Array };
  /** Ray offset off the face (m): the surface run's (GroundRunResult.rayOffset). */
  offset: number;
  onProgress?: (fraction: number) => void;
}): Promise<Float32Array> {
  const n = a.cells.points.length / 3, H = 24;
  const out = new Float32Array(n * H);
  if (!n) return out;
  const setup = mrtSetupFor(a);
  const key = mrtKey++;
  // ~145 rays per cell (the hemisphere of the 290 directions): chunks of 512 cells.
  const size = 512;
  const chunks = [];
  for (let s = 0; s < n; s += size) {
    const e = Math.min(n, s + size);
    chunks.push(() => {
      // Off the face by the surface run's offset, as its visibility passes.
      const args = { key, points: a.cells.points.slice(3 * s, 3 * e), normals: a.cells.normals.slice(3 * s, 3 * e), offset: a.offset };
      return { args, transfer: [args.points.buffer, args.normals.buffer] };
    });
  }
  let parts: Float32Array[];
  try {
    parts = await a.pool.mapChunks<Float32Array>(
      { fn: "mrtSetup", args: { key, setup, trees: a.trees?.length ? a.trees : null } }, "mrtChunk", chunks,
      { signal: a.signal, onProgress: a.onProgress, contexts: true },
    );
  } finally {
    await a.pool.callAll("mrtRelease", {}).catch(() => undefined);
  }
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
