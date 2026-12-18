/**
 * A small explanatory drawing for each design guideline (guidelines.ts), drawn in mm inside the
 * square the guideline page gives it. The drawing carries the guideline's own numbers (wall
 * radiation, overhang depth and sun angles, daily range, wind direction ...), so the words beside
 * it can stay short.
 *
 * Geometry is truthful: angles are drawn at the site's angles, an overhang at its ratio to the
 * window height, bars and bands in proportion to their values. Drawings are never mirrored in
 * Arabic: plans are north-up, sections keep south (outside) on the left. Only the words follow
 * the language, and every label goes through T() (Arabic shaping, numbers in isolates).
 *
 * Everything is laid out in a 100 × 100 unit square scaled into the rect; text sizes and line
 * widths scale with the square's side (text never below 1.7 mm). Nothing is drawn outside the rect
 * (labels are pushed inside it; areas are clipped by hand, not by the canvas).
 *
 * pages.ts imports this module (and this module imports pages.ts): nothing from ./pages is read
 * at module top level, only inside functions.
 */
import { ACCENT, font, INK, LINE, MUTED, T, type PageEnv, type Rect } from "./pages";
import { compassShort, iso, isoNums, monthList, nf, num, type Lang } from "./format";
import type { Guideline, GuidelineId, GVal } from "./guidelines";

// Colours (strings, so safe at top level): warm sun, cool air / winter / night.
const SUN = "#e8a317", SUN_TXT = "#a8700b", COOL = "#3b7dd8", COOL_TXT = "#2c64b4";
const WALL_FILL = "#d9dde3", CUT = "#525b69";

/** The drawings' own few words. */
const DG = {
  en: { outside: "outside", inside: "inside", day: "day", night: "night", court: "court", section: "section", plan: "plan", screen: "louvres", hot: "hot", cooler: "cooler", perm: "always open", temp: "openable" },
  ar: { outside: "خارج", inside: "داخل", day: "نهار", night: "ليل", court: "فناء", section: "مقطع", plan: "مسقط", screen: "مشربية", hot: "حار", cooler: "أبرد", perm: "مفتوحة دائمًا", temp: "قابلة للفتح" },
};
type Words = typeof DG.en;

type P = [number, number];

/** Drawing context: unit square (0..100) → mm. */
interface C {
  e: PageEnv;
  g: CanvasRenderingContext2D;
  L: Lang;
  r: Rect;
  /** Side of the square, mm. */
  s: number;
  x0: number;
  y0: number;
  /** mm per unit. */
  k: number;
  w: Words;
}

// ------------------------------------------------------------------ kit

const X = (c: C, u: number) => c.x0 + u * c.k;
const Y = (c: C, v: number) => c.y0 + v * c.k;
/** Line width, mm, given as mm at a 40 mm square. */
const lw = (c: C, w: number) => Math.max(0.14, (w * c.s) / 40);
/** Text size, mm: 2.2 mm at 40 mm, never below 1.7 mm. */
const fs = (c: C, f = 1) => Math.max(1.7, Math.min(0.055 * c.s, 3) * f);
/** A text size in units. */
const fu = (c: C, f = 1) => fs(c, f) / c.k;

interface PathOpts { stroke?: string; fill?: string; w?: number; dash?: number[]; close?: boolean; cap?: CanvasLineCap }
function path(c: C, pts: P[], o: PathOpts) {
  if (pts.length < 2) return;
  const g = c.g;
  g.beginPath();
  g.moveTo(X(c, pts[0][0]), Y(c, pts[0][1]));
  for (const p of pts.slice(1)) g.lineTo(X(c, p[0]), Y(c, p[1]));
  if (o.close || o.fill) g.closePath();
  if (o.fill) { g.fillStyle = o.fill; g.fill(); }
  if (o.stroke) {
    g.strokeStyle = o.stroke; g.lineWidth = lw(c, o.w ?? 0.3);
    g.setLineDash((o.dash ?? []).map((d) => d * c.k));
    g.lineCap = o.cap ?? "butt"; g.lineJoin = "round";
    g.stroke();
    g.setLineDash([]);
  }
}
const box = (c: C, x: number, y: number, w: number, h: number, o: PathOpts) => path(c, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], { close: true, ...o });

function circle(c: C, u: number, v: number, R: number, o: PathOpts) {
  const g = c.g;
  g.beginPath(); g.arc(X(c, u), Y(c, v), R * c.k, 0, Math.PI * 2);
  if (o.fill) { g.fillStyle = o.fill; g.fill(); }
  if (o.stroke) { g.strokeStyle = o.stroke; g.lineWidth = lw(c, o.w ?? 0.3); g.setLineDash([]); g.stroke(); }
}
/** An arc of radius R (units) from angle a0 to a1 (radians, canvas sense: clockwise on the page). */
function arc(c: C, u: number, v: number, R: number, a0: number, a1: number, color: string, w = 0.25) {
  const g = c.g;
  g.beginPath(); g.arc(X(c, u), Y(c, v), R * c.k, a0, a1);
  g.strokeStyle = color; g.lineWidth = lw(c, w); g.setLineDash([]); g.stroke();
}
/** Filled arrowhead at the end of the segment a → b. */
function head(c: C, a: P, b: P, color: string, size = 3.2) {
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const ux = (b[0] - a[0]) / d, uy = (b[1] - a[1]) / d;
  const L = size * Math.max(1, 0.65 * fu(c) / 4.5), W = L * 0.42;
  path(c, [b, [b[0] - ux * L - uy * W, b[1] - uy * L + ux * W], [b[0] - ux * L + uy * W, b[1] - uy * L - ux * W]], { fill: color });
}
/** Polyline with an arrowhead at its end (and optionally at its start). */
function arrow(c: C, pts: P[], color: string, w = 0.3, o: { dash?: number[]; both?: boolean; size?: number } = {}) {
  path(c, pts, { stroke: color, w, dash: o.dash });
  head(c, pts[pts.length - 2], pts[pts.length - 1], color, o.size);
  if (o.both) head(c, pts[1], pts[0], color, o.size);
}

/** Clips a polygon to an axis-aligned box (Sutherland–Hodgman). */
function clipPoly(pts: P[], x0: number, y0: number, x1: number, y1: number): P[] {
  const edges: [(p: P) => boolean, (a: P, b: P) => P][] = [
    [(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= y0, (a, b) => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0]],
    [(p) => p[1] <= y1, (a, b) => [a[0] + ((b[0] - a[0]) * (y1 - a[1])) / (b[1] - a[1]), y1]],
  ];
  let out = pts;
  for (const [inside, cut] of edges) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[i], b = src[(i + 1) % src.length];
      if (inside(a)) { out.push(a); if (!inside(b)) out.push(cut(a, b)); } else if (inside(b)) out.push(cut(a, b));
    }
    if (!out.length) break;
  }
  return out;
}
/** Diagonal hatch inside a box (heavy material in section). */
function hatch(c: C, x: number, y: number, w: number, h: number, step: number, color: string) {
  for (let t = -h; t < w; t += step) {
    const seg = clipPoly([[x + t, y + h], [x + t + h, y], [x + t + h + 0.01, y], [x + t + 0.01, y + h]], x, y, x + w, y + h);
    if (seg.length >= 2) path(c, [seg[0], seg[Math.floor(seg.length / 2)]], { stroke: color, w: 0.12 });
  }
}

interface LabelOpts { align?: "left" | "center" | "right"; color?: string; weight?: number; f?: number; ltr?: boolean }
/**
 * A label centred vertically on v; x is its left edge, centre or right edge (physical sides).
 * Pushed back inside the rect if it would stick out.
 */
function label(c: C, s: string, u: number, v: number, o: LabelOpts = {}) {
  const size = fs(c, o.f ?? 1), weight = o.weight ?? 400;
  const rtl = c.L.rtl && !o.ltr;
  font(c.g, size, weight);
  const wdt = c.g.measureText(rtl ? isoNums(s) : s).width;
  const align = o.align ?? "center";
  let x = X(c, u);
  const left = align === "left" ? x : align === "right" ? x - wdt : x - wdt / 2;
  const pad = 0.15, minL = c.r.x + pad, maxR = c.r.x + c.r.w - pad;
  if (left < minL) x += minL - left;
  else if (left + wdt > maxR) x -= left + wdt - maxR;
  let y = Y(c, v) + 0.36 * size;
  y = Math.min(c.r.y + c.r.h - 0.25 * size, Math.max(c.r.y + 0.78 * size, y));
  T(c.e, s, x, y, { size, weight, color: o.color ?? INK, align, ltr: o.ltr });
}
/** Width of a label, units. */
function labelW(c: C, s: string, o: LabelOpts = {}) {
  font(c.g, fs(c, o.f ?? 1), o.weight ?? 400);
  return c.g.measureText(c.L.rtl && !o.ltr ? isoNums(s) : s).width / c.k;
}

/** A sun: disc and rays. */
function sun(c: C, u: number, v: number, R: number) {
  circle(c, u, v, R, { fill: SUN });
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    path(c, [[u + Math.cos(a) * R * 1.45, v + Math.sin(a) * R * 1.45], [u + Math.cos(a) * R * 2, v + Math.sin(a) * R * 2]], { stroke: SUN, w: 0.28, cap: "round" });
  }
}
/** A crescent moon (outer circle minus an offset circle). */
function moon(c: C, u: number, v: number, R: number, color = COOL) {
  const d = R * 0.9, yi = Math.sqrt(R * R - (d * d) / 4), t = Math.atan2(yi, d / 2), p = Math.atan2(yi, -d / 2);
  const g = c.g;
  g.beginPath();
  g.arc(X(c, u), Y(c, v), R * c.k, t, 2 * Math.PI - t);
  g.arc(X(c, u + d), Y(c, v), R * c.k, -p, p, true);
  g.closePath(); g.fillStyle = color; g.fill();
}
function star(c: C, u: number, v: number, R: number, color = COOL) {
  path(c, [[u - R, v], [u + R, v]], { stroke: color, w: 0.18, cap: "round" });
  path(c, [[u, v - R], [u, v + R]], { stroke: color, w: 0.18, cap: "round" });
}

/** A guideline value as the text prints it (format.ts val). */
function fv(L: Lang, v: GVal | undefined, digits?: number): string {
  if (v === undefined) return "–";
  if (typeof v === "number") return num(L, v, digits ?? (Number.isInteger(v) ? 0 : Math.abs(v * 10 - Math.round(v * 10)) < 1e-9 ? 1 : 2));
  if ("months" in v) return monthList(L, v.months);
  if ("gt" in v) return iso(L, `>\u00a0${nf(v.gt)}`);
  return compassShort(L, v.deg);
}
const numOf = (v: GVal | undefined, dflt = 0) => (typeof v === "number" ? v : v && "gt" in v ? v.gt : dflt);
const mix = (a: string, b: string, t: number) => {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const A = p(a), B = p(b), u = Math.max(0, Math.min(1, t));
  return `rgb(${A.map((x, i) => Math.round(x + (B[i] - x) * u)).join(",")})`;
};
const deg = (a: number) => (a * Math.PI) / 180;
const m = (L: Lang) => ({ unit: L.rtl ? "م" : "m", ms: L.rtl ? "م/ث" : "m/s", dec21: `21 ${L.A.months[11]}` });

// ------------------------------------------------------------------ the drawings

/** Plan: wall radiation in June–August as bands on each side (thickness ∝ kWh/m²), winter in blue. */
function orientation(c: C, x: Guideline) {
  const v = x.vars, L = c.L;
  const S = { N: numOf(v.sN), E: numOf(v.sE), S: numOf(v.sS), W: numOf(v.sW) };
  const mx = Math.max(S.N, S.E, S.S, S.W, 1), mn = Math.min(S.N, S.E, S.S, S.W);
  const th = (q: number) => (13 * q) / mx;
  const col = (q: number) => mix("#f7dfa0", ACCENT, mx > mn ? (q - mn) / (mx - mn) : 1);
  const bx0 = 31, bx1 = 69, by0 = 38, by1 = 58, cx = 50, cy = (by0 + by1) / 2;
  box(c, bx0, by0 - th(S.N), bx1 - bx0, th(S.N), { fill: col(S.N) });
  box(c, bx0, by1, bx1 - bx0, th(S.S), { fill: col(S.S) });
  box(c, bx0 - th(S.W), by0, th(S.W), by1 - by0, { fill: col(S.W) });
  box(c, bx1, by0, th(S.E), by1 - by0, { fill: col(S.E) });
  box(c, bx0, by0, bx1 - bx0, by1 - by0, { fill: "#ffffff", stroke: INK, w: 0.35 });
  const lh = fu(c) * 1.15;
  label(c, fv(L, v.sN), cx, by0 - th(S.N) - lh * 0.75, { weight: 600 });
  label(c, fv(L, v.sS), cx, by1 + th(S.S) + lh * 0.75, { weight: 600 });
  label(c, fv(L, v.wS), cx, by1 + th(S.S) + lh * 1.8, { color: COOL_TXT });
  const wx = bx0 - th(S.W) - 1.5, ex = bx1 + th(S.E) + 1.5;
  label(c, fv(L, v.sW), wx, cy - lh * 0.5, { align: "right", weight: 600 });
  label(c, fv(L, v.wW), wx, cy + lh * 0.55, { align: "right", color: COOL_TXT });
  label(c, fv(L, v.sE), ex, cy - lh * 0.5, { align: "left", weight: 600 });
  label(c, fv(L, v.wE), ex, cy + lh * 0.55, { align: "left", color: COOL_TXT });
  northArrow(c, 92, 4, 14);
  // Legend: summer, winter, unit (in reading order).
  label(c, "kWh/m²", 2, 4 + fu(c) * 0.5, { ltr: true, color: MUTED, f: 0.85, align: "left" });
  legend(c, 95, [
    { sw: col(mx), text: monthList(L, [6, 7, 8]) },
    { sw: COOL, text: monthList(L, [12, 1, 2]) },
  ]);
}

function northArrow(c: C, u: number, v0: number, len: number) {
  label(c, c.L.A.climate.wind.dirs[0], u, v0 + fu(c) * 0.5, { weight: 600, f: 0.9, ltr: true });
  const top = v0 + fu(c) * 1.2;
  arrow(c, [[u, top + len * 0.75], [u, top]], INK, 0.3, { size: 2.8 });
}

/** A row of legend items centred on the square, in reading order. */
function legend(c: C, v: number, items: { sw?: string; text: string; ltr?: boolean; color?: string }[]) {
  const o = { f: 0.85 };
  const swW = fu(c, 0.85) * 0.75, gap = fu(c) * 0.35, sep = fu(c) * 1.0;
  const ws = items.map((it) => (it.sw ? swW + gap : 0) + labelW(c, it.text, { ...o, ltr: it.ltr }));
  const tot = ws.reduce((a, b) => a + b, 0) + sep * (items.length - 1);
  const draw = (it: (typeof items)[number], i: number, u: number, v: number) => {
    // Swatch on the start side of its words.
    const swAt = c.L.rtl ? u + ws[i] - swW : u;
    const tAt = c.L.rtl ? u : u + swW + gap;
    if (it.sw) box(c, swAt, v - swW / 2, swW, swW, { fill: it.sw });
    label(c, it.text, tAt, v, { ...o, align: "left", ltr: it.ltr, color: it.color ?? INK });
  };
  if (tot > 96) {
    // Too wide for one row: one item per row, aligned on the start side, ending at v.
    const lh = fu(c) * 1.1;
    items.forEach((it, i) => draw(it, i, c.L.rtl ? 98 - ws[i] : 2, v - (items.length - 1 - i) * lh));
    return;
  }
  let u = 50 - tot / 2;
  for (const i of c.L.rtl ? [...items.keys()].reverse() : [...items.keys()]) { draw(items[i], i, u, v); u += ws[i] + sep; }
}

/** Plan: rooms around an open court; cool air from the court into the rooms. */
function courtyard(c: C, x: Guideline) {
  const o0 = 12, o1 = 84, i0 = 31, i1 = 65;
  box(c, o0, o0, o1 - o0, o1 - o0, { fill: WALL_FILL });
  box(c, i0, i0, i1 - i0, i1 - i0, { fill: "rgba(59,125,216,0.10)" });
  // Rooms: partitions from the outer wall to the court.
  const wl = 0.22;
  for (const [a, b] of [[[30, o0], [30, i0]], [[56, o0], [56, i0]], [[42, i1], [42, o1]], [[60, i1], [60, o1]], [[o0, 48], [i0, 48]], [[i1, 40], [o1, 40]], [[i1, 56], [o1, 56]]] as [P, P][]) path(c, [a, b], { stroke: INK, w: wl });
  box(c, o0, o0, o1 - o0, o1 - o0, { stroke: INK, w: 0.45 });
  // Court edge with door gaps at the middle of each side.
  const mid = (i0 + i1) / 2, gp = 3.2;
  for (const [a, b] of [[[i0, i0], [mid - gp, i0]], [[mid + gp, i0], [i1, i0]], [[i0, i1], [mid - gp, i1]], [[mid + gp, i1], [i1, i1]], [[i0, i0], [i0, mid - gp]], [[i0, mid + gp], [i0, i1]], [[i1, i0], [i1, mid - gp]], [[i1, mid + gp], [i1, i1]]] as [P, P][]) path(c, [a, b], { stroke: INK, w: 0.35 });
  // Pool in the court, cool air out through the doors.
  box(c, mid - 4, mid - 4, 8, 8, { fill: "rgba(59,125,216,0.35)", stroke: COOL, w: 0.2 });
  for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) arrow(c, [[mid + dx * 6.5, mid + dy * 6.5], [mid + dx * 20, mid + dy * 20]], COOL, 0.32, { size: 2.8 });
  label(c, c.w.court, (i0 + mid - 4) / 2 + 0.5, (i0 + mid - 4) / 2 + 0.5, { f: 0.8, color: COOL_TXT });
  label(c, `A1 = ${nf(numOf(x.vars.A1))}   A3 = ${nf(numOf(x.vars.A3))}`, 50, 94, { ltr: true, color: MUTED, f: 0.9 });
}

/** Common south-facing section: wall, window, overhang. South (outside) on the left. */
function section(c: C, ratio: number, o: { wx: number; head: number; hh: number; floor: number; roof: number; ohColor: string }) {
  const { wx, head, hh, floor, roof } = o, sill = head + hh, wt = 4;
  const D = ratio * hh, tip = wx - D;
  // Ground, roof slab, room.
  path(c, [[1, floor], [99, floor]], { stroke: INK, w: 0.3 });
  box(c, wx, roof - 3, 99 - wx, 3, { fill: CUT });
  // Wall with the window opening.
  box(c, wx, roof, wt, head - roof, { fill: CUT });
  box(c, wx, sill, wt, floor - sill, { fill: CUT });
  path(c, [[wx + wt / 2, head], [wx + wt / 2, sill]], { stroke: COOL, w: 0.25 });
  path(c, [[wx, head], [wx + wt, head]], { stroke: INK, w: 0.15 });
  path(c, [[wx, sill], [wx + wt, sill]], { stroke: INK, w: 0.15 });
  // Overhang at the window head.
  if (D > 0.3) box(c, tip, head - 2.4, D, 2.4, { fill: o.ohColor });
  return { tip, sill, D, wt };
}

/** Section through a south window: summer ray at the lowest shadow angle grazes the overhang tip onto the sill; the 21 December noon sun gets in below the shadow line. */
function southOverhang(c: C, x: Guideline) {
  const v = x.vars, L = c.L, U = m(L);
  const h = numOf(v.h, 1.5), depth = numOf(v.depth), ratio = Math.min(3.2, h > 0 ? depth / h : 0);
  const vsa = numOf(v.vsa), dec = numOf(v.decAlt);
  const wx = 58, head = 34, floor = 80;
  const hh = Math.max(14, Math.min(30, 50 / Math.max(ratio, 0.01)));
  const { tip, sill, D, wt } = section(c, ratio, { wx, head, hh, floor, roof: 19, ohColor: ACCENT });
  // Winter beam: the rays between the overhang tip and the sill, faint outside, stronger inside.
  const tw = Math.tan(deg(Math.max(dec, 1)));
  const yTop = Math.max(head, head + D * tw);
  if (yTop < sill) {
    const at = (p: P, xx: number): P => [xx, p[1] + (xx - p[0]) * tw];
    const top: P = [wx, yTop], bot: P = [wx, sill];
    const far = 1 / tw * 200;
    const outside = clipPoly([at(top, wx - far), top, bot, at(bot, wx - far)], 1, 1, wx, floor);
    path(c, outside, { fill: "rgba(59,125,216,0.10)" });
    const inside = clipPoly([top, at(top, wx + far), at(bot, wx + far), bot], wx + wt, 19, 99, floor);
    path(c, inside, { fill: "rgba(59,125,216,0.22)" });
    // Sunlit patch on the floor, the beam's lower edge, and its angle.
    const fx0 = wx + (floor - sill) / tw, fx1 = wx + (floor - yTop) / tw;
    if (fx0 < 99) path(c, [[fx0, floor], [Math.min(99, fx1), floor]], { stroke: COOL, w: 0.7 });
    path(c, clipLine(bot, at(bot, wx + far), wx + wt, 99, floor), { stroke: COOL, w: 0.22 });
    if (fx0 < 92) arc(c, fx0, floor, 7, Math.PI, Math.PI + deg(dec), COOL, 0.22);
    label(c, `${U.dec21}  ${iso(L, `${nf(dec)}°`)}`, 98, floor + fu(c) * 0.9, { color: COOL_TXT, align: "right" });
  }
  // Sunlit share of the window, outside below the sill.
  label(c, iso(L, `${nf(numOf(v.sunlit))}\u00a0%`), wx - 1.5, sill + fu(c) * 0.9, { color: COOL_TXT, align: "right", weight: 600 });
  // Summer ray: from the sky through the overhang tip down to the wall.
  const ts = Math.tan(deg(Math.max(vsa, 1)));
  const hit: P = [wx, head + D * ts];
  const back = Math.min((tip - 1) , (head - 2) / ts);
  arrow(c, [[tip - back, head - back * ts], hit], SUN, 0.35, { size: 2.6 });
  arc(c, wx, hit[1], 10, Math.PI, Math.PI + deg(vsa), SUN, 0.25);
  const la = Math.PI + deg(vsa) / 2;
  label(c, iso(L, `${nf(vsa)}°`), wx + Math.cos(la) * 13.5, hit[1] + Math.sin(la) * 13.5, { color: SUN_TXT, align: "right", weight: 600 });
  // Overhang depth (key dimension) and window height.
  const dy = head - 8;
  dim(c, [tip, dy], [wx, dy], ACCENT);
  label(c, `${fv(L, v.depth)} ${U.unit}`, (tip + wx) / 2, dy - fu(c) * 0.75, { color: ACCENT, weight: 600 });
  const hx = wx + wt + 3;
  dim(c, [hx, head], [hx, sill], MUTED);
  label(c, `${fv(L, v.h)} ${U.unit}`, hx + 1.5, head + Math.min(hh * 0.35, 9), { color: MUTED, align: "left" });
  label(c, L.A.climate.wind.dirs[8], 3, floor + fu(c) * 0.9, { color: MUTED, align: "left", f: 0.9, weight: 600, ltr: true });
}
/** A dimension line with end ticks. */
function dim(c: C, a: P, b: P, color: string) {
  path(c, [a, b], { stroke: color, w: 0.2 });
  const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, nx = -(b[1] - a[1]) / d * 1.8, ny = (b[0] - a[0]) / d * 1.8;
  for (const p of [a, b]) path(c, [[p[0] - nx, p[1] - ny], [p[0] + nx, p[1] + ny]], { stroke: color, w: 0.2 });
}
/** The part of segment a → b with x0 ≤ x ≤ x1 and y ≤ yMax. */
function clipLine(a: P, b: P, x0: number, x1: number, yMax: number): P[] {
  const pts = clipPoly([a, b, [b[0] + 1e-6, b[1]], [a[0] + 1e-6, a[1]]], x0, -1e9, x1, yMax);
  if (pts.length < 2) return [];
  const xs = pts.map((p) => p[0]), lo = Math.min(...xs), hi = Math.max(...xs);
  const yAt = (xx: number) => a[1] + ((b[1] - a[1]) * (xx - a[0])) / (b[0] - a[0]);
  return [[lo, yAt(lo)], [hi, Math.min(yMax, yAt(hi))]];
}

/** East/west: a low sun passes under any practical overhang (section); angled vertical louvres stop it (plan). */
function ewScreens(c: C, x: Guideline) {
  const v = x.vars, L = c.L, dirs = L.A.climate.wind.dirs;
  label(c, c.w.section, 22, 4, { color: MUTED, f: 0.85 });
  label(c, c.w.plan, 77, 4, { color: MUTED, f: 0.85 });
  path(c, [[50, 10], [50, 82]], { stroke: LINE, w: 0.15, dash: [1, 1] });
  // Section (west wall, outside on the left).
  const wx = 36, head = 40, sill = 58, floor = 76;
  path(c, [[1, floor], [47, floor]], { stroke: INK, w: 0.3 });
  box(c, wx, 14, 3.5, head - 14, { fill: CUT });
  box(c, wx, sill, 3.5, floor - sill, { fill: CUT });
  path(c, [[wx + 1.75, head], [wx + 1.75, sill]], { stroke: COOL, w: 0.22 });
  box(c, wx - 11, head - 2.2, 11, 2.2, { fill: INK });
  // The overhang it would need (ratio × window height), running off the drawing.
  const rW = numOf(v.rW, 10), need = rW * (sill - head);
  const end = Math.max(2, wx - need);
  arrow(c, [[wx - 11, head - 1.1], [end, head - 1.1]], ACCENT, 0.3, { dash: [1.4, 1], size: 2.6 });
  label(c, `${fv(L, v.rW)} ×`, (end + wx - 11) / 2, head - 1.1 - fu(c) * 0.9, { color: ACCENT, weight: 600 });
  // Low sun under the overhang, into the window.
  const vsa = Math.max(0, numOf(v.vsaW)), t = Math.tan(deg(Math.min(vsa, 60)));
  const target: P = [wx + 8, (head + sill) / 2 + 1];
  const startX = Math.max(2, target[0] - (target[1] - (head + 1)) / Math.max(t, 1e-6));
  arrow(c, [[startX, target[1] - (target[0] - startX) * t], target], SUN, 0.4, { size: 2.6 });
  label(c, iso(L, `${nf(vsa)}°`), 3, target[1] + fu(c) * 1.0, { color: SUN_TXT, align: "left", weight: 600 });
  label(c, dirs[12], 3, floor + fu(c) * 0.9, { color: MUTED, align: "left", f: 0.9, weight: 600, ltr: true });
  // East numbers below.
  label(c, `${dirs[4]}  ${iso(L, `${nf(numOf(v.vsaE))}°`)}  ${fv(L, v.rE)} ×`, 24, 94, { color: MUTED, f: 0.9 });
  // Plan: wall (outside left), window, angled louvres catching the sun.
  const px = 84, w0 = 30, w1 = 62;
  box(c, px, 14, 3.5, w0 - 14, { fill: CUT });
  box(c, px, w1, 3.5, 80 - w1, { fill: CUT });
  path(c, [[px + 1.75, w0], [px + 1.75, w1]], { stroke: COOL, w: 0.22 });
  box(c, px + 3.5, 14, 99 - px - 3.5, 66, { fill: "rgba(59,125,216,0.08)" });
  const n = 6, lx = 76;
  for (let i = 0; i < n; i++) {
    const y = w0 + 2.5 + (i * (w1 - w0 - 5)) / (n - 1);
    path(c, [[lx - 2.6, y + 2.6], [lx + 2.6, y - 2.6]], { stroke: INK, w: 0.4, cap: "round" });
  }
  for (const y of [36, 46, 56]) arrow(c, [[55, y - 6], [lx - 3.2, y]], SUN, 0.35, { size: 2.4 });
  label(c, c.w.screen, lx, 88, { color: INK, f: 0.9 });
}

/** Wall section: a large outdoor swing, a small delayed indoor swing whose peak stays near the outdoor mean. */
function mass(c: C, x: Guideline) {
  const v = x.vars, L = c.L;
  const range = numOf(v.range), A = Math.max(6, Math.min(22, range * 1.25)), mean = 50;
  label(c, c.w.outside, 22, 5, { color: MUTED, f: 0.85 });
  label(c, c.w.inside, 78, 5, { color: MUTED, f: 0.85 });
  // Heavy wall.
  box(c, 44, 12, 12, 76, { fill: WALL_FILL });
  hatch(c, 44, 12, 12, 76, 3, "#9aa2ad");
  box(c, 44, 12, 12, 76, { stroke: INK, w: 0.3 });
  path(c, [[2, mean], [42, mean]], { stroke: LINE, w: 0.2, dash: [1.2, 1] });
  path(c, [[58, mean], [98, mean]], { stroke: LINE, w: 0.2, dash: [1.2, 1] });
  // Outdoor wave, one day.
  const P0 = 4, per = 36, wave = (x0: number, amp: number, c0: number, shift: number): P[] =>
    Array.from({ length: 49 }, (_, i) => { const xx = x0 + (per * i) / 48; return [xx, c0 - amp * Math.sin((2 * Math.PI * (xx - x0 - shift)) / per)]; });
  path(c, wave(P0, A, mean, 0), { stroke: ACCENT, w: 0.45 });
  // Range dimension at the zero crossing between peak and trough.
  const pk = P0 + per / 4, tr = P0 + (3 * per) / 4, dx = P0 + per / 2;
  path(c, [[pk, mean - A], [dx + 2, mean - A]], { stroke: ACCENT, w: 0.14, dash: [0.8, 0.8] });
  path(c, [[tr, mean + A], [dx - 2, mean + A]], { stroke: ACCENT, w: 0.14, dash: [0.8, 0.8] });
  arrow(c, [[dx, mean - A + 0.2], [dx, mean + A - 0.2]], ACCENT, 0.22, { both: true, size: 2.2 });
  label(c, iso(L, `${nf(range, Number.isInteger(range) ? 0 : 1)}\u00a0K`), dx + 1.8, mean - A * 0.5, { color: ACCENT, weight: 600, align: "left" });
  // Indoor wave: damped, delayed, its peak near the outdoor mean.
  const a = Math.max(1.6, A * 0.2), lag = per / 3;
  path(c, wave(60, a, mean + a, lag - per / 1), { stroke: COOL, w: 0.45 });
  // No time-lag number: Mahoney rec 13 names heavy walls but gives no hours (the wave shows the lag only qualitatively).
  label(c, iso(L, `${nf(numOf(v.massPct))}\u00a0%`), 78, 94, { color: COOL_TXT, weight: 600 });
}

/** A small house section for the day / night pair. */
function hut(c: C, x0: number, open: boolean, warm: boolean) {
  const w = 34, top = 44, floor = 80, t = 3, wy0 = 56, wy1 = 68;
  const fill = warm ? "rgba(210,85,47,0.35)" : "rgba(59,125,216,0.25)";
  box(c, x0, top - t, w, t, { fill: CUT });
  for (const xx of [x0, x0 + w - t]) {
    box(c, xx, top, t, wy0 - top, { fill });
    box(c, xx, wy1, t, floor - wy1, { fill });
    box(c, xx, top, t, wy0 - top, { stroke: INK, w: 0.2 });
    box(c, xx, wy1, t, floor - wy1, { stroke: INK, w: 0.2 });
    if (!open) path(c, [[xx + t / 2, wy0], [xx + t / 2, wy1]], { stroke: INK, w: 0.4 });
  }
  box(c, x0 + t, floor - t, w - 2 * t, t, { fill });
  path(c, [[x0 - 6, floor], [x0 + w + 6, floor]], { stroke: INK, w: 0.3 });
  return { wy: (wy0 + wy1) / 2 };
}
/** Day: closed, shaded, the heavy fabric stores heat. Night: open, cool air flushes it. */
function nightVent(c: C, x: Guideline) {
  const L = c.L;
  hut(c, 8, false, true);
  sun(c, 14, 18, 4);
  for (const xx of [24, 32]) arrow(c, [[xx - 4, 27], [xx + 2, 38]], SUN, 0.3, { size: 2.2 });
  const n = hut(c, 58, true, false);
  moon(c, 66, 18, 4.5);
  star(c, 80, 13, 1.4); star(c, 88, 24, 1.1);
  for (const dy of [-3, 3]) arrow(c, [[51, n.wy + dy], [98, n.wy + dy]], COOL, 0.35, { size: 2.4 });
  label(c, c.w.day, 25, 87, { color: MUTED, f: 0.9 });
  label(c, c.w.night, 75, 87, { color: MUTED, f: 0.9 });
  label(c, iso(L, `${nf(numOf(x.vars.pct))}\u00a0%`), 50, 95, { color: COOL_TXT, weight: 600 });
}

/** Hot dry air crossing water and spray comes out cooler. */
function evap(c: C, x: Guideline) {
  const L = c.L;
  const floor = 76;
  path(c, [[2, floor], [98, floor]], { stroke: INK, w: 0.3 });
  box(c, 30, floor - 7, 40, 7, { fill: "rgba(59,125,216,0.30)" });
  path(c, [[30, floor - 7], [30, floor], [70, floor], [70, floor - 7]], { stroke: INK, w: 0.3 });
  // Fountain jets.
  const jet = floor - 19;
  path(c, [[50, floor - 7], [50, jet]], { stroke: COOL, w: 0.3 });
  for (const s of [-1, 1]) {
    const pts: P[] = Array.from({ length: 13 }, (_, i) => { const t = i / 12; return [50 + s * 13 * t, jet + 12 * t * t]; });
    path(c, pts, { stroke: COOL, w: 0.26, dash: [1, 0.8] });
  }
  // Streamlines, coloured hot → cool along the flow.
  for (const y of [26, 38, 50]) {
    const n = 24;
    for (let i = 0; i < n; i++) {
      const x0 = 4 + (88 * i) / n, x1 = 4 + (88 * (i + 1)) / n, t = Math.max(0, Math.min(1, ((x0 + x1) / 2 - 30) / 40));
      const yy = (xx: number) => y + 1.2 * Math.sin(xx / 6);
      path(c, [[x0, yy(x0)], [x1 + 0.05, yy(x1)]], { stroke: mix(ACCENT, COOL, t), w: 0.4 });
    }
    head(c, [92, y + 1.2 * Math.sin(92 / 6)], [97, y + 1.2 * Math.sin(97 / 6)], COOL, 2.8);
    path(c, [[92, y + 1.2 * Math.sin(92 / 6)], [96, y + 1.2 * Math.sin(96 / 6)]], { stroke: COOL, w: 0.4 });
  }
  label(c, c.w.hot, 4, 18, { color: ACCENT, align: "left", weight: 600, f: 0.9 });
  label(c, c.w.cooler, 96, 18, { color: COOL_TXT, align: "right", weight: 600, f: 0.9 });
  label(c, iso(L, `${nf(numOf(x.vars.pct))}\u00a0%`), 50, 90, { color: COOL_TXT, weight: 600 });
}

/** Section: tower open towards the prevailing wind, air down over water, through the room and out; compass with the direction. */
function windCatcher(c: C, x: Guideline) {
  const v = x.vars, L = c.L, U = m(L);
  const floor = 86, roof = 50, x0 = 18, x1 = 82, t = 3;
  // House.
  path(c, [[1, floor], [99, floor]], { stroke: INK, w: 0.3 });
  box(c, x0, roof - t, 10, t, { fill: CUT });
  box(c, 34, roof - t, x1 - 34, t, { fill: CUT });
  box(c, x0, roof, t, floor - roof, { fill: CUT });
  box(c, x1 - t, roof, t, 64 - roof, { fill: CUT });
  box(c, x1 - t, 76, t, floor - 76, { fill: CUT });
  // Tower over the shaft (x 28..34), open to the left at the top.
  box(c, 34, 14, t, roof - t - 14, { fill: CUT });
  box(c, 25, 30, t, roof - t - 30, { fill: CUT });
  box(c, 22, 11, 17, t, { fill: CUT });
  // Water under the shaft.
  box(c, 26, floor - 4, 14, 4, { fill: "rgba(59,125,216,0.35)" });
  // Air path.
  const inlet: P[] = [[2, 21], [30.5, 21]];
  path(c, inlet, { stroke: ACCENT, w: 0.45 });
  const down: P[] = [[30.5, 21], [31, 24], [31, 74], [34, 78], [42, 78], [x1 + 14, 70]];
  const ys = down.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys);
  for (let i = 0; i < down.length - 1; i++) path(c, [down[i], down[i + 1]], { stroke: mix(ACCENT, COOL, ((down[i][1] + down[i + 1][1]) / 2 - lo) / (hi - lo) * 1.6), w: 0.45 });
  head(c, down[down.length - 2], down[down.length - 1], COOL, 2.8);
  // Compass: wind from dir.
  const cx = 82, cy = 19, R = 8, d = deg(typeof v.dir === "object" && "deg" in v.dir ? v.dir.deg : 315);
  circle(c, cx, cy, R, { stroke: LINE, w: 0.22 });
  label(c, L.A.climate.wind.dirs[0], cx, cy - R - fu(c, 0.8) * 0.55, { f: 0.8, color: MUTED, ltr: true });
  arrow(c, [[cx + Math.sin(d) * R, cy - Math.cos(d) * R], [cx - Math.sin(d) * R * 0.35, cy + Math.cos(d) * R * 0.35]], ACCENT, 0.4, { size: 2.6 });
  const lh = fu(c) * 1.15;
  label(c, `${fv(L, v.dir)}  ${iso(L, `${nf(numOf(v.dirPct))}\u00a0%`)}`, cx, cy + R + lh * 0.75, { weight: 600, color: ACCENT });
  label(c, `${fv(L, v.speed)} ${U.ms}`, cx, cy + R + lh * 1.8, { color: INK });
}

/** Section: a roof terrace with a bed under the night sky; the months below. */
function outdoorSleep(c: C, x: Guideline) {
  const L = c.L;
  const x0 = 10, x1 = 74, roof = 52, floor = 86, t = 3;
  path(c, [[1, floor], [99, floor]], { stroke: INK, w: 0.3 });
  box(c, x0 + t, roof, x1 - x0 - 2 * t, floor - roof, { fill: "rgba(210,85,47,0.10)" });
  box(c, x0, roof - t, x1 - x0, t, { fill: CUT });
  box(c, x0, roof - t - 6, t, 6, { fill: CUT });
  box(c, x1 - t, roof - t - 6, t, 6, { fill: CUT });
  box(c, x0, roof, t, floor - roof, { fill: CUT });
  box(c, x1 - t, roof, t, floor - roof, { fill: CUT });
  // Bed.
  const by = roof - t;
  path(c, [[28, by], [28, by - 4.5]], { stroke: INK, w: 0.35 });
  path(c, [[52, by], [52, by - 4.5]], { stroke: INK, w: 0.35 });
  box(c, 27, by - 6.5, 26, 2.4, { fill: "#ffffff", stroke: INK, w: 0.3 });
  box(c, 28.5, by - 8.6, 6, 2.1, { fill: "#ffffff", stroke: INK, w: 0.25 });
  box(c, 35, by - 8.0, 17, 1.5, { fill: "rgba(59,125,216,0.30)" });
  moon(c, 80, 16, 6);
  for (const [u, v, R] of [[56, 12, 1.4], [40, 22, 1.1], [18, 14, 1.3], [66, 30, 1.0], [92, 36, 1.0]] as [number, number, number][]) star(c, u, v, R);
  arrow(c, [[2, 36], [26, 36]], COOL, 0.32, { size: 2.4 });
  label(c, monthList(L, (x.vars.months as { months: number[] } | undefined)?.months ?? []), 50, 94, { color: COOL_TXT, weight: 600 });
}

/** Elevation: wall with a window of the recommended share (range drawn dashed, its middle solid). */
function openings(c: C, x: Guideline) {
  const L = c.L;
  const rng = OPENING_RANGE[numOf(x.vars.rec) as 9 | 10 | 11] ?? [20, 40];
  const wx = 10, wy = 12, W = 80, H = 60;
  path(c, [[2, wy + H], [98, wy + H]], { stroke: INK, w: 0.3 });
  box(c, wx, wy, W, H, { fill: WALL_FILL, stroke: INK, w: 0.35 });
  const win = (p: number) => { const f = Math.sqrt(p / 100); return { w: W * f, h: H * f, x: wx + (W - W * f) / 2, y: wy + (H - H * f) / 2 }; };
  const midP = (rng[0] + rng[1]) / 2, mw = win(midP);
  box(c, mw.x, mw.y, mw.w, mw.h, { fill: "#eaf2fc", stroke: INK, w: 0.3 });
  path(c, [[mw.x + mw.w / 2, mw.y], [mw.x + mw.w / 2, mw.y + mw.h]], { stroke: INK, w: 0.15 });
  for (const p of rng) { const q = win(p); box(c, q.x, q.y, q.w, q.h, { stroke: ACCENT, w: 0.22, dash: [1.2, 0.9] }); }
  label(c, iso(L, `${rng[0]}–${rng[1]}\u00a0%`), 50, wy + H + fu(c) * 1.6 + 2, { color: ACCENT, weight: 600, f: 1.1 });
}
const OPENING_RANGE: Record<9 | 10 | 11, [number, number]> = { 9: [40, 80], 10: [10, 20], 11: [20, 40] };

/** Section: cross-ventilation through openings in opposite walls (single-banked, always open; or double-banked, openable). */
function airMovement(c: C, x: Guideline) {
  const single = numOf(x.vars.rec) !== 7;
  const x0 = 14, x1 = 86, top = 30, floor = 76, t = 3, wy0 = 48, wy1 = 62;
  path(c, [[1, floor], [99, floor]], { stroke: INK, w: 0.3 });
  box(c, x0, top - t, x1 - x0, t, { fill: CUT });
  for (const xx of [x0, x1 - t]) {
    box(c, xx, top, t, wy0 - top, { fill: CUT });
    box(c, xx, wy1, t, floor - wy1, { fill: CUT });
    if (!single) path(c, [[xx + t / 2, wy0], [xx + t / 2 + (xx === x0 ? -5 : 5), wy0 + 4]], { stroke: INK, w: 0.3 }); // open sash
  }
  if (!single) {
    // Partition with a door between the two rows of rooms.
    box(c, 49, top, 2, wy0 - 2 - top, { fill: CUT });
    box(c, 49, wy1 + 4, 2, floor - wy1 - 4, { fill: CUT });
  }
  for (const y of [51.5, 58.5]) arrow(c, [[2, y], [98, y]], COOL, 0.38, { dash: single ? undefined : [2, 1.2], size: 2.6 });
  label(c, single ? c.w.perm : c.w.temp, 50, 86, { color: COOL_TXT, f: 0.95, weight: 600 });
  label(c, `H1 = ${nf(numOf(x.vars.H1))}   H2 = ${nf(numOf(x.vars.H2))}`, 50, 95, { color: MUTED, f: 0.85, ltr: true });
}

/** Section: the low winter sun into a south window (sunlit share), and the south vs north wall's winter radiation. */
function winterSun(c: C, x: Guideline) {
  const v = x.vars, L = c.L, U = m(L);
  const ratio = Math.min(3.2, numOf(v.ratio)), dec = Math.max(1, numOf(v.decAlt));
  const wx = 44, head = 30, hh = 26, floor = 70;
  const { sill, D, wt } = section(c, ratio, { wx, head, hh, floor, roof: 18, ohColor: "#8a929e" });
  const tw = Math.tan(deg(dec));
  const yTop = D > 0.3 ? Math.max(head, head + D * tw) : head;
  const at = (p: P, xx: number): P => [xx, p[1] + (xx - p[0]) * tw];
  if (yTop < sill) {
    const top: P = [wx, yTop], bot: P = [wx, sill], far = 400;
    path(c, clipPoly([at(top, wx - far), top, bot, at(bot, wx - far)], 1, 1, wx, floor), { fill: "rgba(232,163,23,0.18)" });
    path(c, clipPoly([top, at(top, wx + far), at(bot, wx + far), bot], wx + wt, 18, 99, floor), { fill: "rgba(232,163,23,0.38)" });
  }
  // Rays spread over the window: below the shadow line they get in, above it the overhang stops them.
  const lip = head - 2.4;
  for (let i = 0; i < 5; i++) {
    const p: P = [wx, head + 2 + ((sill - head - 3) * i) / 4];
    const start = at(p, Math.max(2, wx - (p[1] - 3) / tw));
    if (p[1] >= yTop) arrow(c, [start, [wx - 0.8, p[1] - 0.8 * tw]], SUN, 0.28, { size: 2 });
    else {
      const ex = wx - (p[1] - lip) / tw;
      if (ex > start[0] + 1) path(c, [start, [ex, lip]], { stroke: "#f0cf86", w: 0.25 });
    }
  }
  // The sun's angle at the sill, below the beam.
  arc(c, wx, sill, 9, Math.PI, Math.PI + deg(dec), SUN_TXT, 0.22);
  const la = Math.PI + deg(dec) / 2, lr = 10.5 + fu(c) * 0.6;
  label(c, iso(L, `${nf(dec)}°`), wx + Math.cos(la) * lr, sill + Math.sin(la) * lr + 1, { color: SUN_TXT, align: "right", weight: 600 });
  label(c, U.dec21, wx + Math.cos(la) * lr, sill + Math.sin(la) * lr + 1 + fu(c) * 1.1, { color: SUN_TXT, align: "right", f: 0.9 });
  label(c, iso(L, `${nf(numOf(v.sunlit))}\u00a0%`), wx + wt + 2, head + fu(c) * 0.9, { color: SUN_TXT, align: "left", weight: 600 });
  // Winter radiation: south vs north wall.
  const wS = numOf(v.wS), wN = numOf(v.wN), mx = Math.max(wS, wN, 1), dirs = L.A.climate.wind.dirs;
  const rowY = [80, 90], bx = 13, bw = 50;
  [[dirs[8], wS, v.wS], [dirs[0], wN, v.wN]].forEach(([d, q, gv], i) => {
    label(c, d as string, 6, rowY[i], { color: MUTED, weight: 600, f: 0.9, ltr: true });
    box(c, bx, rowY[i] - 2, (bw * (q as number)) / mx, 4, { fill: i === 0 ? SUN : "#b9c0ca" });
    label(c, fv(L, gv as GVal), bx + (bw * (q as number)) / mx + 1.5, rowY[i], { align: "left", weight: i === 0 ? 600 : 400 });
  });
  label(c, "kWh/m²", 97, 95, { align: "right", color: MUTED, f: 0.85, ltr: true });
}

// ------------------------------------------------------------------ entry

type Draw = (c: C, x: Guideline) => void;
/** One drawing per guideline (exhaustive: a new GuidelineId does not compile without its drawing). */
export const DIAGRAMS: Record<GuidelineId, Draw> = {
  orientation, courtyard, southOverhang, ewScreens, mass, nightVent, evap, windCatcher, outdoorSleep, openings, airMovement, winterSun,
};
export const DIAGRAM_IDS = Object.keys(DIAGRAMS) as GuidelineId[];

/**
 * The guideline values each drawing prints (vars keys), so the words beside it need not repeat
 * them. openings prints its recommendation as the opening range ("20–40 %"), airMovement as
 * always open / openable windows.
 */
export const DIAGRAM_SHOWS: Record<GuidelineId, string[]> = {
  orientation: ["sN", "sE", "sS", "sW", "wS", "wE", "wW"],
  courtyard: ["A1", "A3"],
  southOverhang: ["depth", "h", "vsa", "decAlt", "sunlit"],
  ewScreens: ["vsaE", "vsaW", "rE", "rW"],
  mass: ["range", "massPct"],
  nightVent: ["pct"],
  evap: ["pct"],
  windCatcher: ["dir", "dirPct", "speed"],
  outdoorSleep: ["months"],
  openings: ["rec"],
  airMovement: ["rec", "H1", "H2"],
  winterSun: ["decAlt", "sunlit", "wS", "wN"],
};

/** Draws guideline x's diagram centred in r (mm). Draws no frame or background. */
export function drawGuideDiagram(e: PageEnv, x: Guideline, r: Rect): void {
  const s = Math.min(r.w, r.h);
  if (!(s > 0)) return;
  const c: C = { e, g: e.g, L: e.L, r, s, x0: r.x + (r.w - s) / 2, y0: r.y + (r.h - s) / 2, k: s / 100, w: e.L.rtl ? DG.ar : DG.en };
  e.g.save();
  try { DIAGRAMS[x.id](c, x); } finally { e.g.restore(); }
}
