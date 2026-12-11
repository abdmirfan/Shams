/**
 * Every number of the site-analysis booklet, from one climate file (EPW text). Pure and
 * synchronous: it runs in the booklet's Web Worker (worker.ts); tests call it directly.
 *
 * Methods and sources of each part are in the comments of the functions below and on the
 * booklet's methods page (strings.ts, methods).
 */
import { HOURS, MONTH_START, parseEpw, epwLabel, type EpwData } from "../../climate/epw";
import { hourMask, hourlyHumidityRatio, meanPressure, windRose, type PeriodId, type WindRose } from "../../climate/stats";
import { GIVONI_ZONES, givoniHours, type GivoniHours } from "../../climate/givoni";
import { cumulativeSky, unobstructedPlane } from "../../analysis/sky";
import { sunPosition, sunTimes } from "../../solar/noaa";
import { REF_YEAR } from "../../solar/time";
import { mahoney, type MahoneyMonth, type MahoneyResult } from "./mahoney";
import { deriveGuidelines, type Guideline } from "./guidelines";

export const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export interface MonthRow {
  /** Mean dry bulb, mean of daily max / min, highest and lowest hour, °C. */
  tMean: number;
  tDailyMax: number;
  tDailyMin: number;
  tMax: number;
  tMin: number;
  /** Mean of the daily maximum / minimum relative humidity, and the monthly mean, %. */
  rhDailyMax: number;
  rhDailyMin: number;
  rhMean: number;
  /** Rainfall, mm (EPW liquid precipitation depth; NaN if the file has none). */
  rain: number;
  /** Hours with dry bulb at or above 40, 45, 50 °C. */
  h40: number;
  h45: number;
  h50: number;
  /** Global horizontal irradiation, kWh/m². */
  ghi: number;
}

export interface Extremes {
  /** Highest and lowest hourly dry bulb of the file, °C, with month (1-12), day and hour (0-23, record hh:00-hh+1:00). */
  hottest: { t: number; month: number; day: number; hour: number };
  coldest: { t: number; month: number; day: number; hour: number };
  h40: number;
  /** Hours above 44 °C (the upper dry-bulb limit of direct evaporative cooling, Givoni 1992 §4.7.1). */
  h44: number;
  h45: number;
  h50: number;
  /**
   * Annual percentiles of hourly dry bulb in the style of ASHRAE Handbook - Fundamentals (2021),
   * ch. 14 "Climatic Design Information": cooling 0.4 / 1 / 2 % = the temperature exceeded by
   * that share of the 8760 hours; heating 99.6 / 99 % = the temperature exceeded by that share
   * (i.e. 0.4 / 1 % of hours are colder). Computed here from the one typical year of the file,
   * not from ASHRAE's long multi-year record, so they are not ASHRAE design values.
   */
  cool04: number;
  cool1: number;
  cool2: number;
  heat996: number;
  heat99: number;
}

export type Season = "winter" | "spring" | "summer" | "autumn";
export const SEASONS: Season[] = ["winter", "spring", "summer", "autumn"];

export interface SeasonWind {
  season: Season | "year";
  rose: WindRose;
  /** Share of all valid hours (calm included) with wind from the shamal sectors, %. */
  shamalPct: number;
  /** Mean speed of those hours, m/s. */
  shamalSpeed: number;
  /** Prevailing (most frequent non-calm) direction, degrees from north. */
  prevailingDeg: number;
  /** Share of all valid hours from the prevailing sector, %. */
  prevailingPct: number;
}

/**
 * Shamal sectors of the 16-sector rose: WNW, NW, NNW (centres 292.5°, 315°, 337.5°, i.e. wind
 * from 281.25° to 348.75°). The summer shamal is the persistent north-westerly over Iraq and the
 * Gulf (Yu, Notaro, Kalashnikova & Garay 2016, "Climatology of summer Shamal wind in the
 * Middle East", J. Geophys. Res. Atmos. 121, 289-305). The three-sector band is Noor's definition
 * for highlighting it on the rose, not a definition from that paper.
 */
export const SHAMAL_SECTORS = [13, 14, 15];

export const FACADES = ["N", "E", "S", "W", "H"] as const;
export type Facade = (typeof FACADES)[number];
/** Outward unit normals, x east, y north, z up. */
export const FACADE_NORMAL: Record<Facade, [number, number, number]> = { N: [0, 1, 0], E: [1, 0, 0], S: [0, -1, 0], W: [-1, 0, 0], H: [0, 0, 1] };

export interface Radiation {
  /** kWh/m² per month (12) and facade (N, E, S, W, horizontal): unobstructed surfaces, direct + sky diffuse + ground-reflected. */
  monthly: Record<Facade, number[]>;
  annual: Record<Facade, number>;
  /** File sums per month for checking: GHI, kWh/m². */
  ghi: number[];
  groundReflectance: number;
}

export interface SunPathData {
  /** Day 21 of each month: [azimuth°, altitude°] every 10 minutes with the sun up (local standard time). */
  days: { month: number; pts: [number, number][] }[];
  /** Hour marks on each 21st: [month, hour, azimuth°, altitude°]. */
  hours: [number, number, number, number][];
  /** Sunrise, solar noon, sunset (decimal local standard hours) and noon altitude (°) on 21 Mar, 21 Jun, 21 Sep, 21 Dec. */
  keyDays: { month: number; sunrise: number; noon: number; sunset: number; noonAlt: number }[];
}

export interface FacadeShade {
  /** Smallest vertical shadow angle (°) over the overheated sunlit hours; D/H = 1 / tan(VSA) shades them all. */
  vsaMin: number;
  ratio: number;
  /** When that smallest angle occurs (local standard time, decimal hours). */
  at: { month: number; day: number; hour: number };
  /** Overheated hours with the sun in front of this facade (within MAX_HSA of its normal). */
  hours: number;
  /** D/H that keeps the sun off for 90 % of those hours (the trade-off against winter sun). */
  ratio90: number;
}

export interface ShadingDesign {
  /** Months (1-12) that contain overheated sunlit hours. */
  months: number[];
  /** Hours of the year whose dry-bulb temperature is above the Mahoney day comfort upper limit of their month, sun up. */
  overheated: number;
  facades: Record<"S" | "E" | "W", FacadeShade | null>;
  /** Share of a south window lit by the sun at solar noon on 21 December with the full south overhang above (0-1); 1 without one. */
  southWinterSunlit: number;
  /** The same with the 90 % overhang (ratio90). */
  southWinterSunlit90: number;
  /** Noon altitude on 21 December, °. */
  decNoonAlt: number;
}

export interface BookletData {
  location: { city: string; country: string; lat: number; lon: number; tz: number; elevation: number; source: string; wmo: string };
  label: string;
  /** The file is one of Noor's ERA5 releases / has the satellite-corrected split (credits). */
  era5: boolean;
  satellite: boolean;
  months: MonthRow[];
  annual: { tMean: number; rain: number; ghi: number };
  extremes: Extremes;
  wind: SeasonWind[];
  radiation: Radiation;
  givoni: GivoniHours;
  pressure: number;
  mahoney: MahoneyResult;
  sun: SunPathData;
  shading: ShadingDesign;
  guidelines: Guideline[];
}

const finite = (v: number) => Number.isFinite(v);

export function monthRows(d: EpwData): MonthRow[] {
  const out: MonthRow[] = [];
  for (let m = 0; m < 12; m++) {
    const a = MONTH_START[m], b = MONTH_START[m + 1];
    let ts = 0, tn = 0, tmax = -Infinity, tmin = Infinity, rs = 0, rn = 0, rain = 0, rainN = 0, h40 = 0, h45 = 0, h50 = 0, ghi = 0;
    let dmax = 0, dmin = 0, nd = 0, rhx = 0, rhn = 0, nr = 0;
    for (let day = a; day < b; day += 24) {
      let hi = -Infinity, lo = Infinity, rhHi = -Infinity, rhLo = Infinity;
      for (let i = day; i < day + 24; i++) {
        const t = d.dryBulb[i];
        if (finite(t)) {
          ts += t; tn++;
          if (t > hi) hi = t;
          if (t < lo) lo = t;
          if (t >= 40) h40++;
          if (t >= 45) h45++;
          if (t >= 50) h50++;
        }
        const r = d.rh[i];
        if (finite(r)) { rs += r; rn++; if (r > rhHi) rhHi = r; if (r < rhLo) rhLo = r; }
        if (finite(d.rainDepth[i])) { rain += d.rainDepth[i]; rainN++; }
        if (finite(d.ghi[i])) ghi += d.ghi[i];
      }
      if (hi >= lo) { dmax += hi; dmin += lo; nd++; tmax = Math.max(tmax, hi); tmin = Math.min(tmin, lo); }
      if (rhHi >= rhLo) { rhx += rhHi; rhn += rhLo; nr++; }
    }
    out.push({
      tMean: ts / tn, tDailyMax: dmax / nd, tDailyMin: dmin / nd, tMax: tmax, tMin: tmin,
      rhDailyMax: rhx / nr, rhDailyMin: rhn / nr, rhMean: rs / rn,
      rain: rainN ? rain : NaN, h40, h45, h50, ghi: ghi / 1000,
    });
  }
  return out;
}

/**
 * The value exceeded by `share` of the valid hours: sorted descending, the value at rank
 * ceil(share × n) (1-based). With n = 8760, 0.4 % is the 36th highest hour (35.04 hours lie above it).
 */
export function exceededBy(values: ArrayLike<number>, share: number): number {
  const v: number[] = [];
  for (let i = 0; i < values.length; i++) if (finite(values[i])) v.push(values[i]);
  if (!v.length) return NaN;
  v.sort((x, y) => y - x);
  const k = Math.min(v.length, Math.max(1, Math.ceil(share * v.length)));
  return v[k - 1];
}

export function extremes(d: EpwData): Extremes {
  let hi = -1, lo = -1, h40 = 0, h44 = 0, h45 = 0, h50 = 0;
  const sorted: number[] = [];
  for (let i = 0; i < HOURS; i++) {
    const t = d.dryBulb[i];
    if (!finite(t)) continue;
    sorted.push(t);
    if (hi < 0 || t > d.dryBulb[hi]) hi = i;
    if (lo < 0 || t < d.dryBulb[lo]) lo = i;
    if (t >= 40) h40++;
    if (t > 44) h44++;
    if (t >= 45) h45++;
    if (t >= 50) h50++;
  }
  sorted.sort((x, y) => x - y);
  const n = sorted.length;
  const rank = (share: number) => Math.min(n, Math.max(1, Math.ceil(share * n)));
  // Exceeded by `share` of hours: the rank-th highest. Heating: the rank-th lowest (99.6 % of hours above it).
  const top = (share: number) => (n ? sorted[n - rank(share)] : NaN);
  const bottom = (share: number) => (n ? sorted[rank(share) - 1] : NaN);
  const at = (i: number) => ({ t: d.dryBulb[i], month: d.month[i], day: d.day[i], hour: d.hour[i] });
  return {
    hottest: at(hi), coldest: at(lo), h40, h44, h45, h50,
    cool04: top(0.004), cool1: top(0.01), cool2: top(0.02), heat996: bottom(0.004), heat99: bottom(0.01),
  };
}

export function seasonWind(d: EpwData, season: Season | "year"): SeasonWind {
  const mask = season === "year" ? undefined : hourMask(d, { period: season as PeriodId, startHour: 0, endHour: 23 });
  const rose = windRose(d, mask, { sectors: 16, calm: 0.5 });
  let n = 0, s = 0;
  for (let i = 0; i < HOURS; i++) {
    if (mask && !mask[i]) continue;
    const v = d.windSpeed[i], dir = d.windDir[i];
    if (!finite(v) || v < rose.calmThreshold || !finite(dir)) continue;
    const sector = Math.min(15, Math.floor((((dir + 11.25) % 360) + 360) % 360 / 22.5));
    if (SHAMAL_SECTORS.includes(sector)) { n++; s += v; }
  }
  const total = Math.max(1, rose.total);
  const prevN = rose.counts[rose.prevailing].reduce((a, b) => a + b, 0);
  return {
    season, rose, shamalPct: (100 * n) / total, shamalSpeed: n ? s / n : NaN,
    prevailingDeg: (rose.prevailing * 360) / rose.sectors, prevailingPct: (100 * prevN) / total,
  };
}

/**
 * Monthly irradiation on unobstructed N, E, S, W walls and the roof: the cumulative Perez
 * all-weather sky of each month (src/analysis/sky.ts cumulativeSky, Tregenza 145 patches,
 * checked against Radiance gendaymtx within ~1 % per patch), summed with the cosine of each
 * patch on the surface; the ground below the horizon reflects GHI with albedo 0.2 (Ladybug and
 * gendaymtx default). No neighbouring buildings.
 */
export function facadeRadiation(d: EpwData, groundReflectance = 0.2): Radiation {
  const monthly = { N: [], E: [], S: [], W: [], H: [] } as Record<Facade, number[]>;
  const ghi: number[] = [];
  const weather = { location: d.location, dni: d.dni, dhi: d.dhi, ghi: d.ghi };
  for (let m = 1; m <= 12; m++) {
    const sky = cumulativeSky(weather, { startMonth: m, startDay: 1, endMonth: m, endDay: MONTH_DAYS[m - 1] }, { groundReflectance });
    for (const f of FACADES) monthly[f].push(unobstructedPlane(sky, ...FACADE_NORMAL[f]));
    ghi.push(sky.ghi);
  }
  const annual = Object.fromEntries(FACADES.map((f) => [f, monthly[f].reduce((a, b) => a + b, 0)])) as Record<Facade, number>;
  return { monthly, annual, ghi, groundReflectance };
}

/** Sun position (NOAA, src/solar/noaa.ts) at local standard time `hours` on a date of the reference year. */
function sunAt(month: number, day: number, hours: number, lat: number, lon: number, tz: number) {
  return sunPosition(Date.UTC(REF_YEAR, month - 1, day) + (hours - tz) * 3_600_000, lat, lon);
}

export function sunPath(lat: number, lon: number, tz: number): SunPathData {
  const days: SunPathData["days"] = [];
  const hours: SunPathData["hours"] = [];
  for (let m = 1; m <= 12; m++) {
    const pts: [number, number][] = [];
    for (let k = 0; k <= 24 * 6; k++) {
      const p = sunAt(m, 21, k / 6, lat, lon, tz);
      if (p.altitude > 0) pts.push([p.azimuth, p.altitude]);
    }
    days.push({ month: m, pts });
    for (let hr = 0; hr < 24; hr++) {
      const p = sunAt(m, 21, hr, lat, lon, tz);
      if (p.altitude > 0) hours.push([m, hr, p.azimuth, p.altitude]);
    }
  }
  const keyDays = [3, 6, 9, 12].map((month) => {
    const t = sunTimes(REF_YEAR, month, 21, lat, lon, tz);
    return { month, sunrise: t.sunrise, noon: t.solarNoon, sunset: t.sunset, noonAlt: sunAt(month, 21, t.solarNoon, lat, lon, tz).altitude };
  });
  return { days, hours, keyDays };
}

/**
 * Horizontal overhang over a window, shadow-angle method (Olgyay and Olgyay 1957, "Solar Control
 * and Shading Devices", Princeton University Press): vertical shadow angle VSA = atan(tan(altitude)
 * / cos(HSA)), HSA = sun azimuth - facade azimuth. An overhang of depth D above a window of height
 * H shades it fully while VSA ≥ atan(H / D), so shading a set of sun positions needs D / H =
 * 1 / tan(min VSA).
 *
 * The positions are those of the overheated period, hour by hour as Olgyay plots it on the sun
 * path: every hour record of the file whose dry-bulb temperature is above the Mahoney day comfort
 * upper limit of its month (mahoney.ts, UN 1971 Table 3; Noor's choice of threshold), with the sun
 * up and within 45° of the facade normal (|HSA| ≤ 45°: more oblique sun is stopped by side fins
 * in Olgyay's combined devices, so it does not size the overhang; Noor's choice). Each hour record
 * (h:00 to h+1:00 local standard time) is sampled at four quarter-hour midpoints and needs the
 * largest D/H of its samples. Also given: the D/H that shades 90 % of those hours, as the
 * trade-off against winter sun.
 */
export const MAX_HSA = 45;
export function shadingDesign(lat: number, lon: number, tz: number, dryBulb: ArrayLike<number>, dayUpper: number[]): ShadingDesign {
  const facadeAz = { S: 180, E: 90, W: 270 } as const;
  const rad = Math.PI / 180;
  const need: Record<"S" | "E" | "W", { r: number; vsa: number; at: FacadeShade["at"] }[]> = { S: [], E: [], W: [] };
  const months = new Set<number>();
  let overheated = 0;
  for (let m = 1, i0 = 0; m <= 12; i0 += 24 * MONTH_DAYS[m - 1], m++) {
    for (let day = 1; day <= MONTH_DAYS[m - 1]; day++) for (let h = 0; h < 24; h++) {
      const i = i0 + (day - 1) * 24 + h;
      const t = dryBulb[i];
      if (!(t > dayUpper[m - 1])) continue;
      const best = { S: null, E: null, W: null } as Record<"S" | "E" | "W", { r: number; vsa: number; hour: number } | null>;
      let sunUp = false;
      for (let q = 0; q < 4; q++) {
        const hr = h + (q + 0.5) / 4;
        const p = sunAt(m, day, hr, lat, lon, tz);
        if (p.altitude <= 0) continue;
        sunUp = true;
        for (const f of ["S", "E", "W"] as const) {
          const hsa = ((p.azimuth - facadeAz[f] + 540) % 360) - 180;
          if (Math.abs(hsa) > MAX_HSA) continue;
          const vsa = Math.atan(Math.tan(p.altitude * rad) / Math.cos(hsa * rad)) / rad;
          const r = 1 / Math.tan(vsa * rad);
          if (!best[f] || r > best[f]!.r) best[f] = { r, vsa, hour: hr };
        }
      }
      if (!sunUp) continue;
      overheated++;
      months.add(m);
      for (const f of ["S", "E", "W"] as const) {
        const b = best[f];
        if (b) need[f].push({ r: b.r, vsa: b.vsa, at: { month: m, day, hour: b.hour } });
      }
    }
  }
  const facades = { S: null, E: null, W: null } as ShadingDesign["facades"];
  for (const f of ["S", "E", "W"] as const) {
    const list = need[f];
    if (!list.length) continue;
    let top = list[0];
    for (const x of list) if (x.r > top.r) top = x;
    const sorted = list.map((x) => x.r).sort((a, b) => a - b);
    const ratio90 = sorted[Math.max(0, Math.ceil(0.9 * sorted.length) - 1)];
    facades[f] = { vsaMin: top.vsa, ratio: top.r, at: top.at, hours: list.length, ratio90 };
  }
  const t = sunTimes(REF_YEAR, 12, 21, lat, lon, tz);
  const decNoonAlt = sunAt(12, 21, t.solarNoon, lat, lon, tz).altitude;
  const lit = (r: number) => Math.max(0, Math.min(1, 1 - r * Math.tan(decNoonAlt * rad)));
  return {
    months: [...months].sort((a, b) => a - b), overheated, facades, decNoonAlt,
    southWinterSunlit: lit(facades.S?.ratio ?? 0), southWinterSunlit90: lit(facades.S?.ratio90 ?? 0),
  };
}

export function mahoneyInput(rows: MonthRow[]): MahoneyMonth[] {
  return rows.map((r) => ({ tMax: r.tDailyMax, tMin: r.tDailyMin, rhMax: r.rhDailyMax, rhMin: r.rhDailyMin, rain: Number.isFinite(r.rain) ? r.rain : 0 }));
}

/** Everything the booklet prints, from a parsed file. */
export function computeFromData(d: EpwData, satellite = false): BookletData {
  const rows = monthRows(d);
  const mah = mahoney(mahoneyInput(rows));
  const p = meanPressure(d);
  const w = hourlyHumidityRatio(d);
  const giv = givoniHours(d.dryBulb, w, GIVONI_ZONES, p);
  const wind = [...SEASONS, "year" as const].map((s) => seasonWind(d, s));
  const radiation = facadeRadiation(d);
  const { lat, lon, tz } = d.location;
  const shading = shadingDesign(lat, lon, tz, d.dryBulb, mah.months.map((m) => m.limits[1]));
  let tSum = 0, tN = 0;
  for (let i = 0; i < HOURS; i++) if (finite(d.dryBulb[i])) { tSum += d.dryBulb[i]; tN++; }
  const rainSum = rows.reduce((a, r) => a + (finite(r.rain) ? r.rain : 0), 0);
  const base = {
    location: { ...d.location },
    label: epwLabel(d),
    era5: /ERA5/i.test(d.location.source),
    satellite,
    months: rows,
    annual: { tMean: tSum / tN, rain: rows.every((r) => !finite(r.rain)) ? NaN : rainSum, ghi: rows.reduce((a, r) => a + r.ghi, 0) },
    extremes: extremes(d),
    wind,
    radiation,
    givoni: giv,
    pressure: p,
    mahoney: mah,
    sun: sunPath(lat, lon, tz),
    shading,
  };
  return { ...base, guidelines: deriveGuidelines(base) };
}

export function computeBooklet(text: string): { data: BookletData; epw: EpwData } {
  const epw = parseEpw(text);
  // The split-corrected releases say so in COMMENTS 1 (as src/climate/builtin.ts sourceFromText).
  const satellite = /ERA5/i.test(epw.location.source) && text.slice(0, 4096).includes("PVGIS-SARAH3");
  return { data: computeFromData(epw, satellite), epw };
}
