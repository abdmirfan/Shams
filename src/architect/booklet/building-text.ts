/**
 * The building pages' words: which sentences apply and the numbers they quote, from the building
 * study (building.ts). A sentence is written only when the numbers it states exist and support it;
 * the thresholds below are Noor's own and are printed on the methods page.
 */
import type { BookletData } from "./compute";
import { GROUPS, WALL_DIRS, type BuildingStudy, type GroupKey, type StudyMap, type WallDir } from "./building";
import { AR as BAR, EN as BEN, type BuildingStrings } from "./building-strings";
import { iso, nf, num, pct, type Lang } from "./format";
import type { Guideline } from "./guidelines";
import { fill } from "./strings";

export const bs = (L: Lang): BuildingStrings => (L.rtl ? BAR : BEN);

/** A wall direction is described when it holds at least this share of the wall area. */
export const MAIN_WALL_SHARE = 0.05;
/** Ground "shaded on the summer day": less than this many hours of sun on 21 June. */
export const SHADE_HOURS = 2;
/** Ground "with winter sun": at least this many hours of sun on 21 December. */
export const WINTER_SUN_HOURS = 4;
/** Ground "sees less than half the sky": sky view factor below this. */
export const LOW_SVF = 0.5;
/** Roof sky view factor from which the roof counts as open to the wind (wind-catcher note). */
export const OPEN_ROOF_SVF = 0.9;

export function wallArea(s: BuildingStudy): number {
  return WALL_DIRS.reduce((a, d) => a + (s.area[d] ?? 0), 0);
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
export function areaShare(s: BuildingStudy, m: StudyMap, group: GroupKey, test: (v: number) => boolean): number | null {
  const gi = GROUPS.indexOf(group);
  let a = 0, hit = 0;
  s.grids.forEach((g, k) => {
    const gr = s.groups[k], v = m.values[k];
    for (let c = 0; c < g.count; c++) if (gr[c] === gi) { a += g.areas[c]; if (test(v[c])) hit += g.areas[c]; }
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
export function findings(L: Lang, s: BuildingStudy): string[] {
  const B = bs(L), F = B.findings, out: string[] = [];
  const sum = extremes(s, s.radSummer);
  if (sum && mean(s.radSummer, sum.low)! >= 1) {
    const v = mean(s.radSummer, sum.top)!, w = mean(s.radSummer, sum.low)!;
    out.push(fill(F.hotWall, { walls: B.walls[sum.top], v: kwh(L, v), k: ratio(L, v, w), lowWalls: B.walls[sum.low], w: kwh(L, w) }));
  }
  const roof = mean(s.radSummer, "roof");
  const top = sum ? mean(s.radSummer, sum.top)! : mainWalls(s).map((d) => mean(s.radSummer, d) ?? 0).reduce((a, b) => Math.max(a, b), 0);
  if (roof !== undefined && top > 0 && roof > top) out.push(fill(F.roof, { v: kwh(L, roof), k: ratio(L, roof, top) }));
  const win = extremes(s, s.radWinter);
  if (win) out.push(fill(F.winterWall, { walls: B.walls[win.top], v: kwh(L, mean(s.radWinter, win.top)!), h: h1(L, mean(s.sunDec, win.top) ?? 0) }));
  const shade = areaShare(s, s.sunJun, "ground", (v) => v < SHADE_HOURS);
  if (shade !== null) out.push(fill(F.groundShade, { p: share(L, shade), x: num(L, SHADE_HOURS) }));
  const g = mean(s.svf, "ground");
  if (g !== undefined) out.push(fill(F.groundSky, { svf: svf(L, g) }));
  return out;
}

/** Paragraphs under the sun-hours pictures. */
export function sunText(L: Lang, s: BuildingStudy): string[] {
  const B = bs(L), P = B.sunP, out: string[] = [];
  for (const [m, tpl] of [[s.sunJun, P.jun], [s.sunDec, P.dec]] as const) {
    const ex = extremes(s, m), roof = mean(m, "roof");
    if (ex && roof !== undefined) out.push(fill(tpl, { roof: h1(L, roof), topWalls: B.walls[ex.top], top: h1(L, mean(m, ex.top)!), lowWalls: B.walls[ex.low], low: h1(L, mean(m, ex.low)!) }));
  }
  const dark = mainWalls(s).filter((d) => s.sunDec.groups[d] && s.sunDec.groups[d]!.max === 0);
  if (dark.length) out.push(fill(P.decNoSun, { walls: capital(L, list(L, dark.map((d) => B.walls[d]))) }));
  const shade = areaShare(s, s.sunJun, "ground", (v) => v < SHADE_HOURS);
  if (shade !== null) out.push(fill(P.groundJun, { p: share(L, shade), x: num(L, SHADE_HOURS) }));
  const sunny = areaShare(s, s.sunDec, "ground", (v) => v >= WINTER_SUN_HOURS);
  if (sunny !== null) out.push(fill(P.groundDec, { p: share(L, sunny), x: num(L, WINTER_SUN_HOURS) }));
  return out;
}

/** Paragraphs under the radiation pictures. */
export function radText(L: Lang, s: BuildingStudy): string[] {
  const B = bs(L), P = B.radP, out: string[] = [];
  for (const [m, tpl] of [[s.radSummer, P.summer], [s.radWinter, P.winter]] as const) {
    const ex = extremes(s, m);
    if (ex) out.push(fill(tpl, { topWalls: B.walls[ex.top], top: kwh(L, mean(m, ex.top)!), lowWalls: B.walls[ex.low], low: kwh(L, mean(m, ex.low)!) }));
  }
  const more = mainWalls(s).filter((d) => (mean(s.radWinter, d) ?? 0) > (mean(s.radSummer, d) ?? Infinity));
  if (more.length) out.push(fill(P.winterMore, { walls: capital(L, list(L, more.map((d) => B.walls[d]))) }));
  const totals = mainWalls(s).map((d) => ({ d, mwh: ((mean(s.radSummer, d) ?? 0) * (s.area[d] ?? 0)) / 1000 })).sort((a, b) => b.mwh - a.mwh);
  if (totals.length >= 2) out.push(fill(P.total, { walls: B.walls[totals[0].d], mwh: num(L, totals[0].mwh, 1), area: num(L, s.area[totals[0].d] ?? 0) }));
  const roof = mean(s.radSummer, "roof");
  const wallMax = Math.max(0, ...mainWalls(s).map((d) => mean(s.radSummer, d) ?? 0));
  if (roof !== undefined && roof > wallMax) out.push(fill(P.roof, { v: kwh(L, roof) }));
  return out;
}

/** Paragraphs beside the sky-view pictures. */
export function skyText(L: Lang, s: BuildingStudy): string[] {
  const B = bs(L), P = B.skyP, out: string[] = [];
  const ws = mainWalls(s);
  let a = 0, sum = 0;
  for (const d of ws) { const g = s.svf.groups[d]; if (g) { a += g.area; sum += g.area * g.mean; } }
  const roof = mean(s.svf, "roof");
  if (a > 0 && roof !== undefined) out.push(fill(P.walls, { walls: svf(L, sum / a), roof: svf(L, roof) }));
  const g = s.svf.groups.ground;
  if (g) {
    out.push(fill(P.ground, { mean: svf(L, g.mean), min: svf(L, g.min) }));
    const low = areaShare(s, s.svf, "ground", (v) => v < LOW_SVF);
    if (low !== null && low > 0) out.push(fill(P.low, { p: share(L, low) }));
  }
  out.push(P.meaning);
  return out;
}

/** Rows of a per-direction table: every wall direction with area, the roof, then the ground. */
export function tableGroups(s: BuildingStudy, withGround: boolean): GroupKey[] {
  const ws = WALL_DIRS.filter((d) => (s.area[d] ?? 0) > 0);
  return [...ws, ...((s.area.roof ?? 0) > 0 ? ["roof" as const] : []), ...(withGround && (s.area.ground ?? 0) > 0 ? ["ground" as const] : [])];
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
const opposite = (d: WallDir): WallDir => WALL_DIRS[(WALL_DIRS.indexOf(d) + 4) % 8];

/** "For your building" note on the wind page: the walls facing the summer prevailing wind. */
export function windNote(L: Lang, s: BuildingStudy, data: BookletData): string | null {
  const sw = data.wind.find((w) => w.season === "summer");
  if (!sw) return null;
  const B = bs(L), d = dirOf(sw.prevailingDeg);
  // Walls facing within 45° of the wind (its own sector and the two beside it), and those facing away.
  const near = (c: WallDir) => [-1, 0, 1].map((k) => WALL_DIRS[(WALL_DIRS.indexOf(c) + k + 8) % 8]);
  const sum = (ds: WallDir[]) => ds.reduce((a, x) => a + (s.area[x] ?? 0), 0);
  const area = sum(near(d)), opp = sum(near(opposite(d)));
  const vars = { dir: B.groups[d].toLowerCase(), pct: pct(L, sw.prevailingPct), area: num(L, area), opp: num(L, opp) };
  if (L.rtl) vars.dir = B.groups[d];
  return fill(area >= 0.5 ? B.notes.wind : B.notes.windNone, vars);
}

/** Rows comparing the climate page's open walls with this building's walls (summer, N/E/S/W). */
export function radCompare(s: BuildingStudy, data: BookletData): { dir: "N" | "E" | "S" | "W"; open: number; yours: number }[] {
  const months = [6, 7, 8];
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
  const wmean = (m: StudyMap, ds: WallDir[]) => {
    let a = 0, v = 0;
    for (const d of ds) { const x = m.groups[d]; if (x) { a += x.area; v += x.area * x.mean; } }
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
      const d = dirOf(sw.prevailingDeg);
      text = fill(roof.mean >= OPEN_ROOF_SVF ? N.windCatcherOpen : N.windCatcher, { svf: num(L, roof.mean, 2), dir: L.rtl ? B.groups[d] : B.groups[d].toLowerCase() });
    }
  }
  return text ? `${B.inYourBuilding} ${text}` : null;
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
