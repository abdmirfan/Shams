/**
 * The overheating report: one entry per room (fixed-threshold exposure, TM52 or TM59)
 * and the site's running-mean numbers that decide where TM52/TM59 apply.
 * Pure (no DOM): the panel and tests read the same object.
 */
import { CATEGORY_UPPER, tMax, adaptiveValid } from "./adaptive";
import { type OverheatingInput, type RoomRole, runningMeanFor } from "./adapter";
import { countedMask, exposure, siteApplicability, tm52, tm59b, type Exposure, type SiteApplicability, type Tm52Result, type Tm59bResult, HOURS } from "./criteria";
import type { OverheatingSettings } from "./settings";
import { TM52_DEFAULT_LIMITS, TM59B_DEFAULT_LIMITS, type Tm52Limits, type Tm59bLimits } from "./criteria";

export interface ZoneReport {
  zone: string;
  name: string;
  role: RoomRole;
  occupancyAssumed: boolean;
  exposure: Exposure;
  /** TM52 (nonDomestic) or TM59 (a) (homes: criterion 1 only is used). */
  adaptive: Tm52Result;
  /** TM59 (b), bedrooms only. */
  tm59b: Tm59bResult | null;
  /** Red: TM52/TM59 fail; amber: some hours above a fixed threshold; green: none; grey: no hour counted. */
  light: "red" | "amber" | "green" | "grey";
}

export interface OverheatingReport {
  zones: ZoneReport[];
  site: SiteApplicability;
  trmFrom: "result" | "resultDryBulb" | "climate";
  source: string;
  freeRunning: boolean;
  settings: OverheatingSettings;
}

/**
 * TM59 (a): pass when criterion 1 passes; not applicable under the same rule as TM52, and no
 * pass when hot days (running mean above 30 °C) were left out.
 */
export function tm59aVerdict(r: Tm52Result): "pass" | "fail" | "none" {
  if (r.applicability === "notApplicable" || !r.c1) return "none";
  if (!r.c1.pass) return "fail";
  return r.outsideHot > 0 ? "none" : "pass";
}

/** limits: from the active code packs (src/architect/codepacks/wire.ts); default: criteria.ts. */
export function buildReport(input: OverheatingInput, s: OverheatingSettings, climateDryBulb?: ArrayLike<number> | null, limits: { tm52: Tm52Limits; tm59b: Tm59bLimits } = { tm52: TM52_DEFAULT_LIMITS, tm59b: TM59B_DEFAULT_LIMITS }): OverheatingReport {
  const rm = runningMeanFor(input, climateDryBulb);
  if (!rm) throw new Error("no outdoor temperature: the running mean cannot be computed");
  const zones = input.zones.map((z): ZoneReport => {
    const role = z.role ?? "nonDomestic";
    const occ = z.occupied ?? null;
    const ex = exposure(z.operativeC, countedMask(occ, s.hours, s.period), s.thresholds);
    const ad = tm52(z.operativeC, occ, rm.trm, role === "nonDomestic" ? s.category : "II", limits.tm52);
    const b = role === "bedroom" ? tm59b(z.operativeC, limits.tm59b) : null;
    // Not free-running: TM52 / TM59 (a) are not the right test, so they never turn a room red.
    const adaptiveFail = input.freeRunning && (role === "nonDomestic" ? ad.verdict === "fail" : tm59aVerdict(ad) === "fail");
    const anyOver = ex.rows.some((r) => r.hours > 0);
    const light = adaptiveFail || (b && !b.pass) ? "red" : anyOver ? "amber" : ex.counted ? "green" : "grey";
    return { zone: z.zone, name: z.name ?? z.zone, role, occupancyAssumed: !occ, exposure: ex, adaptive: ad, tm59b: b, light };
  });
  return { zones, site: siteApplicability(rm.trm), trmFrom: rm.from, source: input.source, freeRunning: input.freeRunning, settings: s };
}

/** Hourly CSV rows of one room: hour, T_op, T_rm, T_max (blank where the limit is undefined), occupied. */
export function hourlyRows(top: ArrayLike<number>, trm: ArrayLike<number>, occupied: ArrayLike<number> | null, cat: keyof typeof CATEGORY_UPPER = "II"): string[] {
  const out = ["hour_of_year,month,day,hour,operative_c,running_mean_c,tmax_c,occupied"];
  const MD = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  let m = 0, dayInMonth = 0, doy = 0;
  for (let h = 0; h < HOURS; h++) {
    const d = Math.floor(h / 24);
    if (d !== doy) { doy = d; dayInMonth++; if (dayInMonth >= MD[m]) { m++; dayInMonth = 0; } }
    const r = trm[h];
    out.push([h, m + 1, dayInMonth + 1, h % 24, top[h].toFixed(2), r.toFixed(2), adaptiveValid(r) ? tMax(r, cat).toFixed(2) : "", occupied ? occupied[h] : 1].join(","));
  }
  return out;
}
