/**
 * ASHRAE 169 climate zone of a site from its hourly climate file, by the definitions reproduced in
 * IECC 2021 section C301.3 and Table C301.3 (ICC free sample, research/code-packs-sources.md):
 *
 *   thermal zone (SI):  0: CDD10 > 6000          1: 5000 < CDD10 ≤ 6000      2: 3500 < CDD10 ≤ 5000
 *                       3: CDD10 ≤ 3500, HDD18 ≤ 2000      4: 2000 < HDD18 ≤ 3000      5: 3000 < HDD18 ≤ 4000
 *                       6: 4000 < HDD18 ≤ 5000            7: 5000 < HDD18 ≤ 7000      8: HDD18 > 7000
 *   (The table prints "5000 < CDD10 < 6000" for zone 1 and "CDD10 < 3500" for zones 3-5; Noor closes
 *   the gaps at exactly 6000 / 3500 with ≤, which only matters at those exact values.)
 *   marine (C): coldest-month mean between −3 and 18 °C (Noor reads "between" as strictly between), warmest-month mean < 22 °C, at least four
 *               months with a mean above 10 °C, and a dry summer (wettest winter month ≥ 3 × the
 *               driest summer month);
 *   dry (B):    not marine, and annual precipitation P (mm) < 20 (T + 14) when ≥ 70 % of it falls in
 *               the high-sun half-year, < 20 (T + 7) at 30-70 %, < 20 T at ≤ 30 % (T: annual mean °C);
 *               high-sun half-year: April-September north of the equator, October-March south;
 *   moist (A):  neither. Zones 7 and 8 carry no letter.
 *
 * Degree-days: one value per day from the day's mean temperature, taken as the mean of its 24 hourly
 * dry-bulb values (the free text does not state the daily basis; ASHRAE 169 itself is paid).
 * Precipitation: the EPW liquid precipitation depth. A year with no non-zero hour is treated as "no
 * precipitation data" (many files write 0 when it was not measured): the letter is then not determined. A typical-year file holds single months picked
 * from different years, not a 30-year normal: the letter is indicative and the result says so.
 */
import { HOURS, MONTH_START } from "../../climate/epw";

export interface ZoneResult {
  system: "ashrae169";
  cdd10: number;
  hdd18: number;
  thermal: number;
  /** null: no usable precipitation in the file (only marine can then be decided). */
  moisture: "A" | "B" | "C" | null;
  /** e.g. "1B", "4" (letter not determined), "7". */
  zone: string;
  annualMeanC: number;
  precipMm: number | null;
  /** Share of the year's precipitation in the high-sun half-year, 0-1 (null without precipitation). */
  highSunShare: number | null;
  /** The dry-climate threshold 20(T+14) / 20(T+7) / 20T, mm (null without precipitation): P below it is dry. */
  dryLimitMm: number | null;
  monthlyMeanC: number[];
}

export function thermalZone(cdd10: number, hdd18: number): number {
  if (cdd10 > 6000) return 0;
  if (cdd10 > 5000) return 1;
  if (cdd10 > 3500) return 2;
  if (hdd18 <= 2000) return 3;
  if (hdd18 <= 3000) return 4;
  if (hdd18 <= 4000) return 5;
  if (hdd18 <= 5000) return 6;
  if (hdd18 <= 7000) return 7;
  return 8;
}

/** Daily means (365) from 8760 hourly values; a day with any missing hour is NaN. */
export function dailyMeans(t: ArrayLike<number>): Float64Array {
  const d = new Float64Array(365);
  for (let i = 0; i < 365; i++) {
    let s = 0;
    for (let h = i * 24; h < i * 24 + 24; h++) s += t[h];
    d[i] = s / 24;
  }
  return d;
}

export function degreeDays(t: ArrayLike<number>): { cdd10: number; hdd18: number; days: number } {
  let cdd = 0, hdd = 0, days = 0;
  for (const m of dailyMeans(t)) {
    if (!Number.isFinite(m)) continue;
    days++;
    if (m > 10) cdd += m - 10;
    if (m < 18) hdd += 18 - m;
  }
  // Missing days are scaled up so that a file with a few gaps is not shifted a whole zone.
  const k = days ? 365 / days : NaN;
  return { cdd10: cdd * k, hdd18: hdd * k, days };
}

/**
 * @param dryBulb hourly dry-bulb, °C (8760)
 * @param rain hourly liquid precipitation depth, mm (8760), or null
 * @param lat site latitude (sign picks the high-sun half-year)
 */
export function ashrae169Zone(dryBulb: ArrayLike<number>, rain: ArrayLike<number> | null, lat: number): ZoneResult {
  if (dryBulb.length < HOURS) throw new RangeError("the climate file needs 8760 hourly values");
  const { cdd10, hdd18, days } = degreeDays(dryBulb);
  if (days < 300) throw new RangeError("too many days with missing temperatures to give a climate zone");
  const thermal = thermalZone(cdd10, hdd18);
  const monthlyMeanC: number[] = [];
  const monthlyRain: number[] = [];
  let sumT = 0, nT = 0, rainOk = !!rain, rainHours = 0;
  for (let m = 0; m < 12; m++) {
    let s = 0, n = 0, r = 0;
    for (let h = MONTH_START[m]; h < MONTH_START[m + 1]; h++) {
      const v = dryBulb[h];
      if (Number.isFinite(v)) { s += v; n++; }
      if (rain) { const p = rain[h]; if (Number.isFinite(p) && p >= 0) { r += p; rainHours++; } }
    }
    monthlyMeanC.push(n ? s / n : NaN);
    monthlyRain.push(r);
    sumT += s; nT += n;
  }
  // Fewer than 90 % of hours readable, or a year with no rain at all: many EPWs write 0 where
  // precipitation was not measured, so an all-zero year is read as "no precipitation data".
  if (rainHours < HOURS * 0.9 || !monthlyRain.some((r) => r > 0)) rainOk = false;
  const T = sumT / nT;
  const north = lat >= 0;
  const highSun = (m: number) => (north ? m >= 3 && m <= 8 : m <= 2 || m >= 9);
  const P = rainOk ? monthlyRain.reduce((a, b) => a + b, 0) : null;
  const share = P != null && P > 0 ? monthlyRain.reduce((a, r, m) => a + (highSun(m) ? r : 0), 0) / P : P === 0 ? 0 : null;
  // Marine (C), items 3.1-3.4.
  const cold = Math.min(...monthlyMeanC), warm = Math.max(...monthlyMeanC);
  const over10 = monthlyMeanC.filter((x) => x > 10).length;
  let marine = cold > -3 && cold < 18 && warm < 22 && over10 >= 4;
  if (marine) {
    if (!rainOk) marine = false; // the dry-summer test needs rain: left undecided below
    else {
      const summer = monthlyRain.filter((_, m) => highSun(m)), winter = monthlyRain.filter((_, m) => !highSun(m));
      // The wettest cold-season month must actually be wet (0 ≥ 3 × 0 is no dry summer).
      marine = Math.max(...winter) > 0 && Math.max(...winter) >= 3 * Math.min(...summer);
    }
  }
  let moisture: ZoneResult["moisture"] = null;
  const dryLimitMm = P != null && share != null ? (share >= 0.7 ? 20 * (T + 14) : share > 0.3 ? 20 * (T + 7) : 20 * T) : null;
  if (marine) moisture = "C";
  else if (P != null && dryLimitMm != null) moisture = P < dryLimitMm ? "B" : "A";
  const zone = thermal >= 7 ? String(thermal) : `${thermal}${moisture ?? ""}`;
  return { system: "ashrae169", cdd10, hdd18, thermal, moisture, zone, annualMeanC: T, precipMm: P, highSunShare: share, dryLimitMm, monthlyMeanC };
}

/** Whether a zone list (e.g. ["1B", "2A", "7"]) covers a resolved zone; letterless results match by number. */
export function zoneMatches(list: readonly string[], z: ZoneResult): boolean {
  return list.some((s) => (z.thermal >= 7 || z.moisture == null ? Number(s[0]) === z.thermal : s === z.zone));
}
