/**
 * The building pages' words: which sentences apply and the numbers they quote, from the building
 * study (building.ts). A sentence is written only when the numbers it states exist and support it;
 * the thresholds below are Noor's own and are printed on the methods page.
 */
import type { BookletData } from "./compute";
import { GROUPS, periodDays, STUDY, WALL_DIRS, type BuildingStudy, type GroupKey, type StudyMap, type WallDir } from "./building";
import { windAt, type Terrain } from "../../ventilation/airflow";
import type { SolarStudy } from "./solar";
import { AR as BAR, EN as BEN, type BuildingStrings } from "./building-strings";
import { compassShort, iso, nf, num, pct, type Lang } from "./format";
import type { Guideline } from "./guidelines";
import { fill } from "./strings";
import type { IconId, Tile, Tone } from "./tiles";

export const bs = (L: Lang): BuildingStrings => (L.rtl ? BAR : BEN);

/** One short statement of a building page, led by an icon (tiles.ts notes). */
export interface Line { icon: IconId; text: string; tone?: Tone }
const ln = (icon: IconId, text: string, tone?: Tone): Line => ({ icon, text, ...(tone ? { tone } : {}) });
/** The words of lines (tests, notes boxes). */
export const texts = (ls: Line[]) => ls.map((l) => l.text);

/** A wall direction is described when it holds at least this share of the wall area. */
export const MAIN_WALL_SHARE = 0.05;
/** A wall direction gets a row in the tables when it holds at least this share of the wall area (not 1 m² of a tank). */
export const TABLE_WALL_SHARE = 0.02;
/** The hidden surfaces are mentioned when they hold at least this share of the analysed surface (or 10 m²). */
export const HIDDEN_NOTE_SHARE = 0.02;
/** Wall area "with winter sun": at least this many hours of sun on 21 December. */
export const WINTER_SUN_HOURS = 4;
/** Ground "sees less than half the sky": sky view factor below this. */
export const LOW_SVF = 0.5;
/** Roof sky view factor from which the roof counts as open to the wind (wind-catcher note). */
export const OPEN_ROOF_SVF = 0.9;

export function wallArea(s: BuildingStudy): number {
  return WALL_DIRS.reduce((a, d) => a + (s.area[d] ?? 0), 0);
}

/** Area of the hidden cells (building.ts isHidden), all and walls only (|n_z| ≤ 0.5), m². */
export function hiddenArea(s: BuildingStudy): { all: number; walls: number } {
  const hi = GROUPS.indexOf("hidden");
  let all = 0, walls = 0;
  s.grids.forEach((g, k) => {
    const gr = s.groups[k];
    for (let c = 0; c < g.count; c++) if (gr[c] === hi) { all += g.areas[c]; if (Math.abs(g.normals[3 * c + 2]) <= 0.5) walls += g.areas[c]; }
  });
  return { all, walls };
}

/** Whether a hidden area is worth a sentence: HIDDEN_NOTE_SHARE of the exposed walls and roof plus it, and at least 10 m². */
function hiddenWorthNote(s: BuildingStudy, a: number): boolean {
  const seen = wallArea(s) + (s.area.roof ?? 0);
  return a >= 10 && a >= HIDDEN_NOTE_SHARE * (seen + a);
}

/** Wall directions with at least MAIN_WALL_SHARE of the wall area, in compass order. */
export function mainWalls(s: BuildingStudy): WallDir[] {
  const tot = wallArea(s);
  return WALL_DIRS.filter((d) => tot > 0 && (s.area[d] ?? 0) >= MAIN_WALL_SHARE * tot);
}

/** The main walls with the highest and the lowest mean of a map (null with fewer than two). */
export function extremes(s: BuildingStudy, m: StudyMap): { top: WallDir; low: WallDir } | null {
  const ws = mainWalls(s).filter((d) => m.groups[d]);
  if (ws.length < 2) return null;
  const by = [...ws].sort((a, b) => m.groups[b]!.mean - m.groups[a]!.mean);
  return { top: by[0], low: by[by.length - 1] };
}

/** Area share (0..1) of a group's cells whose value satisfies `test`. */
export function areaShare(s: BuildingStudy, m: StudyMap, group: GroupKey | readonly GroupKey[], test: (v: number) => boolean): number | null {
  const gis = new Set((typeof group === "string" ? [group] : group).map((k) => GROUPS.indexOf(k)));
  let a = 0, hit = 0;
  s.grids.forEach((g, k) => {
    // A surfaces-only map (sun hours, radiation) has no ground values to count.
    if (m.surfacesOnly && g.kind === "ground") return;
    const gr = s.groups[k], v = m.values[k];
    for (let c = 0; c < g.count; c++) if (gis.has(gr[c])) { a += g.areas[c]; if (test(v[c])) hit += g.areas[c]; }
  });
  return a > 0 ? hit / a : null;
}

const mean = (m: StudyMap, k: GroupKey) => m.groups[k]?.mean;
const h1 = (L: Lang, v: number) => num(L, v, 1);
const kwh = (L: Lang, v: number) => num(L, v);
const ratio = (L: Lang, a: number, b: number) => num(L, a / b, 1);
const share = (L: Lang, f: number) => pct(L, 100 * f);
const svf = (L: Lang, v: number) => num(L, v, 2);

/** Key findings for the cover, most important first. */
export function findings(L: Lang, s: BuildingStudy): Line[] {
  const B = bs(L), F = B.findings, out: Line[] = [];
  const sum = extremes(s, s.radSummer);
  if (sum && mean(s.radSummer, sum.low)! >= 1) {
    const v = mean(s.radSummer, sum.top)!, w = mean(s.radSummer, sum.low)!;
    out.push(ln("sun", fill(F.hotWall, { walls: B.walls[sum.top], v: kwh(L, v), k: ratio(L, v, w), lowWalls: B.walls[sum.low], w: kwh(L, w) }), "hot"));
  }
  const roof = mean(s.radSummer, "roof");
  const top = sum ? mean(s.radSummer, sum.top)! : mainWalls(s).map((d) => mean(s.radSummer, d) ?? 0).reduce((a, b) => Math.max(a, b), 0);
  if (roof !== undefined && top > 0 && roof > top) out.push(ln("roof", fill(F.roof, { v: kwh(L, roof), k: ratio(L, roof, top) }), "hot"));
  const win = extremes(s, s.radWinter);
  if (win) out.push(ln("sun", fill(F.winterWall, { walls: B.walls[win.top], v: kwh(L, mean(s.radWinter, win.top)!), h: h1(L, mean(s.sunDec, win.top) ?? 0) }), "cool"));
  const g = mean(s.svf, "ground");
  if (g !== undefined) out.push(ln("sky", fill(F.groundSky, { svf: svf(L, g) })));
  return out;
}

/** Paragraphs under the sun-hours pictures. */
export function sunText(L: Lang, s: BuildingStudy): Line[] {
  const B = bs(L), P = B.sunP, out: Line[] = [];
  for (const [m, tpl, tone] of [[s.sunJun, P.jun, "hot"], [s.sunMar, P.mar, "warm"], [s.sunDec, P.dec, "cool"]] as const) {
    const ex = extremes(s, m), roof = mean(m, "roof");
    if (ex && roof !== undefined) out.push(ln("sun", fill(tpl, { roof: h1(L, roof), topWalls: B.walls[ex.top], top: h1(L, mean(m, ex.top)!), lowWalls: B.walls[ex.low], low: h1(L, mean(m, ex.low)!) }), tone));
  }
  const dark = mainWalls(s).filter((d) => s.sunDec.groups[d] && s.sunDec.groups[d]!.max === 0);
  if (dark.length) out.push(ln("wall", fill(P.decNoSun, { walls: capital(L, list(L, dark.map((d) => B.walls[d]))) }), "cool"));
  const hid = hiddenArea(s).all;
  if (hiddenWorthNote(s, hid)) out.push(ln("info", fill(P.hidden, { area: num(L, hid), row: B.groups.hidden })));
  return out;
}

/** Paragraphs under the radiation pictures. */
export function radText(L: Lang, s: BuildingStudy): Line[] {
  const B = bs(L), P = B.radP, out: Line[] = [];
  for (const [m, tpl, tone] of [[s.radSummer, P.summer, "hot"], [s.radWinter, P.winter, "cool"]] as const) {
    const ex = extremes(s, m);
    if (ex) out.push(ln("radiation", fill(tpl, { topWalls: B.walls[ex.top], top: kwh(L, mean(m, ex.top)!), lowWalls: B.walls[ex.low], low: kwh(L, mean(m, ex.low)!) }), tone));
  }
  // Per day: the hot season is longer than the winter.
  const hotDays = periodDays(STUDY.summer), winterDays = periodDays(STUDY.winter);
  const more = mainWalls(s).filter((d) => (mean(s.radWinter, d) ?? 0) / winterDays > (mean(s.radSummer, d) ?? Infinity) / hotDays);
  if (more.length) out.push(ln("sun", fill(P.winterMore, { walls: capital(L, list(L, more.map((d) => B.walls[d]))) }), "cool"));
  // The wall total and the roof are tiles (radTiles).
  return out;
}

/** Paragraphs beside the sky-view pictures. */
export function skyText(L: Lang, s: BuildingStudy): Line[] {
  const B = bs(L), P = B.skyP, out: Line[] = [];
  // Walls, roof, ground means and the low-sky share are tiles (skyTiles); the words say where and what it means.
  const g = s.svf.groups.ground;
  if (g) {
    const low = areaShare(s, s.svf, "ground", (v) => v < LOW_SVF);
    if (low !== null && low > 0) out.push(ln("shade", fill(P.low, { p: share(L, low) })));
  }
  out.push(ln("info", P.meaning));
  return out;
}

/** Area-weighted mean of a map over the main walls (null without walls). */
function wallMean(s: BuildingStudy, m: StudyMap): number | null {
  let a = 0, v = 0;
  for (const d of mainWalls(s)) { const x = m.groups[d]; if (x) { a += x.area; v += x.area * x.mean; } }
  return a > 0 ? v / a : null;
}

// ------------------------------------------------------------------ key-figure tiles

const dirLabel = (L: Lang, d: WallDir) => bs(L).groups[d];
/** The hottest main wall in the hot season, its total, the roof and the best winter wall. */
function radFigures(s: BuildingStudy) {
  const sum = extremes(s, s.radSummer), win = extremes(s, s.radWinter);
  const totals = mainWalls(s).map((d) => ({ d, mwh: ((mean(s.radSummer, d) ?? 0) * (s.area[d] ?? 0)) / 1000 })).sort((a, b) => b.mwh - a.mwh);
  return { hot: sum?.top ?? null, win: win?.top ?? null, total: totals[0] ?? null, roof: (s.area.roof ?? 0) > 0 ? mean(s.radSummer, "roof") : undefined };
}

/** Share of the wall area (every wall direction, hidden walls left out) with at least WINTER_SUN_HOURS of sun on 21 December. */
function wallWinterSun(s: BuildingStudy): number | null {
  return areaShare(s, s.sunDec, WALL_DIRS, (v) => v >= WINTER_SUN_HOURS);
}

/** Tiles of the cover: hottest wall, roof, wall area with winter sun, solar electricity (or the ground's sky view). */
export function coverTiles(L: Lang, s: BuildingStudy): Tile[] {
  const T = bs(L).tiles, f = radFigures(s), out: Tile[] = [];
  if (f.hot) out.push({ icon: "radiation", value: kwh(L, mean(s.radSummer, f.hot)!), unit: bs(L).units.kwhm2, label: fill(T.hotWall, { dir: dirLabel(L, f.hot) }), tone: "hot" });
  if (f.roof !== undefined) out.push({ icon: "roof", value: kwh(L, f.roof), unit: bs(L).units.kwhm2, label: T.roof, tone: "hot" });
  const sunny = wallWinterSun(s);
  if (sunny !== null) out.push({ icon: "sun", value: share(L, sunny), label: fill(T.wallSunDec, { x: num(L, WINTER_SUN_HOURS) }), tone: "cool" });
  const pv = s.pv;
  if (pv && pv.annual > 0) out.push({ icon: "panel", value: num(L, pv.annual), unit: bs(L).pvUnits.kWh, label: T.pvAnnual, tone: "warm" });
  else { const g = mean(s.svf, "ground"); if (g !== undefined) out.push({ icon: "sky", value: svf(L, g), label: T.svfGround }); }
  return out;
}

export function sunTiles(L: Lang, s: BuildingStudy): Tile[] {
  const T = bs(L).tiles, out: Tile[] = [];
  const roof = (s.area.roof ?? 0) > 0 ? mean(s.sunJun, "roof") : undefined;
  if (roof !== undefined) out.push({ icon: "sunHours", value: h1(L, roof), unit: bs(L).units.h, label: T.roofJun, tone: "hot" });
  const dec = extremes(s, s.sunDec);
  if (dec) out.push({ icon: "sunHours", value: h1(L, mean(s.sunDec, dec.top)!), unit: bs(L).units.h, label: fill(T.wallDec, { dir: dirLabel(L, dec.top) }), tone: "cool" });
  const jun = extremes(s, s.sunJun);
  if (jun) out.push({ icon: "sunHours", value: h1(L, mean(s.sunJun, jun.top)!), unit: bs(L).units.h, label: fill(T.wallJun, { dir: dirLabel(L, jun.top) }), tone: "hot" });
  const sunny = wallWinterSun(s);
  if (sunny !== null) out.push({ icon: "sun", value: share(L, sunny), label: fill(T.wallSunDec, { x: num(L, WINTER_SUN_HOURS) }), tone: "cool" });
  return out;
}

export function radTiles(L: Lang, s: BuildingStudy): Tile[] {
  const T = bs(L).tiles, f = radFigures(s), out: Tile[] = [];
  if (f.hot) out.push({ icon: "radiation", value: kwh(L, mean(s.radSummer, f.hot)!), unit: bs(L).units.kwhm2, label: fill(T.hotWall, { dir: dirLabel(L, f.hot) }), tone: "hot" });
  if (f.roof !== undefined) out.push({ icon: "roof", value: kwh(L, f.roof), unit: bs(L).units.kwhm2, label: T.roof, tone: "hot" });
  if (f.win) out.push({ icon: "sun", value: kwh(L, mean(s.radWinter, f.win)!), unit: bs(L).units.kwhm2, label: fill(T.winterWall, { dir: dirLabel(L, f.win) }), tone: "cool" });
  if (f.total && mainWalls(s).length >= 2) out.push({ icon: "energy", value: num(L, f.total.mwh, 1), unit: bs(L).units.mwh, label: fill(T.totalWall, { dir: dirLabel(L, f.total.d) }) });
  return out;
}

export function skyTiles(L: Lang, s: BuildingStudy): Tile[] {
  const T = bs(L).tiles, out: Tile[] = [];
  const w = wallMean(s, s.svf);
  if (w !== null) out.push({ icon: "wall", value: svf(L, w), label: T.svfWalls });
  const roof = (s.area.roof ?? 0) > 0 ? mean(s.svf, "roof") : undefined;
  if (roof !== undefined) out.push({ icon: "roof", value: svf(L, roof), label: T.svfRoof });
  const g = mean(s.svf, "ground");
  if (g !== undefined) {
    out.push({ icon: "sky", value: svf(L, g), label: T.svfGround });
    const low = areaShare(s, s.svf, "ground", (v) => v < LOW_SVF);
    if (low !== null) out.push({ icon: "shade", value: share(L, low), label: T.svfLow });
  }
  return out;
}

export function windTiles(L: Lang, s: BuildingStudy, data: BookletData): Tile[] {
  const T = bs(L).tiles, out: Tile[] = [];
  const sw = data.wind.find((w) => w.season === "summer");
  if (!sw || !Number.isFinite(sw.prevailingDeg)) return out;
  out.push({ icon: "wind", value: compassShort(L, sw.prevailingDeg), label: fill(T.windFrom, { pct: pct(L, sw.prevailingPct) }) });
  const sp = windSpeeds(s, data);
  if (sp && Number.isFinite(sp.rows[1].summer)) out.push({ icon: "wind", value: num(L, sp.rows[1].summer, 1), unit: bs(L).units.ms, label: fill(T.roofSpeed, { h: num(L, sp.rows[1].z, 1) }) });
  const win = facingWalls(sw.prevailingDeg, "windward").reduce((a, d) => a + (s.area[d] ?? 0), 0);
  out.push({ icon: "wall", value: num(L, win), unit: bs(L).pvUnits.m2, label: T.windward, tone: "hot" });
  if (sw.shamalPct > 0) out.push({ icon: "wind", value: pct(L, sw.shamalPct), label: T.shamal, tone: "warm" });
  return out;
}

export function pvTiles(L: Lang, pv: SolarStudy): Tile[] {
  const T = bs(L).tiles, out: Tile[] = [];
  if (pv.kWp > 0 && pv.annual > 0) {
    out.push({ icon: "panel", value: num(L, pv.annual), unit: bs(L).pvUnits.kWh, label: T.pvAnnual, tone: "warm" });
    out.push({ icon: "energy", value: num(L, pv.kWp, 1), unit: bs(L).pvUnits.kWp, label: T.pvKWp });
    out.push({ icon: "sun", value: num(L, pv.specific), unit: bs(L).pvUnits.perKWp, label: T.pvSpecific });
  }
  out.push({ icon: "roof", value: num(L, pv.usableArea), unit: bs(L).pvUnits.m2, label: fill(T.pvUsable, { roof: num(L, pv.roofArea) }) });
  return out;
}

/** Wall directions of the tables: at least TABLE_WALL_SHARE of the (exposed) wall area. */
export function tableWalls(s: BuildingStudy): WallDir[] {
  const tot = wallArea(s);
  return WALL_DIRS.filter((d) => (s.area[d] ?? 0) > 0 && (s.area[d] ?? 0) >= TABLE_WALL_SHARE * tot);
}

/**
 * Rows of a per-direction table: the wall directions of tableWalls, the roof, then the ground; last
 * the surfaces that see no sky (area only, building.ts "hidden") when they are worth a note.
 */
export function tableGroups(s: BuildingStudy, withGround: boolean): GroupKey[] {
  const hid = hiddenArea(s).all;
  return [
    ...tableWalls(s), ...((s.area.roof ?? 0) > 0 ? ["roof" as const] : []), ...(withGround && (s.area.ground ?? 0) > 0 ? ["ground" as const] : []),
    ...(hiddenWorthNote(s, hid) ? ["hidden" as const] : []),
  ];
}

/** "For your building" note on the temperature page. */
export function tempNote(L: Lang, s: BuildingStudy): string | null {
  const ex = extremes(s, s.radSummer), roof = mean(s.radSummer, "roof");
  if (!ex || roof === undefined) return null;
  const B = bs(L);
  return fill(B.notes.temp, { walls: B.walls[ex.top], v: kwh(L, mean(s.radSummer, ex.top)!), r: kwh(L, roof) });
}

/** Wall direction a compass bearing falls in (eight 45° sectors). */
export const dirOf = (deg: number): WallDir => WALL_DIRS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
export type Facing = "windward" | "leeward" | "side";
/**
 * How a wall direction (its sector's centre, the bearing its outward normal points to) stands to a
 * wind from `fromDeg` (where the wind comes from, clockwise from true north): facing it within 45°,
 * facing away within 45° of the opposite bearing, else along it. A wind from an 8-point direction
 * has three walls on each side; one from a 16-point direction between them (e.g. NNW) has two.
 */
export function facingOf(fromDeg: number, d: WallDir): Facing {
  const diff = Math.abs(((((WALL_DIRS.indexOf(d) * 45 - fromDeg) % 360) + 540) % 360) - 180);
  return diff <= 45 + 1e-6 ? "windward" : diff >= 135 - 1e-6 ? "leeward" : "side";
}
/** How each wall direction stands to the summer prevailing wind (null without a summer wind). */
export function windFacing(data: BookletData): ((d: WallDir) => Facing) | null {
  const sw = data.wind.find((w) => w.season === "summer");
  if (!sw || !Number.isFinite(sw.prevailingDeg)) return null;
  return (x) => facingOf(sw.prevailingDeg, x);
}
const facingWalls = (fromDeg: number, f: Facing): WallDir[] => WALL_DIRS.filter((d) => facingOf(fromDeg, d) === f);

/** Name of a 16-point wind direction in a sentence ("north-west", "north-north-west"; Arabic as the groups). */
export function windDirName(L: Lang, deg: number): string {
  const B = bs(L), k = Math.round((((deg % 360) + 360) % 360) / 22.5) % 16;
  const name = (d: WallDir) => (L.rtl ? B.groups[d] : B.groups[d].toLowerCase());
  if (k % 2 === 0) return name(WALL_DIRS[k / 2]);
  // Between a cardinal and an intercardinal point: the cardinal first (NNW, WNW, ...).
  const a = WALL_DIRS[(k - 1) / 2], b = WALL_DIRS[((k + 1) / 2) % 8];
  const [card, inter] = a.length === 1 ? [a, b] : [b, a];
  return L.rtl ? `${B.groups[card]} ${B.groupsAdj[inter as "NE" | "SE" | "SW" | "NW"]}` : `${name(card)}-${name(inter)}`;
}

/** The dust note is written when the shamal blows in at least this share of the summer hours, %. */
export const DUST_SHAMAL_PCT = 5;

/** Terrain for the wind at the building's height: suburbs, EnergyPlus's default (printed on the methods page). */
export const WIND_TERRAIN: Terrain = "suburbs";

/** Height of the analysed building, m: from the ground grid (or the lowest surface) to the highest surface cell. */
export function buildingHeight(s: BuildingStudy): number | null {
  let top = -Infinity, lowSurf = Infinity, ground = Infinity;
  for (const g of s.grids) {
    const c = g.centroids;
    for (let i = 2; i < c.length; i += 3) {
      if (g.kind === "ground") ground = Math.min(ground, c[i]);
      else { top = Math.max(top, c[i]); lowSurf = Math.min(lowSurf, c[i]); }
    }
  }
  if (!Number.isFinite(top)) return null;
  const base = Number.isFinite(ground) ? ground : lowSurf;
  const h = top - base;
  return h >= 1 ? h : null;
}

export interface WindSpeeds { height: number; rows: { key: "station" | "roof" | "half"; z: number; summer: number; shamal: number }[] }
/** Mean summer and shamal-hour wind at the station, at the roof and at mid-height (power law, airflow.ts windAt). */
export function windSpeeds(s: BuildingStudy, data: BookletData): WindSpeeds | null {
  const sw = data.wind.find((w) => w.season === "summer"), h = buildingHeight(s);
  if (!sw || h === null || !Number.isFinite(sw.rose.meanSpeed)) return null;
  const at = (u: number, z: number) => (Number.isFinite(u) ? windAt(u, z, WIND_TERRAIN) : NaN);
  return {
    height: h,
    rows: [
      { key: "station", z: 10, summer: sw.rose.meanSpeed, shamal: sw.shamalSpeed },
      { key: "roof", z: h, summer: at(sw.rose.meanSpeed, h), shamal: at(sw.shamalSpeed, h) },
      { key: "half", z: h / 2, summer: at(sw.rose.meanSpeed, h / 2), shamal: at(sw.shamalSpeed, h / 2) },
    ],
  };
}

/** Paragraphs of the wind page. `rosesPage`: the title of the climate page with the roses. */
export function windText(L: Lang, s: BuildingStudy, data: BookletData, rosesPage: string): Line[] {
  const B = bs(L), P = B.windP, out: Line[] = [];
  const sw = data.wind.find((w) => w.season === "summer"), ww = data.wind.find((w) => w.season === "winter");
  const dname = (d: WallDir) => (L.rtl ? B.groups[d] : B.groups[d].toLowerCase());
  if (sw) {
    out.push(ln("wind", fill(P.prevailing, { dir: windDirName(L, sw.prevailingDeg), pct: pct(L, sw.prevailingPct) })));
    if (sw.shamalPct > 0 && Number.isFinite(sw.shamalSpeed)) out.push(ln("wind", fill(P.shamal, { shamal: pct(L, sw.shamalPct), v: num(L, sw.shamalSpeed, 1) })));
    const sum = (ds: WallDir[]) => ds.reduce((a, x) => a + (s.area[x] ?? 0), 0);
    const has = (ds: WallDir[]) => ds.filter((x) => (s.area[x] ?? 0) >= 0.5);
    // Areas count every wall within 45°; the names only the main walls (a 1 m² return is not named).
    const main = mainWalls(s);
    const win = has(facingWalls(sw.prevailingDeg, "windward")), lee = has(facingWalls(sw.prevailingDeg, "leeward"));
    const named = (ds: WallDir[]) => { const m = ds.filter((x) => main.includes(x)); return m.length ? m : ds; };
    if (win.length) out.push(ln("wall", fill(P.windward, {
      area: num(L, sum(win)), walls: list(L, named(win).map(dname)),
      opp: num(L, sum(lee)), lwalls: lee.length ? list(L, named(lee).map(dname)) : "–",
    })));
    else out.push(ln("wall", P.noWindward));
    const party = hiddenArea(s).walls;
    if (hiddenWorthNote(s, party)) out.push(ln("wall", fill(P.party, { area: num(L, party) })));
    out.push(ln("wind", P.cross));
    const sp = windSpeeds(s, data);
    if (sp) {
      const [st, roof, half] = sp.rows;
      out.push(ln("wind", fill(roof.summer < st.summer ? P.speed : P.speedTall, { h: num(L, roof.z, 1), vr: num(L, roof.summer, 1), v10: num(L, st.summer, 1), hh: num(L, half.z, 1), vh: num(L, half.summer, 1) })));
    }
    if (sw.shamalPct >= DUST_SHAMAL_PCT) out.push(ln("info", P.dust, "warm"));
  }
  if (ww && Number.isFinite(ww.prevailingDeg)) out.push(ln("wind", fill(P.winter, { dir: windDirName(L, ww.prevailingDeg), pct: pct(L, ww.prevailingPct), v: num(L, ww.rose.meanSpeed, 1) }), "cool"));
  out.push(ln("info", fill(P.roses, { page: rosesPage })));
  return out;
}

/** "For your building" note on the wind page: the walls facing the summer prevailing wind. */
export function windNote(L: Lang, s: BuildingStudy, data: BookletData): string | null {
  const sw = data.wind.find((w) => w.season === "summer");
  if (!sw) return null;
  const B = bs(L);
  // Walls facing within 45° of the wind, and those facing away (facingOf).
  const sum = (ds: WallDir[]) => ds.reduce((a, x) => a + (s.area[x] ?? 0), 0);
  const area = sum(facingWalls(sw.prevailingDeg, "windward")), opp = sum(facingWalls(sw.prevailingDeg, "leeward"));
  const vars = { dir: windDirName(L, sw.prevailingDeg), pct: pct(L, sw.prevailingPct), area: num(L, area), opp: num(L, opp) };
  return fill(area >= 0.5 ? B.notes.wind : B.notes.windNone, vars);
}

/** Rows comparing the climate page's open walls with this building's walls (hot season May–September, N/E/S/W). */
export function radCompare(s: BuildingStudy, data: BookletData): { dir: "N" | "E" | "S" | "W"; open: number; yours: number }[] {
  const months = [5, 6, 7, 8, 9];
  return (["N", "E", "S", "W"] as const).flatMap((dir) => {
    const yours = mean(s.radSummer, dir);
    if (yours === undefined) return [];
    const open = months.reduce((a, m) => a + data.radiation.monthly[dir][m - 1], 0);
    return [{ dir, open, yours }];
  });
}

/** One sentence tying a site guideline to this building, or null. */
export function guidelineNote(L: Lang, s: BuildingStudy, g: Guideline, data: BookletData): string | null {
  const B = bs(L), N = B.guideNotes;
  const area = (ds: WallDir[]) => ds.reduce((a, d) => a + (s.area[d] ?? 0), 0);
  // Means over the main exposed walls only (a 1 m² return or a party wall says nothing about a side).
  const main = mainWalls(s);
  const wmean = (m: StudyMap, ds: WallDir[]) => {
    let a = 0, v = 0;
    for (const d of ds) { const x = main.includes(d) ? m.groups[d] : undefined; if (x) { a += x.area; v += x.area * x.mean; } }
    return a > 0 ? v / a : null;
  };
  const tot = wallArea(s);
  const S: WallDir[] = ["S"], EW: WallDir[] = ["E", "W"], NS: WallDir[] = ["N", "S"];
  let text: string | null = null;
  if (g.id === "orientation" && tot > 0) {
    const ewv = wmean(s.radSummer, EW), sv = wmean(s.radSummer, S);
    if (ewv !== null && sv !== null) text = fill(N.orientation, { ns: share(L, area(NS) / tot), ew: share(L, area(EW) / tot), ewv: kwh(L, ewv), sv: kwh(L, sv) });
  } else if (g.id === "southOverhang") {
    const a = wmean(s.radSummer, S), b = wmean(s.radWinter, S);
    if (a !== null && b !== null) text = fill(N.southOverhang, { summer: kwh(L, a), winter: kwh(L, b), area: num(L, area(S)) });
  } else if (g.id === "ewScreens") {
    const v = wmean(s.radSummer, EW), h = wmean(s.sunJun, EW);
    if (v !== null && h !== null) text = fill(N.ewScreens, { area: num(L, area(EW)), v: kwh(L, v), h: h1(L, h) });
  } else if (g.id === "winterSun") {
    const h = wmean(s.sunDec, S);
    if (h !== null) text = fill(N.winterSun, { h: h1(L, h) });
  } else if (g.id === "windCatcher") {
    const sw = data.wind.find((w) => w.season === "summer");
    // A wind catcher stands on the roof: what matters is how open the roof is to the wind.
    const roof = s.svf.groups.roof;
    if (sw && roof) {
      text = fill(roof.mean >= OPEN_ROOF_SVF ? N.windCatcherOpen : N.windCatcher, { svf: num(L, roof.mean, 2), dir: windDirName(L, sw.prevailingDeg) });
    }
  }
  return text ? `${B.inYourBuilding} ${text}` : null;
}

const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthLong = (L: Lang, m: number) => (L.rtl ? L.A.months[m] : MONTHS_EN[m]);

/** Paragraphs of the solar-energy page. `electricityKWh`: the energy page's yearly electricity, when it has one. */
export function pvText(L: Lang, pv: SolarStudy, electricityKWh: number | null): Line[] {
  const B = bs(L), P = B.pvP, out: Line[] = [];
  out.push(ln("panel", fill(P.area, { roof: num(L, pv.roofArea), usable: num(L, pv.usableArea) })));
  if (pv.usableArea < 0.9 * pv.roofArea) out.push(ln("shade", fill(P.rest, {})));
  if (pv.rack) {
    const d = dirOf(pv.rack.azimuth);
    out.push(ln("panel", fill(P.rack, { tilt: num(L, pv.rack.tilt), dir: L.rtl ? B.groups[d] : B.groups[d].toLowerCase(), gcr: pct(L, 100 * pv.rack.gcr) })));
  }
  if (pv.kWp > 0 && pv.annual > 0) {
    out.push(ln("energy", fill(P.yield, { kWp: num(L, pv.kWp, 1), kwh: num(L, pv.annual), spec: num(L, pv.specific) }), "warm"));
    if (pv.usableArea < 0.9 * pv.roofArea && pv.allRoofKWh > pv.annual) out.push(ln("panel", fill(P.all, { all: num(L, pv.allRoofKWh) })));
    const order = pv.monthly.map((v, m) => ({ v, m })).sort((a, b) => b.v - a.v);
    const top = order[0], low = order[order.length - 1];
    out.push(ln("sun", fill(P.months, { top: monthLong(L, top.m), topV: num(L, top.v), low: monthLong(L, low.m), lowV: num(L, low.v) }), "warm"));
    if (electricityKWh !== null && electricityKWh > 0) {
      const p = (100 * pv.annual) / electricityKWh;
      out.push(ln("energy", fill(p > 100 ? P.shareOver : P.share, { p: pct(L, p), e: num(L, electricityKWh) })));
    }
  }
  // Without racks: what tilted panels would give (with racks the rows are already tilted).
  if (!pv.rack && pv.best.specific > pv.specific * 1.02) {
    const d = dirOf(pv.best.azimuth);
    out.push(ln("panel", fill(P.tilt, { tilt: num(L, pv.best.tilt), dir: L.rtl ? B.groups[d] : B.groups[d].toLowerCase(), best: num(L, pv.best.specific) })));
  }
  out.push(ln("info", fill(P.dust, { soil: pct(L, pv.soilingPct, 1) })));
  return out;
}

function list(L: Lang, xs: string[]): string {
  if (xs.length <= 1) return xs.join("");
  const and = L.rtl ? " و" : " and ";
  return `${xs.slice(0, -1).join(L.S.listSep)}${and}${xs[xs.length - 1]}`;
}
function capital(L: Lang, s: string): string {
  return L.rtl ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

export { iso, nf };
