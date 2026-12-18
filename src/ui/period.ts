import type { SkyPeriod } from "../analysis/sky";
import { t } from "../i18n";
import { h } from "./dom";

/** True when the custom period starts after it ends in the year, so it runs over New Year. */
export function periodWraps(p: { startMonth: number; startDay: number; endMonth: number; endDay: number }): boolean {
  return p.startMonth * 100 + p.startDay > p.endMonth * 100 + p.endDay;
}

/** Days per month in the non-leap year the sun analyses use. */
export const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Clamps the start and end day of a custom period to their month ("31 Apr" becomes 30 Apr). Returns a copy. */
export function clampPeriodDays<T extends { startMonth: number; startDay: number; endMonth: number; endDay: number }>(p: T): T {
  const cap = (m: number, d: number) => Math.max(1, Math.min(d, MONTH_DAYS[m - 1] ?? 31));
  return { ...p, startDay: cap(p.startMonth, p.startDay), endDay: cap(p.endMonth, p.endDay) };
}

// ------------------------------------------------------------------ radiation-style period picker
// The period choice of the Radiation panel (presets, one month, custom dates and hours), shared
// with the Sky & radiation domes panel. Words come from t().radiation.

export type PeriodPreset = "year" | "summer" | "hotSeason" | "winter" | "month" | "custom";
export interface PeriodChoice { preset: PeriodPreset; month: number; custom: Required<SkyPeriod> }

const PRESETS: PeriodPreset[] = ["year", "summer", "hotSeason", "winter", "month", "custom"];

export function defaultPeriodChoice(): PeriodChoice {
  return { preset: "year", month: 7, custom: { startMonth: 6, startDay: 1, endMonth: 8, endDay: 31, startHour: 0, endHour: 23 } };
}

/** Saved choice (any junk) to a valid one. */
export function cleanPeriodChoice(raw: unknown): PeriodChoice {
  const d = defaultPeriodChoice();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const int = (v: unknown, lo: number, hi: number, f: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : f);
  const c = (o.custom && typeof o.custom === "object" ? o.custom : {}) as Record<string, unknown>;
  return {
    preset: PRESETS.includes(o.preset as PeriodPreset) ? (o.preset as PeriodPreset) : d.preset,
    month: int(o.month, 1, 12, d.month),
    custom: {
      startMonth: int(c.startMonth, 1, 12, d.custom.startMonth), startDay: int(c.startDay, 1, 31, d.custom.startDay),
      endMonth: int(c.endMonth, 1, 12, d.custom.endMonth), endDay: int(c.endDay, 1, 31, d.custom.endDay),
      startHour: int(c.startHour, 0, 23, d.custom.startHour), endHour: int(c.endHour, 0, 23, d.custom.endHour),
    },
  };
}

/** The period of a choice, days clamped to their months. */
export function periodOf(c: PeriodChoice): Required<SkyPeriod> {
  let p: Required<SkyPeriod>;
  if (c.preset === "custom") p = { ...c.custom };
  else if (c.preset === "month") p = { startMonth: c.month, startDay: 1, endMonth: c.month, endDay: MONTH_DAYS[c.month - 1], startHour: 0, endHour: 23 };
  else if (c.preset === "summer") p = { startMonth: 6, startDay: 1, endMonth: 8, endDay: 31, startHour: 0, endHour: 23 };
  else if (c.preset === "hotSeason") p = { startMonth: 5, startDay: 1, endMonth: 9, endDay: 30, startHour: 0, endHour: 23 };
  else if (c.preset === "winter") p = { startMonth: 12, startDay: 1, endMonth: 2, endDay: 28, startHour: 0, endHour: 23 };
  else p = { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, startHour: 0, endHour: 23 };
  return clampPeriodDays(p);
}

/** "Whole year", "Jul", "1 Jun – 31 Aug · 07:00–16:59" in the UI language. */
export function periodText(p: Required<SkyPeriod>): string {
  const L = t();
  const M = L.months;
  const whole = p.startDay === 1 && p.endDay === MONTH_DAYS[p.endMonth - 1];
  let dates: string;
  if (p.startMonth === 1 && p.endMonth === 12 && whole) dates = L.radiation.presets.year;
  else if (p.startMonth === p.endMonth && whole) dates = M[p.startMonth - 1];
  else dates = `${p.startDay} ${M[p.startMonth - 1]} – ${p.endDay} ${M[p.endMonth - 1]}`;
  const hours = p.startHour === 0 && p.endHour === 23 ? "" : ` · ${String(p.startHour).padStart(2, "0")}:00–${String(p.endHour).padStart(2, "0")}:59`;
  return `${dates}${hours}`;
}

/** The picker: preset select, month or custom fields. `changed` runs after every change (mark dirty, rerender). */
export function periodFields(c: PeriodChoice, disabled: boolean, changed: () => void): HTMLElement[] {
  const L = t(), T = L.radiation;
  const sel = <V extends string | number>(value: V, choices: [V, string][], f: (v: V) => void) => h("select", {
    class: "rad-select", disabled,
    onchange: (e: Event) => { const raw = (e.target as HTMLSelectElement).value; f((typeof value === "number" ? Number(raw) : raw) as V); changed(); },
  }, ...choices.map(([v, label]) => h("option", { value: String(v), selected: v === value }, label)));
  const out: HTMLElement[] = [h("label", { class: "field" }, T.period, sel(c.preset, PRESETS.map((id) => [id, T.presets[id]] as [PeriodPreset, string]), (v) => (c.preset = v)))];
  if (c.preset === "month") out.push(h("label", { class: "field" }, T.month, sel(c.month, L.months.map((m, i) => [i + 1, m] as [number, string]), (v) => (c.month = v))));
  if (c.preset === "custom") {
    const k = c.custom;
    const monthSel = (key: "startMonth" | "endMonth") => sel(k[key], L.months.map((m, i) => [i + 1, m] as [number, string]), (v) => (k[key] = v));
    const num = (key: "startDay" | "endDay" | "startHour" | "endHour", min: number, max: number) => h("input", {
      type: "number", min: String(min), max: String(max), value: String(k[key]), class: "num", disabled,
      onchange: (e: Event) => {
        const v = Math.round(Number((e.target as HTMLInputElement).value));
        if (Number.isFinite(v)) k[key] = Math.min(Math.max(v, min), max);
        changed();
      },
    });
    out.push(h("div", { class: "custom-period" },
      h("div", { class: "field" }, h("span", {}, T.from), h("span", { class: "pair" }, num("startDay", 1, 31), monthSel("startMonth"))),
      h("div", { class: "field" }, h("span", {}, T.to), h("span", { class: "pair" }, num("endDay", 1, 31), monthSel("endMonth"))),
      h("div", { class: "field" }, h("span", {}, T.hours), h("span", { class: "pair" }, num("startHour", 0, 23), "–", num("endHour", 0, 23))),
      ...(periodWraps(k) ? [h("p", { class: "muted small", role: "note" }, T.wrapsNote)] : []),
      h("p", { class: "muted small" }, T.hourNote),
    ));
  }
  return out;
}
