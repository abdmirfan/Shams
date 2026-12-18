/**
 * Sky Dome, Radiation Dome and Radiation Rose: the three ways Ladybug shows
 * where solar energy comes from around a point (LB Sky Dome, LB Radiation
 * Dome, LB Radiation Rose). Our own code, written from the published method
 * (Ladybug's documentation describes what each component shows); Ladybug was
 * run only as a black box to make the reference numbers in
 * test/fixtures/ladybug-domes (see test/domes.test.ts).
 *
 * All three start from the cumulative sky of a period (sky.ts): for every
 * sky patch i, the direct energy S_i and diffuse energy D_i (kWh/m2) that
 * patch delivers to a surface facing it, plus the ground below the horizon.
 *
 * SKY DOME. The patch values themselves, drawn on a hemisphere: S_i + D_i
 * (or one of them). As an average irradiance (W/m2) they are divided by
 * every hour of the period, night hours included (N_h = sky.hours), which is
 * what Ladybug's irradiance values imply (a year: 8760 h).
 *
 * RADIATION DOME. For each direction n on a hemisphere (default 72 azimuths
 * x 18 altitudes, 0 to 85 deg in 5 deg steps, plus the zenith = 1297
 * directions, azimuth 0 = north, clockwise), the energy on a small plane
 * whose normal is n:
 *     R(n) = sum_i V_i max(0, n . d_i) (S_i + D_i) + ground(n)
 * d_i = unit vector to patch i's centre, V_i = 1 when the patch is visible
 * from the point (0 when blocked: Ladybug's rule, a blocked patch gives
 * nothing), or a fraction. The direction with the largest R is the best
 * orientation of a small panel at that point.
 *
 * RADIATION ROSE. The same plane sum for N directions around the horizon
 * (default 36, every 10 deg from north, clockwise), with the normal tilted
 * up by a tilt angle (0 = vertical walls, 90 = a flat roof).
 *
 * GROUND. Two models:
 * - "isotropic" (default, the same as Noor's Radiation panel and
 *   gendaymtx): the ground is a uniform radiance L_g = rho x GHI / pi
 *   (sky.groundRadiance), seen through the sky patches mirrored below the
 *   horizon: ground(n) = sum_i W_i max(0, n . d_i') L_g omega_i, d_i' =
 *   (x, y, -z). A vertical wall gets ~ rho GHI / 2. Reflected light is
 *   counted as diffuse (as in Radiation).
 * - "ladybug": what Ladybug 0.2.11's numbers imply (worked out by comparing
 *   its outputs, not from its code): the same mirrored patches, but each
 *   ground patch carries rho x (sum of all sky patch values) x omega_i /
 *   (2 pi), split into a direct part (from the S_i) and a diffuse part (from
 *   the D_i). On an open plane this is rho x (sum S_i + sum D_i) / 2 x
 *   (1 - n_z) / 2, i.e. the ground reflects half the plain sum of the patch
 *   values instead of the horizontal irradiance. For the Baghdad year the
 *   reflected direct part is 16 % lower and the diffuse part 15 % higher
 *   than rho x the horizontal values; a vertical wall's total is 1 to 4 %
 *   lower than with the isotropic ground. Offered for comparisons with
 *   Ladybug.
 *
 * Patch directions are the patch centres of sky.ts (Radiance's). Ladybug
 * aims at the centroids of its flat dome faces, up to ~1.8 deg lower; that
 * alone moves near-horizontal directions by up to ~1.2 % (see the tests).
 *
 * Everything here is pure (no DOM, no three.js) and runs in a worker or a test.
 */
import type { SkyMatrix } from "./sky";

export type DomePart = "total" | "direct" | "diffuse";
export type DomeUnit = "kwh" | "w";
export type GroundModel = "isotropic" | "ladybug";

export interface DomeValues {
  total: Float64Array;
  direct: Float64Array;
  diffuse: Float64Array;
}

/** kWh/m2 -> average W/m2 over every hour of the period (night included), or 1. */
export function unitScale(sky: Pick<SkyMatrix, "hours">, unit: DomeUnit): number {
  return unit === "w" ? 1000 / Math.max(1, sky.hours) : 1;
}

/** Sky dome: the patch values (kWh/m2 on a surface facing each patch, or average W/m2). */
export function skyDomeValues(sky: SkyMatrix, unit: DomeUnit = "kwh"): DomeValues {
  const n = sky.patches.count;
  const k = unitScale(sky, unit);
  const total = new Float64Array(n), direct = new Float64Array(n), diffuse = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    direct[i] = sky.direct[i] * k;
    diffuse[i] = sky.diffuse[i] * k;
    total[i] = direct[i] + diffuse[i];
  }
  return { total, direct, diffuse };
}

/** Unit vector (x east, y north, z up) from altitude and azimuth (radians, azimuth clockwise from north). */
export function dirVector(alt: number, az: number): [number, number, number] {
  const c = Math.cos(alt);
  return [c * Math.sin(az), c * Math.cos(az), Math.sin(alt)];
}

export interface DomeGrid {
  azimuthCount: number;
  altitudeCount: number;
  /** Unit vectors, xyz interleaved: row by row from the horizon up (each row from north, clockwise), the zenith last. */
  vectors: Float64Array;
  count: number;
}

/**
 * Directions of a radiation dome: altitudeCount rows at 0, 90/altitudeCount, ... deg, each with
 * azimuthCount directions from north clockwise, then the zenith (Ladybug's order and default 72 x 18).
 */
export function domeDirections(azimuthCount = 72, altitudeCount = 18): DomeGrid {
  const na = Math.max(3, Math.round(azimuthCount)), nl = Math.max(1, Math.round(altitudeCount));
  const count = na * nl + 1;
  const v = new Float64Array(3 * count);
  let p = 0;
  for (let r = 0; r < nl; r++) {
    const alt = ((r * 90) / nl) * (Math.PI / 180);
    for (let j = 0; j < na; j++, p++) {
      const d = dirVector(alt, (2 * Math.PI * j) / na);
      v[3 * p] = d[0]; v[3 * p + 1] = d[1]; v[3 * p + 2] = d[2];
    }
  }
  v[3 * p + 2] = 1;
  return { azimuthCount: na, altitudeCount: nl, vectors: v, count };
}

/** Directions of a radiation rose: count azimuths from north clockwise, normals tilted up by tiltDeg (0 = vertical surfaces). */
export function roseDirections(count = 36, tiltDeg = 0): Float64Array {
  const n = Math.max(3, Math.round(count));
  const alt = (Math.min(90, Math.max(0, tiltDeg)) * Math.PI) / 180;
  const v = new Float64Array(3 * n);
  for (let j = 0; j < n; j++) {
    const d = dirVector(alt, (2 * Math.PI * j) / n);
    v[3 * j] = d[0]; v[3 * j + 1] = d[1]; v[3 * j + 2] = d[2];
  }
  return v;
}

/** Visibility of each sky patch and each mirrored ground patch from the point (1 = open, 0 = blocked, or a fraction). */
export interface DomeVisibility {
  sky: ArrayLike<number>;
  ground: ArrayLike<number>;
}

export interface PlaneOptions {
  ground?: GroundModel;
  unit?: DomeUnit;
  visibility?: DomeVisibility | null;
}

export interface PlaneResult extends DomeValues {
  /** Index of the direction with the largest total (first one on ties). */
  maxIndex: number;
}

/**
 * Energy on planes facing each direction (xyz interleaved, unit vectors, true-north axes):
 * the radiation dome and rose. See the header for the sums and the two ground models.
 */
export function planeValues(sky: SkyMatrix, dirs: ArrayLike<number>, options: PlaneOptions = {}): PlaneResult {
  const { vectors: pv, solidAngle: om, count: n } = sky.patches;
  const model = options.ground ?? "isotropic";
  const vis = options.visibility ?? null;
  const k = unitScale(sky, options.unit ?? "kwh");
  const rho = sky.groundReflectance;
  // Per ground patch: the direct and diffuse energy it gives a surface facing it.
  const gDir = new Float64Array(n), gDif = new Float64Array(n);
  if (model === "ladybug") {
    let sumS = 0, sumD = 0;
    for (let i = 0; i < n; i++) { sumS += sky.direct[i]; sumD += sky.diffuse[i]; }
    for (let i = 0; i < n; i++) {
      gDir[i] = (rho * sumS * om[i]) / (2 * Math.PI);
      gDif[i] = (rho * sumD * om[i]) / (2 * Math.PI);
    }
  } else {
    for (let i = 0; i < n; i++) gDif[i] = sky.groundRadiance * om[i];
  }
  const m = Math.floor(dirs.length / 3);
  const total = new Float64Array(m), direct = new Float64Array(m), diffuse = new Float64Array(m);
  let maxIndex = 0;
  for (let d = 0; d < m; d++) {
    const nx = dirs[3 * d], ny = dirs[3 * d + 1], nz = dirs[3 * d + 2];
    let s = 0, f = 0;
    for (let i = 0; i < n; i++) {
      const x = pv[3 * i], y = pv[3 * i + 1], z = pv[3 * i + 2];
      const c = x * nx + y * ny + z * nz;
      if (c > 0) {
        const w = vis ? vis.sky[i] : 1;
        if (w > 0) { s += w * c * sky.direct[i]; f += w * c * sky.diffuse[i]; }
      }
      const cg = x * nx + y * ny - z * nz;
      if (cg > 0) {
        const w = vis ? vis.ground[i] : 1;
        if (w > 0) { s += w * cg * gDir[i]; f += w * cg * gDif[i]; }
      }
    }
    direct[d] = s * k;
    diffuse[d] = f * k;
    total[d] = (s + f) * k;
    if (total[d] > total[maxIndex]) maxIndex = d;
  }
  return { total, direct, diffuse, maxIndex };
}

/** Altitude and azimuth (degrees; azimuth clockwise from north, 0-360) of a unit vector. */
export function vectorAngles(x: number, y: number, z: number): { altitude: number; azimuth: number } {
  const altitude = (Math.asin(Math.max(-1, Math.min(1, z))) * 180) / Math.PI;
  let azimuth = Math.hypot(x, y) < 1e-9 ? 0 : (Math.atan2(x, y) * 180) / Math.PI;
  if (azimuth < 0) azimuth += 360;
  return { altitude, azimuth: Math.abs(azimuth - 360) < 1e-9 ? 0 : azimuth };
}

/**
 * Visibility of the sky and ground patches from radiation visibility bits (radiation.ts: bit j set = direction j
 * open, the sky patches first, then the same patches mirrored below the horizon).
 */
export function visibilityFromBits(bits: ArrayLike<number>, patchCount: number): DomeVisibility {
  const sky = new Float64Array(patchCount), ground = new Float64Array(patchCount);
  const bit = (j: number) => ((bits[j >>> 5] >>> (j & 31)) & 1);
  for (let i = 0; i < patchCount; i++) {
    sky[i] = bit(i);
    ground[i] = bit(patchCount + i);
  }
  return { sky, ground };
}
