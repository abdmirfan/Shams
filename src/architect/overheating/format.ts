/**
 * Wording and CSV of the overheating report (no DOM, no i18n import: tests run in node).
 */
import { tMax, adaptiveValid } from "./adaptive";
import type { OverheatingInput } from "./adapter";
import type { SiteApplicability, Tm52Result } from "./criteria";
import { tm59aVerdict, type OverheatingReport, type ZoneReport } from "./report";
import { fill, type OStrings } from "./strings";

/** Number + unit kept as one left-to-right run inside Arabic text. */
export const iso = (s: string) => `⁦${s}⁩`;
const f1 = (x: number) => (Number.isFinite(x) ? x.toFixed(1) : "–");
const f0 = (x: number) => (Number.isFinite(x) ? String(Math.round(x)) : "–");
const pct = (x: number) => `${(100 * x).toFixed(1)} %`;

const MD = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** Day of year (0-364) as "15 Jun". */
export function dayLabel(doy: number, T: OStrings): string {
  let m = 0, d = doy;
  while (m < 11 && d >= MD[m]) { d -= MD[m]; m++; }
  return `${d + 1} ${T.months[m]}`;
}

export interface Line { kind: "ok" | "warn" | "info" | "bad"; text: string }

export function siteLines(s: SiteApplicability, from: OverheatingReport["trmFrom"], label: string, T: OStrings): Line[] {
  const out: Line[] = [];
  out.push({ kind: "info", text: fill(T.siteFrom[from], { label }) });
  out.push({ kind: "info", text: fill(T.siteMonthly, { list: s.monthly.map((v, i) => `${T.months[4 + i]} ${iso(`${f1(v)} °C`)}`).join(", ") }) });
  if (s.daysAbove > 0) out.push({ kind: "warn", text: fill(T.siteAbove, { n: s.daysAbove, days: s.days, from: dayLabel(s.firstAbove, T), to: dayLabel(s.lastAbove, T), max: iso(f1(s.maxTrm)) }) });
  else out.push({ kind: "ok", text: fill(T.siteNoneAbove, { max: iso(f1(s.maxTrm)) }) });
  if (s.daysBelow > 0) out.push({ kind: "info", text: fill(T.siteBelow, { n: s.daysBelow }) });
  out.push({ kind: "info", text: T.siteMeaning });
  return out;
}

function criteriaLines(r: Tm52Result, T: OStrings, c1Only: boolean): Line[] {
  const v = (p: boolean) => (p ? T.pass : T.fail);
  const out: Line[] = [];
  if (r.c1) out.push({ kind: r.c1.pass ? "ok" : "bad", text: fill(T.c1, { h: r.c1.hours, limit: f1(r.c1.limit), v: v(r.c1.pass) }) });
  if (c1Only) return out;
  if (r.c2) out.push({ kind: r.c2.pass ? "ok" : "bad", text: fill(T.c2, { we: f0(r.c2.maxDaily), days: r.c2.daysOver, v: v(r.c2.pass) }) });
  if (r.c3) out.push({ kind: r.c3.pass ? "ok" : "bad", text: fill(T.c3, { h: r.c3.hours, d: f0(r.c3.maxDelta), v: v(r.c3.pass) }) });
  return out;
}

/** The TM52 or TM59 (a) block of one room: applicability, verdict, criteria. */
export function adaptiveLines(z: ZoneReport, T: OStrings): Line[] {
  const r = z.adaptive;
  const home = z.role !== "nonDomestic";
  const out: Line[] = [];
  if (!r.valid) {
    out.push({ kind: "warn", text: r.assessed ? fill(T.notApplicable, { pct: pct(r.outsideShare), out: r.outside, all: r.assessed }) : T.noValidHours });
    return out;
  }
  if (r.applicability === "notApplicable") {
    out.push({ kind: "warn", text: fill(T.notApplicable, { pct: pct(r.outsideShare), out: r.outside, all: r.assessed }) });
    out.push({ kind: "info", text: fill(T.infoOnly, { valid: r.valid }) });
    return out.concat(criteriaLines(r, T, home).map((l) => ({ ...l, kind: "info" as const })));
  }
  out.push({ kind: "info", text: r.applicability === "partial" ? fill(T.partial, { valid: r.valid, all: r.assessed, out: r.outside }) : fill(T.applicable, { all: r.assessed }) });
  if (home) {
    const v = tm59aVerdict(r);
    out.push({ kind: v === "pass" ? "ok" : "bad", text: v === "pass" ? T.tm59aPass : T.tm59aFail });
  } else out.push({ kind: r.verdict === "pass" ? "ok" : "bad", text: fill(r.verdict === "pass" ? T.tm52Pass : T.tm52Fail, { n: r.failed }) });
  return out.concat(criteriaLines(r, T, home));
}

export function exposureLines(z: ZoneReport, T: OStrings): Line[] {
  const e = z.exposure;
  const out: Line[] = [{ kind: "info", text: fill(T.counted, { n: e.counted }) }];
  if (z.occupancyAssumed) out.push({ kind: "warn", text: T.occupancyAssumed });
  for (const r of e.rows) {
    const at = r.longestRunStart >= 0 ? fill(T.longestAt, { date: dayLabel(Math.floor(r.longestRunStart / 24), T), hour: String(r.longestRunStart % 24).padStart(2, "0") }) : "";
    out.push({ kind: r.hours ? "warn" : "ok", text: fill(T.exposureLine, { t: r.threshold, h: r.hours, pct: pct(e.counted ? r.hours / e.counted : 0), dh: f0(r.degreeHours), run: r.longestRun }) + at });
  }
  return out;
}

export function tm59bLine(z: ZoneReport, T: OStrings): Line | null {
  const b = z.tm59b;
  return b ? { kind: b.pass ? "ok" : "bad", text: fill(T.tm59b, { h: b.hoursOver, n: b.nightHours, v: b.pass ? T.pass : T.fail }) } : null;
}

const csvCell = (s: string | number) => (typeof s === "number" ? String(s) : /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** One row per room: exposure per threshold, then TM52/TM59 numbers. */
export function summaryCsv(rep: OverheatingReport, footer: string[]): string {
  const th = rep.settings.thresholds;
  const head = ["room", "type", "hours_counted", ...th.flatMap((t) => [`hours_above_${t}c`, `degree_hours_above_${t}c`, `longest_run_above_${t}c_h`]),
    "method", "assessed_hours_may_sep", "valid_hours_trm_10_30", "outside_share", "applicability", "c1_hours", "c1_limit", "c2_max_daily_we", "c2_days_over", "c3_hours", "verdict", "tm59b_night_hours_over_26c", "tm59b_pass"];
  const rows = [head.join(",")];
  for (const z of rep.zones) {
    const a = z.adaptive;
    const home = z.role !== "nonDomestic";
    rows.push([
      csvCell(z.name), z.role, z.exposure.counted, ...z.exposure.rows.flatMap((r) => [r.hours, r.degreeHours.toFixed(1), r.longestRun]),
      home ? "TM59(a)" : `TM52 cat ${a.category}`, a.assessed, a.valid, a.outsideShare.toFixed(4), a.applicability,
      a.c1?.hours ?? "", a.c1 ? a.c1.limit.toFixed(1) : "", home ? "" : a.c2?.maxDaily ?? "", home ? "" : a.c2?.daysOver ?? "", home ? "" : a.c3?.hours ?? "",
      home ? tm59aVerdict(a) : a.verdict, z.tm59b?.hoursOver ?? "", z.tm59b ? (z.tm59b.pass ? "pass" : "fail") : "",
    ].join(","));
  }
  return [...footer.map((l) => `# ${l}`), ...rows].join("\n") + "\n";
}

/** Wide hourly table: hour, running mean, Tmax (blank outside 10-30 °C), then T_op and occupied per room. */
export function hourlyCsv(input: OverheatingInput, trm: ArrayLike<number>, rep: OverheatingReport, footer: string[]): string {
  const cat = rep.settings.category;
  const head = ["hour_of_year", "running_mean_c", `tmax_cat${cat}_c`, ...input.zones.flatMap((z) => [csvCell(`${z.name ?? z.zone} operative_c`), csvCell(`${z.name ?? z.zone} occupied`)])];
  const lines: string[] = [...footer.map((l) => `# ${l}`), head.join(",")];
  for (let h = 0; h < 8760; h++) {
    const r = trm[h];
    const row: (string | number)[] = [h, r.toFixed(2), adaptiveValid(r) ? tMax(r, cat).toFixed(2) : ""];
    for (const z of input.zones) row.push(z.operativeC[h].toFixed(2), z.occupied ? z.occupied[h] : 1);
    lines.push(row.join(","));
  }
  return lines.join("\n") + "\n";
}
