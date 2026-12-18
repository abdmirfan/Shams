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
import { DEFAULT_COLORSET, paletteRgb, rgbToHex, ZERO_GREY } from "../../analysis/colors";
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
import { legendParts, monthBars, northArrow, picture, viewCaption, windLegend, windPlan, type BuildingPageData } from "./building-pages";
import type { BookletEnergy } from "./energy";
import { strs, useBars } from "./energy-page";
import { facadeRose } from "./facade-rose";
import { compassShort, guidelineText, iso, langFor, nf, num, pct, type Lang } from "./format";
import { drawGuideDiagram } from "./guide-diagrams";
import {
  ACCENT, bandChart, font, GRID, hexToRgb, hline, INK, LINE, MUTED, para, paraHeight, radChart, rose, sunPathDiagram, T,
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
  // Narrow margins and gaps (10–16 mm, 5–10 mm): the sheet is for graphics, not white space.
  const m = Math.max(10, Math.min(16, 0.022 * short));
  const gap = Math.max(5, Math.min(10, 0.011 * short));
  const title = 0.03 * short; // font size; cap height ≈ 0.7 × (12–15 mm on A1)
  return { s, m, gap, title };
}

// ------------------------------------------------------------------ layout

export type PanelId =
  | "hero" | "sun" | "rad" | "sky" | "wind" | "windFacade" | "sunPath" | "pv" | "temp" | "radChart" | "keyFigures" | "energy" | "guides";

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
export const HEAD_V = 7.5;

/**
 * Preferred width : height of each panel (virtual units, heading included) when its content has
 * one natural shape. The map panels have several (their pictures in a 2 × 2 block, a row or a
 * column, legend beside or under them: mapShapes), and the layout picks the one that gives the
 * largest pictures. Every panel draws its graphics to fit whatever box it gets.
 */
const ASPECT: Record<Exclude<PanelId, "guides">, number> = {
  hero: 2.3, sun: 1.45, rad: 1.45, sky: 1.05, wind: 2.0, windFacade: 0.82, sunPath: 0.85, pv: 1.3,
  temp: 1.6, radChart: 1.5, keyFigures: 1.2, energy: 1.5,
};

/** Portrait sheets: a squarer wind panel, so the four seasonal roses go 2 × 2 beside the year's. */
const PORTRAIT_ASPECT: Partial<typeof ASPECT> = { wind: 2.2 };

/**
 * Portrait sheets put the summer-wind plan before the wide wind-rose panel, so the roses get a
 * row with it instead of squeezing the building and map panels above.
 */
export function portraitOrder(ids: PanelId[], land: boolean): PanelId[] {
  if (land) return ids;
  // Summer-wind plan before the wide wind-rose panel (the roses share a row with it, not with the
  // maps); the sun path beside the temperature chart.
  const want: PanelId[] = ["hero", "sun", "rad", "sky", "windFacade", "wind", "pv", "temp", "sunPath", "energy", "guides"];
  if (!ids.includes("hero")) return ids;
  return [...want.filter((id) => ids.includes(id)), ...ids.filter((id) => !want.includes(id))];
}

export function panelList(c: BoardContent): PanelId[] {
  const out: PanelId[] = c.model
    ? ["hero", "sun", "rad", "sky", "wind", "windFacade", "sunPath", ...(c.pv ? ["pv" as const] : []), "temp", ...(c.energy ? ["energy" as const] : [])]
    : ["keyFigures", "sunPath", "wind", "temp", "radChart"];
  if (c.guides > 0) out.push("guides");
  return out;
}

/** Guideline strip: cells of a drawing (side `cell`) with its title under it ("below") or beside it ("beside"). */
export interface GuideGrid { style: "below" | "beside"; rows: number; cols: number; cell: number; h: number }
const GUIDE_TITLE = 2.5, GUIDE_GAP = 4, GUIDE_ROW_GAP = 3;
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
 * An item of a justified layout: its width : height, or several it can take (`alts`, one is
 * chosen), or a fixed height `h` (a full-width row of its own); `score(w, h)` (optional) rewards
 * sizes that make its content larger (a log of the picture size, say).
 */
export interface JustifyItem {
  aspect: number; alts?: number[]; h?: number;
  /** Reward for the item at w × h (and, for items that should come out alike, `size`: a size to compare). */
  score?: (w: number, h: number) => { score: number; size?: number };
}

/** How much justify dislikes items with a `size` (map pictures) of unlike sizes (on a log scale). */
const BALANCE = 12;

/**
 * Justified rows: every split of the list into consecutive rows (an item with a fixed height `h`
 * gets a row to itself, of that height), and every choice among the items' shapes, is tried; each
 * other row's items share a height and fill the width; the rows are stretched together to fill the
 * height. The split with the least change of shape (and rows of like heights), less the items'
 * scores, wins.
 */
export function justify(items: JustifyItem[], A: Rect, gap: number, maxPerRow: number): Rect[] {
  const n = items.length;
  if (!n) return [];
  const fixed = (i: number) => items[i].h !== undefined;
  // Every split into rows that respects maxPerRow and the fixed rows.
  const splits: number[][][] = [];
  for (let mask = 0; mask < 1 << (n - 1); mask++) {
    const rows: number[][] = [[0]];
    for (let i = 1; i < n; i++) { if (mask & (1 << (i - 1))) rows.push([i]); else rows[rows.length - 1].push(i); }
    if (rows.some((r) => r.length > maxPerRow || (r.length > 1 && r.some(fixed)))) continue;
    splits.push(rows);
  }
  // Every choice of shapes.
  let combos: number[][] = [[]];
  for (let i = 0; i < n; i++) {
    const ch = !fixed(i) && items[i].alts?.length ? items[i].alts! : [items[i].aspect];
    combos = combos.flatMap((c) => ch.map((a) => [...c, a]));
  }
  const fixH = splits.map((rows) => rows.filter((r) => fixed(r[0])).reduce((a, r) => a + items[r[0]].h!, 0));
  let best: { cost: number; rows: number[][]; asp: number[] } | null = null;
  const nat = new Float64Array(n);
  for (const asp of combos) splits.forEach((rows, si) => {
    let flex = 0, nFlex = 0;
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      if (fixed(r[0])) continue;
      let sa = 0;
      for (const i of r) sa += asp[i];
      nat[k] = (A.w - gap * (r.length - 1)) / sa;
      flex += nat[k]; nFlex++;
    }
    const avail = A.h - gap * (rows.length - 1) - fixH[si];
    const f = flex > 0 && avail > 0 ? avail / flex : NaN;
    if (!(f > 0)) return;
    // Shape change of the panels, and rows much flatter or taller than the others.
    let cost = Math.log(f) ** 2;
    const mean = (flex * f) / Math.max(1, nFlex);
    let ls = 0, ls2 = 0, nl = 0;
    for (let k = 0; k < rows.length; k++) {
      const r = rows[k];
      if (fixed(r[0])) continue;
      cost += 0.15 * Math.log((nat[k] * f) / mean) ** 2;
      for (const i of r) {
        const it = items[i];
        if (!it.score) continue;
        const sc = it.score(asp[i] * nat[k], nat[k] * f);
        cost -= sc.score;
        if (sc.size !== undefined) { const l = Math.log(Math.max(1e-6, sc.size)); ls += l; ls2 += l * l; nl++; }
      }
    }
    // Sizes alike: their variance on a log scale.
    if (nl > 1) cost += BALANCE * Math.max(0, ls2 / nl - (ls / nl) ** 2);
    if (!best || cost < best.cost - 1e-12) best = { cost, rows, asp };
  });
  if (!best) return items.map(() => ({ ...A, h: 0 }));
  const { rows, asp } = best as { rows: number[][]; asp: number[] };
  const natural = (r: number[]) => (fixed(r[0]) ? items[r[0]].h! : (A.w - gap * (r.length - 1)) / r.reduce((a, i) => a + asp[i], 0));
  const flex = rows.filter((r) => !fixed(r[0])).reduce((a, r) => a + natural(r), 0);
  const fix = rows.filter((r) => fixed(r[0])).reduce((a, r) => a + natural(r), 0);
  const f = (A.h - gap * (rows.length - 1) - fix) / flex;
  const out: Rect[] = new Array(n);
  let y = A.y;
  for (const r of rows) {
    const h0 = natural(r), h = fixed(r[0]) ? h0 : h0 * f;
    let x = A.x;
    for (const i of r) {
      const w = fixed(i) ? A.w : asp[i] * h0;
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
const footerH = (s: number, lines: number) => Math.max(2, lines) * creditSize(s) * 1.38 + 1.6 * s;
/** Lines of credits the footer has room for at their full size. */
const FOOTER_LINES = 4;
/** Header height, mm (title and subtitle; the title block takes three rows at most). */
const headerH = (title: number) => title * 2.25;

/** The maps of each map panel: how many, whether they have captions over them, the height kept under them (the PV panel's monthly bars). */
const MAP_PANELS: Partial<Record<PanelId, { n: number; titled: boolean }>> = {
  sun: { n: 2, titled: true }, rad: { n: 2, titled: true }, sky: { n: 1, titled: false }, pv: { n: 1, titled: true },
};
/** Height of the PV panel's monthly bars in a body `h` high (virtual mm). */
const pvBarsH = (h: number) => Math.max(24, Math.min(46, h * 0.36));
/** The box of the map pictures in a map panel's body (w × h, virtual mm). */
function mapsBox(id: PanelId, w: number, h: number): { w: number; h: number } {
  return id === "pv" ? { w, h: h - pvBarsH(h) - 3 } : { w, h };
}
/** The fit of a map panel's pictures in a panel of w × h virtual mm (heading included). */
function panelMapFit(id: PanelId, w: number, h: number): MapFit | null {
  const mp = MAP_PANELS[id];
  if (!mp) return null;
  const b = mapsBox(id, w, h - HEAD_V);
  return fitMaps(mp.n, b.w, b.h, mp.titled);
}

/** A score function remembered at a tenth of a millimetre (the layout asks for the same sizes many times). */
function memo(f: (w: number, h: number) => { score: number; size?: number }) {
  const seen = new Map<number, { score: number; size?: number }>();
  return (w: number, h: number) => {
    const key = Math.round(w * 10) * 1e6 + Math.round(h * 10);
    let v = seen.get(key);
    if (!v) { v = f(w, h); seen.set(key, v); }
    return v;
  };
}

/** How much the layout values larger map pictures, and pictures that fill their panel (per map panel, on a log scale). */
const MAP_SCORE = 0.35, MAP_FILL = 1, WIND_SCORE = 0.35, HERO_SCORE = 0.2;
/** A map panel's score in a panel of w × h virtual mm: larger pictures, less white around them. */
export function mapScore(id: PanelId, w: number, h: number): { score: number; size: number } {
  const f = panelMapFit(id, w, h);
  if (!f || f.pw <= 1) return { score: -10, size: 1 };
  const b = mapBlock(f), box = mapsBox(id, w, h - HEAD_V);
  return { score: MAP_SCORE * Math.log(f.pw) + MAP_FILL * Math.log(Math.min(1, (b.W * b.H) / Math.max(1, box.w * box.h))), size: f.pw };
}

/**
 * Where everything goes on a W × H mm sheet. Panels are placed in reading order: from the right in
 * Arabic. The footer has room for FOOTER_LINES lines of credits whatever they say (longer credits
 * are set smaller), so the layout, and the picture sizes the renderer is asked for, never depend
 * on them.
 */
export function boardLayout(W: number, H: number, content: BoardContent, o: { rtl?: boolean } = {}): BoardLayout {
  const { s, m, gap, title } = boardMetrics(W, H);
  const header: Rect = { x: m, y: m, w: W - 2 * m, h: headerH(title) };
  // The credits' lines, or the end side's three short lines (version, climate file, see-through note), whichever is taller.
  const fh = Math.max(footerH(s, FOOTER_LINES), 3.4 * creditSize(s) * 1.15 * 1.3 + 1.6 * s);
  const footer: Rect = { x: m, y: H - m - fh, w: W - 2 * m, h: fh };
  const area: Rect = { x: m, y: header.y + header.h + gap, w: W - 2 * m, h: footer.y - gap - (header.y + header.h + gap) };
  const land = W > H;
  const ids = portraitOrder(panelList(content), land);
  const items = ids.map((id): JustifyItem => {
    if (id === "guides") {
      const gg = guideGrid(content.guides, area.w / s, (area.h / s) * (land ? 0.16 : 0.13));
      return { aspect: area.w / s / gg.h, h: gg.h * s };
    }
    const aspect = land ? ASPECT[id] : PORTRAIT_ASPECT[id as keyof typeof PORTRAIT_ASPECT] ?? ASPECT[id];
    const mp = MAP_PANELS[id];
    // The wind roses: the larger the better too (the seasons' four roses only show when they can be read).
    if (id === "wind") return {
      aspect, score: memo((w, h) => {
        const f = windFit(w / s, h / s - HEAD_V - WIND_LEGEND_H);
        // A panel too small for the seasons' roses loses half the panel's content.
        return { score: WIND_SCORE * Math.log(Math.max(1, f.score)) - (f.nc ? 0 : 1) };
      }),
    };
    // The hero picture: larger is better.
    // On portrait sheets the hero may be narrower or wider, so the sun-hours maps beside it (or under it) get their room.
    if (id === "hero") return { aspect, ...(land ? {} : { alts: [aspect * 0.75, aspect, aspect * 1.4] }), score: memo((w, h) => ({ score: HERO_SCORE * Math.log(Math.max(1, heroGeometry(w / s, h / s - HEAD_V).pic.w)) })) };
    if (!mp) return { aspect };
    // Map panels: one shape per arrangement of their pictures; the larger the pictures, the better.
    return {
      aspect, alts: mapShapes(id, mp.n, mp.titled),
      score: memo((w, h) => mapScore(id, w / s, h / s)),
    };
  });
  const rects = justify(items, area, gap, land ? 4 : 3);
  const mirror = (r: Rect): Rect => (o.rtl ? { ...r, x: area.x + area.w - (r.x - area.x) - r.w } : r);
  return { W, H, s, m, gap, title, header, footer, area, panels: ids.map((id, i) => ({ id, n: i + 1, rect: mirror(rects[i]) })) };
}

// ------------------------------------------------------------------ picture sizes

/**
 * Where the pictures go in a maps panel body (virtual mm): picture size, groups (one per map: its
 * two views side by side or stacked) in gc columns × gr rows, the legend beside them or under them,
 * the caption height over each group (0: no caption).
 */
export interface MapFit { pw: number; ph: number; gc: number; gr: number; horiz: boolean; leg: "side" | "below"; th: number }
const MAP_TITLE = 4.2, MAP_LABEL = 3.6, PIC_GAP = 2.5, GROUP_GAP = 4;
/** Legend beside the pictures (width) or under them (height), and its gap, virtual mm. */
const LEG_SIDE = 15.5, LEG_BELOW = 9.5, LEG_GAP = 3;

/** Size of the block of pictures (without the legend) and of the whole (with it). */
function mapBlock(f: MapFit) {
  const gw = f.horiz ? 2 * f.pw + PIC_GAP : f.pw;
  const gh = f.th + (f.horiz ? f.ph + MAP_LABEL : 2 * (f.ph + MAP_LABEL) + 1);
  const w = f.gc * gw + (f.gc - 1) * GROUP_GAP, h = f.gr * gh + (f.gr - 1) * GROUP_GAP;
  return { gw, gh, w, h, W: w + (f.leg === "side" ? LEG_GAP + LEG_SIDE : 0), H: h + (f.leg === "below" ? LEG_GAP + LEG_BELOW : 0) };
}

/** Every arrangement of `n` maps (two views each): groups in columns or rows, views side by side or stacked, legend beside or under. */
const arrangements = new Map<string, Omit<MapFit, "pw" | "ph">[]>();
function mapArrangements(n: number, titled: boolean): Omit<MapFit, "pw" | "ph">[] {
  const key = `${n}:${titled}`;
  const known = arrangements.get(key);
  if (known) return known;
  const out: Omit<MapFit, "pw" | "ph">[] = [];
  arrangements.set(key, out);
  for (const leg of ["side", "below"] as const) for (const horiz of [true, false]) for (let gc = 1; gc <= n; gc++) {
    out.push({ gc, gr: Math.ceil(n / gc), horiz, leg, th: titled ? MAP_TITLE : 0 });
  }
  return out;
}

/** Best arrangement of `n` maps in aw × ah (virtual mm): the one with the largest pictures. */
export function fitMaps(n: number, aw: number, ah: number, titled = true): MapFit {
  let best: MapFit = { pw: 0, ph: 0, gc: 1, gr: n, horiz: true, leg: "side", th: titled ? MAP_TITLE : 0 };
  for (const a of mapArrangements(n, titled)) {
    const side = a.leg === "side";
    // A vertical legend needs some height, a horizontal one some width.
    if (side ? ah < 34 : aw < 70) continue;
    const w = aw - (side ? LEG_SIDE + LEG_GAP : 0), h = ah - (side ? 0 : LEG_BELOW + LEG_GAP);
    const cols = a.gc * (a.horiz ? 2 : 1), rows = a.gr * (a.horiz ? 1 : 2);
    const byW = (w - (a.gc - 1) * GROUP_GAP - a.gc * (a.horiz ? PIC_GAP : 0)) / cols;
    const byH = ((h - a.gr * a.th - rows * MAP_LABEL - (a.gr - 1) * GROUP_GAP - a.gr * (a.horiz ? 0 : 1)) / rows) * IMAGE_ASPECT;
    const pw = Math.min(byW, byH);
    if (pw > best.pw + 1e-9) best = { ...a, pw, ph: pw / IMAGE_ASPECT };
  }
  return best;
}

/** The shapes (width : height, heading included) a map panel's content can take: one per arrangement, at a typical picture size. */
function mapShapes(id: PanelId, n: number, titled: boolean): number[] {
  const pw = 55;
  const out: number[] = [];
  for (const a of mapArrangements(n, titled)) {
    const b = mapBlock({ ...a, pw, ph: pw / IMAGE_ASPECT });
    let h = b.H;
    if (id === "pv") h = (h + 3) / (1 - 0.36); // the monthly bars under the maps
    const asp = b.W / (h + HEAD_V);
    if (asp < 0.45 || asp > 4.5) continue;
    if (out.every((x) => Math.abs(Math.log(x / asp)) > 0.3)) out.push(asp);
  }
  return out;
}

/** Map panels on the board. */
const MAP_IDS: PanelId[] = ["sun", "rad", "sky", "pv"];

/**
 * The mm sizes of the study pictures the board draws (map pictures at IMAGE_ASPECT; the hero
 * picture at COVER_ASPECT): the LARGEST map picture of any map panel (sun hours, radiation, sky
 * view, PV) and the hero picture, on a board with a building study. What the board holds besides
 * (PV, energy, guidelines) changes the layout: what `content` leaves out is taken at its every
 * likely value, and the largest size kept, so no picture is ever drawn larger than asked for. The
 * panel asks the renderer for pictures of this size at the export resolution.
 */
export function boardImageMm(W: number, H: number, orientation: BoardOrientation, content: Partial<Omit<BoardContent, "model">> = {}): { map: { w: number; h: number }; cover: { w: number; h: number } } {
  if ((orientation === "landscape") !== (W > H)) [W, H] = [H, W];
  let map = 0, cover = { w: 0, h: 0 };
  for (const pv of content.pv === undefined ? [true, false] : [content.pv])
    for (const energy of content.energy === undefined ? [false, true] : [content.energy])
      for (const guides of content.guides === undefined ? [0, 8, 11, 13] : [content.guides]) {
        const lay = boardLayout(W, H, { model: true, pv, energy, guides });
        const s = lay.s;
        for (const p of lay.panels) {
          if (MAP_IDS.includes(p.id)) map = Math.max(map, (panelMapFit(p.id, p.rect.w / s, p.rect.h / s)?.pw ?? 0) * s);
          if (p.id === "hero") {
            const g = heroGeometry(p.rect.w / s, p.rect.h / s - HEAD_V);
            if (g.render.w * s > cover.w) cover = { w: g.render.w * s, h: g.render.h * s };
          }
        }
      }
  return { map: { w: map, h: map / IMAGE_ASPECT }, cover };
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

/**
 * Hero panel geometry in its body (w × h, virtual mm): the picture on the start side, the full
 * height of the body (it is cropped to fill its box), rose and tiles beside it. `render`: the size
 * of a COVER_ASPECT picture that covers the box.
 */
function heroGeometry(w: number, h: number) {
  // Not much taller than the building and its sun path are (about 1.3 : 1).
  const pw = Math.min(h * COVER_ASPECT, w * 0.5), ph = Math.min(h, pw / 1.2);
  const side = w - pw - 5;
  const rw = Math.max(pw, ph * COVER_ASPECT);
  return { pic: { w: pw, h: ph }, side, render: { w: rw, h: rw / COVER_ASPECT } };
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

/**
 * The part of a w × h picture to draw in a box of aspect `a` (width : height): the content box
 * grown to that aspect around its centre, kept inside the picture (where the picture is too small
 * for it, as much as it has: the content is never cut).
 */
export function fillCrop(box: Box, w: number, h: number, a: number): Box {
  // Never smaller than the content box: grown in one direction only, as far as the picture goes.
  let cw = box.w, ch = box.h;
  if (cw / ch < a) cw = Math.min(w, ch * a); else ch = Math.min(h, cw / a);
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const x = Math.max(0, Math.min(w - cw, cx - cw / 2)), y = Math.max(0, Math.min(h - ch, cy - ch / 2));
  return { x, y, w: cw, h: ch };
}

/** The cover picture filling the box r: cropped to its content (grown to the box's shape), fitted without distortion, frame around r. */
function coverPicture(e: PageEnv, img: CanvasImageSource | null | undefined, r: Rect) {
  const box = img ? coverCrop(img) : null;
  if (!img || !box || box.w < 8 || box.h < 8) { picture(e, img, r); return; }
  const g = e.g;
  const iw = (img as HTMLCanvasElement).width, ih = (img as HTMLCanvasElement).height;
  const c = fillCrop(box, iw, ih, r.w / r.h);
  const k = Math.min(r.w / c.w, r.h / c.h);
  const dw = c.w * k, dh = c.h * k;
  g.drawImage(img, c.x, c.y, c.w, c.h, r.x + (r.w - dw) / 2, r.y + (r.h - dh) / 2, dw, dh);
  g.strokeStyle = GRID; g.lineWidth = 0.2;
  g.strokeRect(r.x, r.y, r.w, r.h);
}

function heroPanel(e: PageEnv, r: Rect) {
  const L = e.L, B = bs(L), st = e.bld!.study, rtl = L.rtl;
  const geo = heroGeometry(r.w, r.h);
  const pic: Rect = { x: rtl ? r.x + r.w - geo.pic.w : r.x, y: r.y + (r.h - geo.pic.h) / 2, w: geo.pic.w, h: geo.pic.h };
  coverPicture(e, e.bld!.images?.cover, pic);
  const side: Rect = { x: rtl ? r.x : r.x + geo.pic.w + 5, y: r.y + 1, w: geo.side, h: r.h - 1 };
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

/**
 * Maps panel: the two views of each map, captions, one legend (beside the pictures or under them,
 * whichever leaves the larger pictures), the whole centred in the panel. `fit`: the arrangement
 * (panelMapFit's, so boardImageMm knows every picture's size).
 */
function mapsPanel(e: PageEnv, r: Rect, maps: [MapKey, string][], fit: MapFit) {
  const L = e.L, rtl = L.rtl, ims = e.bld?.images;
  const present = maps.filter(([k]) => studyMap(e.bld!.study, k));
  if (!present.length || fit.pw <= 0) return;
  const f = fit, b = mapBlock(f);
  const views: ViewKey[] = ["sw", "ne"];
  const ox = r.x + (r.w - b.W) / 2, oy = r.y + Math.max(0, (r.h - b.H) / 2);
  // Pictures from the start edge, the legend after them (end side) or under them.
  const x0 = rtl ? ox + b.W - b.w : ox, y0 = oy;
  present.forEach(([key, caption], i) => {
    const gc = i % f.gc, gr = Math.floor(i / f.gc);
    const col = rtl ? f.gc - 1 - gc : gc;
    const gx = x0 + col * (b.gw + GROUP_GAP), gy = y0 + gr * (b.gh + GROUP_GAP);
    if (f.th && caption) fitT(e, caption, rtl ? gx + b.gw : gx, gy + 3.1, b.gw, { size: 2.8, weight: 600 });
    views.forEach((v, j) => {
      const k = f.horiz ? (rtl ? 1 - j : j) : 0;
      const px = gx + k * (f.pw + PIC_GAP);
      const py = gy + f.th + (f.horiz ? 0 : j * (f.ph + MAP_LABEL + 1));
      picture(e, ims?.maps[key]?.[v], { x: px, y: py, w: f.pw, h: f.ph });
      if (ims) northArrow(e, px + f.pw - 5, py + 5.5, ims.north[v]);
      fitT(e, viewCaption(L, ims, v), rtl ? px + f.pw : px, py + f.ph + 2.8, f.pw, { size: 2.2, color: MUTED });
    });
  });
  const parts = legendParts(e, present[0][0]);
  if (!parts) return;
  if (f.leg === "side") {
    const lx = rtl ? ox : ox + b.w + LEG_GAP;
    vLegend(e, { x: lx, y: y0 + f.th, w: LEG_SIDE, h: b.h - f.th }, parts);
  } else {
    hLegend(e, { x: x0, y: y0 + b.h + LEG_GAP, w: b.w, h: LEG_BELOW }, parts);
  }
}

type LegendParts = NonNullable<ReturnType<typeof legendParts>>;
const rampColor = (lg: LegendParts["legend"], t: number) => rgbToHex(paletteRgb(t, lg.palette ?? DEFAULT_COLORSET));
const tickText = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** A map legend in a column r (virtual mm): its title (set smaller to fit), the ramp (as tall as r allows), ticks, the zero swatch. */
function vLegend(e: PageEnv, r: Rect, p: LegendParts) {
  const g = e.g, rtl = e.L.rtl, rampW = 3.4, lg = p.legend;
  fitT(e, p.title, rtl ? r.x + r.w : r.x, r.y + 2.6, r.w, { size: 2.3, weight: 600 });
  const y0 = r.y + 5.5;
  const rampH = Math.max(16, Math.min(75, r.h - 5.5 - 2 - (p.zero ? 5 : 0) - 1));
  const n = 120;
  for (let i = 0; i < n; i++) {
    g.fillStyle = rampColor(lg, (i + 0.5) / n);
    g.fillRect(r.x, y0 + rampH - ((i + 1) / n) * rampH, rampW, rampH / n + 0.05);
  }
  g.strokeStyle = LINE; g.lineWidth = 0.15;
  g.strokeRect(r.x, y0, rampW, rampH);
  for (const v of lg.ticks) {
    const f = lg.max > lg.min ? (v - lg.min) / (lg.max - lg.min) : 0;
    T(e, tickText(v), r.x + rampW + 1.2, y0 + rampH - f * rampH + 0.8, { size: 2.1, ltr: true, align: "left" });
  }
  if (p.zero) {
    const y = y0 + rampH + 2;
    g.fillStyle = rgbToHex(lg.zeroColor ?? ZERO_GREY);
    g.fillRect(r.x, y, rampW, 2.4);
    fitT(e, p.zero, r.x + rampW + 1.2, y + 2.1, r.w - rampW - 1.2, { size: 2.1, color: MUTED, align: "left" });
  }
}

/** A map legend in a row r (virtual mm): the title on the start side, the ramp (low to high, left to right, as the charts' axes) with its ticks under it, the zero swatch at the end. */
function hLegend(e: PageEnv, r: Rect, p: LegendParts) {
  const g = e.g, rtl = e.L.rtl, lg = p.legend, rampH = 3;
  const ts = sizeFor(e, p.title, r.w * 0.32, 2.3, 600);
  font(g, ts, 600);
  const tw = g.measureText(p.title).width;
  font(g, 2.1);
  const zw = p.zero ? 3.4 + 1.2 + Math.min(r.w * 0.2, g.measureText(p.zero).width) : 0;
  const rx0 = rtl ? r.x + (zw ? zw + 4 : 0) + 2 : r.x + tw + 3;
  const rx1 = rtl ? r.x + r.w - tw - 3 : r.x + r.w - (zw ? zw + 4 : 0) - 2;
  const rw = Math.max(10, rx1 - rx0), ry = r.y + 1;
  T(e, p.title, rtl ? r.x + r.w : r.x, ry + rampH - 0.2, { size: ts, weight: 600 });
  const n = 160;
  for (let i = 0; i < n; i++) {
    g.fillStyle = rampColor(lg, (i + 0.5) / n);
    g.fillRect(rx0 + (i / n) * rw, ry, rw / n + 0.05, rampH);
  }
  g.strokeStyle = LINE; g.lineWidth = 0.15;
  g.strokeRect(rx0, ry, rw, rampH);
  for (const v of lg.ticks) {
    const f = lg.max > lg.min ? (v - lg.min) / (lg.max - lg.min) : 0;
    T(e, tickText(v), rx0 + f * rw, ry + rampH + 2.9, { size: 2.1, ltr: true, align: "center" });
  }
  if (p.zero) {
    const zx = rtl ? r.x : r.x + r.w - zw;
    g.fillStyle = rgbToHex(lg.zeroColor ?? ZERO_GREY);
    g.fillRect(zx, ry + 0.3, 3.4, 2.4);
    fitT(e, p.zero, zx + 3.4 + 1.2, ry + 2.3, zw - 4.6, { size: 2.1, color: MUTED, align: "left" });
  }
}

/** Height of the wind panel's speed legend, virtual mm. */
const WIND_LEGEND_H = 7;
/** Radius of a wind rose in a cell w × h with a title of `size` (and its label lines). */
const roseR = (w: number, h: number, size: number) => Math.min(w / 2 - 4.5, (h - size - 14) / 2);
/** Cells of the seasons' roses in nc columns over w × h. */
function windGrid(n: number, nc: number, w: number, h: number) {
  const nr = Math.ceil(n / nc);
  return { nc, nr, cw: (w - 3 * (nc - 1)) / nc, ch: (h - 2 * (nr - 1)) / nr };
}
/**
 * The wind panel's arrangement in a body w × h (virtual mm, legend apart): the annual rose on the
 * start side and the four seasons beside it (2 × 2, one row or one column), or the seasons under
 * it; whichever gives the largest roses (`score`: the year's radius and twice a season's).
 */
export function windFit(w: number, h: number) {
  let best = { frac: 1, nc: 0, below: false, score: roseR(Math.min(w, h + 8), h, 3.2) };
  for (const frac of [0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6]) for (const nc of [1, 2, 4]) {
    const bigW = Math.min(w * frac, h + 8);
    const gd = windGrid(4, nc, w - bigW - 4, h);
    const rb = roseR(bigW, h, 3.2), rs = roseR(gd.cw, gd.ch, 2.7);
    // Seasons only when their roses can be read (5 mm radius at least) and not much larger than the year's.
    const score = rs < 5 || rb < 0.95 * rs ? -Infinity : rb + 2 * rs;
    if (score > best.score) best = { frac, nc, below: false, score };
  }
  for (const frac of [0.5, 0.55, 0.6, 0.65, 0.7]) for (const nc of [2, 4]) {
    const bigH = h * frac;
    const gd = windGrid(4, nc, w, h - bigH - 3);
    const rb = roseR(w, bigH, 3.2), rs = roseR(gd.cw, gd.ch, 2.7);
    const score = rs < 5 || rb < 0.95 * rs ? -Infinity : rb + 2 * rs;
    if (score > best.score) best = { frac, nc, below: true, score };
  }
  return best;
}

function windPanel(e: PageEnv, r: Rect) {
  const L = e.L, data = e.data, rtl = L.rtl;
  const seasons = data.wind.filter((w) => w.season !== "year");
  const year = data.wind.find((w) => w.season === "year")!;
  const plan = e.bld?.images?.plan ?? null;
  const scaleOf = (ws: typeof data.wind) => 1.05 * Math.max(...ws.map((w) => Math.max(...w.rose.counts.map((cs) => (100 * cs.reduce((a, b) => a + b, 0)) / Math.max(1, w.rose.total)))));
  const legendH = WIND_LEGEND_H;
  const body: Rect = { ...r, h: r.h - legendH };
  const best = windFit(body.w, body.h);
  const gridOf = (nc: number, w: number, h: number) => windGrid(seasons.length, nc, w, h);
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
    const R = Math.max(3, roseR(c.w, c.h, size));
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

function pvPanel(e: PageEnv, r: Rect, fit: MapFit) {
  const pv = e.bld?.study.pv;
  if (!pv) return;
  const B = bs(e.L);
  const barsH = pvBarsH(r.h);
  mapsPanel(e, { ...r, h: r.h - barsH - 3 }, [["pv", B.pvMapTitle]], fit);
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

/** The board's layout and its drawing steps (one per panel), for a sheet of W × H mm. */
export function planBoard(W: number, H: number, L: Lang, data: BookletData, bld?: BuildingPageData, energy?: BookletEnergy | null): BoardDraw {
  const content: BoardContent = {
    model: !!bld, pv: !!bld?.study.pv, energy: !!(bld && energy && energy.ok && energy.facts.endUses.length), guides: data.guidelines.length,
  };
  const lay = boardLayout(W, H, content, { rtl: L.rtl });
  const B = bs(L);
  const fitOf = (p: BoardPanel) => panelMapFit(p.id, p.rect.w / lay.s, p.rect.h / lay.s)!;
  const steps: ((e: PageEnv) => void)[] = [
    (e) => { e.g.fillStyle = "#ffffff"; e.g.fillRect(0, 0, W, H); header(e, lay); },
  ];
  for (const p of lay.panels) {
    const title = panelTitle(L, p.id);
    const run = (draw: (v: PageEnv, r: Rect) => void) => steps.push((e) => inPanel(e, lay, p, title, draw));
    switch (p.id) {
      case "hero": run(heroPanel); break;
      case "sun": run((v, r) => mapsPanel(v, r, [["sunJun", fill(v.L.S.day21, { m: v.L.A.months[5] })], ["sunDec", fill(v.L.S.day21, { m: v.L.A.months[11] })]], fitOf(p))); break;
      case "rad": run((v, r) => mapsPanel(v, r, [["radSummer", B.summer], ["radWinter", B.winter]], fitOf(p))); break;
      // One map: the legend's title names it (no caption over the pictures).
      case "sky": run((v, r) => mapsPanel(v, r, [["svf", ""]], fitOf(p))); break;
      case "wind": run(windPanel); break;
      case "windFacade": run(windFacadePanel); break;
      case "sunPath": run(sunPathPanel); break;
      case "pv": run((v, r) => pvPanel(v, r, fitOf(p))); break;
      case "temp": run(tempPanel); break;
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
  const { steps } = planBoard(mm.w, mm.h, L, res.data, o.bld, o.energy);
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
