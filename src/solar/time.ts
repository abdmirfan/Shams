/** Date/time handling for the shared time bar. Iraq uses UTC+3 all year. */
import { sunPosition, sunVector, type SunPosition } from "./noaa";

/** A non-leap reference year: sun positions change by far less than 0.01 deg between years. */
export const REF_YEAR = 2026;
const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export interface Moment {
  month: number; // 1-12
  day: number; // 1-31
  minutes: number; // local standard time, 0-1439
}

export function utcMs(m: Moment, tz: number) {
  return Date.UTC(REF_YEAR, m.month - 1, m.day, 0, m.minutes) - tz * 3600000;
}

export function dayOfYear(m: Pick<Moment, "month" | "day">) {
  let d = m.day - 1;
  for (let i = 0; i < m.month - 1; i++) d += DAYS[i];
  return d; // 0-364
}

export function fromDayOfYear(doy: number): { month: number; day: number } {
  let d = ((Math.round(doy) % 365) + 365) % 365;
  for (let i = 0; i < 12; i++) {
    if (d < DAYS[i]) return { month: i + 1, day: d + 1 };
    d -= DAYS[i];
  }
  return { month: 12, day: 31 };
}

export function hhmm(hours: number) {
  if (!Number.isFinite(hours)) return "—";
  const total = Math.round(hours * 60);
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export interface SunState extends SunPosition {
  /** Unit vector towards the sun in TRUE-north axes (x east, y north, z up). */
  vector: [number, number, number];
  up: boolean;
}

export function sunAt(m: Moment, lat: number, lon: number, tz: number): SunState {
  const p = sunPosition(utcMs(m, tz), lat, lon);
  return { ...p, vector: sunVector(p.altitude, p.azimuth), up: p.altitude > 0 };
}

/**
 * Rotate a true-north vector into model axes. northDeg follows Rhino/Ladybug:
 * the counter-clockwise angle from the model's +Y axis to true north.
 */
export function toModelAxes(v: [number, number, number], northDeg: number): [number, number, number] {
  const a = (northDeg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]];
}
