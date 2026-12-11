/**
 * Outdoor comfort run (U1): surface temperatures of the ground (30 days of spin-up) and of the
 * walls, roofs and glass the persons see (BUILDING_SPINUP_DAYS), then T_mrt of a standing person
 * over every open ground cell (mrtrun.ts), then UTCI per person and hour with the climate file's
 * air temperature, humidity and 10 m wind. An open reference (flat open ground, whole sky, sun)
 * gives the "cooler than open ground" comparison.
 */
import type { SunHoursPool } from "../analysis/pool";
import { emptyOccluder } from "../analysis/sunhours";
import { UTCI_LIMITS, utciFromPoly, utciHourPoly, utciLimitFailed } from "../climate/utci";
import { dayOfYear } from "../solar/time";
import { runGroundTemperature, type GroundRunResult, type GroundRunWeather } from "./groundrun";
import type { GroundProfile, TERRAIN } from "./groundtemp";
import { mrtCells, mrtTables, type MrtField, type MrtSetup } from "./mrt";
import { makeClosestHit } from "./mrtrays";
import { mrtSetupFor, runMeanRadiant } from "./mrtrun";
import type { Tree } from "./trees";

/**
 * Spin-up days of wall, roof and glass cells. Their inside face is held through the inside film at
 * the indoor temperature, so they forget their start within days: 3 days were within 0.003 K of
 * 60 days for a 240 mm brick wall and a roof slab in Baghdad (January, May, July; comfort.test.ts).
 */
export const BUILDING_SPINUP_DAYS = 4;
/** Body centre of a standing person above the ground (SOLWEIG, Thorsson et al. 2007). */
export const PERSON_HEIGHT = 1.1;
/** Ground cells that see less sky than this are indoors (a slab inside a building): no person there. */
export const MIN_SKY = 1e-3;

export interface ComfortCells {
  points: Float32Array;
  normals: Float32Array;
  profile: Uint8Array;
  profiles: GroundProfile[];
}

export interface ComfortRunInput {
  pool: SunHoursPool;
  /** Ground cells (open ground grid and the model's ground surfaces): persons stand on them. */
  ground: ComfortCells;
  /** The open ground's profile index in ground.profiles (the open reference). */
  openProfile: number;
  /** Wall, roof and glass cells (inside boundary in their profiles); null when the model has none. */
  building: ComfortCells | null;
  /** Cell size m (the match radius of hit points). */
  cellSize: number;
  weather: GroundRunWeather;
  north: number;
  month: number;
  day: number;
  groundZ: number;
  spinupDays: number;
  terrain: keyof typeof TERRAIN;
  trees?: readonly Tree[];
  leafOff?: Uint8Array;
  maxAbs?: number;
  signal?: AbortSignal;
  onProgress?: (stage: "ground" | "building" | "mrt", fraction: number) => void;
}

export interface ComfortRunResult {
  /** Ground cell of each person (the ground cells that see sky). */
  personCell: Uint32Array;
  /** Person-major, 24 hours each: T_mrt and UTCI °C. */
  tmrt: Float32Array;
  utci: Float32Array;
  /**
   * Per person-hour: 0 valid; 1 calm (10 m wind under 0.5 m/s, evaluated at 0.5, the fit's lowest:
   * shown, and counted in the panel); 2 outside the polynomial's range otherwise (no value shown).
   */
  invalid: Uint8Array;
  /** Open sky share of the upper hemisphere per person. */
  skyView: Float32Array;
  ground: GroundRunResult;
  building: GroundRunResult | null;
  open: { surface: Float32Array; tmrt: Float32Array; utci: Float32Array; invalid: Uint8Array };
  /** The day's air temperature °C, 10 m wind m/s and relative humidity %. */
  air: Float32Array;
  wind: Float32Array;
  rh: Float32Array;
  /** Share of the persons' rays that hit a surface without a cell (taken at air temperature). */
  unmatchedShare: number;
}

const H = 24;

/** Albedo and emissivity per cell from the cells' profiles. */
function optics(c: ComfortCells, albedo: Float32Array, emissivity: Float32Array, at: number) {
  for (let i = 0; i < c.profile.length; i++) {
    const p = c.profiles[c.profile[i]];
    // Glass sends back only its outside reflectance; the share it transmits goes into the room.
    albedo[at + i] = p.solRefl ?? 1 - p.solAbs;
    emissivity[at + i] = p.emissivity;
  }
}

/** UTCI of person-hours from T_mrt; one 7-term polynomial per hour (utciHourPoly). */
export function utciOf(tmrt: Float32Array, persons: number, air: ArrayLike<number>, wind: ArrayLike<number>, rh: ArrayLike<number>): { utci: Float32Array; invalid: Uint8Array } {
  const utci = new Float32Array(persons * H), invalid = new Uint8Array(persons * H);
  const poly = new Float64Array(7);
  for (let h = 0; h < H; h++) {
    utciHourPoly(air[h], wind[h], rh[h], poly);
    for (let p = 0; p < persons; p++) {
      const q = p * H + h, t = tmrt[q];
      utci[q] = utciFromPoly(poly, t - air[h]);
      if (utciLimitFailed(air[h], t, Math.max(UTCI_LIMITS.vaMin, wind[h]), rh[h]) !== null) invalid[q] = 2;
      else if (wind[h] < UTCI_LIMITS.vaMin) invalid[q] = 1;
    }
  }
  return { utci, invalid };
}

export async function runComfort(a: ComfortRunInput): Promise<ComfortRunResult> {
  const common = {
    pool: a.pool, weather: a.weather, north: a.north, month: a.month, day: a.day, terrain: a.terrain,
    trees: a.trees, leafOff: a.leafOff, maxAbs: a.maxAbs, groundZ: a.groundZ, signal: a.signal,
  };
  const ground = await runGroundTemperature({
    ...common, cells: { points: a.ground.points, normals: a.ground.normals, profile: a.ground.profile }, profiles: a.ground.profiles,
    spinupDays: a.spinupDays, openProfile: a.openProfile,
    onProgress: (_s, f) => a.onProgress?.("ground", f),
  });
  const building = a.building && a.building.profile.length
    ? await runGroundTemperature({
      ...common, cells: { points: a.building.points, normals: a.building.normals, profile: a.building.profile }, profiles: a.building.profiles,
      spinupDays: BUILDING_SPINUP_DAYS, onProgress: (_s, f) => a.onProgress?.("building", f),
    })
    : null;
  // The field: every ground and building cell, with its day of surface temperatures and irradiance.
  const ng = a.ground.profile.length, nb = building ? a.building!.profile.length : 0, nf = ng + nb;
  const field: MrtField = {
    points: new Float32Array(3 * nf), normals: new Float32Array(3 * nf), temp: new Float32Array(nf * H), irr: new Float32Array(nf * H),
    albedo: new Float32Array(nf), emissivity: new Float32Array(nf), size: a.cellSize,
  };
  field.points.set(a.ground.points); field.normals.set(a.ground.normals);
  field.temp.set(ground.surface); field.irr.set(ground.irradiance);
  optics(a.ground, field.albedo, field.emissivity, 0);
  if (building) {
    field.points.set(a.building!.points, 3 * ng); field.normals.set(a.building!.normals, 3 * ng);
    field.temp.set(building.surface, ng * H); field.irr.set(building.irradiance, ng * H);
    optics(a.building!, field.albedo, field.emissivity, ng);
  }
  // Persons over the ground cells that see sky.
  const cells: number[] = [];
  for (let c = 0; c < ng; c++) if (ground.skyView[c] >= MIN_SKY) cells.push(c);
  const personCell = Uint32Array.from(cells);
  const persons = new Float32Array(3 * cells.length);
  cells.forEach((c, i) => {
    persons[3 * i] = a.ground.points[3 * c]; persons[3 * i + 1] = a.ground.points[3 * c + 1]; persons[3 * i + 2] = a.ground.points[3 * c + 2] + PERSON_HEIGHT;
  });
  const op = a.ground.profiles[a.openProfile];
  const open = { temp: ground.open!.surface, irr: ground.open!.irradiance, albedo: 1 - op.solAbs, emissivity: op.emissivity };
  const w = a.weather;
  const mrt = await runMeanRadiant({
    pool: a.pool, persons, field, open, weather: w, north: a.north, month: a.month, day: a.day, groundZ: a.groundZ,
    trees: a.trees, leafOff: a.leafOff, signal: a.signal, onProgress: (f) => a.onProgress?.("mrt", f),
  });
  const doy = dayOfYear({ month: a.month, day: a.day });
  const day = (v: ArrayLike<number>, d: number) => Float32Array.from({ length: H }, (_, h) => { const x = v[doy * 24 + h]; return Number.isFinite(x) ? x : d; });
  const air = mrt.air, wind = day(w.windSpeed, 0).map((v) => Math.max(0, v)), rh = day(w.rh, 50);
  const { utci, invalid } = utciOf(mrt.tmrt, cells.length, air, wind, rh);
  // The open reference: a person over flat open ground, nothing in view but sky and ground.
  const ref = openReference(open, w, a);
  const o = utciOf(ref, 1, air, wind, rh);
  return {
    personCell, tmrt: mrt.tmrt, utci, invalid, skyView: mrt.skyView, ground, building,
    open: { surface: open.temp, tmrt: ref, utci: o.utci, invalid: o.invalid }, air, wind, rh, unmatchedShare: mrt.unmatchedShare,
  };
}

/** T_mrt over open flat ground (one person, no model): 290 directions, on this thread (well under a millisecond). */
function openReference(open: MrtSetup["open"], w: GroundRunWeather, a: ComfortRunInput): Float32Array {
  const field: MrtField = { points: new Float32Array(0), normals: new Float32Array(0), temp: new Float32Array(0), irr: new Float32Array(0), albedo: new Float32Array(0), emissivity: new Float32Array(0), size: 1 };
  const s = mrtSetupFor({ field, open, weather: w, north: a.north, month: a.month, day: a.day, groundZ: a.groundZ });
  return mrtCells(s, mrtTables(s), { points: Float32Array.of(0, 0, a.groundZ + PERSON_HEIGHT) }, makeClosestHit(emptyOccluder()), null).tmrt;
}
