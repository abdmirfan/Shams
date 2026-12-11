/** Settings of the overheating check (saved under ProjectState.analyses). */
import type { Category } from "./adaptive";
import type { HourSet, Period } from "./criteria";

export interface OverheatingSettings {
  v: 1;
  /** Fixed operative-temperature thresholds, °C, ascending, 1-8 values. */
  thresholds: number[];
  hours: HourSet;
  period: Period;
  /** TM52 category (TM52 and TM59 use II). */
  category: Category;
}

export const DEFAULT_THRESHOLDS = [26, 28, 30, 32];

export function defaultSettings(): OverheatingSettings {
  return { v: 1, thresholds: [...DEFAULT_THRESHOLDS], hours: "occupied", period: "year", category: "II" };
}

/** Parses "26, 28 30;32" into sorted unique thresholds within 10-60 °C, or null when nothing usable. */
export function parseThresholds(text: string): number[] | null {
  const v = text.split(/[\s,;،]+/).filter(Boolean).map(Number).filter((x) => Number.isFinite(x) && x >= 10 && x <= 60);
  const out = [...new Set(v.map((x) => Math.round(x * 10) / 10))].sort((a, b) => a - b).slice(0, 8);
  return out.length ? out : null;
}

export function normalizeSettings(s: unknown): OverheatingSettings {
  const d = defaultSettings();
  const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
  const th = Array.isArray(o.thresholds) ? parseThresholds(o.thresholds.join(",")) : null;
  return {
    v: 1,
    thresholds: th ?? d.thresholds,
    hours: o.hours === "all" || o.hours === "occupied" ? o.hours : d.hours,
    period: o.period === "year" || o.period === "mayToSep" ? o.period : d.period,
    category: o.category === "I" || o.category === "II" || o.category === "III" ? o.category : d.category,
  };
}
