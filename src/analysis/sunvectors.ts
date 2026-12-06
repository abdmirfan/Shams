/**
 * Sun vectors for a sun-hours study.
 *
 * A sun-hours study asks, for every grid cell, "at how many of these moments
 * can the cell see the sun?". This module produces those moments: one unit
 * vector towards the sun per time sample, with the sun above the horizon,
 * plus a weight in hours so the ray caster can simply add the weights up.
 *
 * TIME CONVENTION (matches Ladybug's analysis periods; validate later, see
 * the note at the end of this comment):
 * - Times are LOCAL STANDARD TIME (Iraq: UTC+3 all year, no daylight saving),
 *   in the non-leap reference year REF_YEAR from solar/time.ts.
 * - The hour range is inclusive of whole hours, like Ladybug's
 *   AnalysisPeriod: startHour = 8, endHour = 16 covers 08:00 up to the end of
 *   the 16:00 hour. With timestep 4 the samples are 08:00, 08:15, ... 16:45.
 *   0..23 therefore covers the whole day (24 * timestep samples per day).
 * - "on-step" sampling (default, Ladybug's convention): each sample sits ON
 *   the timestep grid (hh:00, hh:15, ...) and stands for the period CENTRED
 *   on it (hh:00 stands for hh-1:52.5 .. hh:07.5 at timestep 4). Its weight
 *   is 1 / timestep hours. Ladybug's sun-path vectors for an analysis period
 *   are taken at exactly these on-the-hour/on-the-step times, and its direct
 *   sun hours are "visible vectors / timestep", which is the same thing.
 * - "mid-step" sampling (option): each sample sits in the middle of its own
 *   interval (hh:07.5, hh:22.5, ...). This is the convention Ladybug uses for
 *   hourly WEATHER data (radiation stamps hours at 0.5, 1.5, ...); it is not
 *   the sun-hours default. Offered for experiments only.
 * - A sample counts only when the apparent sun centre (NOAA refraction
 *   included) is above the horizon: altitude > 0.
 * - The day range may wrap over the new year (e.g. 1 Nov to 28 Feb), and the
 *   hour range may wrap over midnight (startHour > endHour), as in Ladybug.
 *
 * VALIDATION AGAINST LADYBUG (to do on the laptop): build the same period in
 * "LB Analysis Period" + "LB SunPath" (timestep 1 and 4) for Baghdad and
 * compare (a) the number of sun vectors and (b) the first/last vector of a
 * few days. If Ladybug's last sample of an hour range differs from ours,
 * only `sampleHours` below needs to change.
 *
 * UTC HANDLING: solar/time.ts `utcMs` builds the instant with Date.UTC(...,
 * minutes), and Date.UTC truncates fractional arguments to integers. That is
 * fine for whole minutes but would silently move mid-step samples
 * (e.g. 07.5 min). This module therefore builds the UTC instant itself in
 * plain milliseconds. sunPosition() then reads the time of day back with
 * getUTC*() including milliseconds, so it is exact.
 */
import { sunPosition, sunVector } from "../solar/noaa";
import { REF_YEAR, dayOfYear, fromDayOfYear, toModelAxes } from "../solar/time";

export type Timestep = 1 | 2 | 4 | 6;

export interface SunPeriod {
  startMonth: number; // 1-12
  startDay: number; // 1-31
  endMonth: number;
  endDay: number;
  /** First whole hour, 0-23 (default 0). */
  startHour?: number;
  /** Last whole hour, inclusive, 0-23 (default 23). */
  endHour?: number;
  /** Samples per hour (default 4). */
  timestep?: Timestep;
  /** See the module comment. Default "on-step" (Ladybug). */
  sampling?: "on-step" | "mid-step";
}

export interface SunSite {
  lat: number;
  /** Degrees, east positive. */
  lon: number;
  /** Time zone, hours east of UTC (Iraq: 3). */
  tz: number;
  /** Counter-clockwise angle from model +Y to true north (deg). Default 0. */
  northDeg?: number;
}

export interface SunVectorSet {
  count: number;
  /** Unit vectors FROM the ground TOWARDS the sun, model axes, xyz interleaved. */
  vectors: Float32Array;
  /** Hours each vector stands for (1 / timestep). */
  weights: Float32Array;
  /** Hour of year of each sample (0 = 1 Jan 00:00 local standard time). */
  hoys: Float64Array;
  /** Apparent altitude (deg) of each sample, for display and checks. */
  altitudes: Float32Array;
  timestep: Timestep;
  /** Total hours the period covers, sun up or not (days x hours). */
  periodHours: number;
}

const DAYS_IN_YEAR = 365;

/** Hours of the day (decimal, local standard time) at which the sun is sampled. */
export function sampleHours(period: SunPeriod): number[] {
  const ts = period.timestep ?? 4;
  const sh = period.startHour ?? 0;
  const eh = period.endHour ?? 23;
  if (![1, 2, 4, 6].includes(ts)) throw new RangeError(`timestep must be 1, 2, 4 or 6 (got ${ts})`);
  if (!(sh >= 0 && sh <= 23 && eh >= 0 && eh <= 23) || !Number.isInteger(sh) || !Number.isInteger(eh)) {
    throw new RangeError("startHour and endHour must be whole hours 0-23");
  }
  const hours: number[] = [];
  for (let h = sh; h <= eh; h++) hours.push(h);
  if (sh > eh) {
    // Wraps over midnight: sh..23 then 0..eh.
    for (let h = sh; h <= 23; h++) hours.push(h);
    for (let h = 0; h <= eh; h++) hours.push(h);
  }
  const shift = period.sampling === "mid-step" ? 0.5 / ts : 0;
  const out: number[] = [];
  for (const h of hours) for (let k = 0; k < ts; k++) out.push(h + k / ts + shift);
  return out;
}

/** Days of the (non-leap) year in the period, as 0-based day-of-year, wrapping over the new year. */
export function periodDays(period: SunPeriod): number[] {
  const check = (m: number, d: number) => {
    const max = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
    if (!Number.isInteger(m) || !Number.isInteger(d) || max === undefined || d < 1 || d > max) {
      throw new RangeError(`invalid date ${m}/${d} (non-leap year)`);
    }
  };
  check(period.startMonth, period.startDay);
  check(period.endMonth, period.endDay);
  const a = dayOfYear({ month: period.startMonth, day: period.startDay });
  const b = dayOfYear({ month: period.endMonth, day: period.endDay });
  const n = b >= a ? b - a + 1 : DAYS_IN_YEAR - a + b + 1;
  const days: number[] = [];
  for (let i = 0; i < n; i++) days.push((a + i) % DAYS_IN_YEAR);
  return days;
}

/** Sun vectors (sun above the horizon only) for a site and period. */
export function sunVectors(site: SunSite, period: SunPeriod): SunVectorSet {
  const ts = period.timestep ?? 4;
  const hours = sampleHours(period);
  const days = periodDays(period);
  const north = site.northDeg ?? 0;
  const vec: number[] = [], hoy: number[] = [], alt: number[] = [];
  for (const doy of days) {
    const { month, day } = fromDayOfYear(doy);
    // Local midnight of this date, expressed in UTC milliseconds.
    const midnightUtc = Date.UTC(REF_YEAR, month - 1, day) - site.tz * 3_600_000;
    for (const h of hours) {
      const p = sunPosition(midnightUtc + h * 3_600_000, site.lat, site.lon);
      if (!(p.altitude > 0)) continue;
      const v = toModelAxes(sunVector(p.altitude, p.azimuth), north);
      vec.push(v[0], v[1], v[2]);
      hoy.push(doy * 24 + h);
      alt.push(p.altitude);
    }
  }
  const count = hoy.length;
  return {
    count,
    vectors: Float32Array.from(vec),
    weights: new Float32Array(count).fill(1 / ts),
    hoys: Float64Array.from(hoy),
    altitudes: Float32Array.from(alt),
    timestep: ts,
    periodHours: days.length * (hours.length / ts),
  };
}
