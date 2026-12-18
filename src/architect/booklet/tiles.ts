/**
 * Small graphic pieces shared by the booklet's pages: line icons, key-figure tiles (a big number
 * with its unit, an icon and a few words) and short notes led by an icon. They let a page say its
 * main numbers at a glance and keep the sentences short. Drawn in mm like every booklet page.
 */
import { ACCENT, font, INK, LINE, MUTED, paraHeight, para, SOFT, T, wrap, type PageEnv, type Rect } from "./pages";
import { isoNums } from "./format";

export type IconId =
  | "sun" | "sunHours" | "radiation" | "sky" | "wind" | "thermo" | "moon" | "drop" | "panel"
  | "wall" | "roof" | "ground" | "shade" | "energy" | "building" | "info";

export const HOT = "#d2552f", WARM = "#e8a317", COOL = "#3b7dd8";
export type Tone = "hot" | "warm" | "cool" | "neutral";
/** Colour of a tone (a function: pages.ts imports this module, so its colours are read late). */
const tone = (t: Tone) => (t === "neutral" ? INK : { hot: HOT, warm: WARM, cool: COOL }[t]);

/** A line icon in the box (x, y, s × s), in `color`. */
export function icon(e: PageEnv, id: IconId, x: number, y: number, s: number, color = INK) {
  const g = e.g;
  g.save();
  g.translate(x, y);
  g.scale(s / 10, s / 10); // draw in a 10 × 10 box
  g.strokeStyle = color; g.fillStyle = color;
  g.lineWidth = Math.max(0.55, 2.4 / s * 10 * 0.32);
  g.lineCap = "round"; g.lineJoin = "round"; g.setLineDash([]);
  const line = (pts: number[]) => { g.beginPath(); g.moveTo(pts[0], pts[1]); for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]); g.stroke(); };
  const circle = (cx: number, cy: number, r: number, f = false) => { g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); if (f) g.fill(); else g.stroke(); };
  const rays = (cx: number, cy: number, r0: number, r1: number, n = 8) => {
    for (let k = 0; k < n; k++) { const a = (k * 2 * Math.PI) / n; line([cx + r0 * Math.cos(a), cy + r0 * Math.sin(a), cx + r1 * Math.cos(a), cy + r1 * Math.sin(a)]); }
  };
  switch (id) {
    case "sun": circle(5, 5, 2.2); rays(5, 5, 3.4, 4.6); break;
    case "sunHours": // sun over a clock hand
      circle(5, 5, 3.9); line([5, 2.6, 5, 5, 6.8, 6.2]); break;
    case "radiation": // sun, rays onto a wall
      circle(2.4, 2.4, 1.5); line([8.2, 1, 8.2, 9.4]); line([3.6, 4.2, 7, 6.4]); line([2.2, 5.6, 6.9, 8.6]); line([5, 3, 7.1, 4.4]); break;
    case "sky": // dome over the horizon, a point under it
      g.beginPath(); g.arc(5, 7.6, 4.3, Math.PI, 0); g.stroke(); line([0.4, 7.6, 9.6, 7.6]); circle(5, 7.6, 0.9, true); break;
    case "wind":
      g.beginPath(); g.moveTo(0.8, 3.4); g.lineTo(6.6, 3.4); g.arc(6.6, 2.2, 1.2, Math.PI / 2, -Math.PI * 0.9, true); g.stroke();
      g.beginPath(); g.moveTo(0.8, 5.6); g.lineTo(8, 5.6); g.arc(8, 4.2, 1.4, Math.PI / 2, -Math.PI * 0.9, true); g.stroke();
      line([0.8, 7.8, 5.6, 7.8]); break;
    case "thermo": g.beginPath(); g.arc(5, 7.6, 1.8, 0, Math.PI * 2); g.stroke(); line([4.1, 6.1, 4.1, 1.6, 5.9, 1.6, 5.9, 6.1]); circle(5, 7.6, 0.9, true); break;
    case "moon": g.beginPath(); g.arc(5, 5, 4, Math.PI * 0.35, Math.PI * 1.65); g.arc(6.6, 5, 3.1, Math.PI * 1.55, Math.PI * 0.45, true); g.closePath(); g.stroke(); break;
    case "drop": g.beginPath(); g.moveTo(5, 0.8); g.bezierCurveTo(7.6, 4.2, 8.4, 5.6, 8.4, 6.4); g.arc(5, 6.4, 3.4, 0, Math.PI); g.bezierCurveTo(1.6, 5.6, 2.4, 4.2, 5, 0.8); g.stroke(); break;
    case "panel": // tilted PV panel on a stand
      line([1, 6.6, 3.6, 2, 9.2, 2, 6.6, 6.6, 1, 6.6]); line([2.3, 4.3, 7.9, 4.3]); line([5.1, 2, 3.8, 6.6]); line([5.6, 6.6, 5.6, 9]); break;
    case "wall": g.strokeRect(1, 1.5, 8, 7); line([1, 4, 9, 4]); line([1, 6.5, 9, 6.5]); line([5, 1.5, 5, 4]); line([3, 4, 3, 6.5]); line([7, 4, 7, 6.5]); line([5, 6.5, 5, 8.5]); break;
    case "roof": line([0.8, 5.2, 5, 1.4, 9.2, 5.2]); line([2.2, 4, 2.2, 8.8, 7.8, 8.8, 7.8, 4]); break;
    case "ground": line([0.6, 5, 9.4, 5]); for (let k = 0; k < 5; k++) line([1.2 + k * 2, 5.2, 0.2 + k * 2, 7.6]); break;
    case "shade": line([0.8, 2.5, 7.5, 2.5]); line([7.5, 1.2, 7.5, 9.2]); line([1.6, 0.4, 5.8, 5.6]); break;
    case "energy": g.beginPath(); g.moveTo(6, 0.6); g.lineTo(2.2, 5.6); g.lineTo(5, 5.6); g.lineTo(4, 9.4); g.lineTo(7.8, 4.2); g.lineTo(5, 4.2); g.closePath(); g.stroke(); break;
    case "building": g.strokeRect(1.4, 2, 4.6, 7.2); g.strokeRect(6, 4.6, 2.8, 4.6); for (const yy of [3.6, 5.4, 7.2]) line([2.6, yy, 4.8, yy]); break;
    case "info": circle(5, 5, 4.2); line([5, 4.4, 5, 7.4]); circle(5, 2.9, 0.45, true); break;
  }
  g.restore();
}

export interface Tile {
  icon: IconId;
  /** The number, already formatted (num()). */
  value: string;
  unit?: string;
  /** A few words: what the number is. */
  label: string;
  tone?: Tone;
}

const VALUE = 5.4, UNIT = 2.5, LABEL = 2.3, PAD = 2.2, ICON = 4.2;

/** Smallest share of the normal size a tile's number and unit may shrink to before the unit moves to the label. */
export const TILE_MIN_SCALE = 0.7;

/**
 * How a tile's number and unit fit beside its icon in a tile of width tw (measured, both languages):
 * at full size when they fit; else both shrunk together down to TILE_MIN_SCALE; else the number
 * alone (shrunk to fit if it must) and the unit moved into the label, "label (unit)".
 */
export function tileFit(g: CanvasRenderingContext2D, t: Tile, tw: number, k = 1): { scale: number; unitScale: number; label: string } {
  const avail = tw - (2 * PAD + 0.6 + ICON + 1.6) * k;
  font(g, VALUE * k, 700);
  const vw = g.measureText(t.value).width;
  if (!t.unit) return { scale: Math.min(1, avail / Math.max(vw, 1e-6)), unitScale: 0, label: t.label };
  font(g, UNIT * k);
  const uw = g.measureText(t.unit).width;
  const f = Math.min(1, avail / (vw + 1 * k + uw));
  if (f >= TILE_MIN_SCALE) return { scale: f, unitScale: f, label: t.label };
  return { scale: Math.min(1, avail / Math.max(vw, 1e-6)), unitScale: 0, label: `${t.label} (${t.unit})` };
}

/** Height of a row of tiles in a box of width w (the label may wrap to 3 lines). */
export function tilesHeight(e: PageEnv, w: number, items: Tile[], gap = 3, k = 1): number {
  if (!items.length) return 0;
  const tw = (w - gap * (items.length - 1)) / items.length;
  const lines = Math.max(...items.map((t) => { const lab = tileFit(e.g, t, tw, k).label; font(e.g, LABEL * k); return Math.min(3, wrap(e.g, isoNums(lab), tw - 2 * PAD * k).length); }));
  return PAD * k + Math.max(ICON * k, VALUE * k) + 1.4 * k + lines * LABEL * k * 1.3 + PAD * k;
}

/**
 * A row of key-figure tiles across r (in reading order: from the right in Arabic). Returns the y
 * below. `k` scales the whole row (1 = normal).
 */
export function tiles(e: PageEnv, r: { x: number; y: number; w: number }, items: Tile[], gap = 3, k = 1): number {
  if (!items.length) return r.y;
  const g = e.g, rtl = e.L.rtl;
  const n = items.length, tw = (r.w - gap * (n - 1)) / n;
  const h = tilesHeight(e, r.w, items, gap, k);
  items.forEach((t, i) => {
    const x = rtl ? r.x + r.w - (i + 1) * tw - i * gap : r.x + i * (tw + gap);
    const color = tone(t.tone ?? "neutral");
    g.fillStyle = SOFT;
    roundRect(g, x, r.y, tw, h, 1.2 * k); g.fill();
    g.fillStyle = color === INK ? ACCENT : color;
    g.fillRect(rtl ? x + tw - 0.8 * k : x, r.y + 1.2 * k, 0.8 * k, h - 2.4 * k);
    const ix = rtl ? x + tw - PAD * k - ICON * k : x + PAD * k + 0.6 * k;
    icon(e, t.icon, ix, r.y + PAD * k + 0.4 * k, ICON * k, color === INK ? MUTED : color);
    // Number and unit after the icon (start side), measured to stay inside the tile (tileFit).
    const fit = tileFit(g, t, tw, k);
    const vy = r.y + PAD * k + VALUE * k * 0.92;
    const vx = rtl ? ix - 1.6 * k : ix + ICON * k + 1.6 * k;
    font(g, VALUE * k * fit.scale, 700);
    const vw = g.measureText(t.value).width;
    T(e, t.value, vx, vy, { size: VALUE * k * fit.scale, weight: 700, color: color === INK ? INK : color, ltr: true, align: rtl ? "right" : "left" });
    if (t.unit && fit.unitScale > 0) T(e, t.unit, rtl ? vx - vw - 1 * k : vx + vw + 1 * k, vy, { size: UNIT * k * fit.unitScale, color: MUTED, align: rtl ? "right" : "left" });
    // Label under it, full tile width.
    const lw = tw - 2 * PAD * k;
    font(g, LABEL * k);
    const lines = wrap(g, isoNums(fit.label), lw).slice(0, 3);
    let ly = r.y + PAD * k + Math.max(ICON * k, VALUE * k) + 1.4 * k;
    for (const l of lines) { ly += LABEL * k * 1.3; T(e, l, rtl ? x + tw - PAD * k : x + PAD * k, ly - LABEL * k * 0.35, { size: LABEL * k, color: MUTED, align: rtl ? "right" : "left" }); }
  });
  return r.y + h;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, rr: number) {
  g.beginPath();
  g.moveTo(x + rr, y); g.lineTo(x + w - rr, y); g.arcTo(x + w, y, x + w, y + rr, rr);
  g.lineTo(x + w, y + h - rr); g.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  g.lineTo(x + rr, y + h); g.arcTo(x, y + h, x, y + h - rr, rr);
  g.lineTo(x, y + rr); g.arcTo(x, y, x + rr, y, rr);
  g.closePath();
}

export interface Note { icon: IconId; text: string; tone?: Tone }

const NOTE = 2.6, NOTE_ICON = 3.6;
/** Height of icon-led notes in a box of width w at text size `size`. */
export function notesHeight(e: PageEnv, w: number, items: Note[], size = NOTE): number {
  const s = NOTE_ICON * (size / NOTE);
  return items.reduce((h, n) => h + Math.max(s, paraHeight(e.g, n.text, w - s - 2.5, size)) + 1.8, 0);
}

/** Short notes, each led by its icon (start side). Returns the y below. */
export function notes(e: PageEnv, r: { x: number; w: number }, y: number, items: Note[], size = NOTE): number {
  const rtl = e.L.rtl, s = NOTE_ICON * (size / NOTE);
  for (const n of items) {
    const color = n.tone ? tone(n.tone) : ACCENT;
    icon(e, n.icon, rtl ? r.x + r.w - s : r.x, y + 0.5, s, color);
    const tr = { x: rtl ? r.x : r.x + s + 2.5, w: r.w - s - 2.5 };
    const yb = para(e, n.text, tr, y, size);
    y = Math.max(yb, y + s) + 1.8;
  }
  return y;
}

/** A thin rule with the page's line colour (between a figure and its notes). */
export function rule(e: PageEnv, r: Rect | { x: number; w: number }, y: number) {
  const g = e.g;
  g.strokeStyle = LINE; g.lineWidth = 0.2; g.setLineDash([]);
  g.beginPath(); g.moveTo(r.x, y); g.lineTo(r.x + r.w, y); g.stroke();
}
