/**
 * Thermal comfort readout: PMV/PPD scale for the calculator inputs (ISO 7730; SET cooling effect above 0.1 m/s, ASHRAE 55-2020)
 * above the ASHRAE 55-2020 adaptive comfort band per month.
 */
import { niceTicks } from "../../analysis/colors";
import type { ClimateSource } from "../builtin";
import { monthlyAdaptive, pmvAshrae55, sensationIndex, type MonthlyAdaptive } from "../comfort";
import type { EpwData } from "../epw";
import { stringsFor } from "./common";
import { DEFAULT_PMV, type ChartOptions } from "./options";
import { Column, divergingRgb, frame, monthLabel, hex, line, nf, oklch, rgba, splitArea, text, type DrawCtx } from "./style";

const cache = new WeakMap<EpwData, MonthlyAdaptive[]>();
export function adaptiveByMonth(d: EpwData): MonthlyAdaptive[] {
  let m = cache.get(d);
  if (!m) cache.set(d, (m = monthlyAdaptive(d)));
  return m;
}

export function drawComfort(d: DrawCtx, src: ClimateSource, o: ChartOptions) {
  const { S } = stringsFor(o);
  const T = S.climate.comfort;
  const inp = o.pmv ?? DEFAULT_PMV;
  const res = pmvAshrae55(inp);
  const acc = o.acceptability ?? 80;
  const area = frame(d, T.title, `${T.pmvTitle} · ${T.adaptiveTitle}`, src.label, src.credit, !!o.transparent);
  const { plot: P, side } = splitArea(d, area, 240);
  const g = d.g, c = d.c;

  // ---- PMV scale
  const gx = P.x + 40, gw = P.w - 52, gy = P.y + 46, gh = 18;
  const XP = (v: number) => gx + ((v + 3) / 6) * gw;
  for (let k = -3; k < 3; k++) {
    for (let s = 0; s < 20; s++) {
      const v = k + s / 20;
      g.fillStyle = hex(divergingRgb((v + 0.025) / 3, c.dark));
      g.fillRect(XP(v), gy, gw / 120 + 0.6, gh);
    }
  }
  // Comfort range −0.5..+0.5.
  g.strokeStyle = c.ink;
  g.lineWidth = 1.6;
  g.strokeRect(XP(-0.5), gy - 3, XP(0.5) - XP(-0.5), gh + 6);
  for (let k = -3; k <= 3; k++) {
    line(d, [[XP(k), gy + gh], [XP(k), gy + gh + 5]], c.frame, 1);
    text(d, k > 0 ? `+${k}` : nf(k), XP(k), gy + gh + 17, { size: 10.5, color: c.muted, align: "center", ltr: true });
    text(d, T.sensation[k + 3], XP(k), gy + gh + 31, { size: 10, color: c.muted, align: "center" });
  }
  // Marker.
  const mv = Math.max(-3, Math.min(3, res.pmv));
  const mx = XP(mv);
  g.beginPath();
  g.moveTo(mx, gy - 2);
  g.lineTo(mx - 7, gy - 13);
  g.lineTo(mx + 7, gy - 13);
  g.closePath();
  g.fillStyle = c.ink;
  g.fill();
  line(d, [[mx, gy - 2], [mx, gy + gh + 2]], c.ink, 2);
  const head = `${T.pmv} ${res.pmv >= 0 ? "+" : ""}${nf(res.pmv, 2)}   ${T.ppd} ${nf(res.ppd, 0)} %`;
  text(d, head, P.x + (d.rtl ? P.w : 0), P.y + 14, { size: 15, weight: 700, align: d.rtl ? "right" : "left", ltr: true });
  text(d, `${T.sensation[sensationIndex(res.pmv) + 3]} · ${T.ppdLong.replace("{p}", nf(res.ppd, 0))}`, P.x + (d.rtl ? P.w : 0), P.y + 31, { size: 11.5, color: c.muted, align: d.rtl ? "right" : "left" });

  // ---- Adaptive band per month
  const ad = adaptiveByMonth(src.data);
  const top = gy + gh + 64;
  const left = 40;
  const plot = { x: P.x + left, y: top + 16, w: P.w - left - 6, h: P.y + P.h - top - 16 - 34 };
  text(d, T.adaptiveTitle, P.x + (d.rtl ? P.w : 0), top + 2, { size: 12.5, weight: 600, align: d.rtl ? "right" : "left" });
  const lo = Math.min(...ad.map((m) => Math.min(m.lo80, m.tOutMean))), hi = Math.max(...ad.map((m) => Math.max(m.hi80, m.tOutMean)));
  const ticks = niceTicks(Math.floor(lo - 1), Math.ceil(hi + 1), 7);
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const Y = (v: number) => plot.y + plot.h - ((v - y0) / (y1 - y0)) * plot.h;
  const colW = plot.w / 12;
  const X = (i: number) => plot.x + colW * (i + 0.5);
  for (const v of ticks) {
    line(d, [[plot.x, Y(v)], [plot.x + plot.w, Y(v)]], c.grid, 1);
    text(d, nf(v), plot.x - 6, Y(v) + 4, { size: 10.5, color: c.muted, align: "right", ltr: true });
  }
  const band = oklch(c.dark ? 0.72 : 0.6, 0.13, 150);
  ad.forEach((m, i) => {
    const x = X(i), bw = colW * 0.8;
    if (!m.inRange) {
      // Outside the model: hatched column, no band.
      g.save();
      g.beginPath();
      g.rect(x - bw / 2, plot.y, bw, plot.h);
      g.clip();
      g.strokeStyle = c.gridStrong;
      g.lineWidth = 1;
      for (let k = -plot.h; k < bw + plot.h; k += 7) line(d, [[x - bw / 2 + k, plot.y], [x - bw / 2 + k - plot.h, plot.y + plot.h]], c.grid, 1);
      g.restore();
      text(d, "✕", x, plot.y + 14, { size: 12, color: c.muted, align: "center", ltr: true });
      return;
    }
    g.fillStyle = rgba(band, acc === 80 ? 0.4 : 0.18);
    g.fillRect(x - bw / 2, Y(m.hi80), bw, Y(m.lo80) - Y(m.hi80));
    g.fillStyle = rgba(band, acc === 90 ? 0.55 : 0.3);
    g.fillRect(x - bw / 2, Y(m.hi90), bw, Y(m.lo90) - Y(m.hi90));
    line(d, [[x - bw / 2, Y(m.neutral)], [x + bw / 2, Y(m.neutral)]], hex(band), 2.2);
    const [a, b] = acc === 80 ? [m.lo80, m.hi80] : [m.lo90, m.hi90];
    text(d, `${nf(a, 0)}–${nf(b, 0)}`, x, Y(b) - 4, { size: 9.5, color: c.muted, align: "center", ltr: true });
  });
  // Outdoor monthly mean.
  const outPts = ad.map((m, i) => [X(i), Y(m.tOutMean)] as [number, number]);
  line(d, outPts, c.accent, 1.6, [4, 3]);
  for (const [x, y] of outPts) {
    g.beginPath();
    g.arc(x, y, 3, 0, Math.PI * 2);
    g.fillStyle = c.accent;
    g.fill();
  }
  ad.forEach((_, i) => monthLabel(d, S.months[i], X(i), plot.y + plot.h + 15, colW - 2, 10));

  // ---- Side panel: inputs and legend.
  const col = new Column(d, side);
  col.heading(T.pmvTitle, 11.5);
  const metLabel = (T.mets as Record<string, string>)[inp.met.toFixed(1)] ?? "";
  const cloLabel = (T.clos as Record<string, string>)[String(inp.clo)] ?? "";
  col.row(T.ta, `${nf(inp.ta, 1)}`, undefined, { size: 10.5 });
  col.row(T.tr, `${nf(inp.tr, 1)}`, undefined, { size: 10.5 });
  col.row(T.vel, `${nf(inp.vel, 2)}`, undefined, { size: 10.5 });
  col.row(T.rh, `${nf(inp.rh, 0)}`, undefined, { size: 10.5 });
  col.row(`${T.met}${metLabel ? ": " + metLabel : ""}`, `${nf(inp.met, 1)} met`, undefined, { size: 10.5 });
  col.row(`${T.clo}${cloLabel ? ": " + cloLabel : ""}`, `${nf(inp.clo, 2)} clo`, undefined, { size: 10.5 });
  col.para(T.goal, 10);
  if (!res.inRange) col.para(T.outOfRange, 10, c.accent);
  col.gap(6);
  col.heading(T.adaptiveTitle, 11.5);
  col.row(T.a80, "", { fill: rgba(band, acc === 80 ? 0.4 : 0.18) }, { size: 10.5 });
  col.row(T.a90, "", { fill: rgba(band, acc === 90 ? 0.55 : 0.3) }, { size: 10.5 });
  col.row(T.neutral, "", { fill: hex(band) }, { size: 10.5 });
  col.row(T.outdoor, "", { fill: c.accent }, { size: 10.5 });
  col.para(`✕  ${T.outRange}`, 10);
  col.para(T.adaptiveNote, 10);
}
