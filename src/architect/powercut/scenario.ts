/**
 * Power-cut scenario: settings, the study window and the hourly AC
 * availability that EnergyPlus gets (src/energy RunOptions.availability:
 * 1 = the ideal cooling/heating may run, 0 = it is off).
 *
 * Pure functions, no DOM and no i18n (tested in node).
 *
 * Hours: index 0 = 1 January 00:00-01:00 of the climate file's (non-leap)
 * year, as everywhere in Noor (src/climate/epw.ts, src/energy/results.ts).
 * The study window never runs past 31 December: a chosen date too late in the
 * year is moved earlier (studyWindow says so), because EnergyPlus simulates
 * only the window and the days before it (RunOptions.runPeriod) and 1 January
 * does not follow 31 December in a climate file.
 */

export const HOURS = 8760;
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * How the AC is cut during the study window.
 * - daily: off every day of the window from `startHour` for `durationH` hours (a cut may run past midnight);
 * - once: off once, on the first day of the window from `startHour`, for `durationH` hours;
 * - rotation: from `startHour` of the first day, `offH` hours off then `onH` hours on, repeated to the window's end;
 * - allOff: off for the whole window (the year before it is air-conditioned as usual);
 * - freeRunning: no AC at all, in the window or the lead-in days before it (EnergyPlus free-running mode).
 */
export type CutPattern = "daily" | "once" | "rotation" | "allOff" | "freeRunning";
export const PATTERNS: CutPattern[] = ["daily", "once", "rotation", "allOff", "freeRunning"];

export interface PowerCutSettings {
  v: 1;
  /** Study window: the hottest `days`-day period of the climate file, or from a chosen date. */
  window: "hottest" | "date";
  /** Chosen start date (window "date"), 1-12 and 1-31 (clamped to the month). */
  month: number;
  day: number;
  /** Length of the study window, 1-14 days. */
  days: number;
  pattern: CutPattern;
  /** Hour the cut starts, 0-23 (local standard time of the climate file). */
  startHour: number;
  /** Length of each cut, hours ("daily": 1-24; "once": 1 to the hours left in the window after the start hour). */
  durationH: number;
  /** Rotation: hours with power, hours without, 1-24 each. */
  onH: number;
  offH: number;
  /** Program (loads, schedules, set points) and construction set for every room (src/energy/assemble.ts). */
  programId: string;
  constructionSetId: string;
  /** Operative-temperature reference levels, °C, ascending, 1-3 values within 25-50. */
  thresholds: number[];
  /** Also run the same model with the AC always available, for comparison. */
  baseline: boolean;
  /**
   * Terrain around the site, for EnergyPlus's wind speed at each surface (outside convection,
   * infiltration that depends on wind). Suburbs by default, as in Noor's other wind-based panels.
   */
  terrain: EnergyTerrain;
}

/** EnergyPlus Building terrain classes offered (Engineering Reference, Local Wind Speed Calculations). */
export const ENERGY_TERRAINS = ["country", "suburbs", "city"] as const;
export type EnergyTerrain = (typeof ENERGY_TERRAINS)[number];
export const EPLUS_TERRAIN: Record<EnergyTerrain, "Country" | "Suburbs" | "City"> = { country: "Country", suburbs: "Suburbs", city: "City" };

/** Noor's defaults: round reference levels and an example cut, not a claim about any grid's schedule. */
export const DEFAULT_THRESHOLDS = [32, 35];

export function defaultSettings(): PowerCutSettings {
  return {
    v: 1, window: "hottest", month: 7, day: 15, days: 7,
    pattern: "daily", startHour: 12, durationH: 6, onH: 4, offH: 4,
    programId: "apartment", constructionSetId: "iraq-typical",
    thresholds: [...DEFAULT_THRESHOLDS], baseline: true, terrain: "suburbs",
  };
}

/** Arabic-Indic (U+0660-0669) and Extended Arabic-Indic (U+06F0-06F9) digits to ASCII, Arabic decimal separator to ".". */
export function asciiDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) & 0xf)).replace(/\u066B/g, ".");
}

/**
 * Parses "32, 35" (Western or Arabic digits) into sorted unique thresholds within 25-50 °C (0.1 °C
 * steps, at most 3), or null when nothing usable. Only plain decimals count ("0x20", "1e1" do not).
 */
export function parseThresholds(text: string): number[] | null {
  const v = asciiDigits(text).split(/[\s,;،]+/).filter((t) => /^\d+(\.\d+)?$/.test(t)).map(Number).filter((x) => x >= 25 && x <= 50);
  const out = [...new Set(v.map((x) => Math.round(x * 10) / 10))].sort((a, b) => a - b).slice(0, 3);
  return out.length ? out : null;
}

const int = (x: unknown, lo: number, hi: number, d: number) =>
  typeof x === "number" && Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x))) : d;

/** Settings from a project file (any older or damaged value falls back to its default; undefined = defaults). */
export function normalizeSettings(s: unknown, ids: { programs?: string[]; constructionSets?: string[] } = {}): PowerCutSettings {
  const d = defaultSettings();
  const o = s && typeof s === "object" && !Array.isArray(s) ? (s as Record<string, unknown>) : {};
  const month = int(o.month, 1, 12, d.month);
  const days = int(o.days, 1, 14, d.days);
  const pattern = PATTERNS.includes(o.pattern as CutPattern) ? (o.pattern as CutPattern) : d.pattern;
  const startHour = int(o.startHour, 0, 23, d.startHour);
  // "once": the cut ends by the end of the window (no silently clipped length).
  const maxDur = pattern === "daily" ? 24 : pattern === "once" ? days * 24 - startHour : days * 24;
  const pick = (x: unknown, list: string[] | undefined, def: string) =>
    typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x) && (!list || list.includes(x)) ? x : def;
  const th = Array.isArray(o.thresholds) ? parseThresholds(o.thresholds.filter((x) => typeof x === "number").join(",")) : null;
  return {
    v: 1,
    window: o.window === "date" || o.window === "hottest" ? o.window : d.window,
    month,
    day: int(o.day, 1, MONTH_DAYS[month - 1], d.day),
    days,
    pattern,
    startHour,
    durationH: int(o.durationH, 1, maxDur, Math.min(d.durationH, maxDur)),
    onH: int(o.onH, 1, 24, d.onH),
    offH: int(o.offH, 1, 24, d.offH),
    programId: pick(o.programId, ids.programs, d.programId),
    constructionSetId: pick(o.constructionSetId, ids.constructionSets, d.constructionSetId),
    thresholds: th ?? d.thresholds,
    baseline: typeof o.baseline === "boolean" ? o.baseline : d.baseline,
    terrain: ENERGY_TERRAINS.includes(o.terrain as EnergyTerrain) ? (o.terrain as EnergyTerrain) : d.terrain,
  };
}

/** Day of the year (0-364) of a date in a non-leap year; the day is clamped to the month. */
export function dayOfYear(month: number, day: number): number {
  const m = Math.min(12, Math.max(1, Math.round(month)));
  let n = 0;
  for (let i = 0; i < m - 1; i++) n += MONTH_DAYS[i];
  return n + Math.min(MONTH_DAYS[m - 1], Math.max(1, Math.round(day))) - 1;
}

/** Month (1-12) and day (1-31) of a day of the year (taken modulo 365). */
export function dateOf(doy: number): { month: number; day: number } {
  let d = ((Math.floor(doy) % 365) + 365) % 365;
  let m = 0;
  while (d >= MONTH_DAYS[m]) d -= MONTH_DAYS[m++];
  return { month: m + 1, day: d + 1 };
}

/**
 * The hottest period: the `days` consecutive whole days (midnight to midnight, within the file's
 * year, no wrap past 31 December) with the highest mean hourly dry-bulb temperature. Missing
 * hours (NaN) are left out of a period's mean; a period with fewer than half its hours known is
 * skipped. Ties go to the earliest. Returns the first day (0-364) and the mean, °C.
 */
export function hottestPeriod(dryBulb: ArrayLike<number>, days = 7): { startDay: number; meanC: number } {
  const n = Math.min(365, Math.floor(dryBulb.length / 24));
  const len = Math.min(n, Math.max(1, Math.round(days)));
  const sums = new Float64Array(n), counts = new Int32Array(n);
  for (let d = 0; d < n; d++) {
    for (let h = 0; h < 24; h++) {
      const v = dryBulb[d * 24 + h];
      if (Number.isFinite(v)) { sums[d] += v; counts[d]++; }
    }
  }
  let best = -1, bestMean = -Infinity, s = 0, c = 0;
  for (let d = 0; d < n; d++) {
    s += sums[d]; c += counts[d];
    if (d >= len) { s -= sums[d - len]; c -= counts[d - len]; }
    if (d >= len - 1 && c >= (len * 24) / 2) {
      const m = s / c;
      if (m > bestMean) { bestMean = m; best = d - len + 1; }
    }
  }
  if (best < 0) throw new Error("The climate file has too few temperature values to find its hottest period.");
  return { startDay: best, meanC: bestMean };
}

/** The study window: first hour of the year (0-8759) and its length in hours; start + hours <= 8760. */
export interface StudyWindow {
  start: number;
  hours: number;
}

/** One period without AC, as offsets from the window's first hour: [from, to). */
export interface Cut {
  from: number;
  to: number;
  /** True when the end of the window cut this period short of the set length. */
  clipped?: boolean;
}

/** The cuts inside the window (clipped to it), in time order. */
export function cutsFor(s: Pick<PowerCutSettings, "pattern" | "startHour" | "durationH" | "onH" | "offH">, hours: number): Cut[] {
  const out: Cut[] = [];
  const add = (from: number, to: number) => { if (from < hours && to > from) out.push(to > hours ? { from, to: hours, clipped: true } : { from, to }); };
  switch (s.pattern) {
    case "allOff":
    case "freeRunning":
      add(0, hours);
      break;
    case "once":
      add(s.startHour, s.startHour + s.durationH);
      break;
    case "daily": {
      const dur = Math.min(24, s.durationH);
      for (let d = 0; d * 24 < hours; d++) add(d * 24 + s.startHour, d * 24 + s.startHour + dur);
      // A 24-hour daily cut is one continuous cut: merge touching periods.
      for (let i = out.length - 1; i > 0; i--) if (out[i - 1].to >= out[i].from) { out[i - 1] = { ...out[i - 1], ...out[i], from: out[i - 1].from }; out.splice(i, 1); }
      break;
    }
    case "rotation":
      for (let t = s.startHour; t < hours; t += s.offH + s.onH) add(t, t + s.offH);
      break;
  }
  return out;
}

/**
 * Hourly availability for the engine: 1 (AC may run) every hour of the year except the cut hours
 * of the window (0). 8760 values as the engine wants them; only the window and its lead-in days
 * are simulated, and those lead-in days keep the AC, so the building enters the window in its usual
 * air-conditioned state. Not used in "freeRunning" (the engine's free-running mode).
 */
export function buildAvailability(w: StudyWindow, cuts: Cut[]): Uint8Array {
  const a = new Uint8Array(HOURS).fill(1);
  for (const c of cuts) a.fill(0, w.start + c.from, w.start + c.to);
  return a;
}

/** Days simulated before the window so the building's mass starts from a realistic state. */
export const LEAD_IN_DAYS = 14;

/** The part of the year EnergyPlus simulates for this window (src/energy RunOptions.runPeriod). */
export const runPeriodOf = (w: StudyWindow) => ({ startDay: w.start / 24, days: w.hours / 24, leadInDays: LEAD_IN_DAYS });

/**
 * The window's slice of a year series (8760 values), copied: index 0 = the hour before the window
 * (NaN when there is none), index o + 1 = window offset o. Small, so the engine's whole-year buffers
 * are not kept alive by the result.
 */
export function sliceWindow(year: ArrayLike<number>, w: StudyWindow): Float32Array {
  const out = new Float32Array(w.hours + 1);
  out[0] = w.start > 0 ? year[w.start - 1] : NaN;
  for (let o = 0; o < w.hours; o++) out[o + 1] = year[w.start + o];
  return out;
}

/**
 * The window for these settings: the chosen date, or the hottest period of `dryBulb`. A chosen date
 * whose period would run past 31 December starts earlier instead, so it ends on 31 December
 * (`shiftedFromDay` = the day asked for).
 */
export function studyWindow(s: Pick<PowerCutSettings, "window" | "month" | "day" | "days">, dryBulb: ArrayLike<number>): StudyWindow & { hottestMeanC?: number; shiftedFromDay?: number } {
  const days = Math.min(365, Math.max(1, Math.round(s.days)));
  const hours = days * 24;
  if (s.window === "date") {
    const asked = dayOfYear(s.month, s.day);
    const day = Math.min(asked, 365 - days);
    return day === asked ? { start: day * 24, hours } : { start: day * 24, hours, shiftedFromDay: asked };
  }
  const h = hottestPeriod(dryBulb, days);
  return { start: h.startDay * 24, hours, hottestMeanC: h.meanC };
}
