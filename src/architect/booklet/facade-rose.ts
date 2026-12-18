/**
 * The "façade rose" of the cover: for each compass direction the building's walls face, two bars
 * from the centre, the hot-season and the winter solar radiation those walls receive (mean
 * kWh/m², the radiation page's numbers) of its main walls, north up; the roof's hot-season value sits in the centre.
 * One picture tells which sides of this building take the sun, and in which season.
 */
import { WALL_DIRS, type BuildingStudy } from "./building";
import { mainWalls } from "./building-text";
import { num } from "./format";
import { font, INK, LINE, MUTED, SOFT, T, type PageEnv, type Rect } from "./pages";
import { COOL, HOT, icon } from "./tiles";

/** The roof is shown when it has at least this area, m². */
const MIN_AREA = 0.5;

/** Height the rose needs for its width (the legend line under it included), mm. */
export const facadeRoseHeight = (w: number) => w + 8;

/**
 * Draws the rose in r (a square of side r.w plus the legend line). `labels`: words for the
 * legend (hot season, winter, unit) and the roof. Returns false when the study has no wall data.
 */
export function facadeRose(e: PageEnv, r: Rect, st: BuildingStudy, labels: { hot: string; winter: string; unit: string; roof: string }): boolean {
  const g = e.g, L = e.L;
  const main = mainWalls(st);
  const vals = WALL_DIRS.map((d) => ({
    d,
    // Only the main walls (MAIN_WALL_SHARE of the wall area): a 1 m² return would set the scale.
    on: main.includes(d),
    hot: st.radSummer.groups[d]?.mean ?? 0,
    win: st.radWinter.groups[d]?.mean ?? 0,
  }));
  const max = Math.max(0, ...vals.filter((v) => v.on).flatMap((v) => [v.hot, v.win]));
  if (!(max > 0)) return false;
  const side = Math.min(r.w, r.h - 8);
  const cx = r.x + r.w / 2, cy = r.y + side / 2;
  const R = side / 2 - 6.5, r0 = R * 0.3;
  const rad = (deg: number) => (deg * Math.PI) / 180;
  // Canvas angle of a compass bearing (north up, clockwise).
  const ang = (bearing: number) => rad(bearing - 90);
  g.save();
  g.setLineDash([]);
  // Faint rings: the largest value and half of it.
  g.strokeStyle = LINE; g.lineWidth = 0.15;
  for (const f of [0.5, 1]) { g.beginPath(); g.arc(cx, cy, r0 + (R - r0) * f, 0, Math.PI * 2); g.stroke(); }
  const la = ang(22.5);
  T(e, num(L, max), cx + (R + 1.6) * Math.cos(la), cy + (R + 1.6) * Math.sin(la), { size: 1.9, color: MUTED, align: "left" });
  // Spokes and compass letters.
  vals.forEach((v, i) => {
    const a = ang(i * 45);
    g.strokeStyle = "#e6e8ec"; g.lineWidth = 0.15;
    g.beginPath(); g.moveTo(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)); g.lineTo(cx + R * Math.cos(a), cy + R * Math.sin(a)); g.stroke();
    const lr = R + 3.4;
    T(e, L.A.climate.wind.dirs[2 * i], cx + lr * Math.cos(a), cy + lr * Math.sin(a) + 0.9, {
      size: i % 2 ? 2.1 : 2.6, weight: i % 2 ? 400 : 700, color: v.on ? INK : "#b4b9c1", align: "center",
    });
  });
  // Bars: two wedges per direction (hot season then winter, clockwise).
  const wedge = (bearing: number, half: number, len: number, color: string) => {
    const a0 = ang(bearing - half), a1 = ang(bearing + half), rr = r0 + len;
    g.fillStyle = color;
    g.beginPath(); g.arc(cx, cy, rr, a0, a1); g.arc(cx, cy, r0, a1, a0, true); g.closePath(); g.fill();
  };
  vals.forEach((v, i) => {
    if (!v.on) return;
    const b = i * 45;
    wedge(b - 7.5, 7, ((R - r0) * v.hot) / max, HOT);
    wedge(b + 7.5, 7, ((R - r0) * v.win) / max, COOL);
    // The hot-season value at the end of its bar, outside along the spoke.
    const lr = r0 + ((R - r0) * v.hot) / max + 2.6, a = ang(b - 7.5);
    const tx = cx + lr * Math.cos(a), ty = cy + lr * Math.sin(a);
    T(e, num(L, v.hot), tx, ty + 0.8, { size: 2.1, weight: 600, color: HOT, align: "center" });
  });
  // Centre: the roof.
  g.fillStyle = SOFT; g.strokeStyle = LINE; g.lineWidth = 0.2;
  g.beginPath(); g.arc(cx, cy, r0 - 0.6, 0, Math.PI * 2); g.fill(); g.stroke();
  const roof = st.radSummer.groups.roof?.mean;
  if (roof !== undefined && (st.area.roof ?? 0) >= MIN_AREA) {
    const s = Math.min(3.4, r0 * 0.55);
    icon(e, "roof", cx - s / 2, cy - r0 * 0.72, s, MUTED);
    T(e, num(L, roof), cx, cy + r0 * 0.18, { size: Math.min(3, r0 * 0.42), weight: 700, color: HOT, align: "center" });
    T(e, labels.roof, cx, cy + r0 * 0.62, { size: Math.min(1.9, r0 * 0.3), color: MUTED, align: "center" });
  }
  // Legend line under the rose.
  const ly = cy + side / 2 + 3.5;
  const items: [string, string][] = [[labels.hot, HOT], [labels.winter, COOL]];
  const rtl = L.rtl;
  let x = rtl ? r.x + r.w : r.x;
  for (const [label, color] of items) {
    g.fillStyle = color;
    g.fillRect(rtl ? x - 3 : x, ly - 2, 3, 2.2);
    x += rtl ? -4.2 : 4.2;
    T(e, label, x, ly, { size: 2.2, align: rtl ? "right" : "left" });
    font(g, 2.2);
    const w = g.measureText(label).width;
    x += (rtl ? -1 : 1) * (w + 4);
  }
  T(e, labels.unit, rtl ? r.x : r.x + r.w, ly, { size: 2.1, color: MUTED, align: rtl ? "left" : "right" });
  g.restore();
  return true;
}
