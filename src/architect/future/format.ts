/** Pure formatting of the future-climate result (no DOM, no i18n import). */
import type { FutureResult } from "./compute";
import { SCENARIO_LABEL } from "./cmip6";
import { fill, type FStrings } from "./strings";

/** Number + unit kept as one left-to-right run inside Arabic text. */
export const iso = (s: string) => `⁦${s}⁩`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const sgn = (v: number, d: number) => (v > 0 ? "+" : "") + v.toFixed(d).replace(/^-0(\.0*)?$/, "0$1").replace("-", "−");

export interface SummaryRow { label: string; value: string; /** Model spread, when shown. */ note?: string }

/** Ratio as "× 1.01 (+1 %)": two decimals and the percent change. */
const ratio = (x: number) => `× ${x.toFixed(2)} (${sgn((x - 1) * 100, 0)} %)`;

export function summaryRows(r: FutureResult, T: FStrings): SummaryRow[] {
  const a = r.annual, hh = T.hoursUnit, n = iso(String(r.models.length));
  const hrs = (x: [number, number, number]) => iso(`${x[0]} → ${x[1]} ${hh} (${sgn(x[2], 0)})`);
  const spread = (x: { min: number; max: number }) => fill(T.spread, { n, min: iso(sgn(x.min, 1) + " K"), max: iso(sgn(x.max, 1) + " K") });
  return [
    { label: T.sMeanChange, value: iso(`${sgn(a.dTmean, 1)} K`), note: spread(r.spread.dTmean) },
    { label: T.sHottest, value: iso(`${sgn(a.dHottest, 1)} K (${a.baseHottest.toFixed(1)} → ${a.futureHottest.toFixed(1)} °C)`), note: spread(r.spread.dHottest) },
    { label: T.sHours35, value: hrs(a.h35) },
    { label: T.sHours40, value: hrs(a.h40) },
    { label: T.sRH, value: `${iso(sgn(a.dRH, 1))} ${T.ppUnit}` },
    { label: T.sCloud, value: `${iso(sgn(a.dCloud, 2))} ${T.tenthsUnit}` },
    { label: T.sSolar, value: iso(ratio(a.solarRatio)) },
    { label: T.sWind, value: iso(ratio(a.windRatio)) },
  ];
}

/** The run's description in the panel's language (the EPW header keeps the English one). */
export function describe(r: FutureResult, T: FStrings): string {
  const { scenario, period, baseline, screened } = r.run;
  return fill(T.desc, {
    scenario: iso(SCENARIO_LABEL[scenario]), period: iso(`${period[0]}–${period[1]}`), baseline: iso(`${baseline[0]}–${baseline[1]}`), n: iso(String(r.models.length)),
  }) + (screened ? T.descScreened : "");
}


export interface MonthRow { month: string; base: string; future: string; change: string }
export function monthRows(r: FutureResult, T: FStrings): MonthRow[] {
  return r.baseT.map((b, m) => ({ month: T.months[m], base: iso(b.toFixed(1)), future: iso(r.futureT[m].toFixed(1)), change: iso(sgn(r.dT[m], 1)) }));
}

/** SVG of the 12 monthly means, today (grey) and future (orange), with the change as bars underneath. */
export function chartSvg(r: FutureResult, T: FStrings): string {
  const W = 320, H = 190, L = 34, R = 8, top = 10, plotB = 140, barB = 180, barH = 28;
  const all = [...r.baseT, ...r.futureT];
  const lo = Math.floor(Math.min(...all) / 5) * 5, hi = Math.ceil(Math.max(...all) / 5) * 5;
  const x = (m: number) => L + ((W - L - R) * (m + 0.5)) / 12;
  const y = (v: number) => plotB - ((plotB - top) * (v - lo)) / (hi - lo || 1);
  const line = (a: number[], color: string, dash = "") => `<polyline fill="none" stroke="${color}" stroke-width="2"${dash ? ` stroke-dasharray="${dash}"` : ""} points="${a.map((v, m) => `${x(m).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}"/>`;
  const grid: string[] = [];
  for (let v = lo; v <= hi; v += 5) grid.push(`<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="#ccc" stroke-width="0.5"/><text x="${L - 4}" y="${(y(v) + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#555">${v}</text>`);
  const maxD = Math.max(...r.dT, 0.1);
  const bars = r.dT.map((d, m) => {
    const bh = (barH * Math.max(d, 0)) / maxD;
    return `<rect x="${(x(m) - 6).toFixed(1)}" y="${(barB - bh).toFixed(1)}" width="12" height="${bh.toFixed(1)}" fill="#d9822b" opacity="0.55"/>`;
  });
  const ticks = T.monthTicks.map((n, m) => `<text x="${x(m).toFixed(1)}" y="${plotB + 11}" text-anchor="middle" font-size="8" fill="#555">${esc(n)}</text>`);
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(T.chartAlt)}" xmlns="http://www.w3.org/2000/svg">${grid.join("")}${line(r.baseT, "#6b7785", "4 3")}${line(r.futureT, "#d9822b")}${ticks.join("")}${bars.join("")}<text x="${L - 4}" y="${barB - 12}" text-anchor="end" font-size="9" fill="#555">Δ</text></svg>`;
}

export const loadedLine = (T: FStrings, label: string) => fill(T.weatherFile, { label: iso(label) });
