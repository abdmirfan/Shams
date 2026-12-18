/**
 * The booklet's building pages: cover with the model and key findings, sun on the building,
 * solar radiation on the building, and sky view. Pictures come from images.ts, numbers from
 * building.ts, words from building-text.ts. Drawn in millimetres like every booklet page
 * (pages.ts); legends use the maps' own palettes and ticks, as the on-screen legends do.
 */
import { DEFAULT_COLORSET, paletteRgb, rgbToHex, ZERO_GREY, type Legend } from "../../analysis/colors";
import { studyMap, type BuildingStudy, type GroupKey } from "./building";
import { WALL_DIRS, type WallDir } from "./building";
import { bs, coverTiles, findings, pvText, pvTiles, radText, radTiles, skyText, skyTiles, sunText, sunTiles, hiddenArea, tableGroups, tableWalls, windFacing, windSpeeds, windText, windTiles, type Facing, type Line } from "./building-text";
import type { BookletEnergy } from "./energy";
import { pct } from "./format";
import { iso, nf, num, type Lang } from "./format";
import { compass8, IMAGE_ASPECT, type MapKey, type StudyImages, type ViewKey } from "./views";
import {
  ACCENT, chrome, cols, content, coverRows, GRID, heading, INK, landscape, LINE, MUTED, para, paraHeight, SOFT, startX, T, table,
  type PageEnv, type PageSpec, type Rect,
} from "./pages";
import { fill } from "./strings";
import { notes, notesHeight, tiles, tilesHeight, type Note, type Tile } from "./tiles";
import { facadeRose } from "./facade-rose";

/** What the building pages read (PageEnv.bld). */
export interface BuildingPageData {
  study: BuildingStudy;
  /** null when the pictures could not be drawn (the pages then show numbers only). */
  images: StudyImages | null;
}

export const LEG_W = 22; // legend column, mm
export const GAP = 4;

/** Size of one map picture on the page, mm, for a page of W × H mm (the renderer draws at this size). */
export function mapImageMm(W: number, H: number): { w: number; h: number } {
  const land = W > H;
  const avail = land ? (W - 24) * 0.64 : W - 24; // content width × the map share of the page
  const w = (avail - LEG_W - GAP - 3) / 2;
  return { w, h: w / IMAGE_ASPECT };
}

/** Size of the cover picture, mm. */
export function coverImageMm(W: number, H: number): { w: number; h: number } {
  return W > H ? { w: (W - 24 - 10) * 0.56, h: H - 24 - 14 - 9 - 8 } : { w: W - 24, h: (H - 24 - 14 - 9) * 0.36 };
}

// ------------------------------------------------------------------ drawing helpers

/** Caption of a study picture: where it is seen from (the front-facing bearings when known). */
export function viewCaption(L: Lang, ims: StudyImages | null | undefined, v: ViewKey): string {
  const B = bs(L);
  const b = ims?.bearing?.[v];
  if (b == null) return v === "sw" ? B.viewSW : B.viewNE;
  return fill(B.viewFrom, { dir: B.viewDirs[compass8(b)] });
}

/** Vertical colour legend in mm (ramp, ticks, optional zero swatch), as the screen legend. Returns its height. */
export function legend(e: PageEnv, x: number, y: number, title: string, L: Legend & { ticks: number[] }, zero?: string, rampH = 38): number {
  const g = e.g, rampW = 3.4;
  T(e, title, e.L.rtl ? x + LEG_W : x, y + 2.6, { size: 2.3, weight: 600 });
  const y0 = y + 5;
  const n = 120;
  for (let i = 0; i < n; i++) {
    g.fillStyle = rgbToHex(paletteRgb((i + 0.5) / n, L.palette ?? DEFAULT_COLORSET));
    g.fillRect(x, y0 + rampH - ((i + 1) / n) * rampH, rampW, rampH / n + 0.05);
  }
  g.strokeStyle = LINE; g.lineWidth = 0.15;
  g.strokeRect(x, y0, rampW, rampH);
  for (const v of L.ticks) {
    const f = L.max > L.min ? (v - L.min) / (L.max - L.min) : 0;
    const ty = y0 + rampH - f * rampH;
    T(e, Number.isInteger(v) ? String(v) : v.toFixed(1), x + rampW + 1.2, ty + 0.8, { size: 2.1, ltr: true, align: "left" });
  }
  let h = 5 + rampH + 2;
  if (zero) {
    const zc = L.zeroColor ?? ZERO_GREY;
    g.fillStyle = rgbToHex(zc);
    g.fillRect(x, y + h, rampW, 2.4);
    T(e, zero, x + rampW + 1.2, y + h + 2.1, { size: 2.1, color: MUTED, align: "left" });
    h += 4;
  }
  return h;
}

/** Small north arrow (mm): ring, head pointing at `angle` (radians clockwise from up), letter. */
export function northArrow(e: PageEnv, cx: number, cy: number, angle: number) {
  const g = e.g, r = 3;
  g.save();
  g.fillStyle = "rgba(255,255,255,0.9)"; g.strokeStyle = MUTED; g.lineWidth = 0.15;
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill(); g.stroke();
  g.translate(cx, cy); g.rotate(angle);
  g.fillStyle = INK;
  g.beginPath(); g.moveTo(0, -r * 0.85); g.lineTo(r * 0.4, r * 0.45); g.lineTo(0, r * 0.2); g.lineTo(-r * 0.4, r * 0.45); g.closePath(); g.fill();
  g.restore();
  T(e, e.L.A.climate.wind.dirs[0], cx, cy - r - 0.8, { size: 2, weight: 700, align: "center" });
}

/** One picture with a frame, or a grey box when there is none. */
export function picture(e: PageEnv, img: CanvasImageSource | null | undefined, r: Rect) {
  const g = e.g;
  if (img) g.drawImage(img, r.x, r.y, r.w, r.h);
  else { g.fillStyle = SOFT; g.fillRect(r.x, r.y, r.w, r.h); }
  g.strokeStyle = GRID; g.lineWidth = 0.2;
  g.strokeRect(r.x, r.y, r.w, r.h);
}

/** A row of the two views of one map with their captions; returns the y below. Views in reading order. */
export function mapRow(e: PageEnv, key: MapKey, title: string, r: { x: number; y: number; w: number }, img: { w: number; h: number }): number {
  const ims = e.bld?.images;
  T(e, title, startX(e, { ...r, h: 0 }), r.y + 3, { size: 2.9, weight: 600 });
  const y = r.y + 4.5;
  const views: ViewKey[] = ["sw", "ne"];
  views.forEach((v, i) => {
    const k = e.L.rtl ? 1 - i : i;
    const x = r.x + k * (img.w + 3);
    picture(e, ims?.maps[key]?.[v], { x, y, w: img.w, h: img.h });
    if (ims) northArrow(e, x + img.w - 5, y + 5.5, ims.north[v]);
    T(e, viewCaption(e.L, ims, v), e.L.rtl ? x + img.w : x, y + img.h + 3, { size: 2.2, color: MUTED });
  });
  return y + img.h + 5;
}

const LEGEND_KIND: Record<MapKey, "sun" | "rad" | "svf" | "pv"> = { sunJun: "sun", sunMar: "sun", sunDec: "sun", radSummer: "rad", radWinter: "rad", svf: "svf", pv: "pv" };
/** A map's legend: its title, its scale (palette and ticks) and the label of its zero swatch, if any; null when the study has no such map. */
export function legendParts(e: PageEnv, key: MapKey): { title: string; zero?: string; legend: Legend & { ticks: number[] } } | null {
  const B = bs(e.L), m = studyMap(e.bld!.study, key);
  if (!m) return null;
  const kind = LEGEND_KIND[key];
  const title = { sun: B.legendSun, rad: B.legendRad, svf: B.legendSvf, pv: B.pvLegend }[kind];
  const zero = kind === "sun" ? B.legendSunZero : kind === "pv" ? B.pvLegendZero : undefined;
  return { title, zero, legend: m.legend };
}

/** The legend of a map (its own palette and ticks), with the see-through note when context was ghosted; returns its height. */
export function legendFor(e: PageEnv, key: MapKey, x: number, y: number, rampH = 38, ghostNote = true): number {
  const parts = legendParts(e, key);
  if (!parts) return 0;
  const B = bs(e.L);
  const h = legend(e, x, y, parts.title, parts.legend, parts.zero, rampH);
  if (!ghostNote || !e.bld?.images?.ghosted) return h;
  const r = { x, y: y + h + 3, w: LEG_W, h: 0 };
  return para(e, B.ghostNote, r, r.y, 2.1, { color: MUTED }) - y;
}

/** Key-figure tiles in rows (all in one row when the box is wide enough, else two per row). Returns the y below. */
function tileRows(e: PageEnv, r: { x: number; y: number; w: number }, items: Tile[], k: number, measure = false): number {
  const per = r.w >= 120 || items.length <= 2 ? items.length : 2;
  let y = r.y;
  for (let i = 0; i < items.length; i += per) {
    const row = items.slice(i, i + per);
    // A short last row keeps the tile width of the full rows.
    const w = per === row.length ? r.w : (r.w - 3 * (per - 1)) / per * row.length + 3 * (row.length - 1);
    const rr = { x: e.L.rtl ? r.x + r.w - w : r.x, y, w };
    y = (measure ? y + tilesHeight(e, w, row, 3, k) : tiles(e, rr, row, 3, k)) + 2.5 * k;
  }
  return y;
}

/**
 * Key figures, a table and short icon-led statements in a box, shrunk together until they fit
 * (never cut). Returns the y below. A plain string is drawn as a note with the info icon.
 */
function textBlock(e: PageEnv, r: Rect, tableSpec: { head: string[]; rows: string[][] } | null, paras: (string | Line)[], sizes = { p: 2.6 }, keyTiles: Tile[] = []) {
  const lines: Note[] = paras.map((p) => (typeof p === "string" ? { icon: "info" as const, text: p } : p));
  // Units go on a second header row ("Summer (kWh/m²)" -> "Summer" over "kWh/m²"), so narrow columns keep whole headers.
  if (tableSpec) {
    const split = tableSpec.head.map((x) => /^(.*?)\s*\((.+)\)\s*$/.exec(x));
    if (split.some(Boolean)) tableSpec = {
      head: tableSpec.head.map((x, i) => split[i]?.[1] ?? x),
      rows: [tableSpec.head.map((_, i) => split[i]?.[2] ?? ""), ...tableSpec.rows],
      unitsRow: true,
    } as typeof tableSpec;
  }
  const units = !!(tableSpec as { unitsRow?: boolean } | null)?.unitsRow;
  const measure = (k: number) => {
    let h = 0;
    if (keyTiles.length) h += tileRows(e, { x: r.x, y: 0, w: r.w }, keyTiles, k, true) + 1.5 * k;
    if (tableSpec) h += (tableSpec.rows.length + 1) * 4.6 * k + 4;
    h += notesHeight(e, r.w, lines, sizes.p * k);
    return h;
  };
  let k = 1;
  while (k > 0.62 && measure(k) > r.h) k -= 0.04;
  if (measure(k) > r.h + 0.01) console.warn(`booklet: a building text block overflows by ${(measure(k) - r.h).toFixed(1)} mm at ${Math.round(k * 100)} % text size`);
  let y = r.y;
  if (keyTiles.length) y = tileRows(e, { x: r.x, y, w: r.w }, keyTiles, k) + 1.5 * k;
  if (tableSpec) {
    const colsSpec = tableSpec.head.map((_, i) => ({ w: i === 0 ? 1.5 : 1 }));
    y = table(e, r, y, colsSpec, tableSpec.head, tableSpec.rows, { size: 2.4 * k, rowH: 4.6 * k, shade: units ? new Set([0]) : undefined }) + 4;
  }
  return notes(e, r, y, lines, sizes.p * k);
}

const gname = (L: Lang, k: GroupKey) => bs(L).groups[k];
const v1 = (L: Lang, v: number | undefined) => (v === undefined ? "–" : num(L, v, 1));
const v0 = (L: Lang, v: number | undefined) => (v === undefined ? "–" : num(L, v));
const v2 = (L: Lang, v: number | undefined) => (v === undefined ? "–" : num(L, v, 2));
/** Table row of the surfaces that see no sky: the area, no values (they are left out of every figure). */
const hiddenRow = (L: Lang, st: BuildingStudy, n: number) => [gname(L, "hidden"), v0(L, hiddenArea(st).all), ...Array<string>(n).fill("–")];

// ------------------------------------------------------------------ cover

export function buildingCover(): PageSpec {
  return { id: "buildingCover", steps: [(e) => {
    const { L, meta, data } = e;
    const S = L.S, B = bs(L), st = e.bld!.study;
    chrome(e, S.title);
    const c = content(e);
    const im = coverImageMm(e.W, e.H);
    const land = landscape(e);
    const [left, right] = land ? cols(e, c, [0.56, 0.44], 10) : [c, c];
    let y = c.y + 2;
    // Title.
    const titleR = land ? right : c;
    T(e, B.coverTitle, startX(e, titleR), y + 7, { size: 7, weight: 700 });
    y += 10;
    T(e, fill(B.coverSub, { city: meta.city, label: iso(L, data.label) }), startX(e, titleR), y + 3.5, { size: 3.4, color: MUTED });
    y += 8;
    // Picture.
    const imgR = land ? { x: left.x, y: c.y + 2, w: im.w, h: Math.min(im.h, c.h - 10) } : { x: c.x, y, w: im.w, h: im.h };
    picture(e, e.bld!.images?.cover, imgR);
    const cb = e.bld!.images?.bearing?.sw;
    T(e, cb == null ? B.coverCaption : fill(B.coverCaptionFrom, { dir: B.viewDirs[compass8(cb)] }), startX(e, imgR), imgR.y + imgR.h + 3.2, { size: 2.3, color: MUTED });
    let ty = land ? y : imgR.y + imgR.h + 9;
    const textR = land ? right : c;
    // Title block.
    const blockRows = coverRows(S, meta);
    if (blockRows.length) ty = table(e, textR, ty, [{ w: 1 }, { w: 2.4, align: "start" }], null, blockRows, { size: 2.8, rowH: 5.2, bold: new Set([0]) }) + 6;
    // Findings.
    ty = heading(e, B.findingsTitle, textR, ty, 3.6);
    const fs = findings(L, st);
    const studyLine = fill(B.studyLine, { cells: num(L, st.cells), cell: num(L, st.cellSize, 2) });
    const bottom = c.y + c.h - paraHeight(e.g, studyLine, textR.w, 2.2) - 3;
    // Key figures across, then the façade rose (start side) beside the findings.
    ty = tileRows(e, { x: textR.x, y: ty, w: textR.w }, coverTiles(L, st), 1) + 1.5;
    // Landscape keeps at least 45 mm under the rose for the findings.
    const side = Math.max(0, Math.min(textR.w * (land ? 0.5 : 0.36), bottom - ty - 13 - (land ? 45 + 6 : 0)));
    let rest: Rect = { x: textR.x, y: ty, w: textR.w, h: bottom - ty };
    if (side >= 34) {
      const rr: Rect = { x: L.rtl ? textR.x + textR.w - side : textR.x, y: ty + 5, w: side, h: side + 8 };
      T(e, B.rose.title, startX(e, rr), ty + 3, { size: 2.6, weight: 600 });
      const R = B.rose;
      if (facadeRose(e, rr, st, { hot: R.hot, winter: R.winter, unit: B.units.kwhm2, roof: R.roof })) {
        rest = land ? { x: textR.x, y: rr.y + rr.h + 6, w: textR.w, h: Math.max(0, bottom - (rr.y + rr.h + 6)) } : { x: L.rtl ? textR.x : textR.x + side + 7, y: ty, w: textR.w - side - 7, h: bottom - ty };
      }
    }
    textBlock(e, rest, null, fs, { p: 2.7 });
    para(e, studyLine, textR, c.y + c.h - paraHeight(e.g, studyLine, textR.w, 2.2), 2.2, { color: MUTED });
  }] };
}

// ------------------------------------------------------------------ map pages

/**
 * Picture size for `n` rows of maps on this page: the full size when they fit, else shrunk so the
 * rows take the content height (landscape) or at most `share` of it (portrait, text below).
 */
export function fittedImageMm(W: number, H: number, n: number, contentH: number, share = 0.6): { w: number; h: number } {
  const img = mapImageMm(W, H);
  const avail = W > H ? contentH : n > 2 ? share * contentH : contentH;
  // A row is its caption (4.5 mm), the picture, the view labels (5 mm) and a gap (1.5 mm).
  const k = Math.min(1, (avail / n - 11) / img.h);
  return { w: img.w * k, h: img.h * k };
}

/** Map rows (two views each), one legend, a table and the explanations. */
function twoMapPage(id: string, title: (e: PageEnv) => string, rowsSpec: [MapKey, (e: PageEnv) => string][], tableOf: (e: PageEnv) => { head: string[]; rows: string[][] }, words: (e: PageEnv) => Line[], keyTiles: (e: PageEnv) => Tile[] = () => []): PageSpec {
  return { id, steps: [(e) => {
    const L = e.L;
    chrome(e, title(e));
    const c = content(e);
    const img = fittedImageMm(e.W, e.H, rowsSpec.length, c.h);
    const mapW = 2 * img.w + 3;
    const land = landscape(e);
    const [mapsR, textR] = land ? cols(e, c, [mapW + GAP + LEG_W, c.w - (mapW + GAP + LEG_W) - 10], 10) : [c, c];
    // Maps on the start side, legend on the end side of the maps.
    const mx = L.rtl ? mapsR.x + mapsR.w - mapW : mapsR.x;
    const lx = L.rtl ? mx - GAP - LEG_W : mx + mapW + GAP;
    let y = c.y;
    for (const [key, cap] of rowsSpec) y = mapRow(e, key, cap(e), { x: mx, y, w: mapW }, img) + 1.5;
    legendFor(e, rowsSpec[0][0], lx, c.y + 4.5);
    const box: Rect = land ? textR : { x: c.x, y: y + 1, w: c.w, h: c.y + c.h - y - 1 };
    textBlock(e, box, tableOf(e), words(e), undefined, keyTiles(e));
  }] };
}

export function sunPage(): PageSpec {
  return twoMapPage("buildingSun", (e) => bs(e.L).sunTitle, [
    ["sunJun", (e) => fill(e.L.S.day21, { m: e.L.A.months[5] })],
    ["sunMar", (e) => bs(e.L).equinox],
    ["sunDec", (e) => fill(e.L.S.day21, { m: e.L.A.months[11] })],
  ], (e) => {
    const L = e.L, B = bs(L), st = e.bld!.study;
    return {
      head: [B.colPart, B.colArea, B.colJun, B.colMar, B.colDec],
      rows: tableGroups(st, false).map((k) => k === "hidden" ? hiddenRow(L, st, 3) : [gname(L, k), v0(L, st.area[k]), v1(L, st.sunJun.groups[k]?.mean), v1(L, st.sunMar.groups[k]?.mean), v1(L, st.sunDec.groups[k]?.mean)]),
    };
  }, (e) => sunText(e.L, e.bld!.study), (e) => sunTiles(e.L, e.bld!.study));
}

export function radPage(): PageSpec {
  return twoMapPage("buildingRadiation", (e) => bs(e.L).radTitle, [
    ["radSummer", (e) => bs(e.L).summer],
    ["radWinter", (e) => bs(e.L).winter],
  ], (e) => {
    const L = e.L, B = bs(L), st = e.bld!.study;
    return {
      head: [B.colPart, B.colArea, B.colSummer, B.colWinter, B.colSummerTotal],
      rows: tableGroups(st, false).map((k) => {
        if (k === "hidden") return hiddenRow(L, st, 3);
        const s = st.radSummer.groups[k]?.mean;
        return [gname(L, k), v0(L, st.area[k]), v0(L, s), v0(L, st.radWinter.groups[k]?.mean), s === undefined ? "–" : num(L, (s * (st.area[k] ?? 0)) / 1000, 1)];
      }),
    };
  }, (e) => radText(e.L, e.bld!.study), (e) => radTiles(e.L, e.bld!.study));
}

export function skyPage(): PageSpec {
  return { id: "buildingSky", steps: [(e) => {
    const L = e.L, B = bs(L), st = e.bld!.study;
    chrome(e, B.skyTitle);
    const c = content(e);
    const img = mapImageMm(e.W, e.H);
    const mapW = 2 * img.w + 3;
    const mx = L.rtl ? c.x + c.w - mapW : c.x;
    const lx = L.rtl ? mx - GAP - LEG_W : mx + mapW + GAP;
    let y = mapRow(e, "svf", B.legendSvf, { x: mx, y: c.y, w: mapW }, img);
    legendFor(e, "svf", lx, c.y + 4.5);
    y = para(e, B.skyCaption, c, y, 2.3, { color: MUTED }) + 3;
    const rows = tableGroups(st, true).map((k) => k === "hidden" ? hiddenRow(L, st, 2) : [gname(L, k), v0(L, st.area[k]), v2(L, st.svf.groups[k]?.mean), v2(L, st.svf.groups[k]?.min)]);
    const land = landscape(e);
    const [tR, pR] = land ? cols(e, { ...c, y, h: c.y + c.h - y }, [1, 1.3], 10) : [{ ...c, y, h: c.y + c.h - y }, null];
    if (pR) {
      textBlock(e, tR, { head: [B.colPart, B.colArea, B.colMean, B.colMin], rows }, []);
      textBlock(e, pR, null, skyText(L, st), undefined, skyTiles(L, st));
    } else textBlock(e, tR, { head: [B.colPart, B.colArea, B.colMean, B.colMin], rows }, skyText(L, st), undefined, skyTiles(L, st));
  }] };
}

// ------------------------------------------------------------------ wind page

const FACING_COLOR: Record<Facing, string> = { windward: ACCENT, leeward: "#3b78b5", side: "#9aa1ab" };

/**
 * Page frame of the plan (page y down, true north up), as cameras.ts planCamera: the analysed cells'
 * plan box, its half diagonal × 1.06 to the radius `rp` around (cx, cy). The model's north angle
 * turns counter-clockwise from model +Y to true north, so a model point's east and north
 * components are x cos n + y sin n and -x sin n + y cos n.
 */
export function planFrame(st: BuildingStudy, cx: number, cy: number, rp: number): { toPage: (x: number, y: number) => [number, number]; r: number } | null {
  const a = (st.north * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const gr of st.grids) {
    if (gr.kind === "ground") continue;
    const c = gr.centroids;
    for (let i = 0; i < c.length; i += 3) { x0 = Math.min(x0, c[i]); x1 = Math.max(x1, c[i]); y0 = Math.min(y0, c[i + 1]); y1 = Math.max(y1, c[i + 1]); }
  }
  if (!Number.isFinite(x0)) return null;
  const mx = (x0 + x1) / 2, my = (y0 + y1) / 2, r = Math.max(1, (1.06 * Math.hypot(x1 - x0, y1 - y0)) / 2);
  return {
    r,
    toPage: (x, y) => {
      const dx = x - mx, dy = y - my;
      return [cx + ((dx * ca + dy * sa) / r) * rp, cy - ((-dx * sa + dy * ca) / r) * rp];
    },
  };
}

/** Page unit vector (y down, north up) from the plan's centre towards where a wind from `fromDeg` comes from. */
export function towardsSource(fromDeg: number): [number, number] {
  const b = (fromDeg * Math.PI) / 180;
  return [Math.sin(b), -Math.cos(b)];
}

/**
 * The plan of the building, north up, in a circle of radius R: the plan picture (images.ts, framed
 * as cameras.ts planCamera: the analysed cells' plan box, its half diagonal × 1.06 to the circle)
 * or, without one, the roof cells; the wall cells over it coloured by how they stand to the summer
 * wind, and three arrows of the prevailing summer wind coming in from its side.
 */
export function windPlan(e: PageEnv, cx: number, cy: number, R: number) {
  const g = e.g, st = e.bld!.study, L = e.L;
  const rp = R * 0.7;
  g.fillStyle = "#fff"; g.strokeStyle = LINE; g.lineWidth = 0.2;
  g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.fill(); g.stroke();
  // Compass letters on the ring.
  for (let k = 0; k < 8; k++) {
    const a = (k * 45 - 90) * (Math.PI / 180);
    T(e, L.A.climate.wind.dirs[2 * k], cx + (R + 3) * Math.cos(a), cy + (R + 3) * Math.sin(a) + 1, { size: k % 2 ? 2 : 2.6, weight: k % 2 ? 400 : 700, color: k % 2 ? MUTED : INK, align: "center" });
  }
  const frame = planFrame(st, cx, cy, rp);
  if (!frame) return;
  const { toPage, r } = frame;
  const plan = e.bld!.images?.plan;
  if (plan) {
    g.save();
    g.beginPath(); g.arc(cx, cy, rp, 0, Math.PI * 2); g.clip();
    g.drawImage(plan, cx - rp, cy - rp, 2 * rp, 2 * rp);
    g.restore();
  }
  // Cells, one mark per plan spot (walls stack up).
  const facing = windFacing(e.data);
  const cell = Math.max(0.6, (st.cellSize / r) * rp);
  const seen = new Set<string>();
  const roofI = 8; // GROUPS index of "roof"
  st.grids.forEach((gr, gi) => {
    if (gr.kind === "ground") return;
    const c = gr.centroids, grp = st.groups[gi];
    for (let i = 0; i < gr.count; i++) {
      const k = grp[i];
      if (k > roofI || (k === roofI && plan)) continue;
      const [px, py] = toPage(c[3 * i], c[3 * i + 1]);
      const key = `${k === roofI ? "r" : "w"}${Math.round(px / (cell * 0.5))},${Math.round(py / (cell * 0.5))}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (k === roofI) { g.fillStyle = "#d9dde3"; g.fillRect(px - cell / 2, py - cell / 2, cell, cell); continue; }
      g.fillStyle = facing ? FACING_COLOR[facing(WALL_DIRS[k] as WallDir)] : MUTED;
      const d = Math.max(0.5, cell * 0.6);
      g.fillRect(px - d / 2, py - d / 2, d, d);
    }
  });
  // Arrows of the prevailing summer wind, coming from its bearing.
  const sw = e.data.wind.find((w) => w.season === "summer");
  if (!sw) return;
  const [ux, uy] = towardsSource(sw.prevailingDeg), vx = -uy, vy = ux;
  g.strokeStyle = ACCENT; g.fillStyle = ACCENT; g.lineWidth = 0.6; g.setLineDash([]);
  for (const o of [-0.4, 0, 0.4]) {
    const sx = cx + ux * R * 0.98 + vx * o * R, sy = cy + uy * R * 0.98 + vy * o * R;
    const ex = cx + ux * R * 0.74 + vx * o * R, ey = cy + uy * R * 0.74 + vy * o * R;
    g.beginPath(); g.moveTo(sx, sy); g.lineTo(ex, ey); g.stroke();
    const hl = 2.2;
    g.beginPath(); g.moveTo(ex, ey);
    g.lineTo(ex + ux * hl + vx * hl * 0.5, ey + uy * hl + vy * hl * 0.5);
    g.lineTo(ex + ux * hl - vx * hl * 0.5, ey + uy * hl - vy * hl * 0.5);
    g.closePath(); g.fill();
  }
}

/** Legend of the plan: the three façade colours and the arrow; returns the y below. */
export function windLegend(e: PageEnv, r: Rect, y: number): number {
  const B = bs(e.L), g = e.g, rtl = e.L.rtl, sx = startX(e, r), d = rtl ? -1 : 1;
  const items: [string, string, boolean][] = [
    [B.windLegend.arrow, ACCENT, true], [B.windLegend.windward, FACING_COLOR.windward, false],
    [B.windLegend.leeward, FACING_COLOR.leeward, false], [B.windLegend.side, FACING_COLOR.side, false],
  ];
  for (const [label, color, arrow] of items) {
    g.fillStyle = color; g.strokeStyle = color;
    if (arrow) {
      g.lineWidth = 0.6;
      const x0 = rtl ? sx - 5 : sx, x1 = rtl ? sx : sx + 5, tip = rtl ? x0 : x1;
      g.beginPath(); g.moveTo(x0, y + 1.3); g.lineTo(x1, y + 1.3); g.stroke();
      g.beginPath(); g.moveTo(tip, y + 1.3); g.lineTo(tip - d * 1.6, y + 0.4); g.lineTo(tip - d * 1.6, y + 2.2); g.closePath(); g.fill();
    } else g.fillRect(rtl ? sx - 4 : sx, y + 0.2, 4, 2.2);
    T(e, label, sx + d * 6.5, y + 2.2, { size: 2.4 });
    y += 3.6;
  }
  return y;
}

export function windPage(): PageSpec {
  return { id: "buildingWind", steps: [(e) => {
    const L = e.L, B = bs(L), st = e.bld!.study;
    chrome(e, B.windTitle);
    const c = content(e);
    const land = landscape(e);
    const [figR, textR] = land ? cols(e, c, [1, 1.25], 10) : [{ ...c, h: c.h * 0.47 }, { ...c, y: c.y + c.h * 0.47 + 4, h: c.h * 0.53 - 4 }];
    // Plan figure (start side) with caption and legend.
    const legendH = 4 * 3.6 + 2, capH = 5;
    const figW = land ? figR.w : figR.w * 0.5;
    const R = Math.max(15, Math.min(figW / 2 - 6, (figR.h - capH - legendH - 10) / 2));
    const fx = land ? figR.x : L.rtl ? figR.x + figR.w - figW : figR.x;
    const fcx = fx + figW / 2, fcy = figR.y + capH + 5 + R;
    T(e, e.bld!.images?.plan ? B.windPlanCaption : B.windNoPlan, startX(e, { x: fx, y: 0, w: figW, h: 0 }), figR.y + 3, { size: 2.9, weight: 600 });
    windPlan(e, fcx, fcy, R);
    const ly = windLegend(e, { x: fx, y: 0, w: figW, h: 0 }, fcy + R + 6);
    // Speeds: a small table (beside the plan in portrait, under the legend in landscape).
    const sp = windSpeeds(st, e.data);
    const spR: Rect = land ? { x: figR.x, y: ly + 3, w: figR.w, h: c.y + c.h - ly - 3 } : { x: L.rtl ? figR.x : figR.x + figW + 6, y: figR.y, w: figR.w - figW - 6, h: figR.h };
    if (sp) {
      let y = heading(e, B.speedTitle, spR, spR.y, 3);
      const rowName = { station: B.rowStation, roof: B.rowRoof, half: B.rowHalf };
      const v = (x: number) => (Number.isFinite(x) ? num(L, x, 1) : "–");
      y = table(e, spR, y, [{ w: 1.5 }, { w: 1 }, { w: 1 }], [B.colWhere, B.colSummerWind, B.colShamalWind],
        sp.rows.map((rw) => [fill(rowName[rw.key], { h: num(L, rw.z, 1) }), v(rw.summer), v(rw.shamal)]), { size: 2.35, rowH: 4.5 }) + 1.5;
      para(e, B.speedNote, spR, y, 2.1, { color: MUTED });
    }
    // Façades and words.
    const facing = windFacing(e.data);
    const walls = tableWalls(st);
    const tableSpec = facing && walls.length ? {
      head: [B.colPart, B.colArea, B.colFacing],
      rows: walls.map((d) => [gname(L, d), v0(L, st.area[d]), B.facing[facing(d)]]),
    } : null;
    textBlock(e, textR, tableSpec, windText(L, st, e.data, L.S.windTitle), undefined, windTiles(L, st, e.data));
  }] };
}

// ------------------------------------------------------------------ solar energy page

/** Monthly bars (months left to right in both languages, as the climate charts); returns the y below. */
export function monthBars(e: PageEnv, r: Rect, y: number, values: number[], unit: string): number {
  const g = e.g, L = e.L;
  const h = r.h, top = y + 3, base = y + h - 5;
  const max = Math.max(1e-9, ...values);
  const lw = 9, bw = (r.w - lw) / 12;
  g.strokeStyle = GRID; g.lineWidth = 0.15;
  const nt = 4, stepRaw = max / nt, mag = 10 ** Math.floor(Math.log10(stepRaw)), step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= stepRaw)!;
  const ymax = step * Math.ceil(max / step);
  for (let v = 0; v <= ymax + 1e-9; v += step) {
    const yy = base - ((base - top) * v) / ymax;
    g.beginPath(); g.moveTo(r.x + lw, yy); g.lineTo(r.x + r.w, yy); g.stroke();
    T(e, nf(v), r.x + lw - 1, yy + 0.8, { size: 2, color: MUTED, align: "right", ltr: true });
  }
  T(e, unit, r.x + lw - 1, top - 1.5, { size: 2, color: MUTED, align: "right" });
  values.forEach((v, m) => {
    const x = r.x + lw + m * bw + bw * 0.15, bh = ((base - top) * v) / ymax;
    g.fillStyle = "#e0a43a";
    g.fillRect(x, base - bh, bw * 0.7, bh);
    T(e, L.A.monthsShort[m], x + bw * 0.35, base + 3.2, { size: 2.1, color: MUTED, align: "center" });
  });
  return y + h;
}

export function solarPage(energy: BookletEnergy | null | undefined): PageSpec {
  return { id: "buildingSolar", steps: [(e) => {
    const L = e.L, B = bs(L), pv = e.bld!.study.pv;
    chrome(e, B.pvTitle);
    const c = content(e);
    if (!pv) { para(e, B.pvNone, c, c.y + 2, 3); return; }
    const land = landscape(e);
    const img = mapImageMm(e.W, e.H);
    const mapW = 2 * img.w + 3;
    const [mapsR, sideR] = land ? cols(e, c, [mapW + GAP + LEG_W, c.w - (mapW + GAP + LEG_W) - 10], 10) : [c, c];
    const mx = L.rtl ? mapsR.x + mapsR.w - mapW : mapsR.x;
    const lx = L.rtl ? mx - GAP - LEG_W : mx + mapW + GAP;
    let yMap = mapRow(e, "pv", B.pvMapTitle, { x: mx, y: c.y, w: mapW }, img);
    const legH = legendFor(e, "pv", lx, c.y + 4.5);
    // In portrait the text below starts under the legend too (its see-through note can be long).
    if (!land) yMap = Math.max(yMap, c.y + 4.5 + legH + 2);
    const U = B.pvUnits;
    const elec = energy && energy.ok ? energy.facts.electricityKWh : null;
    const rows: string[][] = [
      [B.pvRows.roof, `${num(L, pv.roofArea)} ${U.m2}`],
      [B.pvRows.usable, `${num(L, pv.usableArea)} ${U.m2}`],
      ...(pv.rack ? [[B.pvRows.panels, `${num(L, pv.panelArea)} ${U.m2}`]] : []),
      [B.pvRows.kWp, `${num(L, pv.kWp, 1)} ${U.kWp}`],
      [B.pvRows.annual, `${num(L, pv.annual)} ${U.kWh}`],
      [B.pvRows.specific, `${num(L, pv.specific)} ${U.perKWp}`],
      ...(elec && elec > 0 ? [[B.pvRows.share, pct(L, (100 * pv.annual) / elec)]] : []),
    ];
    const words = [...pvText(L, pv, elec), B.pvIndicative];
    const annualRow = rows.findIndex((r) => r[0] === B.pvRows.annual);
    if (land) {
      // Under the maps: the figures and the monthly bars side by side; the words beside the maps.
      const below: Rect = { x: mapsR.x, y: yMap + 3, w: mapsR.w, h: c.y + c.h - yMap - 3 };
      const [figR, barR] = cols(e, below, [1, 1], 8);
      let y = heading(e, B.pvFigures, figR, figR.y, 3);
      table(e, figR, y, [{ w: 1.5 }, { w: 1.2 }], null, rows, { size: 2.5, rowH: 5, bold: new Set([annualRow]) });
      y = heading(e, B.pvMonthly, barR, barR.y, 3);
      monthBars(e, { ...barR, y, h: Math.min(60, barR.y + barR.h - y) }, y, pv.monthly, B.pvMonthlyUnit);
      textBlock(e, sideR, null, words, undefined, pvTiles(L, pv));
    } else {
      const rest: Rect = { x: c.x, y: yMap + 2, w: c.w, h: c.y + c.h - yMap - 2 };
      const [leftR, rightR] = cols(e, rest, [1, 1.15], 8);
      let y = heading(e, B.pvFigures, leftR, leftR.y, 3);
      y = table(e, leftR, y, [{ w: 1.35 }, { w: 1.15 }], null, rows, { size: 2.35, rowH: 4.8, bold: new Set([annualRow]) }) + 5;
      y = heading(e, B.pvMonthly, leftR, y, 3);
      monthBars(e, { ...leftR, y, h: Math.min(50, leftR.y + leftR.h - y) }, y, pv.monthly, B.pvMonthlyUnit);
      textBlock(e, rightR, null, words, undefined, pvTiles(L, pv));
    }
  }] };
}

export { nf };
