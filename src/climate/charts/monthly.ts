/**
 * Monthly summary: dry-bulb temperature per month (lowest-highest bar,
 * average daily low-high bar, monthly mean tick) above monthly global
 * horizontal radiation bars.
 */
import { niceTicks, paletteFor, paletteRgb } from "../../analysis/colors";
import type { ClimateSource } from "../builtin";
import { monthlyStats, type MonthStats } from "../stats";
import type { EpwData } from "../epw";
import { stringsFor } from "./common";
import type { ChartOptions } from "./options";
import { Column, frame, monthLabel, hex, line, nf, rgba, splitArea, text, type DrawCtx } from "./style";

const cache = new WeakMap<EpwData, MonthStats[]>();
export function monthly(d: EpwData): MonthStats[] {
  let m = cache.get(d);
  if (!m) cache.set(d, (m = monthlyStats(d)));
  return m;
}

/** Temperature colour: Ladybug "original" set over 0-45 °C. */
const tempRgb = (t: number) => paletteRgb(Math.min(1, Math.max(0, t / 45)), paletteFor("monthlyChart"));

export function drawMonthly(d: DrawCtx, src: ClimateSource, o: ChartOptions) {
  const { S } = stringsFor(o);
  const T = S.climate.monthly;
  const ms = monthly(src.data);
  const annualT = ms.reduce((s, m) => s + m.tMean * (m.month === 2 ? 28 : [4, 6, 9, 11].includes(m.month) ? 30 : 31), 0) / 365;
  const annualG = ms.reduce((s, m) => s + m.ghi, 0);
  const area = frame(d, T.title, T.annual.replace("{t}", nf(annualT, 1)).replace("{g}", nf(annualG, 0)), src.label, src.credit, !!o.transparent);
  const { plot: P, side } = splitArea(d, area, 220);
  const g = d.g, c = d.c;
  const left = 40;
  const plot = { x: P.x + left, y: P.y + 22, w: P.w - left - 6, h: P.h - 54 };
  const gap = 34;
  const hT = (plot.h - gap) * 0.64, hG = plot.h - gap - hT;
  const yT0 = plot.y, yG0 = plot.y + hT + gap;
  const colW = plot.w / 12;
  const X = (m: number) => plot.x + colW * (m + 0.5);

  // Temperature panel.
  const tlo = Math.min(0, ...ms.map((m) => m.tMin)), thi = Math.max(...ms.map((m) => m.tMax));
  const tt = niceTicks(tlo, thi, 7);
  const t0 = tt[0], t1 = tt[tt.length - 1];
  const YT = (t: number) => yT0 + hT - ((t - t0) / (t1 - t0)) * hT;
  for (const v of tt) {
    line(d, [[plot.x, YT(v)], [plot.x + plot.w, YT(v)]], v === 0 ? c.gridStrong : c.grid, 1);
    text(d, nf(v), plot.x - 6, YT(v) + 4, { size: 10.5, color: c.muted, align: "right", ltr: true });
  }
  text(d, T.temp, plot.x, yT0 - 6, { size: 11, color: c.muted, align: "left" });
  ms.forEach((m, i) => {
    const x = X(i);
    const rgb = tempRgb(m.tMean);
    // Lowest to highest: thin bar.
    g.fillStyle = rgba(rgb, 0.35);
    g.fillRect(x - colW * 0.12, YT(m.tMax), colW * 0.24, YT(m.tMin) - YT(m.tMax));
    // Average daily low to high: wide bar.
    g.fillStyle = hex(rgb);
    g.fillRect(x - colW * 0.28, YT(m.tDailyMax), colW * 0.56, YT(m.tDailyMin) - YT(m.tDailyMax));
    // Mean.
    line(d, [[x - colW * 0.38, YT(m.tMean)], [x + colW * 0.38, YT(m.tMean)]], c.ink, 2);
    text(d, nf(m.tMax, 0), x, YT(m.tMax) - 4, { size: 9.5, color: c.muted, align: "center", ltr: true });
    text(d, nf(m.tMin, 0), x, YT(m.tMin) + 12, { size: 9.5, color: c.muted, align: "center", ltr: true });
  });

  // Radiation panel.
  const gmax = Math.max(...ms.map((m) => m.ghi));
  const gt = niceTicks(0, gmax, 4);
  const g1 = gt[gt.length - 1];
  const YG = (v: number) => yG0 + hG - (v / g1) * hG;
  for (const v of gt) {
    line(d, [[plot.x, YG(v)], [plot.x + plot.w, YG(v)]], v === 0 ? c.gridStrong : c.grid, 1);
    text(d, nf(v), plot.x - 6, YG(v) + 4, { size: 10.5, color: c.muted, align: "right", ltr: true });
  }
  text(d, T.solar, plot.x, yG0 - 8, { size: 11, color: c.muted, align: "left" });
  const solar = hex(paletteRgb(0.72, paletteFor("monthlyChart")));
  ms.forEach((m, i) => {
    const x = X(i);
    g.fillStyle = solar;
    g.fillRect(x - colW * 0.3, YG(m.ghi), colW * 0.6, YG(0) - YG(m.ghi));
    text(d, nf(m.ghi, 0), x, YG(m.ghi) - 4, { size: 9.5, color: c.muted, align: "center", ltr: true });
  });
  // Month names.
  ms.forEach((_, i) => monthLabel(d, S.months[i], X(i), yG0 + hG + 16, colW - 2));

  // Legend.
  const col = new Column(d, side);
  col.heading(T.temp, 11.5);
  const mid = tempRgb(25);
  col.row(T.range, "", { fill: rgba(mid, 0.35) }, { size: 11 });
  col.row(T.dailyRange, "", { fill: hex(mid) }, { size: 11 });
  col.row(T.mean, "", { fill: c.ink }, { size: 11 });
  col.gap(10);
  col.row(T.ghi, "", { fill: solar }, { size: 11 });
  col.gap(10);
  // Table: mean temperature and global horizontal radiation per month (units as the rest of the row: Latin symbols).
  for (const m of ms) col.row(S.months[m.month - 1], `${nf(m.tMean, 1)} °C   ${nf(m.ghi, 0)} kWh/m²`, undefined, { size: 10.5, color: c.muted });
}
