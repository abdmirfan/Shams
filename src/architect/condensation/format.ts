/**
 * Pure formatting of a condensation check (no DOM, no i18n import, so tests run
 * in node): the verdict lines, the 12-month table rows, the interface labels and
 * the SVG of the critical month. The panel only draws what these return.
 */
import type { Construction } from "../../materials/types";
import type { ConstructionCheck } from "./construction";
import type { GlaserResult, GLayer, MonthState } from "./glaser";
import { VAPOUR_TIGHT_SD } from "./construction";
import { fill, type CStrings } from "./strings";

/** Number + unit kept as one left-to-right run inside Arabic text. */
export const iso = (s: string) => `⁦${s}⁩`;
export const kg = (x: number) => (x > 0 && x < 0.0005 ? "<0.001" : x.toFixed(3));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Water left at the end of the year below this (kg/m2) counts as dry. */
export const DRY_TOL = 5e-5;

export interface Line { kind: "ok" | "warn" | "info"; text: string }

/** Interface names, inside surface first (the order of GlaserResult month arrays). */
export function interfaceLabels(c: Construction, name: (material: string) => string, T: CStrings): string[] {
  const L = [...c.layers].reverse();
  return [T.insideSurface, ...L.map((l, i) => (i === L.length - 1 ? T.outsideSurface : `${name(l.material)} | ${name(L[i + 1].material)}`))];
}

const total = (m: MonthState) => m.Ma.reduce((a, b) => a + b, 0);

/** Month (0-11) with the most accumulated water; without condensation the month closest to saturation. */
export function criticalMonth(r: GlaserResult): number {
  let best = -1, bestV = r.maxAccum > 0 ? 0 : -Infinity;
  for (const m of r.months) {
    const v = r.maxAccum > 0 ? total(m) : Math.max(...m.p.map((p, k) => p / m.psats[k]));
    if (v > bestV) { bestV = v; best = m.month; }
  }
  return best < 0 ? 0 : best;
}

/** The verdicts (and the not-checked / not-applicable notes), then the U-value. */
export function verdictLines(check: ConstructionCheck, labels: string[], name: (material: string) => string, T: CStrings): Line[] {
  const out: Line[] = [];
  const r = check.result;
  if (check.skipped) out.push({ kind: "info", text: check.skipped === "interior" ? T.notApplicableInterior : T.notApplicableGround });
  else if (check.missingMu.length) out.push({ kind: "warn", text: fill(T.notCheckedMu, { names: check.missingMu.map(name).join(", ") }) });
  else if (r) {
    if (!(r.maxAccum > 1e-9)) out.push({ kind: "ok", text: T.interstitialNone });
    else {
      const peak = r.months.reduce((a, b) => (total(b) > total(a) ? b : a));
      const tail = r.remaining < DRY_TOL ? T.driesOut : fill(T.staysWet, { x: iso(`${kg(r.remaining)} kg/m\u00b2`) });
      out.push({ kind: "warn", text: `${fill(T.interstitialSome, { x: iso(`${kg(r.maxAccum)} kg/m\u00b2`), where: labels[r.maxAt] ?? "", month: T.months[peak.month] })} ${tail}` });
    }
    const s = r.surface;
    if (!s) out.push({ kind: "info", text: T.noHeated });
    else out.push({ kind: s.mouldOk ? "ok" : "warn", text: fill(s.mouldOk ? T.mouldOk : T.mouldFail, { f: iso(s.fRsi.toFixed(2)), fmin: iso(s.fMinMould.toFixed(2)), month: T.months[s.criticalMonth] }) });
  }
  out.push({ kind: "info", text: fill(T.uValue, { x: iso(`${check.uValue.toFixed(2)} W/m\u00b2K`) }) });
  return out;
}

export interface MonthRow { month: string; mode: string; ti: string; te: string; water: string }

export function monthRows(r: GlaserResult, T: CStrings): MonthRow[] {
  return r.months.map((m) => ({
    month: T.months[m.month],
    mode: T.modes[m.mode],
    ti: iso(`${m.ti.toFixed(1)} °C`),
    te: iso(`${m.te.toFixed(1)} °C`),
    water: iso(kg(total(m))),
  }));
}

export interface ChartLayer { name: string; sd: number }
export interface Chart { svg: string; legend: string[] }

/** The Glaser diagram of one month: s_d on x, pressure (top) and temperature (bottom) against the layers. */
export function chartSvg(m: MonthState, layersInsideFirst: GLayer[], name: (material: string) => string, T: CStrings, month: number): Chart {
  const W = 380, H = 300, ml = 50, mr = 12, w = W - ml - mr;
  // Display widths: s_d, but a vapour-tight layer (s_d = VAPOUR_TIGHT_SD) is drawn shortened.
  const finite = layersInsideFirst.filter((l) => l.sd < VAPOUR_TIGHT_SD).reduce((a, l) => a + l.sd, 0);
  const dw = layersInsideFirst.map((l) => (l.sd >= VAPOUR_TIGHT_SD ? Math.max(0.5 * finite, 0.5) : l.sd));
  const S = dw.reduce((a, b) => a + b, 0) || 1;
  const X = [0]; for (const d of dw) X.push(X[X.length - 1] + d);
  const px = (v: number) => (ml + (v / S) * w).toFixed(1);
  const n = m.p.length;
  const pTop = 14, pH = 120, bandY = pTop + pH + 6, bandH = 18, tTop = bandY + bandH + 22, tH = 70;
  const pMax = Math.max(m.pi, m.pe, ...m.p, ...m.psats) * 1.08 || 1;
  const py = (v: number) => (pTop + pH - (v / pMax) * pH).toFixed(1);
  const tMin = Math.min(...m.temps) - 1, tMax = Math.max(...m.temps) + 1;
  const ty = (v: number) => (tTop + tH - ((v - tMin) / (tMax - tMin || 1)) * tH).toFixed(1);
  const pts = (xs: number[], ys: number[], fy: (v: number) => string) => xs.map((x, i) => `${px(x)},${fy(ys[i])}`).join(" ");
  const xs = X.slice(0, n);
  const p = [`${px(0)},${py(m.pi)}`, pts(xs, m.p, py), `${px(xs[n - 1])},${py(m.pe)}`].join(" ");
  const ax = "stroke=\"currentColor\" stroke-opacity=\"0.45\" stroke-width=\"1\"";
  const txt = "fill=\"currentColor\" font-size=\"10\"";
  const bands = layersInsideFirst.map((_, i) => {
    const x0 = Number(px(X[i])), x1 = Number(px(X[i + 1]));
    const label = x1 - x0 >= 9 ? `<text x="${((x0 + x1) / 2).toFixed(1)}" y="${bandY + 13}" text-anchor="middle" ${txt}>${i + 1}</text>` : "";
    return `<rect x="${x0}" y="${bandY}" width="${(x1 - x0).toFixed(1)}" height="${bandH}" fill="currentColor" fill-opacity="${i % 2 ? 0.1 : 0.2}" stroke="currentColor" stroke-opacity="0.35"/>${label}`;
  }).join("");
  const seps = X.map((x) => `<line x1="${px(x)}" x2="${px(x)}" y1="${pTop}" y2="${tTop + tH}" stroke="currentColor" stroke-opacity="0.15" stroke-dasharray="2 3"/>`).join("");
  const yt = (v: number, fy: (v: number) => string, s: string) => `<line x1="${ml - 3}" x2="${ml}" y1="${fy(v)}" y2="${fy(v)}" ${ax}/><text x="${ml - 5}" y="${Number(fy(v)) + 3}" text-anchor="end" ${txt}>${s}</text>`;
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(fill(T.chartAlt, { month: T.months[month] }))}" direction="ltr" style="max-width:${W}px;color:inherit">`,
    seps,
    `<line x1="${ml}" x2="${ml}" y1="${pTop}" y2="${pTop + pH}" ${ax}/><line x1="${ml}" x2="${ml + w}" y1="${pTop + pH}" y2="${pTop + pH}" ${ax}/>`,
    `<line x1="${ml}" x2="${ml}" y1="${tTop}" y2="${tTop + tH}" ${ax}/><line x1="${ml}" x2="${ml + w}" y1="${tTop + tH}" y2="${tTop + tH}" ${ax}/>`,
    yt(0, py, "0"), yt(pMax / 1.08, py, String(Math.round(pMax / 1.08))),
    yt(tMin, ty, tMin.toFixed(0)), yt(tMax, ty, tMax.toFixed(0)),
    `<text x="${ml + 2}" y="${pTop + 9}" ${txt} fill-opacity="0.8">${esc(T.axisP)}</text>`,
    `<text x="${ml + 2}" y="${tTop - 4}" ${txt} fill-opacity="0.8">${esc(T.axisT)}</text>`,
    `<polyline points="${pts(xs, m.psats, py)}" fill="none" stroke="#c0392b" stroke-width="1.8" stroke-dasharray="5 3"/>`,
    `<polyline points="${p}" fill="none" stroke="#1f6fb5" stroke-width="2"/>`,
    bands,
    `<polyline points="${pts(xs, m.temps, ty)}" fill="none" stroke="#d9822b" stroke-width="2"/>`,
    `<text x="${ml}" y="${tTop + tH + 14}" ${txt}>${esc(T.insideSide)}</text><text x="${ml + w}" y="${tTop + tH + 14}" text-anchor="end" ${txt}>${esc(T.outsideSide)}</text>`,
    `<text x="${ml + w / 2}" y="${tTop + tH + 14}" text-anchor="middle" ${txt} fill-opacity="0.8">${esc(T.axisSd)}</text>`,
    `<g font-size="10" fill="currentColor"><line x1="${ml}" x2="${ml + 16}" y1="${H - 12}" y2="${H - 12}" stroke="#1f6fb5" stroke-width="2"/><text x="${ml + 20}" y="${H - 9}">${esc(T.legendP)}</text>`,
    `<line x1="${ml + 105}" x2="${ml + 121}" y1="${H - 12}" y2="${H - 12}" stroke="#c0392b" stroke-width="1.8" stroke-dasharray="5 3"/><text x="${ml + 125}" y="${H - 9}">${esc(T.legendPsat)}</text>`,
    `<line x1="${ml + 235}" x2="${ml + 251}" y1="${H - 12}" y2="${H - 12}" stroke="#d9822b" stroke-width="2"/><text x="${ml + 255}" y="${H - 9}">${esc(T.legendT)}</text></g>`,
    `</svg>`,
  ].join("");
  const legend = layersInsideFirst.map((l, i) => `${i + 1}. ${name(l.name)} (s_d = ${iso(l.sd >= VAPOUR_TIGHT_SD ? `${T.vapourTight}` : `${l.sd.toFixed(2)} m`)})`);
  return { svg, legend };
}
