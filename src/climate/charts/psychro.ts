/**
 * Psychrometric chart: dry bulb along the bottom, humidity ratio on the
 * right (the usual ASHRAE / Ladybug layout), saturation and RH curves at the
 * file's mean station pressure, one point per filtered hour, and the Givoni
 * (1992) strategy zones with an hours table beside the chart.
 */
import { niceTicks, paletteFor, paletteRgb } from "../../analysis/colors";
import type { ClimateSource } from "../builtin";
import { GIVONI_ZONES, givoniHoursFromMask, givoniPolygons, givoniZoneMask, type GivoniHours, type GivoniZoneId, type Pt } from "../givoni";
import { satW, wFromRh } from "../psychro";
import { ALL_HOURS, hourMask, hourlyHumidityRatio, meanPressure } from "../stats";
import { HOURS, type EpwData } from "../epw";
import { filterLabel, stringsFor } from "./common";
import type { ChartOptions, ColorBy } from "./options";
import { Column, frame, hex, line, measure, monthColor, nf, oklch, rgba, splitArea, text, type DrawCtx } from "./style";
import type { RGB } from "../../analysis/colors";

/** Logical height of the strategy table drawn under the chart (`psyTable: "below"`), key included. */
export const PSY_BELOW_TH = 235;

/** Zone colours (OKLCh hues chosen to stay apart) and label anchors (°C, g/kg). */
export const ZONE_STYLE: Record<GivoniZoneId, { hue: number; anchor: Pt; dash?: number[] }> = {
  comfort: { hue: 150, anchor: [23.5, 9] },
  ventilation: { hue: 200, anchor: [24, 18.6] },
  mass: { hue: 60, anchor: [31.5, 1.3] },
  massNight: { hue: 330, anchor: [35, 3.2] },
  evapDirect: { hue: 255, anchor: [40.5, 1.3] },
  evapIndirect: { hue: 285, anchor: [41.5, 6.5], dash: [6, 4] },
  passiveSolar: { hue: 25, anchor: [14.25, 4] },
};
export const zoneRgb = (z: GivoniZoneId, dark: boolean): RGB => oklch(dark ? 0.74 : 0.56, 0.15, ZONE_STYLE[z].hue);

/**
 * Per climate file, computed once: humidity ratio, mean pressure and the Givoni zones of every
 * hour (givoniZoneMask, the expensive part), plus the hour counts already made for a filter and
 * set of strategies. The panel table and the chart share them (review S9: was two full
 * classifications per render, ~85-125 ms).
 */
const cache = new WeakMap<EpwData, { w: Float32Array; p: number; zones?: Uint8Array; hours: Map<string, GivoniHours> }>();
function states(d: EpwData) {
  let s = cache.get(d);
  if (!s) cache.set(d, (s = { w: hourlyHumidityRatio(d), p: meanPressure(d), hours: new Map() }));
  return s;
}

export function psychroHours(src: ClimateSource, o: ChartOptions): GivoniHours {
  const s = states(src.data);
  const filter = o.filter ?? ALL_HOURS;
  const zones = o.zones ?? GIVONI_ZONES;
  const key = JSON.stringify([filter, [...zones].sort()]);
  let r = s.hours.get(key);
  if (!r) {
    s.zones ??= givoniZoneMask(src.data.dryBulb, s.w, s.p);
    r = givoniHoursFromMask(s.zones, src.data.dryBulb, s.w, zones, hourMask(src.data, filter));
    if (s.hours.size > 64) s.hours.clear();
    s.hours.set(key, r);
  }
  return r;
}

function pointColor(by: ColorBy, d: EpwData, i: number, dark: boolean, range: [number, number]): RGB {
  switch (by) {
    case "month": return monthColor(d.month[i], dark);
    case "none": return oklch(dark ? 0.75 : 0.5, 0.06, 250);
    case "hour": {
      // Night dark, midday bright (sun palette by distance from 13:00).
      const x = 1 - Math.abs(((d.hour[i] + 0.5 - 13 + 24) % 24) - 12) / 12;
      return paletteRgb(0.05 + 0.9 * x, paletteFor("psychrometric"));
    }
    default: {
      const v = by === "rh" ? d.rh[i] : by === "ghi" ? d.ghi[i] : d.windSpeed[i];
      return paletteRgb((v - range[0]) / (range[1] - range[0] || 1), paletteFor("psychrometric"));
    }
  }
}

export function drawPsychro(d: DrawCtx, src: ClimateSource, o: ChartOptions) {
  const { S } = stringsFor(o);
  const C = S.climate, T = C.psy;
  const data = src.data;
  const f = o.filter ?? ALL_HOURS;
  const by: ColorBy = o.colorBy ?? "month";
  const zones = new Set(o.zones ?? GIVONI_ZONES);
  const { w: W, p } = states(data);
  const mask = hourMask(data, f);
  let nShown = 0;
  for (let i = 0; i < HOURS; i++) nShown += mask[i];
  const area = frame(d, T.title, `${filterLabel(f, S)} · ${T.points.replace("{n}", nShown.toLocaleString("en-US"))}`, src.label, src.credit, !!o.transparent);
  // Table beside the chart (default) or in two columns under it (narrow or tall panels).
  const below = o.psyTable === "below";
  const TH = PSY_BELOW_TH;
  const { plot: P0, side } = below
    ? { plot: { x: area.x, y: area.y, w: area.w, h: area.h - TH - 14 }, side: { x: area.x, y: area.y + area.h - TH, w: area.w, h: TH } }
    : splitArea(d, area, 285);
  const g = d.g, c = d.c;
  // Room for axes: x labels below, W labels on the right.
  const plot = { x: P0.x + 8, y: P0.y + 6, w: P0.w - 8 - 46, h: P0.h - 6 - 40 };

  let tmin = Infinity, tmax = -Infinity, wmax = 0;
  for (let i = 0; i < HOURS; i++) {
    const t = data.dryBulb[i];
    if (Number.isNaN(t)) continue;
    tmin = Math.min(tmin, t); tmax = Math.max(tmax, t);
    if (!Number.isNaN(W[i])) wmax = Math.max(wmax, W[i] * 1000);
  }
  const x0 = Math.min(0, Math.floor(tmin / 5) * 5), x1 = Math.max(50, Math.ceil(tmax / 5) * 5);
  const y1 = Math.max(25, Math.ceil((wmax + 2) / 5) * 5);
  const X = (t: number) => plot.x + ((t - x0) / (x1 - x0)) * plot.w;
  const Y = (wg: number) => plot.y + plot.h - (Math.min(wg, y1) / y1) * plot.h;

  // Region under the saturation curve, used to clip grid lines, zones and RH curves.
  const sat: [number, number][] = [];
  for (let t = x0; t <= x1 + 1e-9; t += 0.25) sat.push([X(t), Y(satW(t, p) * 1000)]);
  const clipUnderSat = () => {
    g.beginPath();
    g.moveTo(X(x0), Y(0));
    for (const [x, y] of sat) g.lineTo(x, y);
    g.lineTo(X(x1), Y(0));
    g.closePath();
    g.save();
    g.clip();
  };

  // Frame and axes.
  g.strokeStyle = c.frame;
  g.lineWidth = 1;
  line(d, [[plot.x, plot.y + plot.h], [plot.x + plot.w, plot.y + plot.h], [plot.x + plot.w, plot.y]], c.frame, 1);
  for (let t = x0; t <= x1; t += 5) {
    text(d, nf(t), X(t), plot.y + plot.h + 15, { size: 10.5, color: c.muted, align: "center", ltr: true });
  }
  text(d, T.dryBulb, plot.x + plot.w / 2, plot.y + plot.h + 34, { size: 11.5, align: "center" });
  for (const wv of niceTicks(0, y1, 7)) {
    text(d, nf(wv), plot.x + plot.w + 6, Y(wv) + 4, { size: 10.5, color: c.muted, ltr: true });
  }
  g.save();
  g.translate(plot.x + plot.w + 38, plot.y + plot.h / 2);
  g.rotate(Math.PI / 2);
  text(d, T.hr, 0, 0, { size: 11.5, align: "center" });
  g.restore();

  clipUnderSat();
  // Grid: dry bulb every 5 °C, humidity ratio ticks.
  for (let t = x0; t <= x1; t += 5) line(d, [[X(t), plot.y], [X(t), plot.y + plot.h]], c.grid, 1);
  for (const wv of niceTicks(0, y1, 7)) line(d, [[plot.x, Y(wv)], [plot.x + plot.w, Y(wv)]], c.grid, 1);
  // RH curves 10..90 %.
  const rhLabels: [string, number, number, boolean][] = [];
  for (let rh = 10; rh <= 90; rh += 10) {
    const pts: [number, number][] = [];
    let top = false;
    let prev: [number, number] | null = null;
    for (let t = x0; t <= x1 + 1e-9; t += 0.5) {
      const wExact = wFromRh(t, rh / 100, p) * 1000;
      if (wExact > y1) {
        // End exactly on the top edge.
        if (prev) {
          const tt = prev[0] + ((y1 - prev[1]) / (wExact - prev[1])) * (t - prev[0]);
          pts.push([X(tt), Y(y1)]);
        }
        top = true;
        break;
      }
      pts.push([X(t), Y(wExact)]);
      prev = [t, wExact];
    }
    line(d, pts, c.gridStrong, rh === 50 ? 1.1 : 0.8);
    const end = pts[pts.length - 1];
    if (end) rhLabels.push([`${rh}%`, end[0], end[1], top]);
  }

  // Zone fills.
  const polys = givoniPolygons(p);
  const order = GIVONI_ZONES.filter((z) => zones.has(z));
  for (const z of order) {
    const rgb = zoneRgb(z, c.dark);
    g.beginPath();
    polys[z].forEach(([t, wv], k) => (k ? g.lineTo(X(t), Y(wv)) : g.moveTo(X(t), Y(wv))));
    g.closePath();
    g.fillStyle = rgba(rgb, z === "comfort" ? 0.16 : 0.07);
    g.fill();
  }

  // Hourly points.
  let range: [number, number] = [0, 1];
  if (by === "rh") range = [0, 100];
  else if (by === "ghi") range = [0, 1000];
  else if (by === "windSpeed") range = [0, 10];
  const r = 1.7;
  for (let i = 0; i < HOURS; i++) {
    if (!mask[i] || Number.isNaN(W[i])) continue;
    g.fillStyle = rgba(pointColor(by, data, i, c.dark, range), 0.62);
    g.fillRect(X(data.dryBulb[i]) - r, Y(W[i] * 1000) - r, 2 * r, 2 * r);
  }

  // Zone outlines.
  for (const z of order) {
    const rgb = zoneRgb(z, c.dark);
    g.beginPath();
    polys[z].forEach(([t, wv], k) => (k ? g.lineTo(X(t), Y(wv)) : g.moveTo(X(t), Y(wv))));
    g.closePath();
    g.strokeStyle = hex(rgb);
    g.lineWidth = z === "comfort" ? 2.2 : 1.6;
    g.setLineDash(ZONE_STYLE[z].dash ?? []);
    g.stroke();
    g.setLineDash([]);
  }
  g.restore(); // end clip

  // Saturation curve and RH labels.
  line(d, sat.filter(([, y]) => y >= plot.y - 0.5), c.ink, 1.8);
  for (const [s, x, y, top] of rhLabels) {
    if (top) text(d, s, x, plot.y - 3, { size: 9.5, color: c.muted, align: "center", ltr: true });
    // Curve leaves through the right axis: label just inside, above the curve.
    else text(d, s, x - 4, y - 5, { size: 9.5, color: c.muted, align: "right", ltr: true });
  }
  const satLabelT = x0 + (x1 - x0) * 0.32;
  text(d, T.saturation, X(satLabelT) - 6, Y(satW(satLabelT, p) * 1000) - 6, { size: 10, color: c.muted, align: "right" });

  // Numbered badges on the zones.
  order.forEach((z) => {
    const [t, wv] = ZONE_STYLE[z].anchor;
    badge(d, X(t), Y(wv), GIVONI_ZONES.indexOf(z) + 1, hex(zoneRgb(z, c.dark)));
  });

  // Side panel: colour legend, then the hours table. Under the chart: the key across the full
  // width, then the zones and the totals in two columns.
  const col = new Column(d, side);
  col.heading(`${T.colorBy}: ${T.by[by]}`, below ? 11 : 11.5);
  if (by === "month") {
    // Beside: 6 a row in two rows; below: all twelve in one row when they fit.
    const perRow = below && 12 * (measure(d, S.monthsShort.reduce((a, b) => (b.length > a.length ? b : a), ""), 10) + 20) <= side.w ? 12 : 6;
    const cw = side.w / perRow;
    // Full names when all twelve fit ("Jan"), else the short form for all (Arabic: 1-12).
    const longNames = S.months.every((n) => measure(d, n, 10) <= cw - 16);
    for (let m = 0; m < 12; m++) {
      const cx = col.at((m % perRow) * cw) + (d.rtl ? -10 : 0);
      const cy = col.y + 6 + Math.floor(m / perRow) * 18;
      g.fillStyle = hex(monthColor(m + 1, c.dark));
      g.fillRect(cx, cy, 10, 10);
      const name = longNames ? S.months[m] : S.monthsShort[m];
      text(d, name, cx + (d.rtl ? -3 : 13), cy + 9, { size: 10, color: c.muted, align: d.rtl ? "right" : "left" });
    }
    col.gap(below ? 6 + (12 / perRow) * 18 : 40);
  } else if (by !== "none") {
    const bx = side.x, bw = below ? Math.min(side.w, 260) : side.w, y = col.y + 6;
    const grad = g.createLinearGradient(bx, 0, bx + bw, 0);
    for (let k = 0; k <= 16; k++) {
      const tt = k / 16;
      const v = by === "hour" ? 0.05 + 0.9 * (1 - Math.abs(tt * 24 - 12) / 12) : tt;
      grad.addColorStop(tt, hex(paletteRgb(v, paletteFor("psychrometric"))));
    }
    g.fillStyle = grad;
    g.fillRect(bx, y, bw, 9);
    const lab = by === "hour" ? ["00", "06", "12", "18", "24"] : [nf(range[0]), nf((range[0] + range[1]) / 2), nf(range[1])];
    lab.forEach((s, k) => text(d, s, bx + (bw * k) / (lab.length - 1), y + 22, { size: 9.5, color: c.muted, align: k === 0 ? "left" : k === lab.length - 1 ? "right" : "center", ltr: true }));
    col.gap(32);
  } else col.gap(4);

  const hrs = psychroHours(src, o);
  const tot = Math.max(1, hrs.total);
  const pct = (n: number) => `${n.toLocaleString("en-US")}  ${nf((100 * n) / tot, 0).padStart(3, " ")}%`;
  // Under the chart: the zones in the first column, the totals and the note in the second.
  let zc = col, tc = col;
  if (below) {
    const cw = (side.w - 24) / 2, y0 = col.y;
    const first = { x: d.rtl ? side.x + side.w - cw : side.x, w: cw }, second = { x: d.rtl ? side.x : side.x + side.w - cw, w: cw };
    zc = new Column(d, { ...first, y: y0 }, y0 - 4);
    tc = new Column(d, { ...second, y: y0 }, y0 - 4);
  }
  zc.heading(T.zones, below ? 11.5 : 12.5);
  zc.para(T.zonesSub, 10);
  for (const z of order) {
    const v = z === "comfort" ? hrs.comfort : hrs.strategy[z];
    const rgb = zoneRgb(z, c.dark);
    zc.row(`${GIVONI_ZONES.indexOf(z) + 1}  ${T.zone[z]}`, pct(v), { fill: rgba(rgb, 0.25), stroke: hex(rgb), dash: ZONE_STYLE[z].dash }, { size: 11 });
  }
  if (!below) {
    col.gap(4);
    line(d, [[side.x, col.y + 5], [side.x + side.w, col.y + 5]], c.gridStrong, 1);
  } else {
    tc.gap(4);
  }
  tc.row(T.covered, pct(hrs.covered), undefined, { weight: 600, size: 11 });
  tc.row(T.outside.heating, pct(hrs.outside.heating), undefined, { size: 11, color: c.muted });
  tc.row(T.outside.cooling, pct(hrs.outside.cooling), undefined, { size: 11, color: c.muted });
  tc.row(T.outside.dry, pct(hrs.outside.dry), undefined, { size: 11, color: c.muted });
  tc.gap(6);
  tc.para(T.note, 9.5);
}

function badge(d: DrawCtx, x: number, y: number, n: number, color: string) {
  const g = d.g;
  g.beginPath();
  g.arc(x, y, 8, 0, Math.PI * 2);
  g.fillStyle = d.c.bg;
  g.fill();
  g.lineWidth = 1.6;
  g.strokeStyle = color;
  g.stroke();
  text(d, String(n), x, y + 3.6, { size: 10, weight: 700, color, align: "center", ltr: true });
}
