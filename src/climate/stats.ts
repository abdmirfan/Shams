/**
 * Climate statistics for the charts: hour filters, wind rose bins, monthly
 * summaries, hourly psychrometric states.
 */
import { HOURS, MONTH_START, type EpwData } from "./epw";
import { P_STD, wFromRh } from "./psychro";

// ---------------------------------------------------------------- hour filter

export type PeriodId = "year" | "winter" | "spring" | "summer" | "autumn" | `m${number}`;
export const PERIODS: PeriodId[] = ["year", "winter", "spring", "summer", "autumn", "m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "m10", "m11", "m12"];

export interface HourFilter {
  period: PeriodId;
  /** First hour of day, 0..23 (hour 7 = 07:00-08:00). */
  startHour: number;
  /** Last hour of day, 0..23, inclusive. If below startHour the range wraps past midnight. */
  endHour: number;
}
export const ALL_HOURS: HourFilter = { period: "year", startHour: 0, endHour: 23 };

/** Months (1..12) of a period. Seasons are meteorological (Dec-Feb winter, ...). */
export function periodMonths(p: PeriodId): number[] {
  switch (p) {
    case "year": return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    case "winter": return [12, 1, 2];
    case "spring": return [3, 4, 5];
    case "summer": return [6, 7, 8];
    case "autumn": return [9, 10, 11];
    default: return [Number(p.slice(1))];
  }
}

export function hourInRange(h: number, f: HourFilter): boolean {
  return f.startHour <= f.endHour ? h >= f.startHour && h <= f.endHour : h >= f.startHour || h <= f.endHour;
}

/** 1 for each of the 8760 hours that passes the filter. */
export function hourMask(d: EpwData, f: HourFilter): Uint8Array {
  const months = new Set(periodMonths(f.period));
  const m = new Uint8Array(HOURS);
  for (let i = 0; i < HOURS; i++) m[i] = months.has(d.month[i]) && hourInRange(d.hour[i], f) ? 1 : 0;
  return m;
}

// ---------------------------------------------------------------- wind rose

export interface WindRoseOptions {
  /** Number of direction sectors, centred on north (default 16). */
  sectors?: number;
  /**
   * Calm threshold, m/s: speeds below it are calm (default 0.5 m/s, the
   * convention of US EPA WRPLOT and most met-office roses). Use 0 for
   * Ladybug's convention (calm = exactly 0 m/s).
   */
  calm?: number;
  /** Upper edges of the speed bands above calm, m/s; the last band is open (default 2, 4, 6, 8 → 5 bands). */
  bandEdges?: number[];
}

export interface WindRose {
  sectors: number;
  calmThreshold: number;
  /** Band limits [calm, 2, 4, 6, 8, Infinity]: band b covers [limits[b], limits[b+1]). */
  limits: number[];
  /** counts[sector][band], hours. */
  counts: number[][];
  calm: number;
  /** Hours with valid wind in the filter (calm included). */
  total: number;
  /** Sector with the most (non-calm) hours. */
  prevailing: number;
  meanSpeed: number;
}

/** Sector index of a direction (degrees from north, clockwise; where the wind comes FROM). Sector 0 is centred on north. */
export function sectorOf(dir: number, sectors: number): number {
  const w = 360 / sectors;
  const d = (((dir + w / 2) % 360) + 360) % 360;
  return Math.min(sectors - 1, Math.floor(d / w));
}

export function windRose(d: EpwData, mask?: Uint8Array, o: WindRoseOptions = {}): WindRose {
  const sectors = o.sectors ?? 16;
  const calmT = o.calm ?? 0.5;
  const limits = [calmT, ...(o.bandEdges ?? [2, 4, 6, 8]), Infinity];
  const nb = limits.length - 1;
  const counts = Array.from({ length: sectors }, () => new Array<number>(nb).fill(0));
  let calm = 0, total = 0, sum = 0;
  for (let i = 0; i < HOURS; i++) {
    if (mask && !mask[i]) continue;
    const v = d.windSpeed[i], dir = d.windDir[i];
    if (Number.isNaN(v)) continue;
    const isCalm = calmT > 0 ? v < calmT : v <= 0;
    // A calm hour needs no direction (many files write 999 = missing for it).
    if (!isCalm && Number.isNaN(dir)) continue;
    total++;
    sum += v;
    if (isCalm) { calm++; continue; }
    let b = 0;
    while (b < nb - 1 && v >= limits[b + 1]) b++;
    counts[sectorOf(dir, sectors)][b]++;
  }
  let prevailing = 0, best = -1;
  counts.forEach((c, s) => {
    const n = c.reduce((a, b) => a + b, 0);
    if (n > best) { best = n; prevailing = s; }
  });
  return { sectors, calmThreshold: calmT, limits, counts, calm, total, prevailing, meanSpeed: total ? sum / total : NaN };
}

// ---------------------------------------------------------------- monthly summary

export interface MonthStats {
  month: number;
  tMean: number; tMin: number; tMax: number;
  /** Mean of the daily minimum / maximum. */
  tDailyMin: number; tDailyMax: number;
  rhMean: number;
  /** kWh/m² per month. */
  ghi: number; dni: number; dhi: number;
  windMean: number;
}

export function monthlyStats(d: EpwData): MonthStats[] {
  const out: MonthStats[] = [];
  for (let m = 0; m < 12; m++) {
    const a = MONTH_START[m], b = MONTH_START[m + 1];
    let ts = 0, tn = 0, tmin = Infinity, tmax = -Infinity, rs = 0, rn = 0, g = 0, dn = 0, df = 0, ws = 0, wn = 0;
    let dminS = 0, dmaxS = 0, days = 0;
    for (let day = a; day < b; day += 24) {
      let lo = Infinity, hi = -Infinity;
      for (let i = day; i < day + 24; i++) {
        const t = d.dryBulb[i];
        if (!Number.isNaN(t)) { ts += t; tn++; lo = Math.min(lo, t); hi = Math.max(hi, t); }
        if (!Number.isNaN(d.rh[i])) { rs += d.rh[i]; rn++; }
        if (!Number.isNaN(d.ghi[i])) g += d.ghi[i];
        if (!Number.isNaN(d.dni[i])) dn += d.dni[i];
        if (!Number.isNaN(d.dhi[i])) df += d.dhi[i];
        if (!Number.isNaN(d.windSpeed[i])) { ws += d.windSpeed[i]; wn++; }
      }
      if (lo <= hi) { dminS += lo; dmaxS += hi; days++; tmin = Math.min(tmin, lo); tmax = Math.max(tmax, hi); }
    }
    out.push({
      month: m + 1, tMean: ts / tn, tMin: tmin, tMax: tmax, tDailyMin: dminS / days, tDailyMax: dmaxS / days,
      rhMean: rs / rn, ghi: g / 1000, dni: dn / 1000, dhi: df / 1000, windMean: ws / wn,
    });
  }
  return out;
}

// ---------------------------------------------------------------- psychrometric states

/** Humidity ratio (kg/kg) for every hour, from dry bulb, RH and the hour's station pressure (standard pressure where missing). */
export function hourlyHumidityRatio(d: EpwData): Float32Array {
  const w = new Float32Array(HOURS);
  for (let i = 0; i < HOURS; i++) {
    const p = Number.isNaN(d.pressure[i]) ? P_STD : d.pressure[i];
    w[i] = Number.isNaN(d.rh[i]) || Number.isNaN(d.dryBulb[i]) ? NaN : wFromRh(d.dryBulb[i], Math.min(d.rh[i], 100) / 100, p);
  }
  return w;
}

/** Mean station pressure of the file, Pa (standard pressure if none). */
export function meanPressure(d: EpwData): number {
  let s = 0, n = 0;
  for (let i = 0; i < HOURS; i++) if (!Number.isNaN(d.pressure[i])) { s += d.pressure[i]; n++; }
  return n ? s / n : P_STD;
}
