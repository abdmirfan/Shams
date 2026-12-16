/**
 * The booklet's building pages: cover with the model and key findings, sun on the building,
 * solar radiation on the building, and sky view. Pictures come from images.ts, numbers from
 * building.ts, words from building-text.ts. Drawn in millimetres like every booklet page
 * (pages.ts); legends use the maps' own palettes and ticks, as the on-screen legends do.
 */
import { paletteRgb, rgbToHex, ZERO_GREY, type Legend } from "../../analysis/colors";
import type { BuildingStudy, GroupKey, StudyMap } from "./building";
import { bs, findings, radText, skyText, sunText, tableGroups } from "./building-text";
import { iso, nf, num, type Lang } from "./format";
import { IMAGE_ASPECT, type MapKey, type StudyImages, type ViewKey } from "./views";
import {
  ACCENT, chrome, cols, content, GRID, heading, INK, landscape, LINE, MUTED, para, paraHeight, SOFT, startX, T, table,
  type PageEnv, type PageSpec, type Rect,
} from "./pages";
import { fill } from "./strings";

/** What the building pages read (PageEnv.bld). */
export interface BuildingPageData {
  study: BuildingStudy;
  /** null when the pictures could not be drawn (the pages then show numbers only). */
  images: StudyImages | null;
}

const LEG_W = 22; // legend column, mm
const GAP = 4;

/** Size of one map picture on the page, mm, for a page of W × H mm (the renderer draws at this size). */
export function mapImageMm(W: number, H: number): { w: number; h: number } {
  const land = W > H;
  const avail = land ? (W - 24) * 0.64 : W - 24; // content width × the map share of the page
  const w = (avail - LEG_W - GAP - 3) / 2;
  return { w, h: w / IMAGE_ASPECT };
}

/** Size of the cover picture, mm. */
export function coverImageMm(W: number, H: number): { w: number; h: number } {
  return W > H ? { w: (W - 24 - 10) * 0.56, h: H - 24 - 14 - 9 - 8 } : { w: W - 24, h: (H - 24 - 14 - 9) * 0.42 };
}

// ------------------------------------------------------------------ drawing helpers

/** Vertical colour legend in mm (ramp, ticks, optional zero swatch), as the screen legend. Returns its height. */
function legend(e: PageEnv, x: number, y: number, title: string, L: Legend & { ticks: number[] }, zero?: string): number {
  const g = e.g, rampH = 38, rampW = 3.4;
  T(e, title, e.L.rtl ? x + LEG_W : x, y + 2.6, { size: 2.3, weight: 600 });
  const y0 = y + 5;
  const n = 120;
  for (let i = 0; i < n; i++) {
    g.fillStyle = rgbToHex(paletteRgb((i + 0.5) / n, L.palette ?? "ecotect"));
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
function northArrow(e: PageEnv, cx: number, cy: number, angle: number) {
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
function picture(e: PageEnv, img: CanvasImageSource | null | undefined, r: Rect) {
  const g = e.g;
  if (img) g.drawImage(img, r.x, r.y, r.w, r.h);
  else { g.fillStyle = SOFT; g.fillRect(r.x, r.y, r.w, r.h); }
  g.strokeStyle = GRID; g.lineWidth = 0.2;
  g.strokeRect(r.x, r.y, r.w, r.h);
}

/** A row of the two views of one map with their captions; returns the y below. Views in reading order. */
function mapRow(e: PageEnv, key: MapKey, title: string, r: { x: number; y: number; w: number }, img: { w: number; h: number }): number {
  const B = bs(e.L), ims = e.bld?.images;
  T(e, title, startX(e, { ...r, h: 0 }), r.y + 3, { size: 2.9, weight: 600 });
  const y = r.y + 4.5;
  const views: ViewKey[] = ["sw", "ne"];
  views.forEach((v, i) => {
    const k = e.L.rtl ? 1 - i : i;
    const x = r.x + k * (img.w + 3);
    picture(e, ims?.maps[key][v], { x, y, w: img.w, h: img.h });
    if (ims) northArrow(e, x + img.w - 5, y + 5.5, ims.north[v]);
    T(e, v === "sw" ? B.viewSW : B.viewNE, e.L.rtl ? x + img.w : x, y + img.h + 3, { size: 2.2, color: MUTED });
  });
  return y + img.h + 5;
}

const LEGEND_KIND: Record<MapKey, "sun" | "rad" | "svf"> = { sunJun: "sun", sunDec: "sun", radSummer: "rad", radWinter: "rad", svf: "svf" };
function legendFor(e: PageEnv, key: MapKey, x: number, y: number): number {
  const B = bs(e.L), m: StudyMap = e.bld!.study[key];
  const kind = LEGEND_KIND[key];
  const h = legend(e, x, y, kind === "sun" ? B.legendSun : kind === "rad" ? B.legendRad : B.legendSvf, m.legend, kind === "sun" ? B.legendSunZero : undefined);
  if (!e.bld?.images?.ghosted) return h;
  const r = { x, y: y + h + 3, w: LEG_W, h: 0 };
  return para(e, B.ghostNote, r, r.y, 2.1, { color: MUTED }) - y;
}

/**
 * Paragraphs and a table in a box, shrunk together until they fit (never cut). Returns the y below.
 */
function textBlock(e: PageEnv, r: Rect, tableSpec: { head: string[]; rows: string[][] } | null, paras: string[], sizes = { p: 2.6 }) {
  const g = e.g;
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
    if (tableSpec) h += (tableSpec.rows.length + 1) * 4.6 * k + 4;
    for (const p of paras) h += paraHeight(g, p, r.w - 3, sizes.p * k) + 2.2 * k;
    return h;
  };
  let k = 1;
  while (k > 0.62 && measure(k) > r.h) k -= 0.04;
  if (measure(k) > r.h + 0.01) console.warn(`booklet: a building text block overflows by ${(measure(k) - r.h).toFixed(1)} mm at ${Math.round(k * 100)} % text size`);
  let y = r.y;
  if (tableSpec) {
    const colsSpec = tableSpec.head.map((_, i) => ({ w: i === 0 ? 1.5 : 1 }));
    y = table(e, r, y, colsSpec, tableSpec.head, tableSpec.rows, { size: 2.4 * k, rowH: 4.6 * k, shade: units ? new Set([0]) : undefined }) + 4;
  }
  for (const p of paras) {
    g.fillStyle = ACCENT;
    g.fillRect(e.L.rtl ? r.x + r.w - 0.7 : r.x, y + 0.9 * k, 0.7, paraHeight(g, p, r.w - 3, sizes.p * k) - 0.8 * k);
    y = para(e, p, { x: e.L.rtl ? r.x : r.x + 3, w: r.w - 3 }, y, sizes.p * k) + 2.2 * k;
  }
  return y;
}

const gname = (L: Lang, k: GroupKey) => bs(L).groups[k];
const v1 = (L: Lang, v: number | undefined) => (v === undefined ? "–" : num(L, v, 1));
const v0 = (L: Lang, v: number | undefined) => (v === undefined ? "–" : num(L, v));
const v2 = (L: Lang, v: number | undefined) => (v === undefined ? "–" : num(L, v, 2));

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
    T(e, B.coverCaption, startX(e, imgR), imgR.y + imgR.h + 3.2, { size: 2.3, color: MUTED });
    let ty = land ? y : imgR.y + imgR.h + 9;
    const textR = land ? right : c;
    // Title block.
    ty = table(e, textR, ty, [{ w: 1 }, { w: 2.4, align: "start" }], null, [
      [S.project, meta.project || "–"], [S.author, meta.author || "–"], [S.university, meta.university || "–"], [S.date, meta.date || "–"],
    ], { size: 2.8, rowH: 5.2, bold: new Set([0]) }) + 6;
    // Findings.
    ty = heading(e, B.findingsTitle, textR, ty, 3.6);
    const fs = findings(L, st);
    const studyLine = fill(B.studyLine, { cells: num(L, st.cells), cell: num(L, st.cellSize, 2) });
    textBlock(e, { x: textR.x, y: ty, w: textR.w, h: c.y + c.h - ty - paraHeight(e.g, studyLine, textR.w, 2.2) - 3 }, null, fs, { p: 2.9 });
    para(e, studyLine, textR, c.y + c.h - paraHeight(e.g, studyLine, textR.w, 2.2), 2.2, { color: MUTED });
  }] };
}

// ------------------------------------------------------------------ map pages

/** Two maps (two rows of two views), one legend, a table and the explanations. */
function twoMapPage(id: string, title: (e: PageEnv) => string, rowsSpec: [MapKey, (e: PageEnv) => string][], tableOf: (e: PageEnv) => { head: string[]; rows: string[][] }, words: (e: PageEnv) => string[]): PageSpec {
  return { id, steps: [(e) => {
    const L = e.L;
    chrome(e, title(e));
    const c = content(e);
    const img = mapImageMm(e.W, e.H);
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
    textBlock(e, box, tableOf(e), words(e));
  }] };
}

export function sunPage(): PageSpec {
  return twoMapPage("buildingSun", (e) => bs(e.L).sunTitle, [
    ["sunJun", (e) => fill(e.L.S.day21, { m: e.L.A.months[5] })],
    ["sunDec", (e) => fill(e.L.S.day21, { m: e.L.A.months[11] })],
  ], (e) => {
    const L = e.L, B = bs(L), st = e.bld!.study;
    return {
      head: [B.colPart, B.colArea, B.colJun, B.colDec],
      rows: tableGroups(st, true).map((k) => [gname(L, k), v0(L, st.area[k]), v1(L, st.sunJun.groups[k]?.mean), v1(L, st.sunDec.groups[k]?.mean)]),
    };
  }, (e) => sunText(e.L, e.bld!.study));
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
        const s = st.radSummer.groups[k]?.mean;
        return [gname(L, k), v0(L, st.area[k]), v0(L, s), v0(L, st.radWinter.groups[k]?.mean), s === undefined ? "–" : num(L, (s * (st.area[k] ?? 0)) / 1000, 1)];
      }),
    };
  }, (e) => radText(e.L, e.bld!.study));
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
    const rows = tableGroups(st, true).map((k) => [gname(L, k), v0(L, st.area[k]), v2(L, st.svf.groups[k]?.mean), v2(L, st.svf.groups[k]?.min)]);
    const land = landscape(e);
    const [tR, pR] = land ? cols(e, { ...c, y, h: c.y + c.h - y }, [1, 1.3], 10) : [{ ...c, y, h: c.y + c.h - y }, null];
    if (pR) {
      textBlock(e, tR, { head: [B.colPart, B.colArea, B.colMean, B.colMin], rows }, []);
      textBlock(e, pR, null, skyText(L, st));
    } else textBlock(e, tR, { head: [B.colPart, B.colArea, B.colMean, B.colMin], rows }, skyText(L, st));
  }] };
}

export { nf };
