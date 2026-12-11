/**
 * Overheating metrics of one room from its hourly operative temperature.
 *
 * 1. Fixed-threshold exposure (Noor's own report, no standard behind it): for each
 *    threshold (default 26, 28, 30, 32 °C operative, user-editable) the counted hours
 *    above it (T > threshold), the degree-hours Σ(T − threshold) over those hours,
 *    and the longest run of consecutive counted hours above it. An hour that is not
 *    counted (unoccupied, or outside the period) ends a run.
 *
 * 2. CIBSE TM52:2013 section 6.1.2 (free-running non-domestic rooms), assessed over
 *    occupied hours 1 May to 30 September, ΔT = Top − Tmax rounded to the nearest
 *    whole degree, Tmax for Category II (adaptive.ts):
 *      Criterion 1 (hours of exceedance): hours with ΔT ≥ 1 K ≤ 3 % of occupied hours.
 *      Criterion 2 (daily weighted exceedance): We = Σ hours × ΔT over hours with ΔT > 0,
 *                  We ≤ 6 in every day.
 *      Criterion 3 (upper limit): ΔT shall not exceed 4 K (fails at a rounded ΔT above 4).
 *    A room that fails two or more criteria is classed as overheating.
 *    Applicability: only hours whose running mean lies in 10–30 °C are assessed
 *    (the running mean is constant over a day, so whole days drop out). The hours left
 *    out are reported. Noor's own rules (not in TM52; urban-analysis-part2.md §4.2.6):
 *      - more than 20 % of the assessed hours left out: no verdict at all ("not applicable");
 *      - any left-out hour on a day with a running mean above 30 °C: no PASS. Those are the
 *        hottest days, so a pass over the cooler rest of the season would be misleading; the
 *        criteria are shown for information only. A fail stands (it happens on the cooler
 *        days already). Days left out for a running mean below 10 °C are harmless.
 *    Criterion 1's 3 % is taken over the assessed (valid) hours, as IES VE reads TM52
 *    ("3 % of available hours").
 *
 * 3. CIBSE TM59:2017 (homes):
 *      (a) living rooms, kitchens, bedrooms: TM52 criterion 1 (Category II), same
 *          applicability rule as above.
 *      (b) bedrooms: operative temperature above 26 °C for no more than 1 % of the
 *          annual hours 22:00–07:00 (3285 h; 33 h or more fails). A fixed threshold:
 *          always applicable.
 */
import { adaptiveValid, tMax, type Category } from "./adaptive";

export const HOURS = 8760;
/** 1 May 00:00 and 1 October 00:00 as hour indices of a non-leap year. */
export const MAY1 = 120 * 24;
export const OCT1 = 273 * 24;
export const inMayToSep = (h: number) => h >= MAY1 && h < OCT1;

/** Share of assessed hours outside the method's range above which no pass is shown. */
export const MAX_OUTSIDE_SHARE = 0.2;
export const TM52_C1_SHARE = 0.03;
export const TM52_C2_MAX = 6;
export const TM52_C3_MAX = 4;
export const TM59B_LIMIT_C = 26;
/** 1 % of 3285 night hours = 32.85: 33 hours or more fail. */
export const TM59B_MAX_HOURS = 32;

export type HourSet = "occupied" | "all";
export type Period = "year" | "mayToSep";

export interface ExposureRow {
  threshold: number;
  hours: number;
  degreeHours: number;
  longestRun: number;
  /** Hour index where the longest run starts, -1 when none. */
  longestRunStart: number;
}

export interface Exposure {
  /** Hours counted (the denominator). */
  counted: number;
  rows: ExposureRow[];
  maxTemp: number;
}

/** Which hours count for the fixed-threshold exposure. */
export function countedMask(occupied: ArrayLike<number> | null, hours: HourSet, period: Period): Uint8Array {
  const m = new Uint8Array(HOURS);
  for (let h = 0; h < HOURS; h++) {
    if (period === "mayToSep" && !inMayToSep(h)) continue;
    if (hours === "occupied" && occupied && !occupied[h]) continue;
    m[h] = 1;
  }
  return m;
}

export function exposure(top: ArrayLike<number>, counted: ArrayLike<number>, thresholds: number[]): Exposure {
  let n = 0, maxT = -Infinity;
  for (let h = 0; h < HOURS; h++) if (counted[h] && Number.isFinite(top[h])) { n++; if (top[h] > maxT) maxT = top[h]; }
  const rows = thresholds.map((t) => {
    let hours = 0, dh = 0, run = 0, best = 0, start = -1, bestStart = -1;
    for (let h = 0; h < HOURS; h++) {
      const v = top[h];
      if (counted[h] && Number.isFinite(v) && v > t) {
        hours++; dh += v - t;
        if (run === 0) start = h;
        run++;
        if (run > best) { best = run; bestStart = start; }
      } else run = 0;
    }
    return { threshold: t, hours, degreeHours: dh, longestRun: best, longestRunStart: bestStart };
  });
  return { counted: n, rows, maxTemp: n ? maxT : NaN };
}

export type Applicability = "applicable" | "partial" | "notApplicable";

export interface Tm52Result {
  category: Category;
  /** Occupied hours 1 May–30 Sep. */
  assessed: number;
  /** ...of which the running mean was within 10–30 °C (the hours the criteria use). */
  valid: number;
  /** assessed − valid, and their share of assessed. */
  outside: number;
  outsideShare: number;
  /** Left-out hours on days with a running mean above 30 °C (the hottest days). */
  outsideHot: number;
  applicability: Applicability;
  /** null when no hour is valid. */
  c1: { hours: number; limit: number; pass: boolean } | null;
  c2: { maxDaily: number; daysOver: number; worstDay: number; pass: boolean } | null;
  c3: { hours: number; maxDelta: number; pass: boolean } | null;
  /** Criteria failed (0-3) over the valid hours. */
  failed: number;
  /**
   * pass / fail over valid hours; "none" when the method does not apply, or when hot days were
   * left out and the valid hours would pass (no pass is shown then: information only).
   */
  verdict: "pass" | "fail" | "none";
}

const round = (x: number) => Math.round(x);

/**
 * The criteria limits as numbers, so a code pack with verified CIBSE rows can supply them
 * (src/architect/codepacks/bind.ts); the defaults are the constants above.
 */
export interface Tm52Limits { c1Share: number; c2Max: number; c3Max: number }
export const TM52_DEFAULT_LIMITS: Tm52Limits = { c1Share: TM52_C1_SHARE, c2Max: TM52_C2_MAX, c3Max: TM52_C3_MAX };
export interface Tm59bLimits { limitC: number; maxHours: number }
export const TM59B_DEFAULT_LIMITS: Tm59bLimits = { limitC: TM59B_LIMIT_C, maxHours: TM59B_MAX_HOURS };

/** CIBSE TM52 criteria over the hours where the adaptive limit is defined. */
export function tm52(top: ArrayLike<number>, occupied: ArrayLike<number> | null, trm: ArrayLike<number>, category: Category = "II", L: Tm52Limits = TM52_DEFAULT_LIMITS): Tm52Result {
  let assessed = 0, valid = 0, hot = 0, c1 = 0, c3 = 0, maxDelta = -Infinity;
  const daily = new Float64Array(365);
  const dayValid = new Uint8Array(365);
  for (let h = MAY1; h < OCT1; h++) {
    if (occupied && !occupied[h]) continue;
    if (!Number.isFinite(top[h])) continue;
    assessed++;
    if (!adaptiveValid(trm[h])) { if (trm[h] > 30) hot++; continue; }
    valid++;
    const d = round(top[h] - tMax(trm[h], category));
    const day = Math.floor(h / 24);
    dayValid[day] = 1;
    if (d >= 1) c1++;
    if (d > 0) daily[day] += d;
    if (d > L.c3Max) c3++;
    if (d > maxDelta) maxDelta = d;
  }
  const outside = assessed - valid;
  const outsideShare = assessed ? outside / assessed : 0;
  const applicability: Applicability = assessed === 0 || outsideShare > MAX_OUTSIDE_SHARE ? "notApplicable" : outside > 0 ? "partial" : "applicable";
  if (!valid) return { category, assessed, valid, outside, outsideShare, outsideHot: hot, applicability: "notApplicable", c1: null, c2: null, c3: null, failed: 0, verdict: "none" };
  let maxDaily = 0, daysOver = 0, worstDay = -1;
  for (let d = 0; d < 365; d++) {
    if (!dayValid[d]) continue;
    if (daily[d] > L.c2Max) daysOver++;
    if (daily[d] > maxDaily) { maxDaily = daily[d]; worstDay = d; }
  }
  const limit = L.c1Share * valid;
  const r1 = { hours: c1, limit, pass: c1 <= limit };
  const r2 = { maxDaily, daysOver, worstDay, pass: daysOver === 0 };
  const r3 = { hours: c3, maxDelta, pass: c3 === 0 };
  const failed = [r1, r2, r3].filter((c) => !c.pass).length;
  // Outside the method's range no verdict is given, pass or fail: the criteria over the valid
  // hours are shown as information only.
  // With the hottest days left out, a pass would be a pass over the cooler days only: none is given.
  const verdict = applicability === "notApplicable" ? "none" : failed >= 2 ? "fail" : hot > 0 ? "none" : "pass";
  return { category, assessed, valid, outside, outsideShare, outsideHot: hot, applicability, c1: r1, c2: r2, c3: r3, failed, verdict };
}

export interface Tm59bResult { nightHours: number; hoursOver: number; maxHours: number; pass: boolean }

/** TM59 criterion (b): bedroom above 26 °C between 22:00 and 07:00, all year. */
export function tm59b(top: ArrayLike<number>, L: Tm59bLimits = TM59B_DEFAULT_LIMITS): Tm59bResult {
  let n = 0, over = 0;
  for (let h = 0; h < HOURS; h++) {
    const hod = h % 24;
    if (hod < 22 && hod >= 7) continue;
    if (!Number.isFinite(top[h])) continue;
    n++;
    if (top[h] > L.limitC) over++;
  }
  return { nightHours: n, hoursOver: over, maxHours: L.maxHours, pass: over <= L.maxHours };
}

/** The site's running mean over 1 May–30 Sep: why TM52 does or does not apply here. */
export interface SiteApplicability {
  /** Days 1 May–30 Sep (153). */
  days: number;
  daysAbove: number;
  daysBelow: number;
  maxTrm: number;
  minTrm: number;
  /** First and last day (0-364) above the upper bound, -1 when none. */
  firstAbove: number;
  lastAbove: number;
  /** Mean running mean per month May..Sep. */
  monthly: number[];
}

export function siteApplicability(trm: ArrayLike<number>): SiteApplicability {
  let days = 0, above = 0, below = 0, max = -Infinity, min = Infinity, first = -1, last = -1;
  const sums = [0, 0, 0, 0, 0], counts = [0, 0, 0, 0, 0];
  const monthStart = [120, 151, 181, 212, 243, 273];
  for (let d = 120; d < 273; d++) {
    const v = trm[d * 24];
    if (!Number.isFinite(v)) continue;
    days++;
    if (v > max) max = v;
    if (v < min) min = v;
    if (v > 30) { above++; if (first < 0) first = d; last = d; }
    if (v < 10) below++;
    const m = monthStart.findIndex((s, i) => d >= s && d < monthStart[i + 1]);
    sums[m] += v; counts[m]++;
  }
  return { days, daysAbove: above, daysBelow: below, maxTrm: max, minTrm: min, firstAbove: first, lastAbove: last, monthly: sums.map((s, i) => (counts[i] ? s / counts[i] : NaN)) };
}
