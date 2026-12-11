/**
 * Sun samples for the shading designer and the period performance numbers.
 *
 * Two kinds of samples:
 * - cut-off samples: dense (default every 10 min), both ends of the daily
 *   window included, in SOLAR or clock time; used to size a device so the
 *   glass is fully shaded for every sun position of the period;
 * - hourly climate samples: one per EPW record (record i covers clock hour
 *   i..i+1, sun at its middle, as Ladybug and EnergyPlus read EPW files), used
 *   for the beam-radiation numbers.
 */
import { sunPosition, sunVector } from "../../solar/noaa";
import { REF_YEAR, fromDayOfYear, solarOffsetMinutes, toModelAxes } from "../../solar/time";
import { periodDays } from "../../analysis/sunvectors";
import type { Vec3, WindowFrame } from "./frame";
import { toLocalDir } from "./frame";
import type { Element } from "./devices";
import { coverageLocal } from "./coverage";

export interface Site {
  lat: number;
  lon: number;
  tz: number;
  /** Counter-clockwise angle from model +Y to true north (deg); 0 for typed-in windows. */
  northDeg?: number;
}

export interface CutoffPeriod {
  startMonth: number;
  startDay: number;
  endMonth: number;
  endDay: number;
  /** Daily window, decimal hours, both ends included. */
  startHour: number;
  endHour: number;
  /** "solar" (default) = apparent solar time; "clock" = local standard time. */
  timeBase?: "solar" | "clock";
  /** Minutes between samples (default 10). */
  stepMinutes?: number;
}

/** Research default (urban-analysis-part2 §4.1): 1 May - 30 Sep, 09:00-17:00 solar time. */
export const DEFAULT_CUTOFF: CutoffPeriod = { startMonth: 5, startDay: 1, endMonth: 9, endDay: 30, startHour: 9, endHour: 17, timeBase: "solar", stepMinutes: 10 };
/** Winter period for "winter sun kept": 1 Dec - 28 Feb, whole day. */
export const DEFAULT_WINTER: CutoffPeriod = { startMonth: 12, startDay: 1, endMonth: 2, endDay: 28, startHour: 0, endHour: 24, timeBase: "clock", stepMinutes: 10 };

export interface SunSample {
  /** Unit vector towards the sun, in the site's model axes. */
  vec: Vec3;
  /** Hour of year, local standard clock time. */
  hoy: number;
  /** Day of year (0-364) and hour of the day in the period's own time base (solar or clock), for labels. */
  doy?: number;
  hour?: number;
  altitude: number;
  azimuth: number;
}

export function cutoffSamples(site: Site, p: CutoffPeriod): SunSample[] {
  const step = (p.stepMinutes ?? 10) / 60;
  if (!(step > 0)) throw new RangeError("stepMinutes must be > 0");
  if (!(p.endHour >= p.startHour && p.startHour >= 0 && p.endHour <= 24)) throw new RangeError("daily window must be within 0-24 h and end after it starts");
  const out: SunSample[] = [];
  const north = site.northDeg ?? 0;
  for (const doy of periodDays({ startMonth: p.startMonth, startDay: p.startDay, endMonth: p.endMonth, endDay: p.endDay })) {
    const md = fromDayOfYear(doy);
    const shift = p.timeBase === "clock" ? 0 : solarOffsetMinutes(md, site.lon, site.tz) / 60;
    const midnight = Date.UTC(REF_YEAR, md.month - 1, md.day) - site.tz * 3_600_000;
    const n = Math.floor((p.endHour - p.startHour) / step + 1e-9);
    for (let k = 0; k <= n; k++) {
      const hour = p.startHour + k * step, clock = hour - shift;
      const pos = sunPosition(midnight + clock * 3_600_000, site.lat, site.lon);
      if (!(pos.altitude > 0)) continue;
      out.push({ vec: toModelAxes(sunVector(pos.altitude, pos.azimuth), north), hoy: doy * 24 + clock, doy, hour, altitude: pos.altitude, azimuth: pos.azimuth });
    }
  }
  return out;
}

export interface CutoffCheck {
  /** Samples with the sun in front of the glass. */
  front: number;
  /** Largest sunlit fraction over the samples (0 = fully shaded for the whole period). */
  worst: number;
  /** The sample where it happens (null when never sunlit). */
  worstSample: SunSample | null;
  /** Share of front samples with any sun on the glass (sunlit > SHADED_TOL, the sizing goal's tolerance). */
  sunlitShare: number;
}

/**
 * A sample counts as fully shaded when its sunlit fraction of the glass is at most this (float
 * noise of the exact coverage). The same tolerance is the sizing goal ("0 % sunlit", sizing.ts)
 * and the "fully shaded at x % of the sun positions" count, so the two never disagree (review A6.1).
 */
export const SHADED_TOL = 1e-9;

export function checkCutoff(frame: WindowFrame, elements: Element[], samples: SunSample[]): CutoffCheck {
  let front = 0, worst = 0, worstSample: SunSample | null = null, lit = 0;
  for (const s of samples) {
    const c = coverageLocal(elements, toLocalDir(frame, s.vec), frame.width, frame.height);
    if (!c.front) continue;
    front++;
    if (c.sunlit > SHADED_TOL) lit++;
    if (c.sunlit > worst) { worst = c.sunlit; worstSample = s; }
  }
  return { front, worst, worstSample, sunlitShare: front ? lit / front : 0 };
}

/** Hourly beam radiation on the glass over a set of EPW hours. */
export interface BeamResult {
  /** Hours counted (in the period, sun up). */
  hours: number;
  /** Direct beam on the glass without the device (kWh/m2 of glass). */
  unshaded: number;
  /** Direct beam reaching the glass with the device (kWh/m2). */
  shaded: number;
  /** 1 - shaded / unshaded (0 when there is no beam). */
  blocked: number;
  /** Sun-hours on the glass, area-averaged, without / with the device. */
  sunHoursUnshaded: number;
  sunHoursShaded: number;
}

/** Which EPW hours (0-8759) belong to a period, judged at each record's mid-hour. */
export function periodHours(site: Site, p: CutoffPeriod): Uint8Array {
  const mask = new Uint8Array(8760);
  for (const doy of periodDays({ startMonth: p.startMonth, startDay: p.startDay, endMonth: p.endMonth, endDay: p.endDay })) {
    const shift = p.timeBase === "clock" ? 0 : solarOffsetMinutes(fromDayOfYear(doy), site.lon, site.tz) / 60;
    for (let h = 0; h < 24; h++) {
      const t = h + 0.5 + shift;
      if (t >= p.startHour && t <= p.endHour) mask[doy * 24 + h] = 1;
    }
  }
  return mask;
}

/**
 * Beam radiation through the device for the hours where weight[h] != 0.
 * dni: EPW direct normal irradiance (Wh/m2 per hour), 8760 values.
 */
export function beamOnGlass(frame: WindowFrame, elements: Element[], site: Site, dni: ArrayLike<number>, include: ArrayLike<number>): BeamResult {
  let hours = 0, un = 0, sh = 0, shu = 0, shs = 0;
  const north = site.northDeg ?? 0;
  for (let h = 0; h < 8760; h++) {
    if (!include[h]) continue;
    const doy = Math.floor(h / 24);
    const md = fromDayOfYear(doy);
    const utc = Date.UTC(REF_YEAR, md.month - 1, md.day) - site.tz * 3_600_000 + ((h % 24) + 0.5) * 3_600_000;
    const pos = sunPosition(utc, site.lat, site.lon);
    if (!(pos.altitude > 0)) continue;
    hours++;
    const c = coverageLocal(elements, toLocalDir(frame, toModelAxes(sunVector(pos.altitude, pos.azimuth), north)), frame.width, frame.height);
    if (!c.front) continue;
    shu += 1; shs += c.sunlit;
    const d = Number(dni[h]);
    if (!(d > 0)) continue;
    un += (d * c.cosIncidence) / 1000;
    sh += (d * c.cosIncidence * c.sunlit) / 1000;
  }
  return { hours, unshaded: un, shaded: sh, blocked: un > 0 ? 1 - sh / un : 0, sunHoursUnshaded: shu, sunHoursShaded: shs };
}

/** Hours with outdoor dry-bulb above (mode "hot") or below ("cool") a threshold. */
export function temperatureHours(dryBulb: ArrayLike<number>, threshold: number, mode: "hot" | "cool"): Uint8Array {
  const m = new Uint8Array(8760);
  for (let h = 0; h < 8760; h++) {
    const t = Number(dryBulb[h]);
    if (Number.isFinite(t) && (mode === "hot" ? t > threshold : t < threshold)) m[h] = 1;
  }
  return m;
}
