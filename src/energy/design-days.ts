/**
 * Design-day conditions for EnergyPlus sizing, from a climate file's hourly
 * data. Noor's ERA5 climate files carry no DESIGN CONDITIONS line, so the
 * values are computed here with ASHRAE's definitions (Handbook of
 * Fundamentals, ch. 14), applied to the one typical year in the file:
 *
 * - heating: the 99.6 % dry-bulb (0.4 % of hours are colder), with the mean
 *   wind speed of the hours near it; saturated air, no sun;
 * - cooling: the 0.4 % dry-bulb (0.4 % of hours are warmer) with its mean
 *   coincident wet-bulb (hours within ±1 K of it), on the 21st of the warmest
 *   month, with that month's mean daily dry-bulb range; clear sky.
 *
 * ASHRAE uses many years of data; one typical year gives close but not equal
 * values. This only sizes the ideal-loads system (its capacity and air flow
 * limits); the annual run itself uses every hour of the climate file.
 */
import type { EpwData } from "../climate/epw";
import { wFromPw, wetBulb, satPressure } from "../climate/psychro";

export interface DesignConditions {
  /** Where the numbers come from (shown in the run log and on the Methods page). */
  method: "typical-year-ashrae-percentiles";
  heating: { month: number; dryBulb: number; wind: number; pressure: number };
  cooling: { month: number; dryBulb: number; wetBulb: number; range: number; wind: number; pressure: number };
}

const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);

/** Value with fraction `f` of the hours below it (sorted copy; nearest-rank). */
function percentile(values: ArrayLike<number>, f: number): number {
  const s = Float64Array.from(values).sort();
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(f * s.length) - 1))];
}

export function designConditions(epw: EpwData): DesignConditions {
  const n = epw.dryBulb.length;
  if (n < 8760) throw new Error("design conditions need a full year of hours");
  const db = epw.dryBulb, dp = epw.dewPoint, p = epw.pressure, ws = epw.windSpeed;
  const monthMean = Array.from({ length: 12 }, (_, m) => mean(Array.from({ length: n }, (_, i) => i).filter((i) => epw.month[i] === m + 1).map((i) => db[i])));
  const warm = monthMean.indexOf(Math.max(...monthMean)) + 1;
  const cold = monthMean.indexOf(Math.min(...monthMean)) + 1;
  const heatDb = percentile(db, 0.004);
  const coolDb = percentile(db, 0.996);
  const near = (t: number) => Array.from({ length: n }, (_, i) => i).filter((i) => Math.abs(db[i] - t) <= 1);
  const wb = (i: number) => wetBulb(db[i], wFromPw(satPressure(dp[i]), p[i]), p[i]);
  // Mean daily range of the warmest month.
  const ranges: number[] = [];
  for (let d = 0; d < n / 24; d++) {
    const h0 = d * 24;
    if (epw.month[h0] !== warm) continue;
    const day = Array.from(db.subarray(h0, h0 + 24));
    ranges.push(Math.max(...day) - Math.min(...day));
  }
  const pMean = mean(Array.from(p));
  return {
    method: "typical-year-ashrae-percentiles",
    heating: { month: cold, dryBulb: heatDb, wind: mean(near(heatDb).map((i) => ws[i])), pressure: pMean },
    cooling: { month: warm, dryBulb: coolDb, wetBulb: mean(near(coolDb).map(wb)), range: mean(ranges), wind: mean(near(coolDb).map((i) => ws[i])), pressure: pMean },
  };
}
