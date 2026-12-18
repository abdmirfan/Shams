/**
 * Outdoor comfort run (U1): surface temperatures of the ground (30 days of spin-up) and of the
 * walls, roofs and glass the persons see (BUILDING_SPINUP_DAYS), then T_mrt of a standing person
 * over every open ground cell (mrtrun.ts), then UTCI per person and hour with the climate file's
 * air temperature, humidity and 10 m wind. An open reference (flat open ground, whole sky, sun)
 * gives the "cooler than open ground" comparison.
 */
import type { SunHoursPool } from "../analysis/pool";
import { emptyOccluder } from "../analysis/sunhours";
import { UTCI_LIMITS, utciFromPoly, utciHourPoly, utciLimitFailed, utciVapourPressureKPa } from "../climate/utci";
import { dayOfYear } from "../solar/time";
import { runGroundTemperature, visibilityRows, type GroundRunResult, type GroundRunWeather } from "./groundrun";
import type { GroundProfile, TERRAIN } from "./groundtemp";
import { mrtCells, mrtTables, type MrtField, type MrtSetup } from "./mrt";
import { makeClosestHit } from "./mrtrays";
import { mrtSetupFor, runMeanRadiant, runSurfaceLw } from "./mrtrun";
import type { GlassSet } from "./glass";
import type { Tree } from "./trees";

/**
 * Spin-up days of wall, roof and glass cells. Their inside face is held through the inside film at
 * the indoor temperature, so they forget their start within days: 4 days were within 0.0009 K of
 * 60 days for a 240 mm brick wall and a roof slab in Baghdad (January, May, July; comfort.test.ts).
 */
export const BUILDING_SPINUP_DAYS = 4;
/** Body centre of a standing person above the ground (SOLWEIG, Thorsson et al. 2007). */
export const PERSON_HEIGHT = 1.1;
/**
 * Ground cells whose (cosine-weighted) sky view is below this are indoors (a slab inside a
 * building): no person stands there and the cell is left out of what the persons see.
 */
export const MIN_SKY = 1e-3;
/**
 * Longwave coupling (review S3): a surface cell is run again when, at some hour, the surfaces it sees
 * send it more than this (W/m², times its emissivity) above the air temperature the first run took
 * for them. 1 W/m² moves a surface by well under 0.1 K (its film and conduction take ~15–25 W/m²K).
 */
export const LW_COUPLING_MIN = 1;
/** The coupling excess is rounded to this (W/m²; under 0.02 K of surface temperature). */
export const LW_QUANTUM = 0.25;

export interface ComfortCells {
  points: Float32Array;
  normals: Float32Array;
  profile: Uint8Array;
  profiles: GroundProfile[];
  /** 1 for a cell of a single free-standing sheet: persons see it from both sides (MrtField.twoSided). */
  twoSided?: Uint8Array;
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
  /**
   * The model's glass, left out of the pool's occluder (prepare with blocker false): opaque to
   * longwave and seen by persons, sun and sky through it at τ_sol (glass.ts).
   */
  glass?: GlassSet | null;
  maxAbs?: number;
  /** One longwave coupling pass of the surfaces (review S3; default true). */
  coupling?: boolean;
  signal?: AbortSignal;
  onProgress?: (stage: "ground" | "building" | "coupling" | "mrt", fraction: number) => void;
}

export interface ComfortRunResult {
  /** Ground cell of each person (the ground cells that see sky). */
  personCell: Uint32Array;
  /** Person-major, 24 hours each: T_mrt and UTCI °C. */
  tmrt: Float32Array;
  utci: Float32Array;
  /**
   * Per person-hour: 0 valid; 1 calm (10 m wind under 0.5 m/s, evaluated at 0.5, the fit's lowest:
   * shown, and counted in the panel); 2 outside the polynomial's range otherwise (no value shown);
   * 3 air above 50 °C (UTCI_HOT_AIR): evaluated at the 50 °C limit, a value the real one exceeds.
   */
  invalid: Uint8Array;
  /** Open sky share of the upper hemisphere per person. */
  skyView: Float32Array;
  ground: GroundRunResult;
  building: GroundRunResult | null;
  open: { surface: Float32Array; tmrt: Float32Array; utci: Float32Array; invalid: Uint8Array; pet?: Float32Array };
  /** PET °C per person-hour (NaN: no steady state or missing weather); filled by the panel after the run (comfortpet.ts). */
  pet?: Float32Array;
  /** The day's hour-mean air temperature °C, 10 m wind m/s and relative humidity % (NaN: missing in the file). */
  air: Float32Array;
  wind: Float32Array;
  rh: Float32Array;
  /** Hours with no wind or humidity in the climate file (their UTCI is not shown). */
  missingHours: number;
  /** Share of the persons' rays that hit a surface without a cell (taken at air temperature). */
  unmatchedShare: number;
  /** Surface cells run again in the longwave coupling pass (ground, building), and the largest change of a surface-hour K. */
  coupled: { ground: number; building: number; maxChange: number };
}

const H = 24;

/** `invalid` code of a person-hour whose air is above the UTCI polynomial's 50 °C limit (see utciOf). */
export const UTCI_HOT_AIR = 3;

/**
 * UTCI of person-hours from T_mrt; one 7-term polynomial per hour (utciHourPoly). The limits on
 * air, wind, humidity and vapour pressure are checked once per hour, only T_mrt − T_a per person
 * (~20 ms for 100k persons x 24 hours). Hours with missing wind or humidity (NaN) are all invalid.
 *
 * An hour whose air is above the polynomial's 50 °C limit (Baghdad reaches 50.9 °C hour means) is
 * not dropped: it is evaluated at 50 °C air with the hour's own vapour pressure, wind and each
 * person's own T_mrt, and marked UTCI_HOT_AIR. Over the whole valid range of the other inputs
 * the polynomial gives at least 40.6 °C at 50 °C air (about 45 °C for T_mrt ≥ T_a − 10 K), so such an
 * hour is always very strong heat stress or worse, and the hotter real air only adds to it.
 */
export function utciOf(tmrt: Float32Array, persons: number, air: ArrayLike<number>, wind: ArrayLike<number>, rh: ArrayLike<number>): { utci: Float32Array; invalid: Uint8Array } {
  const utci = new Float32Array(persons * H), invalid = new Uint8Array(persons * H);
  const poly = new Float64Array(7);
  const { dMin, dMax, vaMin, taMax } = UTCI_LIMITS;
  for (let h = 0; h < H; h++) {
    let ta = air[h], r = rh[h];
    const va = wind[h];
    const hot = ta > taMax && Number.isFinite(r);
    if (hot) {
      // Same water vapour pressure, at the 50 °C limit.
      r = (100 * utciVapourPressureKPa(ta, r)) / utciVapourPressureKPa(taMax, 100);
      ta = taMax;
    }
    // T_mrt = T_a passes the D test, so this checks the hour's own inputs.
    const hourBad = !Number.isFinite(va) || !Number.isFinite(r) || utciLimitFailed(ta, ta, Math.max(vaMin, va), r) !== null;
    if (hourBad) {
      for (let p = 0; p < persons; p++) { utci[p * H + h] = NaN; invalid[p * H + h] = 2; }
      continue;
    }
    const ok = hot ? UTCI_HOT_AIR : va < vaMin ? 1 : 0;
    utciHourPoly(ta, va, r, poly);
    for (let p = 0; p < persons; p++) {
      const q = p * H + h, d = tmrt[q] - ta;
      utci[q] = utciFromPoly(poly, d);
      invalid[q] = d >= dMin && d <= dMax ? ok : 2;
    }
  }
  return { utci, invalid };
}

/**
 * Hour means (hh:00 to hh+1:00) of a file series whose values are at the end of each hour, like the
 * air temperature the surfaces and T_mrt use. One missing end: the other; both: NaN.
 */
export function hourMeans(v: ArrayLike<number>, doy: number): Float32Array {
  return Float32Array.from({ length: H }, (_, h) => {
    const i = doy * 24 + h;
    const a = v[(i + 8759) % 8760], b = v[i];
    const fa = Number.isFinite(a), fb = Number.isFinite(b);
    return fa && fb ? (a + b) / 2 : fb ? b : fa ? a : NaN;
  });
}

export async function runComfort(a: ComfortRunInput): Promise<ComfortRunResult> {
  const coupling = a.coupling !== false;
  const common = {
    pool: a.pool, weather: a.weather, north: a.north, month: a.month, day: a.day, terrain: a.terrain,
    trees: a.trees, leafOff: a.leafOff, maxAbs: a.maxAbs, groundZ: a.groundZ, signal: a.signal, glass: a.glass,
  };
  const ground = await runGroundTemperature({
    ...common, cells: { points: a.ground.points, normals: a.ground.normals, profile: a.ground.profile }, profiles: a.ground.profiles,
    spinupDays: a.spinupDays, openProfile: a.openProfile, keepVisibility: coupling,
    onProgress: (_s, f) => a.onProgress?.("ground", f),
  });
  const building = a.building && a.building.profile.length
    ? await runGroundTemperature({
      ...common, cells: { points: a.building.points, normals: a.building.normals, profile: a.building.profile }, profiles: a.building.profiles,
      spinupDays: BUILDING_SPINUP_DAYS, keepVisibility: coupling, onProgress: (_s, f) => a.onProgress?.("building", f),
    })
    : null;
  // The field: the ground cells that see sky (indoor slabs left out: a ray hitting a wall's foot
  // must not take one) and every building cell, with its day of surface temperatures and irradiance.
  const ng = a.ground.profile.length, nb = building ? a.building!.profile.length : 0;
  const kept: number[] = [];
  for (let c = 0; c < ng; c++) if (ground.skyView[c] >= MIN_SKY) kept.push(c);
  const nk = kept.length, nf = nk + nb;
  const field: MrtField = {
    points: new Float32Array(3 * nf), normals: new Float32Array(3 * nf), temp: new Float32Array(nf * H), irr: new Float32Array(nf * H),
    albedo: new Float32Array(nf), emissivity: new Float32Array(nf), skyLw: new Float32Array(nf), size: a.cellSize,
    ...(a.building?.twoSided ? { twoSided: new Uint8Array(nf) } : {}),
  };
  const put = (src: ComfortCells, run: GroundRunResult, from: number, to: number) => {
    const p = src.profiles[src.profile[from]];
    for (let k = 0; k < 3; k++) { field.points[3 * to + k] = src.points[3 * from + k]; field.normals[3 * to + k] = src.normals[3 * from + k]; }
    field.temp.set(run.surface.subarray(from * H, from * H + H), to * H);
    field.irr.set(run.irradiance.subarray(from * H, from * H + H), to * H);
    // Glass sends back only its outside reflectance; the share it transmits goes into the room.
    field.albedo[to] = p.solRefl ?? 1 - p.solAbs;
    field.emissivity[to] = p.emissivity;
    // The surface model's sky share for longwave: sky view times β = √((1 + cos tilt)/2).
    field.skyLw![to] = Math.min(1, Math.max(0, run.skyView[from])) * Math.sqrt(Math.max(0, (1 + src.normals[3 * from + 2]) / 2));
    if (field.twoSided && src.twoSided) field.twoSided[to] = src.twoSided[from];
  };
  kept.forEach((c, i) => put(a.ground, ground, c, i));
  for (let c = 0; c < nb; c++) put(a.building!, building!, c, nk + c);
  const op = a.ground.profiles[a.openProfile];
  const open = { temp: ground.open!.surface, irr: ground.open!.irradiance, albedo: op.solRefl ?? 1 - op.solAbs, emissivity: op.emissivity };
  const w = a.weather;
  const view = { pool: a.pool, field, open, weather: w, north: a.north, month: a.month, day: a.day, groundZ: a.groundZ, trees: a.trees, leafOff: a.leafOff, glass: a.glass, signal: a.signal };
  const coupled = { ground: 0, building: 0, maxChange: 0 };
  if (coupling && nf) {
    // Longwave coupling, one pass (review S3). The first run took everything a surface sees that is
    // not sky at air temperature; now each field cell traces its hemisphere against the field of the
    // first run (the person's 290 directions) and the cells that get more than LW_COUPLING_MIN from
    // what they see run again with that excess, same visibility, same spin-up. Not iterated: the
    // second run's temperatures are not sent back to the first's neighbours.
    // Level cells that see the whole sky see no surface: not traced (most of an open site).
    const traced: number[] = [];
    for (let i = 0; i < nf; i++) {
      const sv = i < nk ? ground.skyView[kept[i]] : building!.skyView[i - nk];
      if (!(field.normals[3 * i + 2] > 0.9999 && sv > 0.9999)) traced.push(i);
    }
    const tp = new Float32Array(3 * traced.length), tn = new Float32Array(3 * traced.length);
    traced.forEach((i, j) => { tp.set(field.points.subarray(3 * i, 3 * i + 3), 3 * j); tn.set(field.normals.subarray(3 * i, 3 * i + 3), 3 * j); });
    const lw = await runSurfaceLw({ ...view, cells: { points: tp, normals: tn }, offset: ground.rayOffset, onProgress: (f) => a.onProgress?.("coupling", 0.5 * f) });
    // Field rows to run again and their row in lw: max over the day of ε·|excess| above LW_COUPLING_MIN.
    const gRows: number[] = [], bRows: number[] = [], gAt: number[] = [], bAt: number[] = [];
    traced.forEach((i, j) => {
      let m = 0;
      for (let h = 0; h < H; h++) m = Math.max(m, Math.abs(lw[j * H + h]));
      if (m * field.emissivity[i] <= LW_COUPLING_MIN) return;
      if (i < nk) { gRows.push(i); gAt.push(j); } else { bRows.push(i); bAt.push(j); }
    });
    const again = async (src: ComfortCells, run: GroundRunResult, fieldRows: number[], lwAt: number[], cellOf: (i: number) => number, spinupDays: number, f0: number) => {
      if (!fieldRows.length) return;
      const cells = fieldRows.map(cellOf), m = cells.length;
      const points = new Float32Array(3 * m), normals = new Float32Array(3 * m), profile = new Uint8Array(m), lwExtra = new Float32Array(m * H);
      cells.forEach((c, i) => {
        points.set(src.points.subarray(3 * c, 3 * c + 3), 3 * i); normals.set(src.normals.subarray(3 * c, 3 * c + 3), 3 * i);
        profile[i] = src.profile[c];
        // To LW_QUANTUM: cells that see alike share one 1-D run (groundcells.ts memo).
        for (let h = 0; h < H; h++) lwExtra[i * H + h] = Math.round(lw[lwAt[i] * H + h] / LW_QUANTUM) * LW_QUANTUM;
      });
      const r = await runGroundTemperature({
        ...common, cells: { points, normals, profile }, profiles: src.profiles, spinupDays, lwExtra,
        visibility: visibilityRows(run.visibility!, cells), onProgress: (_s, f) => a.onProgress?.("coupling", f0 + 0.25 * f),
      });
      cells.forEach((c, i) => {
        const to = fieldRows[i];
        for (let h = 0; h < H; h++) coupled.maxChange = Math.max(coupled.maxChange, Math.abs(r.surface[i * H + h] - run.surface[c * H + h]));
        run.surface.set(r.surface.subarray(i * H, i * H + H), c * H);
        field.temp.set(r.surface.subarray(i * H, i * H + H), to * H);
      });
    };
    coupled.ground = gRows.length; coupled.building = bRows.length;
    await again(a.ground, ground, gRows, gAt, (i) => kept[i], a.spinupDays, 0.5);
    if (building) await again(a.building!, building, bRows, bAt, (i) => i - nk, BUILDING_SPINUP_DAYS, 0.75);
  }
  // The bits were for the coupling run only.
  delete ground.visibility;
  if (building) delete building.visibility;
  // Persons over the ground cells that see sky.
  const cells = kept;
  const personCell = Uint32Array.from(cells);
  const persons = new Float32Array(3 * cells.length);
  cells.forEach((c, i) => {
    persons[3 * i] = a.ground.points[3 * c]; persons[3 * i + 1] = a.ground.points[3 * c + 1]; persons[3 * i + 2] = a.ground.points[3 * c + 2] + PERSON_HEIGHT;
  });
  const mrt = await runMeanRadiant({ ...view, persons, onProgress: (f) => a.onProgress?.("mrt", f) });
  const doy = dayOfYear({ month: a.month, day: a.day });
  // Wind and humidity as hour means, like the air (the vapour pressure then belongs to the same hour).
  const air = mrt.air, wind = hourMeans(w.windSpeed, doy).map((v) => Math.max(0, v)), rh = hourMeans(w.rh, doy);
  let missingHours = 0;
  for (let h = 0; h < H; h++) if (!Number.isFinite(wind[h]) || !Number.isFinite(rh[h])) missingHours++;
  const { utci, invalid } = utciOf(mrt.tmrt, cells.length, air, wind, rh);
  // The open reference: a person over flat open ground, nothing in view but sky and ground.
  const ref = openReference(open, w, a);
  const o = utciOf(ref, 1, air, wind, rh);
  return {
    personCell, tmrt: mrt.tmrt, utci, invalid, skyView: mrt.skyView, ground, building,
    open: { surface: open.temp, tmrt: ref, utci: o.utci, invalid: o.invalid }, air, wind, rh, missingHours, unmatchedShare: mrt.unmatchedShare, coupled,
  };
}

/** T_mrt over open flat ground (one person, no model): 290 directions, on this thread (well under a millisecond). */
function openReference(open: MrtSetup["open"], w: GroundRunWeather, a: ComfortRunInput): Float32Array {
  const field: MrtField = { points: new Float32Array(0), normals: new Float32Array(0), temp: new Float32Array(0), irr: new Float32Array(0), albedo: new Float32Array(0), emissivity: new Float32Array(0), size: 1 };
  const s = mrtSetupFor({ field, open, weather: w, north: a.north, month: a.month, day: a.day, groundZ: a.groundZ });
  return mrtCells(s, mrtTables(s), { points: Float32Array.of(0, 0, a.groundZ + PERSON_HEIGHT) }, makeClosestHit(emptyOccluder()), null).tmrt;
}
