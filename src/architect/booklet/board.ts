/**
 * The analysis board: ONE large sheet (A2, A1 or ISO B1, portrait or landscape) with every analysis
 * graphic of the booklet and as few words as possible, like an architecture-school presentation
 * board. Words only label (titles, legends, units, captions) or give a key figure.
 *
 * It reuses the booklet's drawings (pages.ts, building-pages.ts, tiles.ts, facade-rose.ts,
 * guide-diagrams.ts, energy-page.ts) instead of copying them: each panel is drawn in "virtual"
 * millimetres, the booklet's own units, scaled by `s` (boardMetrics) into its place on the sheet,
 * so every booklet font and line grows with the sheet (a board is read from 1–2 m).
 *
 * Layout: a header band (title, site, title block), a justified grid of numbered panels (each
 * row's panels share a height and fill the width; the rows are chosen among every split of the
 * panel list so they fill the height best) and a footer with the data credits. In Arabic the
 * panel order, header and footer are mirrored; charts' axes, the compass, the pictures and the
 * guideline drawings are never mirrored (the booklet's helpers already keep them so).
 *
 * Rendering is the booklet's: banded (build.ts drawBook), never one giant canvas.
 */
import type { ClimateSource } from "../../climate/builtin";
import { PSY_BELOW_TH, psychroHours } from "../../climate/charts";
import { bandColor } from "../../climate/charts/windrose";
import { flateRgb } from "../../export/encoder";
import { paperMm, paperPt } from "../../export/paper";
import type { PdfImage } from "../../export/pdf";
import { APP_VERSION } from "../../export/credits";
import { AR as BAR, EN as BEN, type BoardStrings } from "./board-strings";
import { AbortedError, creditsFor, nextTask, type BuildOptions } from "./build";
import { BookletClient, type BookletResult } from "./client";
import type { BookletData } from "./compute";
import { studyMap } from "./building";
import { bs, coverTiles } from "./building-text";
import { GAP, LEG_W, legendFor, monthBars, northArrow, picture, windLegend, windPlan, type BuildingPageData } from "./building-pages";
import type { BookletEnergy } from "./energy";
import { strs, useBars } from "./energy-page";
import { facadeRose } from "./facade-rose";
import { compassShort, guidelineText, iso, langFor, nf, num, pct, type Lang } from "./format";
import { drawGuideDiagram } from "./guide-diagrams";
import {
  ACCENT, bandChart, font, GRID, hexToRgb, hline, INK, LINE, MUTED, para, paraHeight, psychroChart, radChart, rose, sunPathDiagram, T,
  type BookMeta, type PageEnv, type Rect,
} from "./pages";
import { buildBookChunks, type PdfPage } from "./pdf";
import { fill } from "./strings";
import { tiles, tilesHeight, type Tile } from "./tiles";
import { IMAGE_ASPECT, type MapKey, type ViewKey } from "./views";
import { rgba } from "../../climate/charts/style";

export type BoardPaper = "A2" | "A1" | "B1";
export type BoardOrientation = "portrait" | "landscape";

export const boardStrings = (L: Lang): BoardStrings => (L.rtl ? BAR : BEN);

/** Sheet size in mm and PDF points. */
export function boardSize(paper: BoardPaper, orientation: BoardOrientation) {
  return { mm: paperMm(paper, orientation), pt: paperPt(paper, orientation) };
}

/** Width : height of the hero picture of the building (images.cover). */
export const COVER_ASPECT = 1.5;

const A1_AREA = 594 * 841;

/**
 * Sizes that follow the sheet: `s` scales the booklet's millimetres (its 2.2 mm labels become
 * about 4 mm on A1), the margin, the gap between panels and the title size, all in mm.
 */
export function boardMetrics(W: number, H: number) {
  const short = Math.min(W, H), area = W * H;
  const s = 1.85 * (area / A1_AREA) ** 0.4;
  const m = Math.max(14, Math.min(22, 0.032 * short));
  const gap = Math.max(7, Math.min(14, 0.016 * short));
  const title = 0.03 * short; // font size; cap height ≈ 0.7 × (12–15 mm on A1)
  return { s, m, gap, title };
}

// ------------------------------------------------------------------ layout

export type PanelId =
  | "hero" | "sun" | "rad" | "sky" | "wind" | "windFacade" | "sunPath" | "pv" | "temp" | "psychro" | "radChart" | "keyFigures" | "energy" | "guides";

/** What the board holds (the panel list follows from it). */
export interface BoardContent {
  model: boolean;
  pv: boolean;
  energy: boolean;
  guides: number;
}

export interface BoardPanel { id: PanelId; n: number; rect: Rect }
export interface BoardLayout {
  W: number;
  H: number;
  s: number;
  m: number;
  gap: number;
  title: number;
  header: Rect;
  footer: Rect;
  /** Area of the panels. */
  area: Rect;
  panels: BoardPanel[];
}

/** Height of a panel's heading (number and title), virtual mm. */
export const HEAD_V = 8;

/**
 * Preferred width : height of each panel's body (virtual units), before the heading. The layout
 * keeps them close; every panel draws its graphics to fit whatever box it gets.
 */
const ASPECT: Record<Exclude<PanelId, "guides">, number> = {
  hero: 2.1, sun: 1.45, rad: 1.45, sky: 1.05, wind: 1.75, windFacade: 0.8, sunPath: 0.9, pv: 1.3,
  temp: 1.55, psychro: 1.45, radChart: 1.5, keyFigures: 1.2, energy: 1.5,
};

/**
 * Portrait sheets: squarer wind panel, so the four seasonal roses go 2 × 2 beside the year's
 * (a flat wind panel in a 3-wide portrait row made them tiny).
 */
const PORTRAIT_ASPECT: Partial<typeof ASPECT> = { wind: 2.6 };

/**
 * Portrait sheets put the summer-wind plan before the wide wind-rose panel, so the roses get a
 * row with it instead of squeezing the building and map panels above.
 */
export function portraitOrder(ids: PanelId[], land: boolean): PanelId[] {
  if (land) return ids;
  // Summer-wind plan before the wide wind-rose panel (the roses share a row with solar, not with
  // the maps), and the sun path beside the psychrometric chart at the bottom: both near-square,
  // so the chart is not squeezed into a third of a row.
  const want: PanelId[] = ["hero", "sun", "rad", "sky", "windFacade", "wind", "pv", "temp", "sunPath", "psychro", "energy", "guides"];
  if (!ids.includes("hero")) return ids;
  return [...want.filter((id) => ids.includes(id)), ...ids.filter((id) => !want.includes(id))];
}

export function panelList(c: BoardContent): PanelId[] {
  const out: PanelId[] = c.model
    ? ["hero", "sun", "rad", "sky", "wind", "windFacade", "sunPath", ...(c.pv ? ["pv" as const] : []), "temp", "psychro", ...(c.energy ? ["energy" as const] : [])]
    : ["keyFigures", "sunPath", "wind", "temp", "radChart", "psychro"];
  if (c.guides > 0) out.push("guides");
  return out;
}

/** Guideline strip: cells of a drawing (side `cell`) with its title under it ("below") or beside it ("beside"). */
export interface GuideGrid { style: "below" | "beside"; rows: number; cols: number; cell: number; h: number }
const GUIDE_TITLE = 2.5, GUIDE_GAP = 5, GUIDE_ROW_GAP = 4;
/** Height of a cell for a drawing of side `cell`, virtual mm. */
const guideCellH = (style: GuideGrid["style"], cell: number) => (style === "below" ? cell + 1.5 + 3 * GUIDE_TITLE * 1.38 : cell);
/** Side of the drawing in a cell `cw` wide. */
const guideSide = (style: GuideGrid["style"], cw: number) => (style === "below" ? Math.min(70, cw) : Math.min(60, cw / 2.2));

/**
 * The guideline strip's grid for `n` guidelines in a strip `w` virtual mm wide, aiming at `target`
 * virtual mm of height (heading included): the largest drawings that keep the strip near it.
 */
export function guideGrid(n: number, w: number, target: number): GuideGrid {
  let best: GuideGrid | null = null, bestCost = Infinity;
  for (const style of ["below", "beside"] as const) for (let rows = 1; rows <= 4; rows++) {
    const cols = Math.ceil(n / rows);
    if (rows > 1 && Math.ceil(n / (rows - 1)) === cols) continue;
    const cw = (w - GUIDE_GAP * (cols - 1)) / cols;
    const cell = guideSide(style, cw);
    if (style === "beside" && cw - cell - 2.5 < 22) continue;
    const h = HEAD_V + rows * guideCellH(style, cell) + (rows - 1) * GUIDE_ROW_GAP;
    const cost = -Math.log(cell) + 4 * Math.max(0, Math.log(h / target) - 0.1) + (style === "beside" ? 0.05 : 0);
    if (cost < bestCost) { bestCost = cost; best = { style, rows, cols, cell, h }; }
  }
  return best ?? { style: "below", rows: 1, cols: n, cell: 10, h: HEAD_V + guideCellH("below", 10) };
}

/**
 * Justified rows: every split of the list into consecutive rows (an item with a fixed height `h`
 * gets a row to itself, of that height) is tried; each other row's items share a height and fill
 * the width; the split whose rows, stretched together, fill the height with the least change of
 * shape wins.
 */
export function justify(items: { aspect: number; h?: number }[], A: Rect, gap: number, maxPerRow: number): Rect[] {
  const n = items.length;
  if (!n) return [];
  const fixed = (i: number) => items[i].h !== undefined;
  const natural = (r: number[]) => (fixed(r[0]) ? items[r[0]].h! : (A.w - gap * (r.length - 1)) / r.reduce((a, i) => a + items[i].aspect, 0));
  const stretch = (rows: number[][]) => {
    const flex = rows.filter((r) => !fixed(r[0])).reduce((a, r) => a + natural(r), 0);
    const fix = rows.filter((r) => fixed(r[0])).reduce((a, r) => a + natural(r), 0);
    const avail = A.h - gap * (rows.length - 1) - fix;
    return flex > 0 && avail > 0 ? avail / flex : NaN;
  };
  let best: { cost: number; rows: number[][] } | null = null;
  for (let mask = 0; mask < 1 << (n - 1); mask++) {
    const rows: number[][] = [[0]];
    for (let i = 1; i < n; i++) { if (mask & (1 << (i - 1))) rows.push([i]); else rows[rows.length - 1].push(i); }
    if (rows.some((r) => r.length > maxPerRow || (r.length > 1 && r.some(fixed)))) continue;
    const f = stretch(rows);
    if (!(f > 0)) continue;
    // Shape change of the panels, and rows much flatter or taller than the others.
    let cost = Math.log(f) ** 2;
    const flexRows = rows.filter((r) => !fixed(r[0]));
    const mean = flexRows.reduce((a, r) => a + natural(r) * f, 0) / Math.max(1, flexRows.length);
    for (const r of flexRows) cost += 0.15 * Math.log((natural(r) * f) / mean) ** 2;
    if (!best || cost < best.cost - 1e-12) best = { cost, rows };
  }
  if (!best) return items.map(() => ({ ...A, h: 0 }));
  const rows = best.rows, f = stretch(rows);
  const out: Rect[] = new Array(n);
  let y = A.y;
  for (const r of rows) {
    const h0 = natural(r), h = fixed(r[0]) ? h0 : h0 * f;
    let x = A.x;
    for (const i of r) {
      const w = fixed(i) ? A.w : items[i].aspect * h0;
      out[i] = { x, y, w, h };
      x += w + gap;
    }
    // Close the rounding at the row's end.
    const last = out[r[r.length - 1]];
    last.w = A.x + A.w - last.x;
    y += h + gap;
  }
  return out;
}

/** Footer height for `lines` lines of credits at the board's credit size, mm. */
const creditSize = (s: number) => 1.45 * s;
const footerH = (s: number, lines: number) => Math.max(2, lines) * creditSize(s) * 1.38 + 2.5 * s;
/** Header height, mm (title and subtitle; the title block takes three rows at most). */
const headerH = (title: number) => title * 2.35;

/**
 * Where everything goes on a W × H mm sheet. `footerLines`: lines of credits (measured by the
 * caller; 3 by default). Panels are placed in reading order: from the right in Arabic.
 */
export function boardLayout(W: number, H: number, content: BoardContent, o: { rtl?: boolean; footerLines?: number } = {}): BoardLayout {
  const { s, m, gap, title } = boardMetrics(W, H);
  const header: Rect = { x: m, y: m, w: W - 2 * m, h: headerH(title) };
  // The credits' lines, or the end side's three short lines (version, climate file, see-through note), whichever is taller.
  const fh = Math.max(footerH(s, o.footerLines ?? 3), 3.6 * creditSize(s) * 1.15 * 1.35 + 2.5 * s);
  const footer: Rect = { x: m, y: H - m - fh, w: W - 2 * m, h: fh };
  const area: Rect = { x: m, y: header.y + header.h + gap, w: W - 2 * m, h: footer.y - gap - (header.y + header.h + gap) };
  const land = W > H;
  const ids = portraitOrder(panelList(content), land);
  const items = ids.map((id) => {
    if (id !== "guides") return { aspect: (land ? ASPECT[id] : PORTRAIT_ASPECT[id as keyof typeof PORTRAIT_ASPECT] ?? ASPECT[id]) * 100 / (100 + HEAD_V) };
    const gg = guideGrid(content.guides, area.w / s, (area.h / s) * (land ? 0.19 : 0.15));
    return { aspect: area.w / s / gg.h, h: gg.h * s };
  });
  const rects = justify(items, area, gap, land ? 4 : 3);
  const mirror = (r: Rect): Rect => (o.rtl ? { ...r, x: area.x + area.w - (r.x - area.x) - r.w } : r);
  return { W, H, s, m, gap, title, header, footer, area, panels: ids.map((id, i) => ({ id, n: i + 1, rect: mirror(rects[i]) })) };
}

// ------------------------------------------------------------------ picture sizes

/** Where the pictures go in a maps panel body (virtual mm): picture size and arrangement. */
interface MapFit { pw: number; ph: number; gc: number; gr: number; horiz: boolean }
const MAP_TITLE = 4.6, MAP_LABEL = 4.2, PIC_GAP = 3, GROUP_GAP = 5;

/** Best arrangement of `n` maps (two views each) in aw × ah: groups side by side or stacked, views side by side or stacked. */
function fitMaps(n: number, aw: number, ah: number): MapFit {
  let best: MapFit = { pw: 0, ph: 0, gc: 1, gr: n, horiz: true };
  for (const horiz of [true, false]) for (let gc = 1; gc <= n; gc++) {
    const gr = Math.ceil(n / gc);
    const cols = gc * (horiz ? 2 : 1), rows = gr * (horiz ? 1 : 2);
    const byW = (aw - (gc - 1) * GROUP_GAP - gc * (horiz ? PIC_GAP : 0)) / cols;
    const byH = ((ah - gr * MAP_TITLE - rows * MAP_LABEL - (gr - 1) * GROUP_GAP - gr * (horiz ? 0 : 1)) / rows) * IMAGE_ASPECT;
    const pw = Math.min(byW, byH);
    if (pw > best.pw) best = { pw, ph: pw / IMAGE_ASPECT, gc, gr, horiz };
  }
  return best;
}

/**
 * The mm sizes of the study pictures the board draws (map pictures at IMAGE_ASPECT; the hero
 * picture at COVER_ASPECT): the largest map picture of the sun-hours panel and the hero picture
 * on a board with a building study and a solar result. The panel asks the renderer for pictures
 * of this size at the export resolution.
 */
export function boardImageMm(W: number, H: number, orientation: BoardOrientation): { map: { w: number; h: number }; cover: { w: number; h: number } } {
  if ((orientation === "landscape") !== (W > H)) [W, H] = [H, W];
  const lay = boardLayout(W, H, { model: true, pv: true, energy: false, guides: 10 });
  const s = lay.s;
  const body = (id: PanelId) => { const r = lay.panels.find((p) => p.id === id)!.rect; return { w: r.w / s, h: r.h / s - HEAD_V }; };
  const sun = body("sun");
  const f = fitMaps(2, sun.w - LEG_W - GAP, sun.h);
  const hero = heroGeometry(body("hero").w, body("hero").h);
  return { map: { w: f.pw * s, h: f.ph * s }, cover: { w: hero.pic.w * s, h: hero.pic.h * s } };
}

// ------------------------------------------------------------------ drawing kit

/** Sets the context to a panel's virtual units (origin at the panel's corner) and runs `draw` with an env and the panel's body box. */
function inPanel(e: PageEnv, lay: BoardLayout, p: BoardPanel, title: string, draw: (v: PageEnv, body: Rect) => void) {
  const s = lay.s, g = e.g;
  const w = p.rect.w / s, h = p.rect.h / s;
  g.save();
  g.translate(p.rect.x, p.rect.y);
  g.scale(s, s);
  const v: PageEnv = { ...e, W: w, H: h, pxPerMm: e.pxPerMm ? e.pxPerMm * s : undefined };
  panelHeading(v, { x: 0, y: 0, w, h }, p.n, title);
  try {
    draw(v, { x: 0, y: HEAD_V, w, h: h - HEAD_V });
  } catch (err) {
    console.warn("board: a panel failed", p.id, err);
  }
  g.restore();
}

/** Number in an accent disc, the title, a rule under them. */
function panelHeading(e: PageEnv, r: Rect, n: number, title: string) {
  const g = e.g, rtl = e.L.rtl, R = 2.5;
  const cx = rtl ? r.x + r.w - R : r.x + R, cy = 2.9;
  g.fillStyle = ACCENT;
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill();
  T(e, String(n), cx, cy + 1.15, { size: 3.1, weight: 700, color: "#fff", align: "center", ltr: true });
  const tx = rtl ? cx - R - 2 : cx + R + 2;
  fitT(e, title, tx, cy + 1.3, r.w - 2 * R - 3, { size: 3.6, weight: 700 });
  hline(g, r.x, r.x + r.w, 6.6, INK, 0.25);
}

/** The largest size ≤ `size` (down to 60 %) at which `s` fits `w`. */
function sizeFor(e: PageEnv, s: string, w: number, size: number, weight = 400): number {
  font(e.g, size, weight);
  const tw = e.g.measureText(s).width;
  return tw <= w ? size : Math.max(size * 0.6, (size * w) / tw);
}
/** Text that shrinks to fit a width (never cut). */
function fitT(e: PageEnv, s: string, x: number, y: number, w: number, o: { size: number; weight?: number; color?: string; align?: CanvasTextAlign; ltr?: boolean }) {
  T(e, s, x, y, { ...o, size: sizeFor(e, s, w, o.size, o.weight) });
}

const startOf = (e: PageEnv, r: Rect) => (e.L.rtl ? r.x + r.w : r.x);

/**
 * Key-figure tiles in a grid filling r: the number of columns and the size `k` that give the
 * largest tiles (a tile is kept at least 40 × k mm wide, so its number never shrinks to nothing).
 */
function tileGrid(e: PageEnv, r: Rect, items: Tile[], kMax = 2.4) {
  if (!items.length) return;
  const gap = 3;
  let best = { cols: 1, k: 0 };
  for (let cols = 1; cols <= items.length; cols++) {
    const rows = Math.ceil(items.length / cols), tw = (r.w - gap * (cols - 1)) / cols;
    for (let k = kMax; k >= 0.5; k -= 0.05) {
      if (tw < 40 * k) continue;
      const h = rows * tilesHeight(e, tw, items.slice(0, cols), gap, k) + (rows - 1) * gap * k;
      if (h <= r.h) { if (k > best.k) best = { cols, k }; break; }
    }
  }
  const k = Math.max(0.5, best.k), cols = best.cols, rows = Math.ceil(items.length / cols);
  const tw = (r.w - gap * (cols - 1)) / cols;
  const rowH = (i: number) => tilesHeight(e, tw, items.slice(i * cols, i * cols + cols), gap, k);
  const tot = Array.from({ length: rows }, (_, i) => rowH(i)).reduce((a, b) => a + b, 0) + (rows - 1) * gap * k;
  let y = r.y + Math.max(0, (r.h - tot) / 2);
  for (let i = 0; i < rows; i++) {
    const row = items.slice(i * cols, i * cols + cols);
    const w = tw * row.length + gap * (row.length - 1);
    tiles(e, { x: e.L.rtl ? r.x + r.w - w : r.x, y, w }, row, gap, k);
    y += rowH(i) + gap * k;
  }
}

// ------------------------------------------------------------------ panels

/** Hero panel geometry in its body (w × h, virtual mm): picture on the start side, rose and tiles beside it. */
function heroGeometry(w: number, h: number) {
  let pw = Math.min(h * COVER_ASPECT, w * 0.46);
  let ph = pw / COVER_ASPECT;
  if (ph > h) { ph = h; pw = ph * COVER_ASPECT; }
  const side = w - pw - 6;
  return { pic: { w: pw, h: ph }, side };
}

export interface Box { x: number; y: number; w: number; h: number }

/**
 * Bounding box of the pixels that differ from the background (the colour of the top-left pixel, or
 * transparent) in RGBA `data` of w × h, grown by `margin` (fraction of the box's longer side) and
 * clamped to the image. Null when nothing differs (or the image is empty).
 */
export function contentBounds(data: ArrayLike<number>, w: number, h: number, margin = 0.04, tol = 14): Box | null {
  if (w < 1 || h < 1 || data.length < w * h * 4) return null;
  const clear = data[3] < 8;
  const br = data[0], bg = data[1], bb = data[2];
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const bgPx = clear ? data[i + 3] < 8 : data[i + 3] < 8 || (Math.abs(data[i] - br) <= tol && Math.abs(data[i + 1] - bg) <= tol && Math.abs(data[i + 2] - bb) <= tol);
    if (bgPx) continue;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (x1 < 0) return null;
  const m = Math.ceil(margin * Math.max(x1 - x0 + 1, y1 - y0 + 1));
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(w - 1, x1 + m); y1 = Math.min(h - 1, y1 + m);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

const coverCrops = new WeakMap<object, Box | null>();

/** The cover picture's content box (computed once per image; null when it cannot be read: tainted, empty, or all background). */
function coverCrop(img: CanvasImageSource): Box | null {
  const key = img as object;
  if (coverCrops.has(key)) return coverCrops.get(key)!;
  let box: Box | null = null;
  try {
    const w = (img as HTMLCanvasElement).width, h = (img as HTMLCanvasElement).height;
    if (w > 0 && h > 0) {
      // A small copy is enough to find the box; scale the result back.
      const k = Math.min(1, 480 / Math.max(w, h));
      const sw = Math.max(1, Math.round(w * k)), sh = Math.max(1, Math.round(h * k));
      const c = document.createElement("canvas");
      c.width = sw; c.height = sh;
      const cg = c.getContext("2d", { willReadFrequently: true })!;
      cg.drawImage(img, 0, 0, sw, sh);
      const b = contentBounds(cg.getImageData(0, 0, sw, sh).data, sw, sh);
      c.width = c.height = 0;
      if (b) box = { x: b.x / k, y: b.y / k, w: b.w / k, h: b.h / k };
    }
  } catch { box = null; }
  coverCrops.set(key, box);
  return box;
}

/** The cover picture in the box r: cropped to its content, fitted without distortion (centred), frame around r. */
function coverPicture(e: PageEnv, img: CanvasImageSource | null | undefined, r: Rect) {
  const box = img ? coverCrop(img) : null;
  if (!img || !box || box.w < 8 || box.h < 8) { picture(e, img, r); return; }
  const g = e.g;
  const k = Math.min(r.w / box.w, r.h / box.h);
  const dw = box.w * k, dh = box.h * k;
  g.drawImage(img, box.x, box.y, box.w, box.h, r.x + (r.w - dw) / 2, r.y + (r.h - dh) / 2, dw, dh);
  g.strokeStyle = GRID; g.lineWidth = 0.2;
  g.strokeRect(r.x, r.y, r.w, r.h);
}

function heroPanel(e: PageEnv, r: Rect) {
  const L = e.L, B = bs(L), st = e.bld!.study, rtl = L.rtl;
  const geo = heroGeometry(r.w, r.h);
  const pic: Rect = { x: rtl ? r.x + r.w - geo.pic.w : r.x, y: r.y + (r.h - geo.pic.h) / 2, w: geo.pic.w, h: geo.pic.h };
  coverPicture(e, e.bld!.images?.cover, pic);
  const side: Rect = { x: rtl ? r.x : r.x + geo.pic.w + 6, y: r.y + 1, w: geo.side, h: r.h - 1 };
  if (side.w < 20) return;
  const items: Tile[] = coverTiles(L, st);
  const R = B.rose;
  // The façade rose (start side of the column), the key figures stacked beside it.
  let rs = Math.min(side.h - 8 - 5, side.w * 0.5);
  if (rs < 28 || side.w - rs - 5 < 32) rs = 0;
  const tw = rs ? side.w - rs - 5 : side.w;
  if (rs) {
    const rx = rtl ? side.x + side.w - rs : side.x;
    // The unit goes into the title: a narrow rose has no room for it beside its legend.
    const head = `${R.title} (${B.units.kwhm2})`;
    T(e, head, rtl ? rx + rs : rx, side.y + 3, { size: sizeFor(e, head, rs, 2.6, 600), weight: 600 });
    facadeRose(e, { x: rx, y: side.y + 6, w: rs, h: rs + 8 }, st, { hot: R.hot, winter: R.winter, unit: "", roof: R.roof });
  }
  tileGrid(e, { x: rtl ? side.x : side.x + side.w - tw, y: side.y, w: tw, h: side.h }, items, 1.6);
}

/** Maps panel: the two views of each map, captions, one legend on the end side. */
function mapsPanel(e: PageEnv, r: Rect, maps: [MapKey, string][]) {
  const L = e.L, B = bs(L), rtl = L.rtl, ims = e.bld?.images;
  const present = maps.filter(([k]) => studyMap(e.bld!.study, k));
  if (!present.length) return;
  const aw = r.w - LEG_W - GAP;
  const f = fitMaps(present.length, aw, r.h);
  const views: ViewKey[] = ["sw", "ne"];
  const gw = f.horiz ? 2 * f.pw + PIC_GAP : f.pw;
  const gh = MAP_TITLE + (f.horiz ? f.ph + MAP_LABEL : 2 * (f.ph + MAP_LABEL) + 1);
  const totW = f.gc * gw + (f.gc - 1) * GROUP_GAP, totH = f.gr * gh + (f.gr - 1) * GROUP_GAP;
  // Pictures start at the start edge, the legend right after them (end side).
  const x0 = rtl ? r.x + r.w - totW : r.x, y0 = r.y;
  present.forEach(([key, caption], i) => {
    const gc = i % f.gc, gr = Math.floor(i / f.gc);
    const col = rtl ? f.gc - 1 - gc : gc;
    const gx = x0 + col * (gw + GROUP_GAP), gy = y0 + gr * (gh + GROUP_GAP);
    fitT(e, caption, rtl ? gx + gw : gx, gy + 3.2, gw, { size: 2.8, weight: 600 });
    views.forEach((v, j) => {
      const k = f.horiz ? (rtl ? 1 - j : j) : 0;
      const px = gx + k * (f.pw + PIC_GAP);
      const py = gy + MAP_TITLE + (f.horiz ? 0 : j * (f.ph + MAP_LABEL + 1));
      picture(e, ims?.maps[key]?.[v], { x: px, y: py, w: f.pw, h: f.ph });
      if (ims) northArrow(e, px + f.pw - 5, py + 5.5, ims.north[v]);
      fitT(e, v === "sw" ? B.viewSW : B.viewNE, rtl ? px + f.pw : px, py + f.ph + 3, f.pw, { size: 2.2, color: MUTED });
    });
  });
  const lx = rtl ? x0 - GAP - LEG_W : x0 + totW + GAP;
  const ramp = Math.max(16, Math.min(60, totH - 16));
  legendFor(e, present[0][0], lx, y0 + MAP_TITLE, ramp, false);
}

function windPanel(e: PageEnv, r: Rect) {
  const L = e.L, data = e.data, rtl = L.rtl;
  const seasons = data.wind.filter((w) => w.season !== "year");
  const year = data.wind.find((w) => w.season === "year")!;
  const plan = e.bld?.images?.plan ?? null;
  const scaleOf = (ws: typeof data.wind) => 1.05 * Math.max(...ws.map((w) => Math.max(...w.rose.counts.map((cs) => (100 * cs.reduce((a, b) => a + b, 0)) / Math.max(1, w.rose.total)))));
  const legendH = 7;
  const body: Rect = { ...r, h: r.h - legendH };
  // Annual rose on the start side, the four seasons beside it (2 × 2, one row or one column): the split with the largest roses.
  const rOf = (w: number, h: number, size: number) => Math.min(w / 2 - 4.5, (h - size - 14) / 2);
  const gridOf = (nc: number, w: number, h: number) => {
    const nr = Math.ceil(seasons.length / nc);
    return { nc, nr, cw: (w - 3 * (nc - 1)) / nc, ch: (h - 2 * (nr - 1)) / nr };
  };
  // Seasons beside the year's rose (start side) or under it: whichever gives the largest roses.
  let best = { frac: 1, nc: 0, below: false, score: rOf(Math.min(body.w, body.h + 8), body.h, 3.2) };
  for (const frac of [0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6]) for (const nc of [1, 2, 4]) {
    const bigW = Math.min(body.w * frac, body.h + 8);
    const gd = gridOf(nc, body.w - bigW - 4, body.h);
    const rb = rOf(bigW, body.h, 3.2), rs = rOf(gd.cw, gd.ch, 2.7);
    // Seasons only when their roses can be read (5 mm radius at least) and not much larger than the year's.
    const score = rs < 5 || rb < 0.95 * rs ? -Infinity : rb + 2 * rs;
    if (score > best.score) best = { frac, nc, below: false, score };
  }
  for (const frac of [0.5, 0.55, 0.6, 0.65, 0.7]) for (const nc of [2, 4]) {
    const bigH = body.h * frac;
    const gd = gridOf(nc, body.w, body.h - bigH - 3);
    const rb = rOf(body.w, bigH, 3.2), rs = rOf(gd.cw, gd.ch, 2.7);
    const score = rs < 5 || rb < 0.95 * rs ? -Infinity : rb + 2 * rs;
    if (score > best.score) best = { frac, nc, below: true, score };
  }
  let big: Rect, grid: Rect;
  if (best.below) {
    const bigH = body.h * best.frac;
    big = { x: body.x, y: body.y, w: body.w, h: bigH };
    grid = { x: body.x, y: body.y + bigH + 3, w: body.w, h: body.h - bigH - 3 };
  } else {
    const bigW = Math.min(body.w * best.frac, body.h + 8);
    big = { x: !best.nc ? body.x + (body.w - bigW) / 2 : rtl ? body.x + body.w - bigW : body.x, y: body.y, w: bigW, h: body.h };
    grid = { x: rtl ? body.x : body.x + bigW + 4, y: body.y, w: body.w - bigW - 4, h: body.h };
  }
  const roseIn = (c: Rect, w: (typeof data.wind)[number], title: string, scaleMax: number, size: number) => {
    // A long season name loses its months in brackets before it is set too small.
    font(e.g, size * 0.6, 600);
    const t = e.g.measureText(title).width / 0.6 > c.w * 0.95 && / \(/.test(title) ? title.replace(/\s*\(.*$/, "") : title;
    fitT(e, t, c.x + c.w / 2, c.y + size, c.w, { size, weight: 600, align: "center" });
    const R = Math.max(3, rOf(c.w, c.h, size));
    const cy = c.y + size + 6 + R + Math.max(0, (c.h - size - 14 - 2 * R) / 2);
    rose(e, c.x + c.w / 2, cy, R, w, scaleMax, plan, { smallLabels: size < 3 });
    T(e, `${compassShort(L, w.prevailingDeg)} · ${pct(L, w.prevailingPct)}`, c.x + c.w / 2, cy + R + 7, { size: 2.3, color: MUTED, align: "center" });
  };
  roseIn(big, year, L.A.climate.periods.year, scaleOf([year]), 3.2);
  const sm = scaleOf(seasons);
  const gd = gridOf(Math.max(1, best.nc), grid.w, grid.h);
  if (best.nc) seasons.forEach((w, i) => {
    const c = i % gd.nc, rr = Math.floor(i / gd.nc);
    const col = rtl ? gd.nc - 1 - c : c;
    roseIn({ x: grid.x + col * (gd.cw + 3), y: grid.y + rr * (gd.ch + 2), w: gd.cw, h: gd.ch }, w, L.A.climate.periods[w.season as "winter"], sm, 2.7);
  });
  // Speed legend across the bottom (with the shamal mark).
  const lim = year.rose.limits, nb = lim.length - 1;
  const items: [string, string, boolean][] = [];
  for (let b = 0; b < nb; b++) {
    const label = lim[b + 1] === Infinity ? `≥ ${nf(lim[b])}` : `${nf(lim[b], lim[b] % 1 ? 1 : 0)}–${nf(lim[b + 1])}`;
    items.push([iso(L, label), bandColor(b, nb, false), false]);
  }
  items.push([L.S.shamal, ACCENT, true]);
  hrowLegend(e, { x: r.x, y: r.y + r.h - legendH + 1, w: r.w, h: legendH - 1 }, `${L.A.climate.wind.speed}`, items);
}

/** One line of swatches with labels from the start side, a lead label first; set smaller when it is wider than r. */
function hrowLegend(e: PageEnv, r: Rect, lead: string, items: [string, string, boolean][], size = 2.3) {
  const g = e.g, rtl = e.L.rtl, d = rtl ? -1 : 1;
  const width = (sz: number) => {
    font(g, sz, 600);
    let w = g.measureText(lead).width + 0.3 * sz / 2.3 * 10;
    font(g, sz);
    for (const [label] of items) w += (5 + 3.5) * sz / 2.3 + g.measureText(label).width;
    return w;
  };
  const sz = Math.max(size * 0.55, Math.min(size, (size * r.w) / width(size)));
  const k = sz / size;
  let x = startOf(e, r);
  const y = r.y + 4;
  font(g, sz, 600);
  T(e, lead, x, y, { size: sz, weight: 600, color: MUTED });
  x += d * (g.measureText(lead).width + 3 * k);
  for (const [label, color, outline] of items) {
    if (outline) { g.strokeStyle = color; g.lineWidth = 0.45; g.strokeRect(rtl ? x - 4 * k : x, y - 2.3 * k, 4 * k, 2.6 * k); }
    else { g.fillStyle = color; g.fillRect(rtl ? x - 4 * k : x, y - 2.3 * k, 4 * k, 2.6 * k); }
    x += d * 5 * k;
    T(e, label, x, y, { size: sz, color: outline ? color : INK });
    font(g, sz);
    x += d * (g.measureText(label).width + 3.5 * k);
  }
}

function windFacadePanel(e: PageEnv, r: Rect) {
  const lh = 4 * 3.6 + 2;
  const R = Math.max(10, Math.min(r.w / 2 - 6, (r.h - lh - 12) / 2));
  const cx = r.x + r.w / 2, cy = r.y + 5 + R;
  windPlan(e, cx, cy, R);
  // The legend under the plan, as wide as its longest line.
  const lw = Math.min(r.w, Math.max(2 * R, 50));
  windLegend(e, { x: cx - lw / 2, y: 0, w: lw, h: 0 }, cy + R + 6);
}

function sunPathPanel(e: PageEnv, r: Rect) {
  const L = e.L;
  // Month key: as many months a row as the width takes (6, 4, 3 or 2).
  font(e.g, 2.2);
  const lab = Math.max(...Array.from({ length: 12 }, (_, i) => e.g.measureText(fill(L.S.day21, { m: L.A.months[i] })).width)) + 5 + 2.5;
  const cols = [6, 4, 3, 2].find((c) => c * lab <= r.w) ?? 2;
  const keyH = 10 + (12 / cols - 1) * 4 + 2;
  const R = Math.max(10, Math.min(r.w / 2 - 7, (r.h - 6 - keyH) / 2));
  const cy = r.y + 6 + R + Math.max(0, (r.h - (2 * R + 6 + keyH)) / 2);
  sunPathDiagram(e, r.x + r.w / 2, cy, R, Math.min(r.w, cols * lab), cols);
}

function pvPanel(e: PageEnv, r: Rect) {
  const pv = e.bld?.study.pv;
  if (!pv) return;
  const B = bs(e.L);
  const barsH = Math.max(24, Math.min(50, r.h * 0.4));
  mapsPanel(e, { ...r, h: r.h - barsH - 3 }, [["pv", B.pvMapTitle]]);
  const br: Rect = { x: r.x, y: r.y + r.h - barsH, w: r.w, h: barsH };
  T(e, B.pvMonthly, startOf(e, br), br.y + 2.8, { size: 2.6, weight: 600 });
  monthBars(e, { ...br, y: br.y + 4, h: barsH - 4 }, br.y + 4, pv.monthly, B.pvMonthlyUnit);
}

function tempPanel(e: PageEnv, r: Rect) {
  const L = e.L, S = L.S, ms = e.data.months, X = e.data.extremes;
  const stripH = 22;
  const warm = "#d9822b";
  // The chart's own title is the panel's heading: start its box 4 mm up so no empty line is left.
  bandChart(e, { x: r.x, y: r.y - 4, w: r.w, h: r.h - stripH - 1 }, "",
    [{ lo: ms.map((m) => m.tMin), hi: ms.map((m) => m.tMax), color: warm, alpha: 0.22, w: 0.25 },
      { lo: ms.map((m) => m.tDailyMin), hi: ms.map((m) => m.tDailyMax), color: warm, alpha: 0.75, w: 0.6 }],
    [{ v: ms.map((m) => m.tMean), color: INK }],
    [{ v: 40, label: "40 °C" }, ...(X.h45 ? [{ v: 45, label: "45 °C" }] : [])],
    [[`${S.legMeanMin} – ${S.legMeanMax}`, rgba(hexToRgb(warm), 0.75), "band"], [`${S.legMin} – ${S.legMax}`, rgba(hexToRgb(warm), 0.22), "band"], [S.legMean, INK, "line"]], true);
  stressStrip(e, { x: r.x, y: r.y + r.h - stripH, w: r.w, h: stripH });
}

/** Mahoney's day and night thermal stress per month as coloured cells, months left to right. */
function stressStrip(e: PageEnv, r: Rect) {
  const L = e.L, Bd = boardStrings(L), g = e.g, mm = e.data.mahoney.months;
  const color = { H: "rgba(217,90,43,0.6)", O: "rgba(46,155,106,0.35)", C: "rgba(59,120,181,0.55)" } as const;
  // Same columns as the band chart above (plot from x + 10).
  const px = r.x + 10, pw = r.w - 12, cw = pw / 12, rh = 4.2;
  ([["day", Bd.day], ["night", Bd.night]] as const).forEach(([k, label], row) => {
    const y = r.y + 1 + row * (rh + 0.6);
    T(e, label, px - 1.2, y + rh * 0.72, { size: 2.1, color: MUTED, align: "right" });
    for (let i = 0; i < 12; i++) {
      g.fillStyle = color[mm[i][k]];
      g.fillRect(px + i * cw + 0.3, y, cw - 0.6, rh);
    }
  });
  const ky = r.y + 1 + 2 * (rh + 0.6) + 5;
  hrowLegend(e, { x: px, y: ky - 4, w: pw, h: 5 }, "Mahoney", (["H", "O", "C"] as const).map((k) => [Bd.stressKey[k], color[k], false]), 2.2);
}

/** Logical width of the psychrometric chart with its table beside it: the table needs PSY_MIN_LH units of height, a flat panel gets a wider (so smaller-drawn) chart. */
export const PSY_MIN_LH = 440;
export const psychroLW = (r: Rect) => Math.max(820, r.w * 4.4, (PSY_MIN_LH * r.w) / Math.max(1, r.h));

/**
 * The chart with its table under it: the table (PSY_BELOW_TH) takes the same height at any scale,
 * so the chart keeps at least half its width in height (frame and axes need ~403 units besides the
 * table, 90 of the width), and the two table columns need ~600 units of width.
 */
export const PSY_BELOW_MIN_LW = 600;
export function psychroLWBelow(r: Rect): number {
  const a = r.h / Math.max(1, r.w), over = 118 + PSY_BELOW_TH + 14 + 46; // frame, table, gap, axes
  if (a <= 0.5) return Infinity;
  return Math.max(PSY_BELOW_MIN_LW, (over - 45) / (a - 0.5), r.w * 4.4);
}

/**
 * Where the psychrometric chart's table goes, and the logical width to draw at: beside the chart
 * or under it, whichever gives the larger chart text (the smaller logical width) in the panel.
 * Ties and flat panels (landscape sheets) keep the table beside.
 */
export function psychroFit(r: Rect): { table: "beside" | "below"; LW: number } {
  const beside = psychroLW(r), below = psychroLWBelow(r);
  return below < beside ? { table: "below", LW: below } : { table: "beside", LW: beside };
}

function radChartPanel(e: PageEnv, r: Rect) {
  radChart(e, r, true);
}

function keyFiguresPanel(e: PageEnv, r: Rect) {
  const L = e.L, Bd = boardStrings(L), X = e.data.extremes, giv = e.data.givoni, tot = Math.max(1, giv.total);
  const C = L.rtl ? "°م" : "°C", h = bs(L).units.h;
  const summer = e.data.wind.find((w) => w.season === "summer");
  const items: Tile[] = [
    { icon: "thermo", value: num(L, X.hottest.t, 1), unit: C, label: Bd.fig.hottest, tone: "hot" },
    { icon: "sun", value: num(L, X.h45), unit: h, label: Bd.fig.h45, tone: "hot" },
    { icon: "thermo", value: num(L, X.cool04, 1), unit: C, label: Bd.fig.cool04, tone: "warm" },
    { icon: "building", value: pct(L, (100 * giv.comfort) / tot), label: Bd.fig.comfort, tone: "cool" },
    ...(summer ? [{ icon: "wind" as const, value: compassShort(L, summer.prevailingDeg), unit: pct(L, summer.prevailingPct), label: Bd.fig.wind, tone: "cool" as const }] : []),
  ];
  tileGrid(e, r, items);
}

function energyPanel(e: PageEnv, r: Rect, energy: BookletEnergy) {
  if (!energy.ok || !energy.facts.endUses.length) return;
  const { E, A } = strs(e.L);
  const n = energy.facts.endUses.length;
  const k = Math.max(0.6, Math.min(2, r.h / (2.7 * 1.38 + 2 + n * 4.4)));
  useBars({ e, k, draw: true }, r, r.y, energy.facts, E, A);
}

function guidesPanel(e: PageEnv, r: Rect) {
  const L = e.L, list = e.data.guidelines, rtl = L.rtl;
  const gg = guideGrid(list.length, r.w, r.h + HEAD_V);
  // The drawing as large as the box allows (the layout may have made the strip lower than asked).
  const byH = (r.h - (gg.rows - 1) * GUIDE_ROW_GAP) / gg.rows - guideCellH(gg.style, 0);
  const cell = Math.max(8, Math.min(gg.cell, byH));
  const cw = gg.style === "below" ? cell : (r.w - GUIDE_GAP * (gg.cols - 1)) / gg.cols;
  const ch = guideCellH(gg.style, cell);
  const totW = gg.cols * cw + (gg.cols - 1) * GUIDE_GAP, totH = gg.rows * ch + (gg.rows - 1) * GUIDE_ROW_GAP;
  const x0 = r.x + (r.w - totW) / 2, y0 = r.y + Math.max(0, (r.h - totH) / 2);
  list.forEach((x, i) => {
    const c = i % gg.cols, row = Math.floor(i / gg.cols);
    const col = rtl ? gg.cols - 1 - c : c;
    const cx = x0 + col * (cw + GUIDE_GAP), cy = y0 + row * (ch + GUIDE_ROW_GAP);
    const dr: Rect = { x: gg.style === "beside" && rtl ? cx + cw - cell : cx, y: cy, w: cell, h: cell };
    e.g.fillStyle = "#fafbfc"; e.g.fillRect(dr.x, dr.y, dr.w, dr.h);
    e.g.strokeStyle = GRID; e.g.lineWidth = 0.2; e.g.setLineDash([]); e.g.strokeRect(dr.x, dr.y, dr.w, dr.h);
    try { drawGuideDiagram(e, x, { x: dr.x + 1, y: dr.y + 1, w: cell - 2, h: cell - 2 }); } catch (err) { console.warn("board: guideline diagram failed", x.id, err); }
    const title = guidelineText(L, x).title;
    // The title under the drawing (three lines at most) or beside it (as high as the drawing); a longer one is set smaller, never cut.
    const tr = gg.style === "below" ? { x: cx, w: cell } : { x: rtl ? cx : cx + cell + 2.5, w: cw - cell - 2.5 };
    const maxH = gg.style === "below" ? 3 * GUIDE_TITLE * 1.38 : cell;
    let size = gg.style === "below" ? GUIDE_TITLE : Math.min(3.4, Math.max(GUIDE_TITLE, cell / 9));
    while (size > 1.6 && paraHeight(e.g, title, tr.w, size, 600) > maxH) size -= 0.1;
    para(e, title, tr, gg.style === "below" ? cy + cell + 1 : cy, size, { weight: 600 });
  });
}

// ------------------------------------------------------------------ header and footer

/** The rows of the title block that are filled in; none when the user left the block off. */
export function titleBlockRows(L: Lang, meta: Omit<BookMeta, "credits">): [string, string][] {
  if (meta.titleBlock === false) return [];
  const Bd = boardStrings(L).block;
  const rows: [string, string][] = [
    [Bd.student, meta.author], [Bd.project, meta.project], [Bd.university, meta.university],
    [Bd.supervisors, meta.supervisors], [Bd.stage, meta.stage], [Bd.date, meta.date],
  ];
  return rows.map(([k, v]) => [k, (v ?? "").trim()] as [string, string]).filter(([, v]) => v.length > 0);
}

function header(e: PageEnv, lay: BoardLayout) {
  const { L, meta, data } = e;
  const Bd = boardStrings(L), g = e.g, rtl = L.rtl, d = rtl ? -1 : 1;
  const r = lay.header, ts = lay.title;
  const sx = startOf(e, r);
  // Brand mark (the booklet's), then the title and the site line.
  const mk = ts * 0.95, base = r.y + ts * 0.95;
  g.fillStyle = "#131A22";
  g.beginPath(); g.roundRect(rtl ? sx - mk : sx, base - mk * 0.85, mk, mk, mk * 0.22); g.fill();
  g.fillStyle = "#f2b33d";
  g.beginPath(); g.arc(rtl ? sx - mk / 2 : sx + mk / 2, base - mk * 0.35, mk * 0.25, 0, Math.PI * 2); g.fill();
  const tx = sx + d * (mk + ts * 0.45);
  const rows = titleBlockRows(L, meta);
  const blockW = rows.length ? Math.min(r.w * 0.48, Math.max(r.w * 0.3, 140 * lay.s)) : 0;
  const titleW = r.w - blockW - mk - ts * 0.45 - (rows.length ? 12 : 0);
  fitT(e, e.bld ? Bd.title : Bd.titleClimate, tx, base, titleW, { size: ts, weight: 700 });
  fitT(e, fill(Bd.subtitle, { city: meta.city, label: iso(L, data.label) }), tx, base + ts * 0.95, titleW, { size: ts * 0.45, color: MUTED });
  if (meta.future) fitT(e, iso(L, meta.future), tx, base + ts * 1.55, titleW, { size: ts * 0.36, color: ACCENT, weight: 600 });
  // Title block on the end side: label over value, in up to three rows of two columns.
  if (rows.length) {
    const ncol = rows.length > 3 ? 2 : 1, nrow = Math.ceil(rows.length / ncol);
    const bx = rtl ? r.x : r.x + r.w - blockW;
    const cw = (blockW - (ncol - 1) * 6) / ncol;
    const rh = r.h / Math.max(3, nrow);
    const ls = Math.min(ts * 0.26, rh * 0.3), vs = Math.min(ts * 0.4, rh * 0.48);
    g.fillStyle = ACCENT;
    g.fillRect(rtl ? bx + blockW + 4 : bx - 5, r.y, 0.9 * lay.s, r.h - 2);
    rows.forEach(([label, value], i) => {
      const c = Math.floor(i / nrow), k = i % nrow;
      const col = rtl ? ncol - 1 - c : c;
      const cx = bx + col * (cw + 6), y = r.y + k * rh;
      const x = rtl ? cx + cw : cx;
      T(e, label, x, y + ls, { size: ls, color: MUTED, weight: 600 });
      fitT(e, value, x, y + ls + vs * 1.15, cw, { size: vs, weight: 600 });
    });
  }
  hline(g, r.x, r.x + r.w, r.y + r.h + lay.gap * 0.45, INK, 0.35 * lay.s);
}

/** The credits as one paragraph per source (English licence texts stay left-to-right in both languages). */
function creditLines(meta: BookMeta): string[] {
  return meta.credits.map((c) => c.text);
}

function footer(e: PageEnv, lay: BoardLayout) {
  const { L, meta, data } = e;
  const Bd = boardStrings(L), g = e.g, s = lay.s, r = lay.footer, rtl = L.rtl;
  hline(g, r.x, r.x + r.w, r.y, LINE, 0.25 * s);
  const sideW = Math.min(r.w * 0.24, 120 * s * 0.6);
  const cr: Rect = { x: rtl ? r.x + sideW + 8 : r.x, y: r.y, w: r.w - sideW - 8, h: r.h };
  // Credits: never cut; shrink until they fit.
  const text = creditLines(meta).join(" ");
  let size = creditSize(s);
  while (size > creditSize(s) * 0.6 && paraHeight(g, text, cr.w, size) > r.h - 1.5 * s) size -= 0.05 * s;
  if (paraHeight(g, text, cr.w, size) > r.h - 1.5 * s) console.warn("board: the credits overflow the footer");
  para(e, text, cr, r.y + 1.2 * s, size, { color: MUTED, rtl: false });
  // End side: Noor and its version, the climate file, the see-through note.
  const ex = rtl ? r.x : r.x + r.w;
  const side: Rect = { x: rtl ? r.x : r.x + r.w - sideW, y: r.y, w: sideW, h: r.h };
  const fs = creditSize(s) * 1.15;
  let y = r.y + 1.2 * s + fs;
  fitT(e, fill(Bd.footer, { v: APP_VERSION }), ex, y, side.w, { size: fs, weight: 700, align: "end" });
  y += fs * 1.35;
  fitT(e, fill(L.S.climateUsed, { label: iso(L, data.label) }), ex, y, side.w, { size: fs * 0.85, color: MUTED, align: "end" });
  if (e.bld?.images?.ghosted) { y += fs * 1.3; fitT(e, Bd.ghosted, ex, y, side.w, { size: fs * 0.8, color: MUTED, align: "end" }); }
}

// ------------------------------------------------------------------ the board

/** Title of each panel. */
function panelTitle(L: Lang, id: PanelId): string {
  return boardStrings(L).panels[id];
}

export interface BoardDraw {
  lay: BoardLayout;
  steps: ((e: PageEnv) => void)[];
}

/** Lines of credits at the board's size across the footer's credit column (measured). */
export function creditLineCount(g: CanvasRenderingContext2D, W: number, H: number, meta: BookMeta): number {
  const { s, m } = boardMetrics(W, H);
  const w = W - 2 * m, sideW = Math.min(w * 0.24, 120 * s * 0.6);
  return Math.ceil(paraHeight(g, creditLines(meta).join(" "), w - sideW - 8, creditSize(s)) / (creditSize(s) * 1.38));
}

/** The board's layout and its drawing steps (one per panel), for a sheet of W × H mm. */
export function planBoard(g: CanvasRenderingContext2D, W: number, H: number, L: Lang, data: BookletData, meta: BookMeta, bld?: BuildingPageData, energy?: BookletEnergy | null): BoardDraw {
  const content: BoardContent = {
    model: !!bld, pv: !!bld?.study.pv, energy: !!(bld && energy && energy.ok && energy.facts.endUses.length), guides: data.guidelines.length,
  };
  const lay = boardLayout(W, H, content, { rtl: L.rtl, footerLines: creditLineCount(g, W, H, meta) });
  const B = bs(L);
  const steps: ((e: PageEnv) => void)[] = [
    (e) => { e.g.fillStyle = "#ffffff"; e.g.fillRect(0, 0, W, H); header(e, lay); },
  ];
  for (const p of lay.panels) {
    const title = panelTitle(L, p.id);
    const run = (draw: (v: PageEnv, r: Rect) => void) => steps.push((e) => inPanel(e, lay, p, title, draw));
    switch (p.id) {
      case "hero": run(heroPanel); break;
      case "sun": run((v, r) => mapsPanel(v, r, [["sunJun", fill(v.L.S.day21, { m: v.L.A.months[5] })], ["sunDec", fill(v.L.S.day21, { m: v.L.A.months[11] })]])); break;
      case "rad": run((v, r) => mapsPanel(v, r, [["radSummer", B.summer], ["radWinter", B.winter]])); break;
      case "sky": run((v, r) => mapsPanel(v, r, [["svf", B.legendSvf]])); break;
      case "wind": run(windPanel); break;
      case "windFacade": run(windFacadePanel); break;
      case "sunPath": run(sunPathPanel); break;
      case "pv": run(pvPanel); break;
      case "temp": run(tempPanel); break;
      case "psychro":
        steps.push((e) => { psychroHours(e.src, {}); }); // the zone mask (~50 ms), cached for the chart
        run((v, r) => { const f = psychroFit(r); psychroChart(v, r, f.LW, f.table); });
        break;
      case "radChart": run(radChartPanel); break;
      case "keyFigures": run(keyFiguresPanel); break;
      case "energy": run((v, r) => energyPanel(v, r, energy!)); break;
      case "guides": run(guidesPanel); break;
    }
  }
  steps.push((e) => footer(e, lay));
  return { lay, steps };
}

/**
 * Draws the board band by band (as drawBook): each band a canvas of at most `bandPx` pixels
 * (default 3 Mpx) on which every step is drawn with the band's offset. `onBand` gets each band
 * (canvas, top row, page 0, page count 1, page height in px). Returns 1.
 */
export async function drawBoard(res: BookletResult, o: {
  paper: BoardPaper; orientation: BoardOrientation; lang: "en" | "ar"; meta: BookMeta; pxPerMm: number; signal?: AbortSignal; bandPx?: number;
  bld?: BuildingPageData; energy?: BookletEnergy | null;
  onBand: (canvas: HTMLCanvasElement, top: number, page: number, total: number, pageHeightPx: number) => Promise<void>;
}): Promise<number> {
  const L = langFor(o.lang);
  const { mm } = boardSize(o.paper, o.orientation);
  const src: ClimateSource = { data: res.epw, label: res.data.label, credit: "" };
  const measure = document.createElement("canvas").getContext("2d")!;
  const { steps } = planBoard(measure, mm.w, mm.h, L, res.data, o.meta, o.bld, o.energy);
  const Wpx = Math.round(mm.w * o.pxPerMm), Hpx = Math.round(mm.h * o.pxPerMm);
  const bandH = Math.max(32, Math.min(Hpx, Math.floor((o.bandPx ?? 3e6) / Wpx)));
  const offscreen = (w: number, h: number) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return { canvas: c, g: c.getContext("2d")! };
  };
  const cache = new Map<string, unknown>();
  for (let y0 = 0; y0 < Hpx; y0 += bandH) {
    const top = y0 > 0 ? y0 - 1 : 0;
    const h = Math.min(bandH, Hpx - y0) + (y0 - top);
    const canvas = document.createElement("canvas");
    canvas.width = Wpx;
    canvas.height = h;
    const g = canvas.getContext("2d", { willReadFrequently: true })!;
    const env: PageEnv = { g, W: mm.w, H: mm.h, L, data: res.data, src, meta: o.meta, page: 1, total: 1, pxPerMm: o.pxPerMm, offscreen, cache, bld: o.bld };
    for (const step of steps) {
      if (o.signal?.aborted) throw new AbortedError();
      g.setTransform(o.pxPerMm, 0, 0, o.pxPerMm, 0, -top);
      g.save();
      step(env);
      g.restore();
      await nextTask();
    }
    await o.onBand(canvas, top, 0, 1, Hpx);
  }
  for (const v of cache.values()) if (v && typeof v === "object" && "width" in v && "height" in v) (v as HTMLCanvasElement).width = (v as HTMLCanvasElement).height = 0;
  return 1;
}

export interface BoardOptions extends Omit<BuildOptions, "paper"> {
  paper: BoardPaper;
  orientation: BoardOrientation;
}

export async function buildBoard(o: BoardOptions): Promise<{ blob: Blob; data: BookletData; pages: 1 }> {
  const L = langFor(o.lang);
  const P = (stage: string, f: number) => o.onProgress?.(stage, Math.min(1, f));
  const client = o.client ?? new BookletClient();
  const abort = () => client.cancel();
  o.signal?.addEventListener("abort", abort);
  try {
    P(L.S.stages.compute, 0.02);
    const res = o.result ?? await client.compute(o.text);
    if (o.signal?.aborted) throw new AbortedError();
    P(L.S.stages.compute, 0.15);
    const meta: BookMeta = { ...o.meta, credits: creditsFor(res.data, o.meta.future) };
    const { pt } = boardSize(o.paper, o.orientation);
    const k = o.dpi / 25.4;
    const pdfPages: PdfPage[] = [];
    let images: PdfImage[] = [];
    await drawBoard(res, {
      paper: o.paper, orientation: o.orientation, lang: o.lang, meta, pxPerMm: k, signal: o.signal, bld: o.bld, energy: o.energy,
      onBand: async (canvas, top, _i, _total, Hpx) => {
        P(L.S.stages.page.replace("{n}", "1").replace("{total}", "1"), 0.15 + (0.8 * top) / Hpx);
        const Wpx = canvas.width, h = canvas.height;
        const data = await flateRgb(canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, Wpx, h).data);
        canvas.width = canvas.height = 0;
        images.push({ x: 0, y: (top / Hpx) * pt.h, w: pt.w, h: (h / Hpx) * pt.h, width: Wpx, height: h, kind: "rgb-flate", data });
        if (top + h >= Hpx) { pdfPages.push({ width: pt.w, height: pt.h, images }); images = []; }
        await nextTask();
      },
    });
    P(L.S.stages.pdf, 0.97);
    const title = `${boardStrings(L).title} – ${o.meta.project || o.meta.city}`.replace(/[⁦-⁩]/g, "");
    const chunks = buildBookChunks({ pages: pdfPages, title, lang: o.lang, producer: `Noor ${APP_VERSION}` });
    P(L.S.stages.pdf, 1);
    return { blob: new Blob(chunks as BlobPart[], { type: "application/pdf" }), data: res.data, pages: 1 };
  } finally {
    o.signal?.removeEventListener("abort", abort);
    if (!o.client) client.dispose();
  }
}

/** File name of a board, as bookletFileName: "Noor-analysis-board-{project}-{site}-{paper}-{lang}.pdf". */
export function boardFileName(city: string, paper: string, lang: string, project = ""): string {
  const safe = city.normalize("NFKD").replace(/[^\w-]+/g, "") || "site";
  const proj = project.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}_]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return `Noor-analysis-board-${proj ? `${proj}-` : ""}${safe}-${paper}-${lang}.pdf`;
}
