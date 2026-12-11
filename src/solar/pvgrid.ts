/**
 * Hourly PV (and solar-collector) yield on analysis cells, with shading.
 *
 * WHAT IS EXACT AND WHAT IS NOT
 * - Direct sun: one ray per cell and daylight hour towards the true sun
 *   position (NOAA), so shadow edges are as sharp as the grid, and the beam's
 *   incidence angle on the module is the real one (unlike the cumulative-sky
 *   radiation map, which moves the sun into patch centres).
 * - Diffuse sky: the hourly Perez all-weather sky on 145 or 577 patches
 *   (sky.ts, gendaymtx-compatible), one ray per cell and patch; each visible
 *   patch counts with its own incidence angle (cosine and reflection loss).
 * - Ground: uniform ground radiance (albedo x (DHI + DNI sin h) / pi, the
 *   closure global horizontal irradiance of the hour) over the visible ground
 *   patches. Flush cells see the ground patches the rays reach.
 * - Racks (rack cells, tilted panels on a flat roof): the roof is the
 *   reflecting surface. Every lower-hemisphere patch in front of the panel
 *   counts, with the roof albedo; the 2-D row geometry of the rack field
 *   (rows of ground coverage ratio GCR, as in PVWatts / pvlib shading) removes
 *   the beam the row in front shades (fraction fs per hour) and the sky
 *   patches below the row masking angle (see rackShadedFraction, rackMaskAngle).
 * - Per cell and hour: effective and global plane-of-array irradiance, cell
 *   temperature, DC power (pvmodel.ts). No approximation in time: the hourly
 *   model is evaluated hour by hour.
 *
 * Layout of the inputs: `PvHours` holds everything per hour (built once per
 * run, ~10 MB for a year at 577 patches); visibility bits come from the
 * analysis pool (radiation.ts computeVisibility) for the sky/ground patch
 * directions and for the hourly sun directions.
 */
import { radiationDirections } from "../analysis/radiation";
import { forEachSkyHour, type SkyDensity, type SkyPatches, type SkyWeather } from "../analysis/sky";
import { toModelAxes } from "./time";
import { traceTrees, type TreeIndex, type TreeRay } from "../urban/trees";
import { collectorHeat, iamPhysical, noctRisePerWm2, T_NOCT, WIND_TWO_STORY_M, type CollectorSpec } from "./pvmodel";

export interface PvHours {
  /** Number of daylight hours kept (DNI + DHI > 0). */
  count: number;
  hoy: Uint16Array;
  month: Uint8Array;
  dni: Float32Array;
  /** Uniform ground radiance per hour, W/m2/sr. */
  groundRadiance: Float32Array;
  /** Same with the roof albedo (what rack cells see below the panel). */
  roofRadiance: Float32Array;
  /** Diffuse sky per patch and hour, W/m2 on a surface facing the patch: patches x count (patch-major, so the kernel streams it). */
  diffuse: Float32Array;
  patches: number;
  tAir: Float32Array;
  /** Climate-file wind speed (10 m), m/s. */
  wind: Float32Array;
  /** Index of the hour's sun direction in `sunDirs`, -1 when the sun is below the horizon or DNI = 0. */
  sunIndex: Int32Array;
  /** Sun directions (model axes, unit, xyz) of the hours with sun, in hour order. */
  sunDirs: Float32Array;
  sunCount: number;
}

export interface PvWeather extends SkyWeather {
  dryBulb: ArrayLike<number>;
  windSpeed: ArrayLike<number>;
}

const MONTH_OF_DAY: Uint8Array = (() => {
  const md = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const out = new Uint8Array(365);
  let d = 0;
  md.forEach((n, m) => { for (let i = 0; i < n; i++) out[d++] = m; });
  return out;
})();

/** Hourly inputs of a year (or a period) for the kernel. NOAA sun at hh:30 local standard time. */
export function pvHours(weather: PvWeather, density: SkyDensity, northDeg: number, groundReflectance: number, roofReflectance = groundReflectance,
  period = { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 }): { hours: PvHours; patches: SkyPatches } {
  const rows: { hoy: number; dni: number; gr: number; diff: Float32Array; sun: [number, number, number] | null }[] = [];
  const patches = forEachSkyHour(weather, period, { density, sun: "noaa", groundReflectance: 1 }, (h) => {
    const sun = h.alt > 0 && h.dni > 0 ? (toModelAxes([h.sun[0], h.sun[1], h.sun[2]], northDeg) as [number, number, number]) : null;
    rows.push({ hoy: h.hoy, dni: h.dni, gr: h.groundRadiance, diff: Float32Array.from(h.diffuse), sun });
  });
  const n = rows.length, P = patches.count;
  const hours: PvHours = {
    count: n, hoy: new Uint16Array(n), month: new Uint8Array(n), dni: new Float32Array(n), groundRadiance: new Float32Array(n), roofRadiance: new Float32Array(n),
    diffuse: new Float32Array(n * P), patches: P, tAir: new Float32Array(n), wind: new Float32Array(n),
    sunIndex: new Int32Array(n), sunDirs: new Float32Array(3 * n), sunCount: 0,
  };
  let s = 0;
  rows.forEach((r, i) => {
    hours.hoy[i] = r.hoy;
    hours.month[i] = MONTH_OF_DAY[Math.floor(r.hoy / 24)];
    hours.dni[i] = r.dni;
    hours.groundRadiance[i] = r.gr * groundReflectance;
    hours.roofRadiance[i] = r.gr * roofReflectance;
    for (let p = 0; p < P; p++) hours.diffuse[p * n + i] = r.diff[p];
    const t = weather.dryBulb[r.hoy], w = weather.windSpeed[r.hoy];
    hours.tAir[i] = Number.isFinite(t) ? t : 20;
    hours.wind[i] = Number.isFinite(w) && w >= 0 ? w : 0;
    if (r.sun) {
      const l = Math.hypot(...r.sun) || 1;
      hours.sunDirs[3 * s] = r.sun[0] / l; hours.sunDirs[3 * s + 1] = r.sun[1] / l; hours.sunDirs[3 * s + 2] = r.sun[2] / l;
      hours.sunIndex[i] = s++;
    } else hours.sunIndex[i] = -1;
  });
  hours.sunCount = s;
  hours.sunDirs = hours.sunDirs.slice(0, 3 * s);
  return { hours, patches };
}

/** Patch directions (model axes) and solid angles for the kernel: sky patches then the mirrored ground patches. */
export interface PvDirs { count: number; vectors: Float32Array; skyCount: number; solidAngle: Float64Array }

export interface PvSystemSpec {
  /** "pv": photovoltaic; "thermal": solar collector (useful heat). */
  mode: "pv" | "thermal";
  efficiency: number;
  gamma: number;
  arIndex?: number;
  /** No cover (unglazed collector): no reflection loss. */
  noCover?: boolean;
  /** T_NOCT of flush (roof- or wall-mounted) cells, °C. */
  tNoct: number;
  /** T_NOCT of rack cells, °C (open rack; default 45). */
  tNoctRack?: number;
  /** Ground coverage ratio of the rack rows (rack cells only). */
  rackGcr?: number;
  /** Collector soiling: fraction of the cover's transmittance lost to dust (thermal mode; acts on the optical term). */
  soiling?: number;
  /** Collector (thermal mode). */
  collector?: CollectorSpec;
  /** Mean fluid temperature, °C (thermal mode). */
  tFluid?: number;
}

export interface PvCellsInput {
  /** Oriented unit normals of the cells (the face that carries panels), xyz. */
  normals: Float32Array;
  /** Cell height above the lowest point of the model, m (wind at the array). */
  heights: Float32Array;
  /** kWp (pv) or m2 aperture (thermal) per cell that counts in the system total; 0 = not in the system. */
  capacity: Float32Array;
  /** 1 for rack cells (tilted panels on a flat roof; needs spec.rackGcr). Default: none. */
  rack?: Uint8Array;
  /** Sky/ground visibility bits, wordsPerCell(dirs.count) words per cell, tested from the oriented face. */
  skyBits: Uint32Array;
  /** Sun visibility bits, wordsPerCell(hours.sunCount) words per cell. */
  sunBits: Uint32Array;
  /** Cells whose specific yield ends below this stay out of the system total (usable-area rule). Default 0. */
  minSpecific?: number;
  /** Cell centres (needed only with trees). */
  points?: Float32Array;
}

/** Trees for pvCells (urban/trees.ts): crowns filter the sky patches and the sun seen from the panel face. */
export interface PvTrees {
  index: TreeIndex;
  scratch: TreeRay;
  /** Leaf-off flag per month 0–11 (deciduous crowns leafless). */
  leafOff: Uint8Array;
  /** Ray offset of the visibility passes (m). */
  offset: number;
}

export interface PvCellsResult {
  /** pv: DC kWh per kWp per year before system losses; thermal: kWh per m2 aperture. */
  specific: Float32Array;
  /** Plane-of-array global irradiance, kWh/m2 per year (before reflection losses). */
  poa: Float32Array;
  /** Monthly specific yield, 12 per cell. */
  monthly: Float32Array;
  /** System total per hour (sum over usable cells of capacity x specific power): kW DC (pv) or kW heat (thermal). */
  systemHourly: Float64Array;
  /** 1 for cells counted in the system (capacity > 0 and specific >= minSpecific). */
  inSystem: Uint8Array;
}

/**
 * The kernel: per cell, per hour, irradiance -> temperature -> power.
 * Runs on a worker (pure; no geometry, only bits).
 */
/**
 * Diffuse plane-of-array series shared between cells with the same panel normal and the same
 * visible sky (e.g. the unshaded part of a roof): computed once, reused exactly. Kept by the
 * worker across the chunks of a run (a few hundred series, ~70 KB each for a year).
 */
export class DiffuseCache {
  private map = new Map<string, { g: Float64Array; e: Float64Array }>();
  constructor(readonly maxEntries = 256) {}
  get(k: string) {
    const v = this.map.get(k);
    if (v) { this.map.delete(k); this.map.set(k, v); }
    return v;
  }
  set(k: string, v: { g: Float64Array; e: Float64Array }) {
    if (this.map.size >= this.maxEntries) this.map.delete(this.map.keys().next().value as string);
    this.map.set(k, v);
  }
  get size() { return this.map.size; }
}

/** IAM by table: 4096 steps in cos(theta), linear between them (max error ~2e-6 over the useful range). */
function iamTable(arIndex: number | undefined, noCover = false): Float64Array {
  const N = 4096, t = new Float64Array(N + 2);
  for (let i = 0; i <= N; i++) t[i] = noCover ? (i > 0 ? 1 : 0) : iamPhysical(i / N, arIndex);
  t[N + 1] = t[N];
  return t;
}
function iamLookup(t: Float64Array, cs: number): number {
  const N = t.length - 2;
  const x = cs * N, i = Math.floor(x), f = x - i;
  return t[i] + (t[i + 1] - t[i]) * f;
}

/**
 * Fraction of a rack row's slope length shaded by the row in front, for a sun
 * at profile angle `thetaP` (angle of the sun's ray in the vertical plane
 * perpendicular to the rows, from the horizontal; the sun in front of the
 * rack) with row tilt `beta` and ground coverage ratio `gcr` (slope length
 * over row pitch): fs = 1 - sin(thetaP) / (gcr sin(thetaP + beta)), clamped
 * to 0..1. The standard 2-D row geometry (pvlib.shading.shaded_fraction1d;
 * Appelbaum and Bany 1979).
 */
export function rackShadedFraction(thetaP: number, beta: number, gcr: number): number {
  if (!(thetaP > 0)) return 1;
  const f = 1 - Math.sin(thetaP) / (gcr * Math.sin(thetaP + beta));
  return f < 0 ? 0 : f > 1 ? 1 : f;
}

/**
 * Masking angle of the next row seen from the lowest edge of a row, measured
 * in the profile plane from the horizontal: psi = atan(gcr sin(beta) / (1 - gcr cos(beta)))
 * (Passias and Kallback 1984; pvlib.shading.masking_angle_passias). Sky
 * below psi in front of the row is hidden by the row in front.
 */
export function rackMaskAngle(beta: number, gcr: number): number {
  return Math.atan2(gcr * Math.sin(beta), 1 - gcr * Math.cos(beta));
}

export function pvCells(input: PvCellsInput, hours: PvHours, dirs: PvDirs, spec: PvSystemSpec, cache = new DiffuseCache(), trees?: PvTrees): PvCellsResult {
  const cells = Math.floor(input.normals.length / 3);
  const P = dirs.skyCount;
  const Wsky = Math.ceil(dirs.count / 32), Wsun = Math.ceil(hours.sunCount / 32);
  const H = hours.count;
  const specific = new Float32Array(cells), poa = new Float32Array(cells), monthly = new Float32Array(12 * cells);
  const systemHourly = new Float64Array(H);
  const inSystem = new Uint8Array(cells);
  let accG: Float64Array, accE: Float64Array;
  const pow = new Float64Array(H);
  const iamT = iamTable(spec.arIndex, spec.noCover);
  const diff = hours.diffuse;
  const minSpecific = input.minSpecific ?? 0;
  // Temperature rise per W/m2 per hour for the two wind heights.
  // (two heights x flush / rack T_NOCT; rack cells are open-rack mounted.)
  const tRack = spec.tNoctRack ?? T_NOCT.openRack;
  const kLow = new Float64Array(H), kHigh = new Float64Array(H), kRackLow = new Float64Array(H), kRackHigh = new Float64Array(H);
  for (let h = 0; h < H; h++) {
    kLow[h] = noctRisePerWm2(spec.tNoct, spec.efficiency, 0.51 * hours.wind[h]);
    kHigh[h] = noctRisePerWm2(spec.tNoct, spec.efficiency, 0.61 * hours.wind[h]);
    kRackLow[h] = noctRisePerWm2(tRack, spec.efficiency, 0.51 * hours.wind[h]);
    kRackHigh[h] = noctRisePerWm2(tRack, spec.efficiency, 0.61 * hours.wind[h]);
  }
  const rackGcr = spec.rackGcr ?? 1;
  const fsCache = new Map<string, Float64Array>();
  const rowWCache = new Map<string, Float64Array>();
  const soiling = spec.soiling ?? 0;
  const visIdx = new Int32Array(P), visG = new Float64Array(P), visE = new Float64Array(P);
  // Tree transmittance of each visible patch, with leaves and leaf-off (1 without trees).
  const visOn = new Float64Array(P), visOff = new Float64Array(P);
  const withTrees = !!trees && trees.index.count > 0 && !!input.points;
  if (withTrees && input.points!.length !== input.normals.length) throw new Error("pvCells: points and normals differ in length");
  const leafOffH = new Uint8Array(H);
  if (withTrees) for (let h = 0; h < H; h++) leafOffH[h] = trees!.leafOff[hours.month[h]];
  const dv = dirs.vectors, sd = hours.sunDirs;
  const thermal = spec.mode === "thermal";
  const tFluid = spec.tFluid ?? 50;

  for (let c = 0; c < cells; c++) {
    const nx = input.normals[3 * c], ny = input.normals[3 * c + 1], nz = input.normals[3 * c + 2];
    // Rack cell: the row geometry in the plane perpendicular to the rows (the panel's horizontal facing direction).
    const isRack = input.rack?.[c] === 1;
    const hz = Math.hypot(nx, ny);
    const beta = Math.acos(Math.max(-1, Math.min(1, nz)));
    const ax = hz > 1e-9 ? nx / hz : 0, ay = hz > 1e-9 ? ny / hz : 0;
    const rowOn = isRack && hz > 1e-9 && rackGcr < 1;
    // Weight of each sky patch for the row in front: 1 - (shaded fraction of the row for that direction), the same
    // geometry as the beam. One table per panel direction.
    let rowW: Float64Array | null = null;
    if (rowOn) {
      const wk = `${nx},${ny},${nz}`;
      rowW = rowWCache.get(wk) ?? null;
      if (!rowW) {
        rowW = new Float64Array(P).fill(1);
        for (let j = 0; j < P; j++) {
          const va = dv[3 * j] * ax + dv[3 * j + 1] * ay;
          if (va > 0) rowW[j] = 1 - rackShadedFraction(Math.atan2(dv[3 * j + 2], va), beta, rackGcr);
        }
        rowWCache.set(wk, rowW);
      }
    }
    // Visible sky patches in front of the module, with cos and cos x IAM.
    let nv = 0, gG = 0, gE = 0, filtered = false;
    const ox = withTrees ? input.points![3 * c] + nx * trees!.offset : 0, oy = withTrees ? input.points![3 * c + 1] + ny * trees!.offset : 0, oz = withTrees ? input.points![3 * c + 2] + nz * trees!.offset : 0;
    const base = c * Wsky;
    for (let j = 0; j < dirs.count; j++) {
      const lower = j >= P;
      // Rack cells: the roof under the panel reflects, whatever the rays from the roof's underside found.
      if (!(isRack && lower) && !(input.skyBits[base + (j >>> 5)] & (1 << (j & 31)))) continue;
      const cs = nx * dv[3 * j] + ny * dv[3 * j + 1] + nz * dv[3 * j + 2];
      if (cs <= 0) continue;
      const ia = iamLookup(iamT, cs);
      if (!lower) {
        const w = rowW ? rowW[j] : 1; // part of the row that sees this patch past the row in front
        if (w <= 0) continue;
        visIdx[nv] = j; visG[nv] = cs * w; visE[nv] = cs * ia * w;
        visOn[nv] = 1; visOff[nv] = 1;
        if (withTrees) {
          traceTrees(trees!.index, trees!.scratch, ox, oy, oz, dv[3 * j], dv[3 * j + 1], dv[3 * j + 2]);
          visOn[nv] = trees!.scratch.on; visOff[nv] = trees!.scratch.off;
          if (visOn[nv] !== 1 || visOff[nv] !== 1) filtered = true;
        }
        nv++;
      }
      else { const om = dirs.solidAngle[j - P]; gG += cs * om; gE += cs * om * ia; }
    }
    const high = input.heights[c] > WIND_TWO_STORY_M;
    const k = isRack ? (high ? kRackHigh : kRackLow) : (high ? kHigh : kLow);
    // Hourly shaded fraction of the beam by the row in front (rack cells), one series per panel direction.
    let fsSeries: Float64Array | null = null;
    if (rowOn) {
      const fk = `${nx},${ny},${nz}`;
      fsSeries = fsCache.get(fk) ?? null;
      if (!fsSeries) {
        fsSeries = new Float64Array(H);
        for (let h = 0; h < H; h++) {
          const s = hours.sunIndex[h];
          if (s < 0) continue;
          const va = sd[3 * s] * ax + sd[3 * s + 1] * ay;
          fsSeries[h] = va > 0 ? rackShadedFraction(Math.atan2(sd[3 * s + 2], va), beta, rackGcr) : 0;
        }
        fsCache.set(fk, fsSeries);
      }
    }
    const cap = input.capacity[c];
    const sunBase = c * Wsun;
    // Diffuse sky + ground on the plane for every hour, streaming one patch row at a time.
    // Cells whose sky passes through crowns have their own series (not shared through the cache).
    const ck = filtered ? "" : `${isRack ? "R" : "F"}${nx},${ny},${nz}|${input.skyBits.subarray(base, base + Wsky).join(",")}`;
    const hit = filtered ? undefined : cache.get(ck);
    if (hit) { accG = hit.g; accE = hit.e; }
    else {
      accG = new Float64Array(H); accE = new Float64Array(H);
      const gr = isRack ? hours.roofRadiance : hours.groundRadiance;
      for (let h = 0; h < H; h++) { accG[h] = gG * gr[h]; accE[h] = gE * gr[h]; }
      for (let v = 0; v < nv; v++) {
        const row = visIdx[v] * H, wg = visG[v], we = visE[v];
        if (filtered && (visOn[v] !== 1 || visOff[v] !== 1)) {
          const fOn = visOn[v], fOff = visOff[v];
          for (let h = 0; h < H; h++) { const d = diff[row + h] * (leafOffH[h] ? fOff : fOn); accG[h] += wg * d; accE[h] += we * d; }
        } else for (let h = 0; h < H; h++) { const d = diff[row + h]; accG[h] += wg * d; accE[h] += we * d; }
      }
      if (!filtered) cache.set(ck, { g: accG, e: accE });
    }
    let eSum = 0, poaSum = 0;
    for (let h = 0; h < H; h++) {
      let gGl = accG[h], gEf = accE[h];
      const s = hours.sunIndex[h];
      if (s >= 0 && input.sunBits[sunBase + (s >>> 5)] & (1 << (s & 31))) {
        const cs = nx * sd[3 * s] + ny * sd[3 * s + 1] + nz * sd[3 * s + 2];
        if (cs > 0) {
          let f = 1;
          if (withTrees) {
            traceTrees(trees!.index, trees!.scratch, ox, oy, oz, sd[3 * s], sd[3 * s + 1], sd[3 * s + 2]);
            f = leafOffH[h] ? trees!.scratch.off : trees!.scratch.on;
          }
          const b = hours.dni[h] * cs * (fsSeries ? 1 - fsSeries[h] : 1) * f; gGl += b; gEf += b * iamLookup(iamT, cs);
        }
      }
      let p = 0; // kW per kWp (pv) or kW per m2 (thermal)
      if (gGl > 0) {
        if (thermal) p = collectorHeat(spec.collector!, gGl, gEf, hours.tAir[h], tFluid, soiling) / 1000;
        else {
          const tc = hours.tAir[h] + k[h] * gGl;
          p = (gEf / 1000) * (1 + spec.gamma * (tc - 25));
          if (p < 0) p = 0;
        }
        eSum += p;
        poaSum += gGl;
        monthly[12 * c + hours.month[h]] += p;
      }
      pow[h] = p;
    }
    if (cap > 0 && eSum >= minSpecific) {
      inSystem[c] = 1;
      for (let h = 0; h < H; h++) if (pow[h] !== 0) systemHourly[h] += cap * pow[h];
    }
    specific[c] = eSum;
    poa[c] = poaSum / 1000;
  }
  return { specific, poa, monthly, systemHourly, inSystem };
}

/** Kernel directions: the radiation tool's patch directions (same rays) plus the patch solid angles. */
export function pvDirs(patches: SkyPatches, northDeg: number): PvDirs {
  return { ...radiationDirections(patches, northDeg), solidAngle: Float64Array.from(patches.solidAngle) };
}

/**
 * Picks each cell's panel face: the face (normal or its opposite) that sees
 * more sky, weighted by cos x solid angle over its visible sky patches (from
 * two-sided visibility bits). Closed buildings imported with inward normals
 * then still get panels on the outside. Returns new oriented normals.
 */
export function orientToSky(normals: Float32Array, skyBits: Uint32Array, dirs: PvDirs): Float32Array {
  const cells = Math.floor(normals.length / 3);
  const W = Math.ceil(dirs.count / 32);
  const out = new Float32Array(normals.length);
  const v = dirs.vectors;
  for (let c = 0; c < cells; c++) {
    let nx = normals[3 * c], ny = normals[3 * c + 1], nz = normals[3 * c + 2];
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    let front = 0, back = 0;
    for (let j = 0; j < dirs.skyCount; j++) {
      if (!(skyBits[c * W + (j >>> 5)] & (1 << (j & 31)))) continue;
      const d = nx * v[3 * j] + ny * v[3 * j + 1] + nz * v[3 * j + 2];
      if (d > 0) front += d * dirs.solidAngle[j];
      else back -= d * dirs.solidAngle[j];
    }
    const s = back > front ? -1 : 1;
    out[3 * c] = s * nx; out[3 * c + 1] = s * ny; out[3 * c + 2] = s * nz;
  }
  return out;
}

/**
 * Yield of unshaded planes over a tilt x azimuth grid (tilt 0..90, azimuth
 * 0..360 clockwise from true north): the tilt-and-orientation chart and the
 * optimum. `north` must be the run's north angle (dirs are in model axes).
 */
export function pvSweep(hours: PvHours, dirs: PvDirs, spec: PvSystemSpec, north: number, tiltStep = 5, azStep = 10, windHeight = 0):
  { tilts: number[]; azimuths: number[]; specific: Float32Array; poa: Float32Array; best: { tilt: number; azimuth: number; specific: number; poa: number } } {
  const tilts: number[] = [], azimuths: number[] = [];
  for (let t = 0; t <= 90 + 1e-9; t += tiltStep) tilts.push(t);
  for (let a = 0; a < 360 - 1e-9; a += azStep) azimuths.push(a);
  const n = tilts.length * azimuths.length;
  const normals = new Float32Array(3 * n);
  const a0 = (north * Math.PI) / 180, ca = Math.cos(a0), sa = Math.sin(a0);
  let k = 0;
  for (const t of tilts) for (const a of azimuths) {
    const tr = (t * Math.PI) / 180, ar = (a * Math.PI) / 180;
    const x = Math.sin(tr) * Math.sin(ar), y = Math.sin(tr) * Math.cos(ar), z = Math.cos(tr);
    normals[3 * k] = x * ca - y * sa; normals[3 * k + 1] = x * sa + y * ca; normals[3 * k + 2] = z;
    k++;
  }
  const Wsky = Math.ceil(dirs.count / 32), Wsun = Math.ceil(hours.sunCount / 32);
  const r = pvCells({
    normals, heights: new Float32Array(n).fill(windHeight), capacity: new Float32Array(n),
    skyBits: new Uint32Array(n * Wsky).fill(0xffffffff), sunBits: new Uint32Array(n * Wsun).fill(0xffffffff),
  }, hours, dirs, spec);
  let bi = 0;
  for (let i = 1; i < n; i++) if (r.specific[i] > r.specific[bi]) bi = i;
  return {
    tilts, azimuths, specific: r.specific, poa: r.poa,
    best: { tilt: tilts[Math.floor(bi / azimuths.length)], azimuth: azimuths[bi % azimuths.length], specific: r.specific[bi], poa: r.poa[bi] },
  };
}
