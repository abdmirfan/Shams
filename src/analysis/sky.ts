/**
 * Cumulative sky matrix for radiation studies: how much solar energy reaches
 * a surface from each patch of the sky over a period.
 *
 * This is the sky Ladybug's "LB Cumulative Sky Matrix" gets from Radiance's
 * gendaymtx, written here as our own TypeScript from the published model so
 * it runs everywhere (desktop, browser preview, tests) in a fraction of a
 * second. It is checked against gendaymtx itself (test/sky.test.ts, fixture
 * from Radiance 6.1a): every patch total of the Baghdad year agrees within
 * about 1 %, the sums within 0.2 %.
 *
 * THE SKY DOME. The sky is cut into patches (Tregenza 1987): 7 rows of 12
 * degrees (30, 30, 24, 24, 18, 12, 6 patches) and a zenith cap, 145 in all.
 * The "high density" sky (Reinhart; Bourgeois, Reinhart and Ward 2008) splits
 * every row in two and every patch in two along the row: 577 patches. The
 * rows are laid out as in Radiance (row height 90 / (7 m + 0.5) degrees, so
 * the zenith cap is half a row high), patch 0 of each row due north, then
 * clockwise (east). The ground below the horizon is one uniform patch.
 *
 * EACH HOUR (records of the climate file, hh:00 to hh+1:00, sun at hh:30
 * local standard time, as Ladybug and gendaymtx do):
 * 1. Diffuse sky: the Perez all-weather sky luminance model (Perez, Seals and
 *    Michalsky 1993). Sky clearness epsilon and brightness delta come from
 *    diffuse horizontal (DHI) and direct normal (DNI) irradiance, sun zenith
 *    and relative air mass (Kasten 1966) with the Earth-orbit eccentricity
 *    (Perez, Ineichen, Seals, Michalsky and Stewart 1990). Epsilon picks one
 *    of 8 coefficient sets; the five coefficients a..e shape the relative
 *    radiance of each patch from its zenith angle and its angle to the sun.
 *    The relative radiances are then scaled so that a horizontal surface
 *    sees exactly the file's DHI (summed over the patch centres). Same
 *    limits as gendaymtx: epsilon 1..11.9, delta 0.01..0.6 (at least 0.2 for
 *    epsilon 1.065..2.8), sun zenith 3..90 degrees for the shape.
 * 2. Direct sun: the sun's DNI is shared among the 4 patches whose centres
 *    are nearest the sun, weighted by 1 / (1.002 - cos(angle to the sun))
 *    (the gendaymtx rule; Ladybug's sky matrix uses it, so we do too). This
 *    keeps the energy exact but moves the sun to patch centres, which blurs
 *    shadow edges: the known limit of the method (see methods page).
 * 3. Ground: uniform radiance rho * (DHI + DNI sin(altitude)) / pi, i.e. the
 *    global horizontal irradiance reflected by a ground of reflectance rho
 *    (default 0.2), like gendaymtx's ground patch.
 *
 * UNITS. A patch value is the energy that patch delivers to a surface facing
 * it, kWh/m2 over the period (radiance x solid angle x hours / 1000). A
 * surface gets the sum over visible patches of value x cos(angle between its
 * normal and the patch). Direct and diffuse are kept apart, like Ladybug.
 *
 * Differences from gendaymtx (measured, see tests): none in the sun position
 * by default (gendaymtx's short formula; options.sun = "noaa" uses Noor's
 * NOAA sun instead, up to ~1.1 degrees apart); gendaymtx's RGB sky tint
 * (whose brightness is 0.99975) is left out.
 */
import { sunPosition } from "../solar/noaa";
import { REF_YEAR } from "../solar/time";
import { periodDays } from "./sunvectors";

export type SkyDensity = 1 | 2;

export interface SkyPatches {
  /** 1 = Tregenza (145), 2 = Reinhart (577). */
  density: SkyDensity;
  /** Number of sky patches (zenith included, ground not). */
  count: number;
  /** Patch centre altitude (radians). */
  altitude: Float64Array;
  /** Patch centre azimuth (radians from north, clockwise / towards east). */
  azimuth: Float64Array;
  /** Solid angle (sr); they add up to 2 pi. */
  solidAngle: Float64Array;
  /** Unit vectors to the patch centres, x east, y north, z up, interleaved. */
  vectors: Float64Array;
  /** Rows from the horizon up: altitude band (radians) and first patch index; the last row is the zenith cap. */
  rows: { low: number; high: number; first: number; count: number }[];
}

const TREGENZA_ROWS = [30, 30, 24, 24, 18, 12, 6];
const patchCache = new Map<SkyDensity, SkyPatches>();

/** The sky patches of a density (cached; do not modify the arrays). */
export function skyPatches(density: SkyDensity = 1): SkyPatches {
  const hit = patchCache.get(density);
  if (hit) return hit;
  const m = density;
  const nRows = 7 * m;
  const rowH = Math.PI / 2 / (nRows + 0.5);
  let count = 1;
  for (const n of TREGENZA_ROWS) count += n * m * m;
  const altitude = new Float64Array(count), azimuth = new Float64Array(count), solidAngle = new Float64Array(count), vectors = new Float64Array(3 * count);
  const rows: SkyPatches["rows"] = [];
  let p = 0;
  for (let r = 0; r < nRows; r++) {
    const n = TREGENZA_ROWS[Math.floor(r / m)] * m;
    const low = r * rowH, high = (r + 1) * rowH;
    const om = (2 * Math.PI * (Math.sin(high) - Math.sin(low))) / n;
    rows.push({ low, high, first: p, count: n });
    for (let j = 0; j < n; j++, p++) {
      altitude[p] = (r + 0.5) * rowH;
      azimuth[p] = (2 * Math.PI * j) / n;
      solidAngle[p] = om;
    }
  }
  rows.push({ low: nRows * rowH, high: Math.PI / 2, first: p, count: 1 });
  altitude[p] = Math.PI / 2;
  azimuth[p] = 0;
  solidAngle[p] = 2 * Math.PI * (1 - Math.cos(rowH / 2));
  for (let i = 0; i < count; i++) {
    const c = Math.cos(altitude[i]);
    vectors[3 * i] = c * Math.sin(azimuth[i]);
    vectors[3 * i + 1] = c * Math.cos(azimuth[i]);
    vectors[3 * i + 2] = Math.sin(altitude[i]);
  }
  const out: SkyPatches = { density, count, altitude, azimuth, solidAngle, vectors, rows };
  patchCache.set(density, out);
  return out;
}

/** Period of a radiation study: dates (non-leap year, may wrap over the new year) and whole hours (inclusive, may wrap over midnight). */
export interface SkyPeriod {
  startMonth: number;
  startDay: number;
  endMonth: number;
  endDay: number;
  /** First hour record, 0-23 (record h covers h:00 to h+1:00). Default 0. */
  startHour?: number;
  /** Last hour record, inclusive. Default 23. */
  endHour?: number;
}

/** The hourly irradiance a sky needs, as in EpwData (Float32Array(8760), NaN = missing). */
export interface SkyWeather {
  location: { lat: number; lon: number; tz: number };
  dni: ArrayLike<number>;
  dhi: ArrayLike<number>;
  ghi?: ArrayLike<number>;
}

export interface SkyOptions {
  density?: SkyDensity;
  /**
   * Sun position formula. "radiance" (default): the short formula gendaymtx
   * uses (declination 0.4093 sin(2 pi (J - 81) / 365) and the two-term
   * equation of time of Radiance's sun.c, a textbook approximation), so the
   * sky matches Ladybug's patch by patch. "noaa": Noor's NOAA algorithm
   * (more exact; the two are up to ~1.1 degrees apart in Baghdad); patch totals change by < 0.5 % and a south wall by ~1 %, but the
   * sun's share between neighbouring patches moves.
   */
  sun?: "radiance" | "noaa";
  /** Ground reflectance (albedo), default 0.2 as in Ladybug and gendaymtx. */
  groundReflectance?: number;
}

export interface SkyMatrix {
  patches: SkyPatches;
  /** Direct sun energy per patch, kWh/m2 on a surface facing the patch. */
  direct: Float64Array;
  /** Diffuse sky energy per patch, kWh/m2. */
  diffuse: Float64Array;
  /** Uniform ground radiance, cumulative: kWh/m2/sr. A ground patch with solid angle w gives value * w. */
  groundRadiance: number;
  groundReflectance: number;
  period: Required<SkyPeriod>;
  /** Hour records in the period (sun up or not). */
  hours: number;
  /** Sums of the climate file over the period, kWh/m2: global horizontal, direct normal, diffuse horizontal. */
  ghi: number;
  dni: number;
  dhi: number;
}

// Perez, Seals and Michalsky 1993, Table 1 (with the 1993 erratum): coefficients
// a1..a4, b1..b4, c1..c4, d1..d4, e1..e4 per sky clearness bin. The same
// published table is in Radiance's gendaymtx and gendaylit.
const PEREZ: number[][] = [
  [1.3525, -0.2576, -0.269, -1.4366, -0.767, 0.0007, 1.2734, -0.1233, 2.8, 0.6004, 1.2375, 1.0, 1.8734, 0.6297, 0.9738, 0.2809, 0.0356, -0.1246, -0.5718, 0.9938],
  [-1.2219, -0.773, 1.4148, 1.1016, -0.2054, 0.0367, -3.9128, 0.9156, 6.975, 0.1774, 6.4477, -0.1239, -1.5798, -0.5081, -1.7812, 0.108, 0.2624, 0.0672, -0.219, -0.4285],
  [-1.1, -0.2515, 0.8952, 0.0156, 0.2782, -0.1812, -4.5, 1.1766, 24.7219, -13.0812, -37.7, 34.8438, -5.0, 1.5218, 3.9229, -2.6204, -0.0156, 0.1597, 0.4199, -0.5562],
  [-0.5484, -0.6654, -0.2672, 0.7117, 0.7234, -0.6219, -5.6812, 2.6297, 33.3389, -18.3, -62.25, 52.0781, -3.5, 0.0016, 1.1477, 0.1062, 0.4659, -0.3296, -0.0876, -0.0329],
  [-0.6, -0.3566, -2.5, 2.325, 0.2937, 0.0496, -5.6812, 1.8415, 21.0, -4.7656, -21.5906, 7.2492, -3.5, -0.1554, 1.4062, 0.3988, 0.0032, 0.0766, -0.0656, -0.1294],
  [-1.0156, -0.367, 1.0078, 1.4051, 0.2875, -0.5328, -3.85, 3.375, 14.0, -0.9999, -7.1406, 7.5469, -3.4, -0.1078, -1.075, 1.5702, -0.0672, 0.4016, 0.3017, -0.4844],
  [-1.0, 0.0211, 0.5025, -0.5119, -0.3, 0.1922, 0.7023, -1.6317, 19.0, -5.0, 1.2438, -1.9094, -4.0, 0.025, 0.3844, 0.2656, 1.0468, -0.3788, -2.4517, 1.4656],
  [-1.05, 0.0289, 0.426, 0.359, -0.325, 0.1156, 0.7781, 0.0025, 31.0625, -14.5, -46.1148, 55.375, -7.2312, 0.405, 13.35, 0.6234, 1.5, -0.6426, 1.8564, 0.5636],
];
/** Upper bounds of the 8 sky clearness bins (Perez et al. 1990, Table 1). */
const EPS_BINS = [1.065, 1.23, 1.5, 1.95, 2.8, 4.5, 6.2];
const SOLAR_CONSTANT = 1367; // W/m2

/** Perez sky shape coefficients a..e for a sun zenith (rad), clearness and brightness. */
export function perezCoefficients(zenith: number, epsilon: number, delta: number): [number, number, number, number, number] {
  let bin = 0;
  while (bin < EPS_BINS.length && epsilon >= EPS_BINS[bin]) bin++;
  if (epsilon > 1.065 && epsilon < 2.8 && delta < 0.2) delta = 0.2;
  const k = PEREZ[bin];
  const lin = (i: number) => k[4 * i] + k[4 * i + 1] * zenith + delta * (k[4 * i + 2] + k[4 * i + 3] * zenith);
  if (bin !== 0) return [lin(0), lin(1), lin(2), lin(3), lin(4)];
  // Overcast bin: c and d have their own forms (Perez et al. 1993, eqs. 7 and 8).
  const c = Math.exp(Math.pow(delta * (k[8] + k[9] * zenith), k[10])) - k[11];
  const d = -Math.exp(delta * (k[12] + k[13] * zenith)) + k[14] + delta * k[15];
  return [lin(0), lin(1), c, d, lin(4)];
}

/** Relative air mass (Kasten 1966) for a sun zenith angle in radians. */
export function airMass(zenith: number): number {
  return 1 / (Math.cos(zenith) + 0.15 * Math.pow(93.885 - (zenith * 180) / Math.PI, -1.253));
}

/** Earth-orbit eccentricity correction for day of year 1..365 (Spencer's series, as quoted by Sen 2008). */
export function eccentricity(dayOfYear: number): number {
  const g = ((dayOfYear - 1) * 2 * Math.PI) / 365;
  return 1.00011 + 0.034221 * Math.cos(g) + 0.00128 * Math.sin(g) + 0.000719 * Math.cos(2 * g) + 0.000077 * Math.sin(2 * g);
}

/**
 * Sun altitude and azimuth (radians; azimuth from north towards east) from
 * the short textbook formula Radiance's gendaymtx uses: declination
 * 0.4093 sin(2 pi (J - 81) / 365), solar time = clock time + 0.170 sin(4 pi
 * (J - 80) / 373) - 0.129 sin(2 pi (J - 8) / 355) + (longitude - 15 tz) / 15.
 * J = day of year (1-based), hour = local standard time (decimal).
 */
export function shortFormulaSun(J: number, hour: number, lat: number, lon: number, tz: number): [number, number] {
  const dec = 0.4093 * Math.sin(((2 * Math.PI) / 365) * (J - 81));
  const st = hour + 0.17 * Math.sin(((4 * Math.PI) / 373) * (J - 80)) - 0.129 * Math.sin(((2 * Math.PI) / 355) * (J - 8)) + (lon - 15 * tz) / 15;
  const la = (lat * Math.PI) / 180;
  const h = (st * Math.PI) / 12;
  const alt = Math.asin(Math.sin(la) * Math.sin(dec) - Math.cos(la) * Math.cos(dec) * Math.cos(h));
  // Azimuth measured from south towards west by the formula, turned to "from north towards east".
  const fromSouth = -Math.atan2(Math.cos(dec) * Math.sin(h), -Math.cos(la) * Math.sin(dec) - Math.sin(la) * Math.cos(dec) * Math.cos(h));
  let az = fromSouth + Math.PI;
  if (az >= 2 * Math.PI) az -= 2 * Math.PI;
  if (az < 0) az += 2 * Math.PI;
  return [alt, az];
}

/** Hour records (0-based hour of the non-leap year) in a period. */
export function periodHours(period: SkyPeriod): number[] {
  const sh = period.startHour ?? 0, eh = period.endHour ?? 23;
  if (!(Number.isInteger(sh) && Number.isInteger(eh) && sh >= 0 && sh <= 23 && eh >= 0 && eh <= 23)) throw new RangeError("startHour and endHour must be whole hours 0-23");
  const hrs: number[] = [];
  if (sh <= eh) for (let h = sh; h <= eh; h++) hrs.push(h);
  else { for (let h = sh; h <= 23; h++) hrs.push(h); for (let h = 0; h <= eh; h++) hrs.push(h); }
  const out: number[] = [];
  for (const d of periodDays({ ...period })) for (const h of hrs) out.push(d * 24 + h);
  return out;
}

/**
 * Cumulative sky matrix of a period from hourly DNI / DHI (an EPW).
 * Sun position: at the middle of each hour record, local standard time of
 * the file's time zone (gendaymtx's short formula unless options.sun = "noaa").
 */
/** One hour of sky, as given to forEachSkyHour's callback. The arrays are reused between calls: copy what you keep. */
export interface SkyHour {
  /** Hour of the year, 0..8759 (record hh:00-hh+1:00, sun at hh:30 local standard time). */
  hoy: number;
  /** Sun altitude and azimuth (radians; azimuth clockwise from north) and unit vector (x east, y north, z up). */
  alt: number;
  az: number;
  sun: [number, number, number];
  /** Climate file values used (W/m2, missing or negative = 0). */
  dni: number;
  dhi: number;
  /** Diffuse sky per patch: W/m2 on a surface facing the patch (radiance x solid angle). All zero when DHI = 0. */
  diffuse: Float64Array;
  /** Direct sun shared into patch centres (gendaymtx rule): W/m2 on a surface facing the patch; only `nearCount` entries set. */
  directPatches: number[];
  directValues: number[];
  /** Uniform ground radiance, W/m2/sr (rho x GHI / pi). */
  groundRadiance: number;
}

/**
 * Walks the hours of a period with daylight (DNI + DHI > 0), building each
 * hour's sky exactly as cumulativeSky does (cumulativeSky is the sum of these
 * hours). Used where hourly values matter (PV with cell temperature, hourly
 * daylight). Night hours are skipped; `onNight(hoy)` sees them if given.
 */
export function forEachSkyHour(
  weather: SkyWeather, period: SkyPeriod, options: SkyOptions,
  visit: (h: SkyHour) => void, onNight?: (hoy: number, dni: number, dhi: number) => void,
): SkyPatches {
  const patches = skyPatches(options.density ?? 1);
  const rho = options.groundReflectance ?? 0.2;
  const n = patches.count;
  const { altitude: pAlt, solidAngle: om, vectors: pv } = patches;
  const pCosZ = new Float64Array(n), pSinZ = new Float64Array(n), pInvCosZ = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    pCosZ[i] = Math.sin(pAlt[i]);
    pSinZ[i] = Math.cos(pAlt[i]);
    pInvCosZ[i] = 1 / pCosZ[i];
  }
  const rel = new Float64Array(n);
  const diffuse = new Float64Array(n);
  const { lat, lon, tz } = weather.location;
  const near = [0, 0, 0, 0], nearDot = [0, 0, 0, 0];
  const dirVals = [0, 0, 0, 0];
  const useNoaa = options.sun === "noaa";
  const hour: SkyHour = { hoy: 0, alt: 0, az: 0, sun: [0, 0, 0], dni: 0, dhi: 0, diffuse, directPatches: [], directValues: [], groundRadiance: 0 };

  for (const hoy of periodHours(period)) {
    const dniRaw = weather.dni[hoy], dhiRaw = weather.dhi[hoy];
    const dni = Number.isFinite(dniRaw) && dniRaw > 0 ? dniRaw : 0;
    const dhi = Number.isFinite(dhiRaw) && dhiRaw > 0 ? dhiRaw : 0;
    if (dni + dhi <= 1e-4) { onNight?.(hoy, dni, dhi); continue; }

    const doy = Math.floor(hoy / 24); // 0-based
    const hr = (hoy % 24) + 0.5;
    let alt: number, az: number;
    if (useNoaa) {
      const utc = Date.UTC(REF_YEAR, 0, 1) + doy * 86_400_000 + (hr - tz) * 3_600_000;
      const sp = sunPosition(utc, lat, lon);
      alt = (sp.trueAltitude * Math.PI) / 180;
      az = (sp.azimuth * Math.PI) / 180;
    } else {
      [alt, az] = shortFormulaSun(doy + 1, hr, lat, lon, tz);
    }
    const sx = Math.cos(alt) * Math.sin(az), sy = Math.cos(alt) * Math.cos(az), sz = Math.sin(alt);
    hour.hoy = hoy; hour.alt = alt; hour.az = az; hour.sun[0] = sx; hour.sun[1] = sy; hour.sun[2] = sz;
    hour.dni = dni; hour.dhi = dhi;

    // Ground: global horizontal reflected (direct part only with the sun up).
    hour.groundRadiance = (rho * (dhi + (alt > 0 ? dni * Math.sin(alt) : 0))) / Math.PI;

    // ---- diffuse sky (Perez all-weather)
    if (dhi > 0) {
      const zen = alt <= 0 ? Math.PI / 2 : alt >= (87 * Math.PI) / 180 ? (3 * Math.PI) / 180 : Math.PI / 2 - alt;
      const z3 = 1.041 * zen * zen * zen;
      let eps = ((dhi + dni) / dhi + z3) / (1 + z3);
      eps = Math.min(11.9, Math.max(1, eps));
      const e0 = eccentricity(doy + 1);
      let delta = (dhi * airMass(zen)) / (SOLAR_CONSTANT * e0);
      delta = Math.min(0.6, Math.max(0.01, delta));
      const [a, b, c, d, e] = perezCoefficients(zen, eps, delta);
      const cz = Math.cos(zen), szn = Math.sin(zen);
      let norm = 0;
      for (let i = 0; i < n; i++) {
        // Angle between the sun (clamped zenith, true azimuth) and the patch centre.
        const cg = Math.min(1, Math.max(-1, cz * pCosZ[i] + szn * pSinZ[i] * Math.cos(patches.azimuth[i] - az)));
        const g = Math.acos(cg);
        let l = (1 + a * Math.exp(b * pInvCosZ[i])) * (1 + c * Math.exp(d * g) + e * cg * cg);
        if (l < 0) l = 0;
        rel[i] = l;
        norm += l * om[i] * pCosZ[i];
      }
      if (norm <= 1e-9) { rel.fill(1); norm = Math.PI; }
      const k = dhi / norm;
      for (let i = 0; i < n; i++) diffuse[i] = rel[i] * k * om[i];
    } else diffuse.fill(0);

    // ---- direct sun shared among the 4 nearest patch centres
    hour.directPatches.length = 0;
    hour.directValues.length = 0;
    if (dni > 1e-4) {
      nearDot[0] = nearDot[1] = nearDot[2] = nearDot[3] = -2;
      for (let i = 0; i < n; i++) {
        const dp = pv[3 * i] * sx + pv[3 * i + 1] * sy + pv[3 * i + 2] * sz;
        if (dp <= nearDot[3]) continue;
        let j = 3;
        while (j > 0 && dp > nearDot[j - 1]) { nearDot[j] = nearDot[j - 1]; near[j] = near[j - 1]; j--; }
        nearDot[j] = dp;
        near[j] = i;
      }
      let wtot = 0;
      for (let j = 0; j < 4; j++) wtot += 1 / (1.002 - nearDot[j]);
      for (let j = 0; j < 4; j++) {
        dirVals[j] = (dni * (1 / (1.002 - nearDot[j]))) / wtot;
        hour.directPatches.push(near[j]);
        hour.directValues.push(dirVals[j]);
      }
    }
    visit(hour);
  }
  return patches;
}

export function cumulativeSky(weather: SkyWeather, period: SkyPeriod, options: SkyOptions = {}): SkyMatrix {
  const n = skyPatches(options.density ?? 1).count;
  const direct = new Float64Array(n), diffuse = new Float64Array(n);
  let ground = 0, sumGhi = 0, sumDni = 0, sumDhi = 0;
  const hoys = periodHours(period);
  for (const hoy of hoys) {
    const dniRaw = weather.dni[hoy], dhiRaw = weather.dhi[hoy];
    sumDni += Number.isFinite(dniRaw) && dniRaw > 0 ? dniRaw : 0;
    sumDhi += Number.isFinite(dhiRaw) && dhiRaw > 0 ? dhiRaw : 0;
    const ghiRaw = weather.ghi?.[hoy];
    if (ghiRaw != null && Number.isFinite(ghiRaw)) sumGhi += ghiRaw;
  }
  const patches = forEachSkyHour(weather, period, options, (h) => {
    ground += h.groundRadiance;
    if (h.dhi > 0) for (let i = 0; i < n; i++) diffuse[i] += h.diffuse[i];
    for (let j = 0; j < h.directPatches.length; j++) direct[h.directPatches[j]] += h.directValues[j];
  });
  for (let i = 0; i < n; i++) { direct[i] /= 1000; diffuse[i] /= 1000; }
  return {
    patches, direct, diffuse,
    groundReflectance: options.groundReflectance ?? 0.2,
    groundRadiance: ground / 1000,
    period: { startHour: 0, endHour: 23, ...period },
    hours: hoys.length,
    ghi: sumGhi / 1000, dni: sumDni / 1000, dhi: sumDhi / 1000,
  };
}

/** Energy (kWh/m2) on an unobstructed plane with unit normal (x east, y north, z up), from the matrix's patch centres. */
export function unobstructedPlane(sky: SkyMatrix, nx: number, ny: number, nz: number, parts: { direct?: boolean; diffuse?: boolean; ground?: boolean } = {}): number {
  const { vectors: v, solidAngle: om, count } = sky.patches;
  const useDir = parts.direct ?? true, useDif = parts.diffuse ?? true, useGnd = parts.ground ?? true;
  let s = 0;
  for (let i = 0; i < count; i++) {
    const c = v[3 * i] * nx + v[3 * i + 1] * ny + v[3 * i + 2] * nz;
    if (c > 0) s += c * ((useDir ? sky.direct[i] : 0) + (useDif ? sky.diffuse[i] : 0));
    // Ground patch mirrored below the horizon.
    const cg = v[3 * i] * nx + v[3 * i + 1] * ny - v[3 * i + 2] * nz;
    if (useGnd && cg > 0) s += cg * sky.groundRadiance * om[i];
  }
  return s;
}
