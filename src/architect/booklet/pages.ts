/**
 * The booklet's pages, drawn on a canvas in millimetre units (the caller scales the context to
 * pixels). Each page is a list of steps; the builder yields to the UI between steps, so no single
 * step blocks the UI thread for long. Text goes through the browser's canvas text engine, which
 * shapes Arabic and lays it out right-to-left (as the app's studio sheet, src/export/sheet.ts).
 *
 * Charts keep months left to right in both languages, as the app's climate charts do; tables,
 * headings and paragraphs mirror in Arabic.
 */
import { drawChart, psychroHours } from "../../climate/charts";
import { bandColor } from "../../climate/charts/windrose";
import { FONT, monthColor, hex, rgba } from "../../climate/charts/style";
import type { ClimateSource } from "../../climate/builtin";
import { niceTicks } from "../../analysis/colors";
import { GIVONI_ZONES } from "../../climate/givoni";
import type { BookletData, Facade } from "./compute";
import { FACADES, SHAMAL_SECTORS } from "./compute";
import { REC_GROUP, INDICATORS, type RecId, type Stress } from "./mahoney";
import { RULES, SHOW, type RuleId } from "./guidelines";
import { clock, closeIsolates, compassShort, guidelineText, hourRange, iso, isoNums, monthName, nf, num, pct, type Lang } from "./format";
import { fill } from "./strings";
import type { BuildingPageData } from "./building-pages";
import { SOLAR } from "./solar";
import { totalLoss } from "../../solar/pvmodel";
import { optimumTilt } from "../../solar/pvtilt";
import { rackCoverage } from "../../solar/pvrun";
import { defaultAzimuth } from "../../ui/analyses/pv";
import { bs, dirOf, DUST_SHAMAL_PCT, guidelineNote, LOW_SVF, OPEN_ROOF_SVF, MAIN_WALL_SHARE, radCompare, tempNote, WINTER_SUN_HOURS, windNote } from "./building-text";
import type { Guideline } from "./guidelines";
import { drawGuideDiagram } from "./guide-diagrams";
import { icon } from "./tiles";

export const INK = "#1d2430", MUTED = "#5a6270", LINE = "#c3c9d2", GRID = "#e4e7eb", ACCENT = "#c8611e", SOFT = "#f3f4f6";

export interface BookMeta {
  project: string;
  author: string;
  university: string;
  /** Supervisor name(s), free text ("" = not shown as filled). */
  supervisors: string;
  /** Design stage, free text (e.g. "Concept", "Final"). */
  stage: string;
  /** Print the title block (student, project, university, supervisors, stage, date); false = left off. */
  titleBlock?: boolean;
  date: string;
  city: string;
  /** Credit paragraphs (ERA5's licence text stays English, rtl false). */
  credits: { text: string; rtl: boolean }[];
  /** The project's future weather file label, when it uses one. */
  future?: string | null;
}

export interface PageEnv {
  g: CanvasRenderingContext2D;
  /** Page size, mm. */
  W: number;
  H: number;
  L: Lang;
  data: BookletData;
  src: ClimateSource;
  meta: BookMeta;
  page: number;
  total: number;
  /** Pixels per mm of the output; with `offscreen`, heavy drawings are made once per page and copied into each band. */
  pxPerMm?: number;
  /** Makes a canvas for a drawing cached across the bands of one page (absent: drawn directly in every band). */
  offscreen?: (w: number, h: number) => { canvas: CanvasImageSource; g: CanvasRenderingContext2D };
  /** Per-page cache (one Map per page, shared by its bands). */
  cache?: Map<string, unknown>;
  /** The building study and its pictures, when the booklet analyses a model (building-pages.ts). */
  bld?: BuildingPageData;
  /** Height kept free at the bottom of the content area for a page's "for your building" note, mm. */
  reserve?: number;
}

export type Step = (e: PageEnv) => void;

/**
 * Title-block rows of a booklet cover: the filled fields only (an empty field is left out), none
 * when the user left the title block off.
 */
export function coverRows(S: Lang["S"], meta: Omit<BookMeta, "credits">): string[][] {
  if (meta.titleBlock === false) return [];
  const rows: [string, string | undefined][] = [
    [S.author, meta.author], [S.project, meta.project], [S.university, meta.university],
    [S.supervisors, meta.supervisors], [S.stage, meta.stage], [S.date, meta.date],
  ];
  return rows.map(([k, v]) => [k, (v ?? "").trim()]).filter(([, v]) => v.length > 0);
}
export interface PageSpec { id: string; steps: Step[] }
export interface Rect { x: number; y: number; w: number; h: number }

export const M = 12; // page margin, mm
const HEAD = 14, FOOT = 9;

// ------------------------------------------------------------------ primitives

export function font(g: CanvasRenderingContext2D, size: number, weight = 400) {
  g.font = `${weight} ${size}px ${FONT}`;
}
interface TOpts { size?: number; weight?: number; color?: string; align?: CanvasTextAlign; ltr?: boolean }
/** Text at x, y (baseline). align start/end follow the text direction (start = right in Arabic); left/right are physical. */
export function T(e: PageEnv, s: string, x: number, y: number, o: TOpts = {}) {
  const g = e.g;
  font(g, o.size ?? 3, o.weight ?? 400);
  g.fillStyle = o.color ?? INK;
  const rtl = e.L.rtl && !o.ltr;
  g.direction = rtl ? "rtl" : "ltr";
  g.textAlign = o.align ?? "start";
  g.textBaseline = "alphabetic";
  // Arabic: every number left-to-right, also the ones written into the string tables.
  g.fillText(rtl ? isoNums(s) : s, x, y);
}
export const startX = (e: PageEnv, r: Rect) => (e.L.rtl ? r.x + r.w : r.x);
export const endX = (e: PageEnv, r: Rect) => (e.L.rtl ? r.x : r.x + r.w);

export function wrap(g: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const p of text.split("\n")) {
    let line = "";
    for (const w of p.split(/[ \t]+/).filter(Boolean)) { // NBSP keeps a number with its unit
      const next = line ? `${line} ${w}` : w;
      if (line && g.measureText(next).width > maxW) { out.push(line); line = w; } else line = next;
    }
    out.push(line);
  }
  return out;
}
/** Paragraph in a box from its start edge; returns the y below it. `rtl` overrides the page direction (English credits). */
export function para(e: PageEnv, text: string, r: { x: number; w: number }, y: number, size: number, o: { weight?: number; color?: string; rtl?: boolean; lh?: number } = {}): number {
  const g = e.g;
  font(g, size, o.weight ?? 400);
  const rtl = o.rtl ?? e.L.rtl;
  g.fillStyle = o.color ?? INK;
  g.direction = rtl ? "rtl" : "ltr";
  g.textAlign = "start";
  const lh = size * (o.lh ?? 1.38);
  if (rtl) text = isoNums(text);
  for (const l of wrap(g, text, r.w)) { y += lh; g.fillText(l, rtl ? r.x + r.w : r.x, y - lh * 0.27); }
  return y;
}
export function paraHeight(g: CanvasRenderingContext2D, text: string, w: number, size: number, weight = 400, lh = 1.38) {
  font(g, size, weight);
  return wrap(g, isoNums(text), w).length * size * lh;
}
export function hline(g: CanvasRenderingContext2D, x0: number, x1: number, y: number, color = LINE, w = 0.2) {
  g.strokeStyle = color; g.lineWidth = w; g.setLineDash([]);
  g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
}
export function heading(e: PageEnv, s: string, r: Rect, y: number, size = 3.6): number {
  T(e, s, startX(e, r), y + size, { size, weight: 600 });
  return y + size + 2.2;
}

/** Splits a rect into columns (in reading order: mirrored in Arabic) or rows. */
export function cols(e: PageEnv, r: Rect, parts: number[], gap = 6): Rect[] {
  const tot = parts.reduce((a, b) => a + b, 0), w = r.w - gap * (parts.length - 1);
  let x = r.x;
  const out = parts.map((p) => { const c = { x, y: r.y, w: (w * p) / tot, h: r.h }; x += c.w + gap; return c; });
  return e.L.rtl ? out.map((c, i) => ({ ...c, x: r.x + r.w - (out[i].x - r.x) - c.w })) : out;
}
export function rows(r: Rect, parts: number[], gap = 6): Rect[] {
  const tot = parts.reduce((a, b) => a + b, 0), h = r.h - gap * (parts.length - 1);
  let y = r.y;
  return parts.map((p) => { const c = { x: r.x, y, w: r.w, h: (h * p) / tot }; y += c.h + gap; return c; });
}

export interface Col { w: number; align?: "start" | "end" | "center" }
/**
 * A table: columns in reading order (mirrored in Arabic), header row bold, optional highlighted
 * rows. Returns the y below it.
 */
export function table(e: PageEnv, r: { x: number; w: number }, y: number, colsSpec: Col[], header: string[] | null, body: string[][], o: { size?: number; rowH?: number; bold?: Set<number>; shade?: Set<number>; cellColor?: (ri: number, ci: number) => string | null } = {}): number {
  const g = e.g, size = o.size ?? 2.7, rh = o.rowH ?? size * 1.9;
  const tot = colsSpec.reduce((a, c) => a + c.w, 0);
  const xs: number[] = [];
  let acc = 0;
  for (const c of colsSpec) { xs.push(acc); acc += (c.w / tot) * r.w; }
  const cellX = (ci: number) => {
    const w = (colsSpec[ci].w / tot) * r.w;
    const left = e.L.rtl ? r.x + r.w - xs[ci] - w : r.x + xs[ci];
    return { left, w };
  };
  const drawRow = (cells: string[], yy: number, bold: boolean, ri: number) => {
    cells.forEach((s, ci) => {
      const { left, w } = cellX(ci);
      const bg = o.cellColor?.(ri, ci);
      if (bg) { g.fillStyle = bg; g.fillRect(left, yy, w, rh); }
      const al = colsSpec[ci].align ?? (ci === 0 ? "start" : "end");
      const pad = 1;
      const phys: CanvasTextAlign = al === "center" ? "center" : (al === "start") !== e.L.rtl ? "left" : "right";
      const x = phys === "center" ? left + w / 2 : phys === "left" ? left + pad : left + w - pad;
      font(g, size, bold ? 600 : 400);
      let t = s;
      while (t.length > 3 && g.measureText(t).width > w - 2 * pad) t = t.slice(0, -2);
      if (t !== s) t = closeIsolates(t) + "…"; // a cut inside an isolate must not leave it open
      T(e, t, x, yy + rh * 0.68, { size, weight: bold ? 600 : 400, align: phys });
    });
  };
  if (header) {
    g.fillStyle = SOFT;
    g.fillRect(r.x, y, r.w, rh);
    drawRow(header, y, true, -1);
    y += rh;
    hline(g, r.x, r.x + r.w, y, MUTED, 0.25);
  }
  body.forEach((cells, ri) => {
    if (o.shade?.has(ri)) { g.fillStyle = SOFT; g.fillRect(r.x, y, r.w, rh); }
    drawRow(cells, y, !!o.bold?.has(ri), ri);
    y += rh;
    hline(g, r.x, r.x + r.w, y, GRID, 0.15);
  });
  return y;
}

// ------------------------------------------------------------------ page chrome

export function chrome(e: PageEnv, title: string) {
  const { g, W, H, L, data, meta } = e;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, W, H);
  const r: Rect = { x: M, y: M, w: W - 2 * M, h: H - 2 * M };
  const base = M + 7;
  // Brand mark, page title, project; city and date at the end.
  const sx = startX(e, r);
  const dir = L.rtl ? -1 : 1;
  g.fillStyle = "#131A22";
  g.beginPath();
  g.roundRect(L.rtl ? sx - 6 : sx, base - 5, 6, 6, 1.3);
  g.fill();
  g.fillStyle = "#f2b33d";
  g.beginPath();
  g.arc((L.rtl ? sx - 3 : sx + 3), base - 2, 1.5, 0, Math.PI * 2);
  g.fill();
  T(e, L.rtl ? "نور" : "Noor", sx + dir * 8, base, { size: 4.6, weight: 700 });
  font(g, 4.6, 700);
  const bw = g.measureText(L.rtl ? "نور" : "Noor").width;
  T(e, title, sx + dir * (10 + bw), base, { size: 4.2, weight: 600 });
  T(e, [meta.project || meta.city, meta.date].filter(Boolean).join(" · "), endX(e, r), base, { size: 2.8, color: MUTED, align: "end" });
  hline(g, r.x, r.x + r.w, M + HEAD - 4, INK, 0.35);
  // Footer: the climate file and the page number.
  const fy = H - M + 1;
  hline(g, r.x, r.x + r.w, fy - 5, LINE, 0.2);
  T(e, `${fill(L.S.climateUsed, { label: iso(L, data.label) })}${meta.future ? ` · ${iso(L, meta.future)}` : ""}`, startX(e, r), fy - 1, { size: 2.4, color: MUTED });
  T(e, fill(L.S.pageOf, { n: num(L, e.page), total: num(L, e.total) }), endX(e, r), fy - 1, { size: 2.4, color: MUTED, align: "end" });
}
export function content(e: PageEnv): Rect {
  return { x: M, y: M + HEAD, w: e.W - 2 * M, h: e.H - 2 * M - HEAD - FOOT - (e.reserve ?? 0) };
}
export const landscape = (e: PageEnv) => e.W > e.H;

// ------------------------------------------------------------------ page 1: cover, location, sun path

/** The stereographic sun-path diagram centred at (cx, cy), radius R, with its month key under it (`keyW` wide, default from R; `keyCols` months a row). */
export function sunPathDiagram(e: PageEnv, cx: number, cy: number, R: number, keyW?: number, keyCols = 6) {
  const g = e.g, sun = e.data.sun;
  // Stereographic projection: r = R tan(zenith / 2) (zenith 90° at the rim).
  const P = (az: number, alt: number): [number, number] => {
    const rr = R * Math.tan(((90 - alt) * Math.PI) / 360);
    const a = (az * Math.PI) / 180;
    return [cx + rr * Math.sin(a), cy - rr * Math.cos(a)];
  };
  g.lineWidth = 0.15;
  // Boxes of the labels drawn so far: an hour number that would touch one is skipped.
  const taken: { x0: number; x1: number; y0: number; y1: number }[] = [];
  const box = (x: number, y: number, label: string, size: number) => {
    const hw = (label.length * size * 0.56) / 2 + 0.3;
    return { x0: x - hw, x1: x + hw, y0: y - size * 0.8, y1: y + size * 0.25 };
  };
  const hit = (b: { x0: number; x1: number; y0: number; y1: number }) => taken.some((t) => b.x0 < t.x1 && b.x1 > t.x0 && b.y0 < t.y1 && b.y1 > t.y0);
  for (let alt = 0; alt < 90; alt += 10) {
    const rr = R * Math.tan(((90 - alt) * Math.PI) / 360);
    g.strokeStyle = alt === 0 ? INK : GRID;
    g.lineWidth = alt === 0 ? 0.35 : 0.15;
    g.beginPath(); g.arc(cx, cy, rr, 0, Math.PI * 2); g.stroke();
    if (alt > 0 && alt % 20 === 0) {
      const b = box(cx + 0.6, cy - rr + 2.2, `${alt}°`, 1.9);
      const hw = (b.x1 - b.x0) / 2;
      taken.push({ ...b, x0: b.x0 + hw, x1: b.x1 + hw }); // left-aligned: the box starts at x
      T(e, `${alt}°`, cx + 0.6, cy - rr + 2.2, { size: 1.9, color: MUTED, ltr: true, align: "left" });
    }
  }
  for (let az = 0; az < 360; az += 30) {
    const [x, y] = P(az, 0);
    g.strokeStyle = GRID; g.lineWidth = 0.15;
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke();
    const a = (az * Math.PI) / 180, off = az % 90 === 0 ? 3.6 : 3;
    const lx = cx + (R + off) * Math.sin(a), ly = cy - (R + off) * Math.cos(a);
    const label = az % 90 === 0 ? compassShort(e.L, az) : `${az}°`;
    taken.push(box(lx, ly + (az % 90 === 0 ? 1.1 : 0.8), label, az % 90 === 0 ? 3.2 : 2.2));
    T(e, label, lx, ly + (az % 90 === 0 ? 1.1 : 0.8), { size: az % 90 === 0 ? 3.2 : 2.2, weight: az % 90 === 0 ? 700 : 400, color: az % 90 === 0 ? INK : MUTED, align: "center", ltr: az % 90 !== 0 });
  }
  // Date lines, coloured by month (Jan-Jun drawn solid, Jul-Dec dashed: they pair up by declination).
  for (const d of sun.days) {
    if (d.pts.length < 2) continue;
    g.strokeStyle = hex(monthColor(d.month, false));
    g.lineWidth = d.month === 6 || d.month === 12 ? 0.55 : 0.35;
    g.setLineDash(d.month > 6 ? [1.2, 0.8] : []);
    g.beginPath();
    d.pts.forEach(([az, alt], i) => { const [x, y] = P(az, alt); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.stroke();
  }
  g.setLineDash([]);
  for (const [m, hr, az, alt] of sun.hours) {
    const [x, y] = P(az, alt);
    g.fillStyle = hex(monthColor(m, false));
    g.beginPath(); g.arc(x, y, 0.45, 0, Math.PI * 2); g.fill();
    if (m === 6) {
      const bx = box(x, y - 1.2, String(hr), 2);
      if (!hit(bx)) { taken.push(bx); T(e, String(hr), x, y - 1.2, { size: 2, color: INK, align: "center", ltr: true }); }
    }
  }
  // Month key.
  const kw = keyW ?? Math.min(Math.max(2 * R, 120), 150), kx = cx - kw / 2, ky = cy + R + 10;
  for (let m = 1; m <= 12; m++) {
    const col = (m - 1) % keyCols, row = Math.floor((m - 1) / keyCols);
    const x = kx + (col * kw) / keyCols, y = ky + row * 4;
    g.strokeStyle = hex(monthColor(m, false)); g.lineWidth = 0.6;
    g.setLineDash(m > 6 ? [1.2, 0.8] : []);
    g.beginPath(); g.moveTo(x, y - 0.8); g.lineTo(x + 4, y - 0.8); g.stroke();
    g.setLineDash([]);
    T(e, fill(e.L.S.day21, { m: monthName(e.L, m) }), x + 5, y, { size: 2.2, color: MUTED, align: "left" });
  }
}

/** The site page: the booklet's cover without a model; with one, the first page of the climate part (no title block: the building cover has it). */
function page1(climatePart = false): PageSpec {
  return { id: climatePart ? "site" : "cover", steps: [(e) => {
    const { L, data, meta } = e;
    const S = L.S, B = bs(L);
    chrome(e, climatePart ? B.climateTitle : S.title);
    const c = content(e);
    const [left, right] = landscape(e) ? cols(e, c, [1, 1.1], 10) : [c, c];
    let y = left.y + 4;
    if (climatePart) {
      T(e, B.climateTitle, startX(e, left), y + 8, { size: 8, weight: 700 });
      y += 12;
      y = para(e, `${meta.city} · ${B.climateIntro}`, left, y, 3.2, { color: MUTED }) + 6;
    } else {
      T(e, S.title, startX(e, left), y + 9, { size: 9, weight: 700 });
      y += 13;
      T(e, `${meta.city} · ${S.coverSub}`, startX(e, left), y + 4.5, { size: 4.6, color: MUTED });
      y += 11;
      const rows = coverRows(S, meta);
      if (rows.length) {
        y = heading(e, S.titleBlock, left, y);
        y = table(e, left, y, [{ w: 1 }, { w: 2.4, align: "start" }], null, [...rows, [S.city, meta.city]], { size: 3.1, rowH: 6.5, bold: new Set([0]) });
        y += 7;
      }
    }
    y = heading(e, S.location, left, y);
    const loc = data.location;
    y = table(e, left, y, [{ w: 1 }, { w: 2.4, align: "start" }], null, [
      [S.lat, `${iso(L, `${nf(Math.abs(loc.lat), 4)}°`)} ${compassShort(L, loc.lat >= 0 ? 0 : 180)}`],
      [S.lon, `${iso(L, `${nf(Math.abs(loc.lon), 4)}°`)} ${compassShort(L, loc.lon >= 0 ? 90 : 270)}`],
      [S.elevation, `${iso(L, nf(loc.elevation, 0))} ${L.rtl ? "م" : "m"}`],
      [S.timeZone, iso(L, `UTC${loc.tz >= 0 ? "+" : "−"}${nf(Math.abs(loc.tz), loc.tz % 1 ? 1 : 0)}`)],
      [S.climateFile, iso(L, data.label)],
    ], { size: 2.9, rowH: 5.6 });
    y += 7;
    y = heading(e, S.keyDays, left, y);
    y = table(e, left, y, [{ w: 1.1 }, { w: 1 }, { w: 1 }, { w: 1 }, { w: 1 }], ["", S.sunrise, S.noon, S.sunset, S.noonAlt],
      data.sun.keyDays.map((k) => [fill(S.day21, { m: monthName(L, k.month) }), clock(L, k.sunrise), clock(L, k.noon), clock(L, k.sunset), iso(L, `${nf(k.noonAlt, 1)}°`)]),
      { size: 2.7, rowH: 5.2 });
    // Sun path.
    const area = landscape(e) ? right : { x: c.x, y: y + 6, w: c.w, h: c.y + c.h - y - 6 };
    let ty = heading(e, S.sunPath, area, area.y);
    const noteH = paraHeight(e.g, fill(S.sunPathNote, { utc: `UTC+${nf(loc.tz)}` }), area.w, 2.3) + 2;
    const R = Math.max(20, Math.min(area.w / 2 - 10, (area.y + area.h - ty - noteH - 30) / 2));
    sunPathDiagram(e, area.x + area.w / 2, ty + R + 7, R);
    ty += 2 * R + 29;
    para(e, fill(S.sunPathNote, { utc: iso(L, `UTC${loc.tz >= 0 ? "+" : "−"}${nf(Math.abs(loc.tz))}`) }), area, ty, 2.3, { color: MUTED });
  }] };
}

// ------------------------------------------------------------------ page 2: temperature, humidity, heat

export function bandChart(e: PageEnv, r: Rect, title: string, series: { lo: number[]; hi: number[]; color: string; alpha: number; w: number }[], lines: { v: number[]; color: string; dash?: number[] }[], refLines: { v: number; label: string }[], legend: [string, string, "band" | "line"][], fitMonths = false) {
  const g = e.g;
  T(e, title, startX(e, r), r.y + 3.2, { size: 3.1, weight: 600 });
  // Legend items wrap onto further lines when one line is wider than the chart.
  const LEG_LH = 3.6, ITEM_PAD = 5, ITEM_GAP = 4;
  // An item longer than the chart is set smaller (down to 60 %) so nothing is cut at the edge.
  font(g, 2.2);
  const longest = Math.max(...legend.map(([label]) => g.measureText(label).width));
  const legSize = Math.max(1.3, Math.min(2.2, (2.2 * (r.w - ITEM_PAD)) / Math.max(1, longest)));
  font(g, legSize);
  const itemW = legend.map(([label]) => ITEM_PAD + g.measureText(label).width);
  const legLines: number[][] = [[]];
  let used = 0;
  itemW.forEach((w, i) => {
    if (legLines[legLines.length - 1].length && used + w > r.w) { legLines.push([]); used = 0; }
    legLines[legLines.length - 1].push(i);
    used += w + ITEM_GAP;
  });
  const plot = { x: r.x + 10, y: r.y + 7, w: r.w - 12, h: r.h - 18 - (legLines.length - 1) * LEG_LH };
  let lo = Infinity, hi = -Infinity;
  for (const s of series) for (let i = 0; i < 12; i++) { lo = Math.min(lo, s.lo[i]); hi = Math.max(hi, s.hi[i]); }
  for (const l of lines) for (const v of l.v) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (const rl of refLines) hi = Math.max(hi, rl.v);
  const ticks = niceTicks(Math.min(0, lo), hi, 6);
  const t0 = ticks[0], t1 = ticks[ticks.length - 1];
  const Y = (v: number) => plot.y + plot.h - ((v - t0) / (t1 - t0)) * plot.h;
  const cw = plot.w / 12;
  const X = (i: number) => plot.x + cw * (i + 0.5);
  for (const t of ticks) {
    hline(g, plot.x, plot.x + plot.w, Y(t), t === 0 ? LINE : GRID, 0.15);
    T(e, nf(t), plot.x - 1.2, Y(t) + 0.9, { size: 2.2, color: MUTED, align: "end", ltr: true });
  }
  for (const s of series) for (let i = 0; i < 12; i++) {
    g.fillStyle = rgba(hexToRgb(s.color), s.alpha);
    g.fillRect(X(i) - (cw * s.w) / 2, Y(s.hi[i]), cw * s.w, Y(s.lo[i]) - Y(s.hi[i]));
  }
  for (const l of lines) {
    g.strokeStyle = l.color; g.lineWidth = 0.4; g.setLineDash(l.dash ?? []);
    g.beginPath();
    l.v.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))));
    g.stroke();
    g.setLineDash([]);
    for (let i = 0; i < 12; i++) { g.fillStyle = l.color; g.beginPath(); g.arc(X(i), Y(l.v[i]), 0.5, 0, Math.PI * 2); g.fill(); }
  }
  for (const rl of refLines) {
    g.strokeStyle = ACCENT; g.lineWidth = 0.25; g.setLineDash([1, 0.8]);
    g.beginPath(); g.moveTo(plot.x, Y(rl.v)); g.lineTo(plot.x + plot.w, Y(rl.v)); g.stroke();
    g.setLineDash([]);
    T(e, rl.label, plot.x + plot.w - 0.5, Y(rl.v) - 0.8, { size: 2, color: ACCENT, align: "end", ltr: true });
  }
  const mn = fitMonths ? monthLabels(e, cw, 2.05) : null;
  for (let i = 0; i < 12; i++) T(e, mn ? mn[i] : monthName(e.L, i + 1), X(i), plot.y + plot.h + 3.4, { size: 2.05, color: MUTED, align: "center" });
  // Legend rows, from the start side.
  const rtl = e.L.rtl, d = rtl ? -1 : 1;
  legLines.forEach((line, row) => {
    let lx = rtl ? r.x + r.w : r.x;
    const ly = r.y + r.h - 0.6 - (legLines.length - 1 - row) * LEG_LH;
    for (const i of line) {
      const [label, color, kind] = legend[i];
      const x0 = rtl ? lx - 4 : lx;
      if (kind === "band") { g.fillStyle = color; g.fillRect(x0, ly - 2, 4, 2.2); }
      else { g.strokeStyle = color; g.lineWidth = 0.5; g.beginPath(); g.moveTo(x0, ly - 0.9); g.lineTo(x0 + 4, ly - 0.9); g.stroke(); }
      T(e, label, lx + d * 5, ly, { size: legSize, color: MUTED, align: rtl ? "right" : "left" });
      lx += d * (itemW[i] + ITEM_GAP);
    }
  });
}
/** Month names for chart columns `colW` mm wide: the full names when the longest fits, else the short ones. */
export function monthLabels(e: PageEnv, colW: number, size: number): string[] {
  font(e.g, size);
  const full = e.L.A.months.slice(0, 12);
  return Math.max(...full.map((m) => e.g.measureText(m).width)) <= colW * 0.92 ? full : e.L.A.monthsShort.slice(0, 12);
}
export function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function page2(): PageSpec {
  return { id: "temperature", steps: [(e) => {
    const { L, data } = e;
    const S = L.S, ms = data.months, X = data.extremes;
    chrome(e, S.tempTitle);
    const c = content(e);
    const [left, right] = landscape(e) ? cols(e, c, [1.15, 1], 10) : rows(c, [0.95, 1.25], 6);
    const [tc, rc] = rows(left, [1.6, 1], 5);
    const warm = "#d9822b", cool = "#3b78b5";
    bandChart(e, tc, S.tempChart,
      [{ lo: ms.map((m) => m.tMin), hi: ms.map((m) => m.tMax), color: "#d9822b", alpha: 0.22, w: 0.25 },
        { lo: ms.map((m) => m.tDailyMin), hi: ms.map((m) => m.tDailyMax), color: "#d9822b", alpha: 0.75, w: 0.6 }],
      [{ v: ms.map((m) => m.tMean), color: INK }],
      [{ v: 40, label: "40 °C" }, ...(X.h45 ? [{ v: 45, label: "45 °C" }] : [])],
      [[`${S.legMeanMin} – ${S.legMeanMax}`, rgba(hexToRgb(warm), 0.75), "band"], [`${S.legMin} – ${S.legMax}`, rgba(hexToRgb(warm), 0.22), "band"], [S.legMean, INK, "line"]]);
    bandChart(e, rc, S.rhChart,
      [{ lo: ms.map((m) => m.rhDailyMin), hi: ms.map((m) => m.rhDailyMax), color: cool, alpha: 0.6, w: 0.6 }],
      [{ v: ms.map((m) => m.rhMean), color: INK }], [],
      [[`${S.legRhMin} – ${S.legRhMax}`, rgba(hexToRgb(cool), 0.6), "band"], [S.legMean, INK, "line"]]);
    // Table.
    let y = heading(e, S.heatTitle, right, right.y);
    const body = ms.map((m, i) => [monthName(L, i + 1), num(L, m.tDailyMax, 1), num(L, m.tDailyMin, 1), num(L, m.tMax, 1), num(L, m.rhMean), Number.isFinite(m.rain) ? num(L, m.rain) : "–", num(L, m.h40), num(L, m.h45), num(L, m.h50)]);
    const yearMax = Math.max(...ms.map((m) => m.tMax));
    body.push([S.year, num(L, ms.reduce((a, m) => a + m.tDailyMax, 0) / 12, 1), num(L, ms.reduce((a, m) => a + m.tDailyMin, 0) / 12, 1), num(L, yearMax, 1), num(L, ms.reduce((a, m) => a + m.rhMean, 0) / 12), Number.isFinite(data.annual.rain) ? num(L, data.annual.rain) : "–", num(L, X.h40), num(L, X.h45), num(L, X.h50)]);
    y = table(e, right, y, [{ w: 1.5 }, { w: 1 }, { w: 1 }, { w: 1 }, { w: 1 }, { w: 0.9 }, { w: 1 }, { w: 1 }, { w: 1 }],
      [S.colMonth, S.colMaxMean, S.colMinMean, S.colHottest, S.colRh, S.colRain, S.colH40, S.colH45, S.colH50], body,
      { size: 2.35, rowH: 4.4, bold: new Set([12]), shade: new Set([12]),
        cellColor: (ri, ci) => (ri >= 0 && ri < 12 && ci >= 6 && Number(ms[ri][(["h40", "h45", "h50"] as const)[ci - 6]]) > 0 ? rgba([0.85, 0.45, 0.15], Math.min(0.55, 0.08 + ms[ri][(["h40", "h45", "h50"] as const)[ci - 6]] / 400)) : null) });
    y += 3;
    const dateOf = (h: { month: number; day: number }) => `${iso(L, String(h.day))} ${monthName(L, h.month)}`;
    y = para(e, fill(S.hottestHour, { t: num(L, X.hottest.t, 1), date: dateOf(X.hottest), time: hourRange(L, X.hottest.hour) }), right, y, 2.6, { weight: 600 });
    y = para(e, fill(S.coldestHour, { t: num(L, X.coldest.t, 1), date: dateOf(X.coldest), time: hourRange(L, X.coldest.hour) }), right, y, 2.6);
    y += 3;
    y = heading(e, S.pctTitle, right, y, 3.1);
    y = table(e, right, y, [{ w: 3 }, { w: 1 }], null, [
      [S.cool04, iso(L, `${nf(X.cool04, 1)} °C`)], [S.cool1, iso(L, `${nf(X.cool1, 1)} °C`)], [S.cool2, iso(L, `${nf(X.cool2, 1)} °C`)],
      [S.heat996, iso(L, `${nf(X.heat996, 1)} °C`)], [S.heat99, iso(L, `${nf(X.heat99, 1)} °C`)],
    ], { size: 2.5, rowH: 4.4 });
    y += 2;
    y = para(e, S.pctNote, right, y, 2.15, { color: MUTED });
    y += 1;
    para(e, S.typicalNote, right, y, 2.15, { color: MUTED });
  }] };
}

// ------------------------------------------------------------------ page 3: wind

/**
 * One wind rose. With `plan` (the building from above, true north up, framed to the circle inscribed
 * in its square), the building sits in a wider middle circle and the bars start around it.
 */
export function rose(e: PageEnv, cx: number, cy: number, R: number, w: BookletData["wind"][number], scaleMax: number, plan?: CanvasImageSource | null, o: { smallLabels?: boolean } = {}) {
  const g = e.g, rs = w.rose, n = rs.sectors, nb = rs.limits.length - 1;
  const total = Math.max(1, rs.total);
  const r0 = R * (plan ? 0.34 : 0.12);
  const rad = (p: number) => r0 + ((R - r0) * p) / scaleMax;
  const ang = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const ticks = niceTicks(0, scaleMax, 4).filter((v) => v > 0 && v <= scaleMax);
  const la = ang(101.25); // ring labels between E and ESE, where Iraq's winds rarely come from
  ticks.forEach((p, i) => {
    g.strokeStyle = GRID; g.lineWidth = 0.15;
    g.beginPath(); g.arc(cx, cy, rad(p), 0, Math.PI * 2); g.stroke();
    // A small rose (a season's) labels only its outer ring, inside it: the labels never meet each other or the E / ESE letters.
    if (!o.smallLabels) T(e, `${nf(p)}%`, cx + rad(p) * Math.cos(la) + 0.4, cy + rad(p) * Math.sin(la) + 2, { size: 1.8, color: MUTED, ltr: true, align: "left" });
    else if (i === ticks.length - 1) T(e, `${nf(p)}%`, cx + rad(p) * Math.cos(la) - 0.4, cy + rad(p) * Math.sin(la) + 2, { size: 1.8, color: MUTED, ltr: true, align: "right" });
  });
  // Shamal sectors: tinted background wedge.
  const half = Math.PI / n;
  for (const s of SHAMAL_SECTORS) {
    const a = ang((s * 360) / n);
    g.fillStyle = "rgba(200,97,30,0.08)";
    g.beginPath(); g.moveTo(cx, cy); g.arc(cx, cy, R, a - half, a + half); g.closePath(); g.fill();
  }
  for (let s = 0; s < n; s++) {
    const a = ang((s * 360) / n);
    let cum = 0;
    for (let b = 0; b < nb; b++) {
      const p = (100 * rs.counts[s][b]) / total;
      if (p <= 0) continue;
      g.beginPath();
      g.arc(cx, cy, rad(cum + p), a - half * 0.86, a + half * 0.86);
      g.arc(cx, cy, rad(cum), a + half * 0.86, a - half * 0.86, true);
      g.closePath();
      g.fillStyle = bandColor(b, nb, false);
      g.fill();
      cum += p;
    }
    if (SHAMAL_SECTORS.includes(s) && cum > 0) {
      g.strokeStyle = ACCENT; g.lineWidth = 0.45;
      g.beginPath();
      g.arc(cx, cy, rad(cum), a - half * 0.86, a + half * 0.86);
      g.arc(cx, cy, r0, a + half * 0.86, a - half * 0.86, true);
      g.closePath(); g.stroke();
    }
  }
  g.fillStyle = "#fff"; g.strokeStyle = LINE; g.lineWidth = 0.2;
  g.beginPath(); g.arc(cx, cy, r0, 0, Math.PI * 2); g.fill();
  if (plan) {
    // The building in the middle (calm hours are in the line under the rose).
    g.save();
    g.beginPath(); g.arc(cx, cy, r0, 0, Math.PI * 2); g.clip();
    g.drawImage(plan, cx - r0, cy - r0, 2 * r0, 2 * r0);
    g.restore();
    g.beginPath(); g.arc(cx, cy, r0, 0, Math.PI * 2); g.stroke();
  } else {
    g.stroke();
    T(e, `${nf((100 * rs.calm) / total)}%`, cx, cy + 0.8, { size: 1.9, align: "center", ltr: true });
  }
  for (let k = 0; k < 16; k += 2) {
    const a = ang(k * 22.5);
    T(e, e.L.A.climate.wind.dirs[k], cx + (R + 3) * Math.cos(a), cy + (R + 3) * Math.sin(a) + 1, { size: k % 4 === 0 ? 2.6 : 2, weight: k % 4 === 0 ? 700 : 400, color: k % 4 === 0 ? INK : MUTED, align: "center" });
  }
}

function page3(): PageSpec {
  return { id: "wind", steps: [(e) => {
    const { L, data } = e;
    const S = L.S;
    chrome(e, S.windTitle);
    const c = content(e);
    const seasons = data.wind.filter((w) => w.season !== "year");
    const year = data.wind.find((w) => w.season === "year")!;
    // One scale for the four roses (comparable), a little above the largest sector.
    const scaleMax = 1.05 * Math.max(...seasons.map((w) => Math.max(...w.rose.counts.map((cs) => (100 * cs.reduce((a, b) => a + b, 0)) / Math.max(1, w.rose.total)))));
    const [grid, side] = landscape(e) ? cols(e, c, [2.2, 1], 10) : rows(c, [3.2, 1], 5);
    const cells = rows(grid, [1, 1], 4).flatMap((rw) => cols(e, rw, [1, 1], 4));
    seasons.forEach((w, i) => {
      const cell = cells[i];
      const title = L.A.climate.periods[w.season as "winter"];
      T(e, title, cell.x + cell.w / 2, cell.y + 3.5, { size: 3.1, weight: 600, align: "center" });
      const lines = [
        fill(S.prevailingLine, { dir: compassShort(L, w.prevailingDeg), p: pct(L, w.prevailingPct) }),
        fill(S.shamalLine, { p: pct(L, w.shamalPct), v: num(L, w.shamalSpeed, 1) }),
        fill(S.meanLine, { v: num(L, w.rose.meanSpeed, 1), c: pct(L, (100 * w.rose.calm) / Math.max(1, w.rose.total)) }),
      ];
      const R = Math.max(12, Math.min(cell.w / 2 - 6, (cell.h - 12 - lines.length * 3.6 - 9) / 2));
      const cy = cell.y + 11 + R;
      rose(e, cell.x + cell.w / 2, cy, R, w, scaleMax, e.bld?.images?.plan);
      let y = cy + R + 8.5;
      for (const [k, l] of lines.entries()) { T(e, l, cell.x + cell.w / 2, y, { size: 2.35, align: "center", color: k === 1 ? ACCENT : INK, weight: k === 1 ? 600 : 400 }); y += 3.6; }
    });
    // Side: legend, annual figures, note.
    let y = heading(e, L.A.climate.wind.speed, side, side.y, 3);
    const lim = year.rose.limits, nb = lim.length - 1;
    const sx = startX(e, side), d = L.rtl ? -1 : 1;
    for (let b = nb - 1; b >= 0; b--) {
      e.g.fillStyle = bandColor(b, nb, false);
      e.g.fillRect(L.rtl ? sx - 4 : sx, y, 4, 2.6);
      const label = lim[b + 1] === Infinity ? `≥ ${nf(lim[b])}` : `${nf(lim[b], lim[b] % 1 ? 1 : 0)}–${nf(lim[b + 1])}`;
      T(e, `${iso(L, label)} ${L.rtl ? "م/ث" : "m/s"}`, sx + d * 6, y + 2.2, { size: 2.4 });
      y += 3.6;
    }
    e.g.strokeStyle = ACCENT; e.g.lineWidth = 0.45; e.g.strokeRect(L.rtl ? sx - 4 : sx, y, 4, 2.6);
    T(e, S.shamal, sx + d * 6, y + 2.2, { size: 2.4, color: ACCENT, weight: 600 });
    y += 7;
    y = heading(e, L.A.climate.periods.year, side, y, 3);
    y = para(e, fill(S.prevailingLine, { dir: compassShort(L, year.prevailingDeg), p: pct(L, year.prevailingPct) }), side, y, 2.4);
    y = para(e, fill(S.shamalLine, { p: pct(L, year.shamalPct), v: num(L, year.shamalSpeed, 1) }), side, y, 2.4);
    y = para(e, fill(S.meanLine, { v: num(L, year.rose.meanSpeed, 1), c: pct(L, (100 * year.rose.calm) / Math.max(1, year.rose.total)) }), side, y, 2.4);
    y += 3;
    para(e, S.windNote, side, y, 2.15, { color: MUTED });
  }] };
}

// ------------------------------------------------------------------ page 4: radiation

export const FACADE_COLOR: Record<Facade, string> = { N: "#3b78b5", E: "#2e9b6a", S: "#d9822b", W: "#b8426b", H: "#6b6f7a" };

/** Monthly solar radiation on the four open façades (bars) and the roof (line), with its legend, in chartR. */
export function radChart(e: PageEnv, chartR: Rect, fitMonths = false) {
  const { L, data } = e;
  const S = L.S, rad = data.radiation;
  const g = e.g;
  T(e, S.radChart, startX(e, chartR), chartR.y + 3.2, { size: 3.1, weight: 600 });
  const plot = { x: chartR.x + 11, y: chartR.y + 8, w: chartR.w - 13, h: chartR.h - 24 };
  const max = Math.max(...FACADES.flatMap((f) => rad.monthly[f]));
  const ticks = niceTicks(0, max, 6), top = ticks[ticks.length - 1];
  const Y = (v: number) => plot.y + plot.h - (v / top) * plot.h;
  const cw = plot.w / 12, X = (i: number) => plot.x + cw * (i + 0.5);
  for (const t of ticks) { hline(g, plot.x, plot.x + plot.w, Y(t), GRID, 0.15); T(e, nf(t), plot.x - 1.2, Y(t) + 0.9, { size: 2.2, color: MUTED, align: "end", ltr: true }); }
  // Walls as grouped bars, roof as a line.
  const walls: Facade[] = ["N", "E", "S", "W"];
  const bw = (cw * 0.8) / walls.length;
  walls.forEach((f, k) => {
    g.fillStyle = FACADE_COLOR[f];
    rad.monthly[f].forEach((v, i) => g.fillRect(X(i) - cw * 0.4 + k * bw, Y(v), bw * 0.9, Y(0) - Y(v)));
  });
  g.strokeStyle = FACADE_COLOR.H; g.lineWidth = 0.45; g.setLineDash([1.2, 0.7]);
  g.beginPath(); rad.monthly.H.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.stroke(); g.setLineDash([]);
  const mn = fitMonths ? monthLabels(e, cw, 2.05) : null;
  for (let i = 0; i < 12; i++) T(e, mn ? mn[i] : monthName(L, i + 1), X(i), plot.y + plot.h + 3.4, { size: 2.05, color: MUTED, align: "center" });
  let lx = chartR.x;
  const ly = chartR.y + chartR.h - 1;
  for (const f of FACADES) {
    g.fillStyle = FACADE_COLOR[f]; g.fillRect(lx, ly - 2.2, 3.4, 2.4);
    font(g, 2.3);
    T(e, S.facades[f], lx + 4.3, ly, { size: 2.3, align: "left" });
    lx += 4.3 + g.measureText(S.facades[f]).width + 4;
  }
}

function page4(): PageSpec {
  return { id: "radiation", steps: [(e) => {
    const { L, data } = e;
    const S = L.S, rad = data.radiation;
    chrome(e, S.radTitle);
    const c = content(e);
    const [chartR, rest] = landscape(e) ? cols(e, c, [1.3, 1], 10) : rows(c, [1.1, 1], 6);
    radChart(e, chartR);
    // Table.
    let y = rest.y;
    const body = Array.from({ length: 12 }, (_, i) => [monthName(L, i + 1), ...FACADES.map((f) => num(L, rad.monthly[f][i]))]);
    body.push([S.annual, ...FACADES.map((f) => num(L, rad.annual[f]))]);
    y = table(e, rest, y, [{ w: 1.4 }, { w: 1 }, { w: 1 }, { w: 1 }, { w: 1 }, { w: 1.2 }], [`${S.colMonth} · ${S.radUnit}`, ...FACADES.map((f) => S.facades[f])], body,
      { size: 2.4, rowH: 4.5, bold: new Set([12]), shade: new Set([12]),
        cellColor: (ri, ci) => {
          if (ri < 0 || ri > 11 || ci < 1 || ci > 4) return null;
          // Highest wall of the month.
          const vals = (["N", "E", "S", "W"] as Facade[]).map((f) => rad.monthly[f][ri]);
          return vals[ci - 1] === Math.max(...vals) ? "rgba(217,130,43,0.22)" : null;
        } });
    y += 3;
    para(e, S.radNote, rest, y, 2.2, { color: MUTED });
  }] };
}

// ------------------------------------------------------------------ page 5: psychrometric chart

/** The app's psychrometric chart (8760 hours, Givoni zones) in r (`LW` logical units wide: smaller = larger text); drawn once per page at output resolution when the page has an offscreen cache. */
export function psychroChart(e: PageEnv, r: Rect, LW = 1100, table: "beside" | "below" = "beside") {
  const g = e.g;
  // The app's chart, drawn in its own logical units (LW wide) scaled into the rect.
  const LH = (LW * r.h) / r.w;
  const draw = (gg: CanvasRenderingContext2D, k: number) => {
    gg.save();
    gg.scale(k, k);
    drawChart(gg, "psychro", { source: e.src, lang: e.L.rtl ? "ar" : "en", credit: "", psyTable: table }, LW, LH, "light");
    gg.restore();
  };
  if (e.offscreen && e.cache && e.pxPerMm) {
    // 8760 points and the zones: drawn once per page at output resolution (at most 8 Mpx),
    // then copied into every band (review S11), not redrawn per band.
    let img = e.cache.get("psychro" + table) as CanvasImageSource | undefined;
    if (!img) {
      const s = Math.min(e.pxPerMm, Math.sqrt(8e6 / (r.w * r.h)));
      const off = e.offscreen(Math.round(r.w * s), Math.round(r.h * s));
      draw(off.g, (r.w * s) / LW);
      e.cache.set("psychro" + table, (img = off.canvas));
    }
    g.drawImage(img, r.x, r.y, r.w, r.h);
  } else {
    g.save();
    g.translate(r.x, r.y);
    draw(g, r.w / LW);
    g.restore();
  }
}

function page5(): PageSpec {
  let chartRect: Rect | null = null;
  return { id: "psychro", steps: [
    (e) => { chrome(e, e.L.S.psyTitle); psychroHours(e.src, {}); }, // computes the zone mask once (~50 ms), cached for the chart
    (e) => {
      const c = content(e);
      chartRect = landscape(e) ? { ...c, h: c.h * 0.78 } : { ...c, h: c.h * 0.72 };
      psychroChart(e, chartRect);
    },
    (e) => {
      const { L, data } = e;
      const S = L.S, c = content(e), r = chartRect!;
      const below = { x: c.x, y: r.y + r.h + 4, w: c.w, h: c.y + c.h - r.y - r.h - 4 };
      const giv = data.givoni, tot = Math.max(1, giv.total);
      const [a, b] = cols(e, below, [1.2, 1], 8);
      let y = para(e, S.psyShare, a, a.y, 2.5, { weight: 600 });
      const zones = GIVONI_ZONES.filter((z) => z !== "comfort") as Exclude<(typeof GIVONI_ZONES)[number], "comfort">[];
      y = table(e, a, y + 1, [{ w: 3 }, { w: 1 }, { w: 1 }], null, zones.map((z) => [L.A.climate.psy.zone[z], iso(L, `${giv.strategy[z]} h`), pct(L, (100 * giv.strategy[z]) / tot)]), { size: 2.4, rowH: 4.2 });
      let y2 = para(e, fill(S.comfortLine, { p: pct(L, (100 * giv.comfort) / tot) }), b, b.y, 2.5, { weight: 600 });
      y2 = para(e, fill(S.outsideLine, { h: pct(L, (100 * giv.outside.heating) / tot), c: pct(L, (100 * giv.outside.cooling) / tot) }), b, y2 + 1, 2.4);
      para(e, S.psyNote, b, y2 + 2, 2.15, { color: MUTED });
    },
  ] };
}

// ------------------------------------------------------------------ page 6: Mahoney

function page6(): PageSpec {
  return { id: "mahoney", steps: [(e) => {
    const { L, data } = e;
    const S = L.S, Mh = data.mahoney, ms = data.months;
    chrome(e, S.mahTitle);
    const c = content(e);
    const [tR, rR0] = landscape(e) ? cols(e, c, [1.6, 1], 8) : [c, c];
    let y = heading(e, S.mahT1, tR, tR.y, 3.2);
    const st = (s: Stress) => (s === "H" ? S.stressH : s === "C" ? S.stressC : S.stressO);
    const mm = Mh.months;
    const row = (label: string, f: (i: number) => string, total = "") => [label, ...Array.from({ length: 12 }, (_, i) => f(i)), total];
    const body: string[][] = [
      row(S.colMaxMean, (i) => nf(ms[i].tDailyMax, 1)),
      row(S.colMinMean, (i) => nf(ms[i].tDailyMin, 1)),
      row(S.meanRange, (i) => nf(mm[i].range, 1)),
      row(S.rhMaxRow, (i) => nf(ms[i].rhDailyMax)),
      row(S.rhMinRow, (i) => nf(ms[i].rhDailyMin)),
      row(S.rhAvg, (i) => nf(mm[i].rhAvg)),
      row(S.hg, (i) => String(mm[i].hg)),
      row(S.colRain, (i) => (Number.isFinite(ms[i].rain) ? nf(ms[i].rain) : "–"), Number.isFinite(data.annual.rain) ? nf(data.annual.rain) : ""),
      row(S.dayLimits, (i) => iso(L, `${mm[i].limits[0]}–${mm[i].limits[1]}`)),
      row(S.nightLimits, (i) => iso(L, `${mm[i].limits[2]}–${mm[i].limits[3]}`)),
      row(S.dayStress, (i) => st(mm[i].day)),
      row(S.nightStress, (i) => st(mm[i].night)),
      ...INDICATORS.map((k) => row(S.indicatorNames[k], (i) => (mm[i].indicators[k] ? "●" : ""), String(Mh.totals[k]))),
    ];
    // Month columns stay in calendar order in both languages; numbers are plain (ltr cells).
    const stressColor = (s: string) => (s === S.stressH ? "rgba(217,90,43,0.25)" : s === S.stressC ? "rgba(59,120,181,0.22)" : null);
    y = table(e, tR, y, [{ w: landscape(e) ? 2.8 : 3.4 }, ...Array.from({ length: 12 }, () => ({ w: 1, align: "center" as const })), { w: 1, align: "center" }],
      ["", ...Array.from({ length: 12 }, (_, i) => monthName(L, i + 1)), S.total], body,
      { size: landscape(e) ? 2.45 : 2.05, rowH: landscape(e) ? 5.6 : 4.4, shade: new Set([12, 13, 14, 15, 16, 17]),
        cellColor: (ri, ci) => (ri === 10 || ri === 11) && ci >= 1 && ci <= 12 ? stressColor(body[ri][ci]) : null });
    y += 2.5;
    y = para(e, `${S.amt}: ${iso(L, `${nf(Mh.amt, 1)} °C`)} · ${S.amr}: ${iso(L, `${nf(Mh.amr, 1)} K`)}`, tR, y, 2.5, { weight: 600 });
    y = para(e, S.mahNote, tR, y + 1.5, 2.1, { color: MUTED });
    // Recommendations (beside the table on A3, under it on A4).
    const rR = landscape(e) ? rR0 : { ...c, y: y + 8, h: c.y + c.h - y - 8 };
    let ry = heading(e, S.recsTitle, rR, rR.y, 3.2);
    const applied = new Set(Mh.recs);
    let group = "";
    const sx = startX(e, rR);
    for (let n = 1 as RecId; n <= 17; n = (n + 1) as RecId) {
      const gname = S.recGroups[REC_GROUP[n]];
      if (gname !== group) {
        group = gname;
        ry += 1.2;
        T(e, gname, sx, ry + 2.6, { size: 2.55, weight: 600, color: MUTED });
        ry += 3.6;
      }
      const on = applied.has(n);
      const text = `${iso(L, String(n))}  ${S.recs[n]}`;
      if (on) { e.g.fillStyle = "rgba(46,155,106,0.14)"; }
      const fs = landscape(e) ? 2.8 : 2.35;
      const h = paraHeight(e.g, text, rR.w - 6, fs, on ? 600 : 400, 1.3);
      if (on) e.g.fillRect(rR.x, ry + 0.3, rR.w, h + 0.4);
      T(e, on ? "✓" : "", sx, ry + 2.5, { size: 2.6, weight: 700, color: "#2e9b6a" });
      ry = para(e, text, { x: L.rtl ? rR.x : rR.x + 5, w: rR.w - 5 }, ry, fs, { weight: on ? 600 : 400, color: on ? INK : MUTED, lh: 1.3 });
    }
  }] };
}

// ------------------------------------------------------------------ page 7+: guidelines (paginated)

interface Block { title: string; text: string; rule: string; note: string | null; g: Guideline }

/** Side of a guideline's diagram, mm (guide-diagrams.ts), for a column of width w. */
const diagSide = (w: number) => Math.max(28, Math.min(40, w * 0.2));
const DIAG_GAP = 5;

/** Height of one block as guidePage draws it: the diagram on the start side, the words beside it. */
function blockHeight(g: CanvasRenderingContext2D, b: Block, w: number, ruleLabel: string) {
  const d = diagSide(w), iw = w - d - DIAG_GAP;
  const words = paraHeight(g, b.title, iw, 3.1, 600) + 0.6 + paraHeight(g, b.text, iw, 2.55)
    + (b.note ? 1.2 + paraHeight(g, b.note, iw - 5.6, 2.45) + 1.8 : 0) + 0.8 + paraHeight(g, `${ruleLabel} ${b.rule}`, iw, 2.0);
  return Math.max(d + 1, words) + 6;
}

/**
 * Column for each block, with the rule guidePage draws by: move to the next column when the
 * block would overflow this one, or to balance the columns. null when a block overflows the last
 * column (then the page holds too many blocks). A lone block that is taller than a column is
 * allowed (it can go nowhere else).
 */
export function placeBlocks(heights: number[], colH: number, nCols: number): number[] | null {
  const total = heights.reduce((a, b) => a + b, 0);
  const out: number[] = [];
  let ci = 0, used = 0, done = 0;
  for (const h of heights) {
    if (ci + 1 < nCols && used > 0 && (used + h > colH || done + h / 2 > total / 2)) { ci++; used = 0; }
    if (used + h > colH && (used > 0 || heights.length > 1)) return null;
    out.push(ci);
    used += h;
    done += h;
  }
  return out;
}

function guideGeometry(g: CanvasRenderingContext2D, L: Lang, W: number, H: number, first: boolean) {
  const land = W > H;
  const cw = land ? (W - 2 * M - 10) / 2 : W - 2 * M;
  const intro = first ? paraHeight(g, L.S.guideIntro, W - 2 * M, 2.5) + 3 : 0;
  return { cw, colH: H - 2 * M - HEAD - FOOT - intro, nCols: land ? 2 : 1 };
}

/** Splits the guidelines over pages of this size (measured with the page's own fonts and the same placement as guidePage). */
export function paginateGuidelines(g: CanvasRenderingContext2D, L: Lang, data: BookletData, W: number, H: number, note?: (x: Guideline) => string | null): Block[][] {
  const blocks: Block[] = data.guidelines.map((x) => ({ ...guidelineText(L, x), note: note?.(x) ?? null, g: x }));
  const pages: Block[][] = [];
  let i = 0;
  while (i < blocks.length) {
    const { cw, colH, nCols } = guideGeometry(g, L, W, H, pages.length === 0);
    const hs = blocks.map((b) => blockHeight(g, b, cw, L.S.rule));
    let n = 1;
    while (i + n < blocks.length && placeBlocks(hs.slice(i, i + n + 1), colH, nCols)) n++;
    pages.push(blocks.slice(i, i + n));
    i += n;
  }
  return pages.length ? pages : [[]];
}

function guidePage(blocks: Block[], first: boolean): PageSpec {
  return { id: "guidelines", steps: [(e) => {
    const { L } = e;
    const S = L.S;
    chrome(e, S.guideTitle);
    const c = content(e);
    let y = c.y;
    if (first) y = para(e, S.guideIntro, c, y, 2.5, { color: MUTED }) + 3;
    const columns = landscape(e) ? cols(e, { ...c, y, h: c.y + c.h - y }, [1, 1], 10) : [{ ...c, y, h: c.y + c.h - y }];
    const heights = blocks.map((b) => blockHeight(e.g, b, columns[0].w, S.rule));
    // Same placement as paginateGuidelines; if it ever disagrees, overflow into the last column.
    const where = placeBlocks(heights, columns[0].h, columns.length) ?? heights.map(() => columns.length - 1);
    let ci = -1, yy = 0;
    for (const [bi, b] of blocks.entries()) {
      if (where[bi] !== ci) { ci = where[bi]; yy = columns[ci].y; }
      const cc = columns[ci];
      const d = diagSide(cc.w);
      // Diagram on the start side, framed lightly.
      const dr: Rect = { x: L.rtl ? cc.x + cc.w - d : cc.x, y: yy + 0.5, w: d, h: d };
      e.g.fillStyle = "#fafbfc"; e.g.fillRect(dr.x, dr.y, dr.w, dr.h);
      e.g.strokeStyle = GRID; e.g.lineWidth = 0.2; e.g.setLineDash([]); e.g.strokeRect(dr.x, dr.y, dr.w, dr.h);
      try { drawGuideDiagram(e, b.g, { x: dr.x + 1, y: dr.y + 1, w: d - 2, h: d - 2 }); } catch (err) { console.warn("booklet: guideline diagram failed", b.g.id, err); }
      const inner = { x: L.rtl ? cc.x : cc.x + d + DIAG_GAP, w: cc.w - d - DIAG_GAP };
      let ty = para(e, b.title, inner, yy, 3.1, { weight: 600 }) + 0.6;
      ty = para(e, b.text, inner, ty, 2.55);
      if (b.note) {
        ty += 1.2;
        icon(e, "building", L.rtl ? inner.x + inner.w - 3.8 : inner.x, ty + 0.4, 3.8, ACCENT);
        ty = para(e, b.note, { x: L.rtl ? inner.x : inner.x + 5.6, w: inner.w - 5.6 }, ty, 2.45, { color: INK }) + 1.8;
      }
      para(e, `${S.rule} ${b.rule}`, inner, ty + 0.8, 2.0, { color: MUTED });
      yy += heights[bi];
      if (bi < blocks.length - 1 && where[bi + 1] === ci) hline(e.g, cc.x, cc.x + cc.w, yy - 3, GRID, 0.2);
    }
  }] };
}

// ------------------------------------------------------------------ last page: credits and methods

function creditsPage(): PageSpec {
  return { id: "credits", steps: [(e) => {
    const { L, data, meta } = e;
    const S = L.S;
    chrome(e, S.creditsTitle);
    const c = content(e);
    // Shrink everything until it fits (credits are licence terms: never cut).
    const parts = (k: number, measure: boolean) => {
      const columns = landscape(e) ? cols(e, c, [1, 1], 10) : [c, c];
      let col = 0, y = c.y;
      const g = e.g;
      const put = (text: string, size: number, o: { weight?: number; color?: string; rtl?: boolean } = {}) => {
        const r = columns[col];
        const h = paraHeight(g, text, r.w, size * k, o.weight ?? 400);
        if (landscape(e) && col === 0 && y + h > c.y + c.h) { col = 1; y = c.y; }
        if (measure) { y += h; return; }
        y = para(e, text, columns[col], y, size * k, o);
      };
      put(S.dataTitle, 3.4, { weight: 600 });
      put(fill(S.climateUsed, { label: iso(L, data.label) }), 2.5, { weight: 600 });
      if (meta.future) put(S.futureNote, 2.4);
      for (const cr of meta.credits) { put(cr.text, 2.15, { rtl: cr.rtl, color: MUTED }); y += 1 * k; }
      y += 3 * k;
      put(S.methodsTitle, 3.4, { weight: 600 });
      for (const m of S.methods) { put(`• ${m}`, 2.3); y += 0.8 * k; }
      if (e.bld) {
        const B = bs(L), st = e.bld.study;
        y += 1.5 * k;
        put(B.methodsTitle, 2.9, { weight: 600 });
        for (const m of B.methods) { put(`• ${fill(m, { cell: num(L, st.cellSize, 2), row: B.groups.hidden })}`, 2.3); y += 0.8 * k; }
        put(`• ${B.methodsWind}`, 2.3); y += 0.8 * k;
        put(`• ${fill(B.methodsSolar, {
          eff: pct(L, 100 * SOLAR.efficiency), loss: pct(L, 100 * totalLoss(SOLAR.losses), 1), soil: pct(L, SOLAR.losses.soiling, 1), dcac: num(L, SOLAR.dcAc, 1),
          ...rackVars(L, st.pv?.rack ?? null),
        })}`, 2.3); y += 0.8 * k;
        put(fill(B.methodsThresholds, BUILDING_THRESHOLDS(L)), 2.3);
      }
      put(S.rasterNote, 2.3, { weight: 600 });
      y += 2 * k;
      put(S.thresholdsTitle, 2.9, { weight: 600 });
      put(fill(S.thresholds, { strategy: num(L, SHOW.strategyPct), wind: num(L, SHOW.windSteadyPct), ratio: num(L, SHOW.overhangRatio, 1), h: num(L, SHOW.windowHeight, 1) }), 2.3);
      y += 3 * k;
      put(S.refsTitle, 2.9, { weight: 600 });
      for (const id of Object.keys(RULES) as RuleId[]) put(`• ${RULES[id]}`, 2.1, { rtl: false, color: MUTED });
      for (const ref of EXTRA_REFS) put(`• ${ref}`, 2.1, { rtl: false, color: MUTED });
      return { y, col };
    };
    let k = 1;
    const fits = () => { const r = parts(k, true); return landscape(e) ? !(r.col === 1 && r.y > c.y + c.h) : r.y <= c.y + c.h; };
    while (k > 0.6 && !fits()) k -= 0.05;
    // Never cut licence text: if even the smallest size overflows, draw it anyway and say so
    // (the render test fails on this warning for every bundled city, both languages and papers).
    if (!fits()) console.warn(`booklet: the credits page overflows at ${Math.round(k * 100)} % text size`);
    parts(k, false);
  }] };
}

/** Other works cited by the booklet's methods (language-neutral). */
export const EXTRA_REFS = [
  "Perez, R., Seals, R. & Michalsky, J. (1993) All-weather model for sky luminance distribution, Solar Energy 50(3), 235-245",
  "Tregenza, P.R. (1987) Subdivision of the sky hemisphere for luminance measurements, Lighting Research & Technology 19(1), 13-14",
  "NOAA Global Monitoring Laboratory, Solar Calculator equations (after Meeus, J. (1998) Astronomical Algorithms, 2nd ed.)",
  "ASHRAE (2017, 2021) Handbook - Fundamentals, ch. 1 Psychrometrics and ch. 14 Climatic Design Information",
  "Yu, Y., Notaro, M., Kalashnikova, O. V. & Garay, M. J. (2016) Climatology of summer Shamal wind in the Middle East, J. Geophys. Res. Atmos. 121, 289-305",
  "ISO 15927-4:2005 Hygrothermal performance of buildings - Calculation and presentation of climatic data - Part 4: Hourly data for assessing the annual energy use for heating and cooling",
];

// ------------------------------------------------------------------ the whole book

/**
 * The pages in order. `guidePages` from paginateGuidelines (measured beforehand). With a building
 * study (`building`), the building pages come first, then the energy page when there is one, the
 * guidelines (with their notes on the building), and the climate pages with their notes.
 */
export function planPages(guidePages: Block[][], o: { building?: PageSpec[]; energy?: PageSpec | null } = {}): PageSpec[] {
  const guides = guidePages.map((b, i) => guidePage(b, i === 0));
  if (!o.building?.length) return [page1(), page2(), page3(), page4(), page5(), page6(), ...guides, creditsPage()];
  return [
    ...o.building, ...(o.energy ? [o.energy] : []), ...guides,
    page1(true), withNote(page2(), tempNoteBox), withNote(page3(), windNoteBox), withNote(page4(), radNoteBox), page5(), page6(), creditsPage(),
  ];
}

// ------------------------------------------------------------------ "what this means for your building" boxes

interface NoteBox { height(e: PageEnv): number; draw(e: PageEnv, r: Rect): void }

/** A page with a note box at the bottom of its content area (the page's own layout shrinks to make room). */
function withNote(spec: PageSpec, box: NoteBox): PageSpec {
  return {
    id: spec.id,
    steps: [
      (e) => { e.reserve = e.bld ? box.height(e) : 0; },
      ...spec.steps,
      (e) => {
        if (!e.bld || !e.reserve) return;
        const h = e.reserve;
        e.reserve = 0;
        const c = content(e);
        box.draw(e, { x: c.x, y: c.y + c.h - h + 3, w: c.w, h: h - 3 });
      },
    ],
  };
}

/** The note box's heading, led by the building icon; returns the y below. */
function noteHead(e: PageEnv, inner: Rect): number {
  icon(e, "building", e.L.rtl ? inner.x + inner.w - 3.6 : inner.x, inner.y + 0.1, 3.6, ACCENT);
  return heading(e, bs(e.L).forBuilding, { ...inner, x: e.L.rtl ? inner.x : inner.x + 5, w: inner.w - 5 }, inner.y, 3);
}

function noteBox(text: (e: PageEnv) => string | null): NoteBox {
  return {
    height: (e) => { const t = text(e); return t ? 3 + 2 + 3.6 + 2.2 + paraHeight(e.g, t, e.W - 2 * M - 6, 2.5) + 2 : 0; },
    draw: (e, r) => {
      const t = text(e);
      if (!t) return;
      const g = e.g;
      g.fillStyle = SOFT; g.fillRect(r.x, r.y, r.w, r.h);
      g.fillStyle = ACCENT; g.fillRect(e.L.rtl ? r.x + r.w - 0.8 : r.x, r.y, 0.8, r.h);
      const inner = { x: r.x + 3, y: r.y + 1.5, w: r.w - 6, h: r.h };
      const y = noteHead(e, inner);
      para(e, t, inner, y - 1, 2.5);
    },
  };
}

const tempNoteBox = noteBox((e) => tempNote(e.L, e.bld!.study));
const windNoteBox = noteBox((e) => {
  const t = windNote(e.L, e.bld!.study, e.data);
  // When the roses carry the building, say so first.
  return e.bld?.images?.plan ? [bs(e.L).windRosePlan, t].filter(Boolean).join(" ") : t;
});

/** Radiation page: the note and a small table of this building's walls against the open walls. */
const radNoteBox: NoteBox = {
  height: (e) => {
    const rows = radCompare(e.bld!.study, e.data).length;
    return rows ? 3 + 2 + 3.6 + 2.2 + paraHeight(e.g, bs(e.L).notes.rad, e.W - 2 * M - 6, 2.5) + 1.5 + (rows + 1) * 4.3 + 2 : 0;
  },
  draw: (e, r) => {
    const rowsData = radCompare(e.bld!.study, e.data);
    if (!rowsData.length) return;
    const L = e.L, B = bs(L), g = e.g;
    g.fillStyle = SOFT; g.fillRect(r.x, r.y, r.w, r.h);
    g.fillStyle = ACCENT; g.fillRect(L.rtl ? r.x + r.w - 0.8 : r.x, r.y, 0.8, r.h);
    const inner = { x: r.x + 3, y: r.y + 1.5, w: r.w - 6, h: r.h };
    let y = noteHead(e, inner);
    y = para(e, B.notes.rad, inner, y - 1, 2.5) + 1.5;
    const tw = Math.min(inner.w, 150);
    table(e, { x: L.rtl ? inner.x + inner.w - tw : inner.x, w: tw }, y, [{ w: 1.4 }, { w: 1 }, { w: 1 }, { w: 0.8 }],
      [`${B.radCompareTitle} · ${L.S.radUnit}`, B.colOpen, B.colYours, B.colShare],
      rowsData.map((x) => [L.S.facades[x.dir], num(L, x.open), num(L, x.yours), pct(L, (100 * x.yours) / Math.max(1e-9, x.open))]),
      { size: 2.3, rowH: 4.3 });
  },
};

/** Rack figures of the methods line: the study's own, else the tool's defaults for Baghdad (33.3° N). */
function rackVars(L: Lang, r: { tilt: number; azimuth: number; gcr: number } | null) {
  const lat = 33.3, tilt = r?.tilt ?? Math.round(optimumTilt(lat) * 10) / 10, azimuth = r?.azimuth ?? defaultAzimuth(lat);
  const B = bs(L), d = dirOf(azimuth);
  return {
    tilt: num(L, tilt, 0), dir: L.rtl ? B.groups[d] : B.groups[d].toLowerCase(),
    gcr: pct(L, 100 * (r?.gcr ?? rackCoverage(tilt, lat, azimuth))),
  };
}

/** Noor's thresholds of the building pages' words, for the methods page. */
const BUILDING_THRESHOLDS = (L: Lang) => ({
  dust: pct(L, DUST_SHAMAL_PCT), share: pct(L, 100 * MAIN_WALL_SHARE), winter: num(L, WINTER_SUN_HOURS), svf: num(L, LOW_SVF, 1), roof: num(L, OPEN_ROOF_SVF, 1),
});

/** The guideline note for paginateGuidelines when the booklet has a building study. */
export const buildingGuideNote = (L: Lang, data: BookletData, bld: BuildingPageData | undefined) =>
  bld ? (x: Guideline) => guidelineNote(L, bld.study, x, data) : undefined;

