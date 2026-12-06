/**
 * Wind rose: 16 sectors centred on north (N at the top, clockwise), stacked
 * speed bands, frequency rings in % of the filtered hours, calm % in the
 * centre circle. Bars point to where the wind comes FROM (EPW convention).
 */
import { niceTicks, paletteRgb } from "../../analysis/colors";
import type { ClimateSource } from "../builtin";
import { hourMask, windRose, ALL_HOURS } from "../stats";
import { filterLabel, stringsFor } from "./common";
import type { ChartOptions } from "./options";
import { Column, frame, hex, line, nf, splitArea, text, type DrawCtx } from "./style";

export function bandColor(b: number, nb: number, dark: boolean): string {
  // "cool" palette: light, yellow-green for gentle wind -> deep violet-blue for strong wind.
  const hi = dark ? 0.97 : 0.9, lo = dark ? 0.3 : 0.12;
  return hex(paletteRgb(hi - ((hi - lo) * b) / Math.max(1, nb - 1), "cool"));
}

export function drawWindRose(d: DrawCtx, src: ClimateSource, o: ChartOptions) {
  const { S } = stringsFor(o);
  const C = S.climate, T = C.wind;
  const f = o.filter ?? ALL_HOURS;
  const rose = windRose(src.data, hourMask(src.data, f), { sectors: o.sectors ?? 16, calm: o.calm ?? 0.5 });
  const area = frame(d, T.title, `${filterLabel(f, S)} · ${C.hoursOf.replace("{n}", rose.total.toLocaleString("en-US"))}`, src.label, src.credit, !!o.transparent);
  const { plot, side } = splitArea(d, area, 250);
  const g = d.g, c = d.c;
  const n = rose.sectors, nb = rose.limits.length - 1;
  const total = Math.max(1, rose.total);
  const sectorPct = rose.counts.map((cs) => (100 * cs.reduce((a, b) => a + b, 0)) / total);
  const maxPct = Math.max(1, ...sectorPct);
  const ticks = niceTicks(0, maxPct, 5).filter((v) => v > 0);
  const ringMax = ticks[ticks.length - 1] ?? maxPct;

  const cx = plot.x + plot.w / 2, cy = plot.y + plot.h / 2;
  const R = Math.max(40, Math.min(plot.w, plot.h) / 2 - 30);
  const r0 = R * 0.11; // calm circle
  const rad = (p: number) => r0 + ((R - r0) * p) / ringMax;
  const ang = (deg: number) => ((deg - 90) * Math.PI) / 180; // compass -> canvas

  // Rings and spokes.
  g.lineWidth = 1;
  for (const p of ticks) {
    g.beginPath();
    g.arc(cx, cy, rad(p), 0, Math.PI * 2);
    g.strokeStyle = p === ringMax ? c.gridStrong : c.grid;
    g.stroke();
  }
  for (let s = 0; s < n; s++) {
    const a = ang((s * 360) / n);
    line(d, [[cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)], [cx + R * Math.cos(a), cy + R * Math.sin(a)]], s % (n / 4) === 0 ? c.gridStrong : c.grid, 1);
  }

  // Stacked wedges, gentle wind innermost.
  const half = (Math.PI / n) * 0.86;
  for (let s = 0; s < n; s++) {
    const a = ang((s * 360) / n);
    let cum = 0;
    for (let b = 0; b < nb; b++) {
      const p = (100 * rose.counts[s][b]) / total;
      if (p <= 0) continue;
      const ri = rad(cum), ro = rad(cum + p);
      g.beginPath();
      g.arc(cx, cy, ro, a - half, a + half);
      g.arc(cx, cy, ri, a + half, a - half, true);
      g.closePath();
      g.fillStyle = bandColor(b, nb, c.dark);
      g.fill();
      g.strokeStyle = c.bg;
      g.lineWidth = 0.7;
      g.stroke();
      cum += p;
    }
  }

  // Calm circle.
  g.beginPath();
  g.arc(cx, cy, r0, 0, Math.PI * 2);
  g.fillStyle = c.bg;
  g.fill();
  g.strokeStyle = c.frame;
  g.lineWidth = 1;
  g.stroke();
  const calmPct = (100 * rose.calm) / total;
  text(d, `${nf(calmPct, 1)}%`, cx, cy + 4, { size: Math.max(9, Math.min(11, r0 * 0.5)), weight: 600, align: "center", ltr: true });

  // Ring labels along the emptiest direction.
  let quiet = 0;
  sectorPct.forEach((p, s) => { if (p < sectorPct[quiet]) quiet = s; });
  const la = ang(((quiet + 0.5) * 360) / n);
  for (const p of ticks) {
    const r = rad(p);
    const x = cx + r * Math.cos(la), y = cy + r * Math.sin(la);
    text(d, `${nf(p, p < 10 && !Number.isInteger(p) ? 1 : 0)}%`, x, y + 3, { size: 10, color: c.muted, align: "center", ltr: true });
  }

  // Direction labels: all 16, cardinals bold.
  const dirs = T.dirs;
  const labelN = n === 16 ? 16 : 8;
  for (let k = 0; k < labelN; k++) {
    const deg = (k * 360) / labelN;
    const a = ang(deg);
    const card = k % (labelN / 4) === 0;
    const label = dirs[(k * 16) / labelN];
    text(d, label, cx + (R + 16) * Math.cos(a), cy + (R + 16) * Math.sin(a) + 4, { size: card ? 13 : 10.5, weight: card ? 700 : 400, color: card ? c.ink : c.muted, align: "center" });
  }

  // Legend.
  const col = new Column(d, side);
  col.heading(T.speed);
  const lim = rose.limits;
  for (let b = nb - 1; b >= 0; b--) {
    const range = lim[b + 1] === Infinity ? `≥ ${nf(lim[b], 0)}` : `${nf(lim[b], lim[b] % 1 ? 1 : 0)}–${nf(lim[b + 1], 0)}`;
    const pct = (100 * rose.counts.reduce((a, cs) => a + cs[b], 0)) / total;
    col.row(range, `${nf(pct, 1)}%`, { fill: bandColor(b, nb, c.dark) }, { ltrLabel: true });
  }
  col.row(T.calmBelow.replace("{v}", nf(rose.calmThreshold, 1)), `${nf(calmPct, 1)}%`, { fill: c.bg, stroke: c.frame });
  col.gap(10);
  const prevDeg = (rose.prevailing * 360) / n;
  col.row(T.prevailing, `${nf(prevDeg, 0)}°\u200E  ${dirs[Math.round((prevDeg / 360) * 16) % 16]}`, undefined, { weight: 600 });
  col.row(T.mean, `${nf(rose.meanSpeed, 1)} ${T.ms}`);
  col.gap(8);
  col.para(T.blowsFrom);
  col.para(T.note);
}
