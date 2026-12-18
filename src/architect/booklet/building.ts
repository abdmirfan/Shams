/**
 * The booklet's building study: the app's own Sun Hours, Radiation and Sky view engines run once
 * on the open model, with fixed settings, and the results summarised per façade direction.
 *
 * - One grid for everything (SunHoursPool.prepare: analysis surfaces + ground outside the
 *   buildings, the tools' automatic cell size), so every map and table shares cells.
 * - Sun hours on 21 June, 21 March (equinox) and 21 December, 4 samples per hour (the Sun Hours
 *   tool's presets), on the building's surfaces only (the ground grid is not run: its values are 0).
 * - Sun hours and radiation describe the building alone: their maps, colour scales and figures leave
 *   the ground out (surfacesOnly); the sky view keeps the ground at 1.1 m.
 * - Radiation (kWh/m²) for the hot season (1 May - 30 Sep, Baghdad's months with mean daily
 *   maxima above about 35 °C) and winter (1 Dec - 28 Feb), Perez sky of 145 patches, ground
 *   reflectance 0.2 (the Radiation tool's defaults); one ray trace, two skies. The map keys keep
 *   the name "radSummer" for the hot season.
 * - Solar energy (solar.ts): the Solar energy tool's PV engine on the roofs, its defaults.
 * - Sky view factor, 2048 rays, ground cells at 1.1 m (the Sky view panel's defaults).
 * - Façade groups: a surface cell faces the side of its face that sees more sky and ground patches
 *   in the radiation trace (so a flipped face is counted on its real outer side); up-facing within
 *   60° of vertical = roof, down-facing within 60° = "down" (soffits), the rest = walls in eight
 *   45° compass sectors of the outward normal, true north from the site's north angle.
 * - Hidden surfaces: a wall or roof cell that sees no sky patch at all from its outer side (isHidden,
 *   skyExposure: the same radiation trace, no extra rays) is "hidden": a party wall against a
 *   neighbour, an inner floor or wall of a multi-storey or IFC model. Hidden cells keep their colours on the
 *   pictures but count in no group mean, area, ranking or note, and the solar run leaves them out.
 *
 * The climate is the booklet's own file (the future file while the project uses one), so every
 * page of the booklet reads the same weather.
 */
import type * as THREE from "three";
import { analysisPool, niceRange, paletteFor, sunHoursLegend, sunVectors, type AnalysisGrid, type Legend, type SkyMatrix, type SkyPeriod, type SunHoursPool } from "../../analysis";
import { collectMeshInputs, modelGroundZ } from "../../analysis/prepare";
import { autoCellSize, gridStats, radiationOnTrace, radiationTrace, sunHoursOnGrids, type RadiationTrace } from "../../analysis/runs";
import type { EpwData } from "../../climate/epw";
import { runSvf, SVF_RAYS } from "../../urban/svf";
import { trees } from "../../urban/treestore";
import { runSolarStudy, type SolarStudy } from "./solar";
import type { MapKey } from "./views";

/** The study's map of a picture key (null: the study has none, e.g. no solar map without roofs). */
export function studyMap(s: BuildingStudy, key: MapKey): StudyMap | null {
  return key === "pv" ? s.pv?.map ?? null : s[key];
}

export const WALL_DIRS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
export type WallDir = (typeof WALL_DIRS)[number];
/** "hidden" last, so the indices of the others stay as they were (building-pages.ts windPlan). */
export const GROUPS = [...WALL_DIRS, "roof", "down", "ground", "hidden"] as const;
export type GroupKey = (typeof GROUPS)[number];
const GROUP_INDEX = new Map(GROUPS.map((g, i) => [g, i]));

/** A face is a wall while its normal is within 60° of horizontal (|n_z| ≤ cos 60° = 0.5). */
export const WALL_LIMIT = 0.5;

/** Fixed settings of the study (printed on the methods page). */
export const STUDY = {
  sunDays: { jun: { month: 6, day: 21 }, mar: { month: 3, day: 21 }, dec: { month: 12, day: 21 } },
  timestep: 4 as const,
  /** The hot season (May–September). */
  summer: { startMonth: 5, startDay: 1, endMonth: 9, endDay: 30, startHour: 0, endHour: 23 } as Required<SkyPeriod>,
  winter: { startMonth: 12, startDay: 1, endMonth: 2, endDay: 28, startHour: 0, endHour: 23 } as Required<SkyPeriod>,
  density: 1 as const,
  reflectance: 0.2,
  svfRays: SVF_RAYS,
  groundHeight: 1.1,
};

/** Days in a period of STUDY (no leap day: the climate files hold 365 days). */
export function periodDays(p: Required<SkyPeriod>): number {
  const len = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const doy = (m: number, d: number) => len.slice(0, m - 1).reduce((a, b) => a + b, 0) + d;
  const a = doy(p.startMonth, p.startDay), b = doy(p.endMonth, p.endDay);
  return b >= a ? b - a + 1 : 365 - a + 1 + b;
}

export interface GroupStat { area: number; mean: number; min: number; max: number }
export type GroupStats = Partial<Record<GroupKey, GroupStat>>;

export interface StudyMap {
  values: Float32Array[];
  /** The ground grid is not part of this map: not drawn, not in the colour scale or any figure. */
  surfacesOnly?: boolean;
  legend: Legend & { ticks: number[] };
  groups: GroupStats;
  mean: number;
  min: number;
  max: number;
}

export interface BuildingStudy {
  grids: AnalysisGrid[];
  /** Group index (into GROUPS) of every cell, per grid. */
  groups: Uint8Array[];
  /** Exposure of every cell (skyExposure, 0..1), per grid. */
  exposure: Float32Array[];
  /** Area of each group, m². */
  area: Partial<Record<GroupKey, number>>;
  cellSize: number;
  coarsened: boolean;
  cells: number;
  sunJun: StudyMap;
  /** Sun hours on 21 March (the equinox; 21 September is within minutes of it). */
  sunMar: StudyMap;
  sunDec: StudyMap;
  radSummer: StudyMap;
  radWinter: StudyMap;
  svf: StudyMap;
  /** Trees of the scene counted in the runs. */
  trees: number;
  /** Largest ray start offset of the runs, m. */
  rayOffset: number;
  /** Largest |coordinate| of the scene (prepare's maxAbs), for later runs on the same grid. */
  maxAbs: number;
  /** The site's north angle the study used (degrees counter-clockwise from model +Y). */
  north: number;
  /** Solar energy on the roofs (solar.ts); null when the roofs carry no panels or the run failed. */
  pv: SolarStudy | null;
  seconds: number;
}

/** How far from the building's centre the open ground counts towards its front, m. */
const FRONT_GROUND_RADIUS = 25;

/**
 * Best guess of the compass bearing the building's front faces: per wall direction the sky-exposed
 * wall area (Σ area × sky exposure; party walls and walls close to neighbours see little sky) times
 * the open ground in front of it (ground cells within 25 m, in that 45° sector, plus a quarter of
 * the average so a closed side is not zeroed). The street side wins on both counts; wall area
 * alone picks a deep side loggia over the street. Without ground cells: the wall term alone.
 * null without walls.
 */
export function frontGuess(st: Pick<BuildingStudy, "grids" | "groups" | "exposure" | "north">): number | null {
  const n = WALL_DIRS.length, wall = new Float64Array(n), ground = new Float64Array(n);
  let cx = 0, cy = 0, wa = 0;
  st.grids.forEach((g, gi) => {
    const gr = st.groups[gi], ex = st.exposure[gi];
    if (g.kind === "ground") return;
    for (let c = 0; c < g.count; c++) {
      if (gr[c] < n) wall[gr[c]] += g.areas[c] * (ex?.[c] ?? 0);
      if (gr[c] < GROUPS.length - 1 && gr[c] !== GROUP_INDEX.get("ground")) { cx += g.centroids?.[3 * c] * g.areas[c]; cy += g.centroids?.[3 * c + 1] * g.areas[c]; wa += g.areas[c]; }
    }
  });
  let open = 0;
  if (wa > 0) {
    cx /= wa; cy /= wa;
    for (const g of st.grids) {
      if (g.kind !== "ground") continue;
      for (let c = 0; c < g.count; c++) {
        const dx = g.centroids[3 * c] - cx, dy = g.centroids[3 * c + 1] - cy, d = Math.hypot(dx, dy);
        if (d < 1 || d > FRONT_GROUND_RADIUS) continue;
        ground[Math.round(bearing(dx, dy, st.north) / 45) % n] += g.areas[c];
        open += g.areas[c];
      }
    }
  }
  const score = (i: number) => (open > 0 ? wall[i] * (ground[i] + open / n / 4) : wall[i]);
  let best = -1;
  for (let i = 0; i < n; i++) if (wall[i] > 0 && (best < 0 || score(i) > score(best))) best = i;
  return best < 0 ? null : best * 45;
}

export type StudyStage = "grid" | "sun" | "radiation" | "sky" | "solar";

export class NoGeometryError extends Error {
  constructor() { super("no geometry"); this.name = "NoGeometryError"; }
}

/**
 * Outward side of every cell (+1: its normal, -1: the other face): the face that sees more
 * patches in the radiation trace. Ground cells are always +1. A tie (a free-standing sheet that
 * sees as much on both sides) keeps the modelled normal.
 */
export function outwardSigns(trace: Pick<RadiationTrace, "grids" | "bits" | "dirs">): Int8Array[] {
  const nd = trace.dirs.count, W = Math.ceil(nd / 32), dv = trace.dirs.vectors;
  return trace.grids.map((g, gi) => {
    const out = new Int8Array(g.count).fill(1);
    if (g.kind === "ground") return out;
    const bits = trace.bits[gi], n = g.normals;
    for (let c = 0; c < g.count; c++) {
      let front = 0, back = 0;
      const nx = n[3 * c], ny = n[3 * c + 1], nz = n[3 * c + 2];
      for (let j = 0; j < nd; j++) {
        if (!(bits[c * W + (j >>> 5)] & (1 << (j & 31)))) continue;
        const dot = nx * dv[3 * j] + ny * dv[3 * j + 1] + nz * dv[3 * j + 2];
        if (dot > 0) front++; else if (dot < 0) back++;
      }
      if (back > front) out[c] = -1;
    }
    return out;
  });
}

/**
 * A wall or roof cell is hidden when its rays reach none of the 145 sky patches in front of its outer
 * side (skyExposure exactly 0): a party wall, an inner floor or wall of a closed model. Any visible
 * patch counts, however small its weight: the bottom of a courtyard of height/width 4 sees only one
 * to three near-zenith patches (about 0.5 % of an open wall's sky), and a share threshold (5 % was
 * tried) dropped the lower courtyard walls even at height/width 2. Known limit: a room behind glass
 * that lets the sun through (or an opening without glass) sees a few patches and still counts.
 */
export const isHidden = (exposure: number) => !(exposure > 0);

/**
 * How open each wall and roof cell is to the sky from its outer side (signs), 0..1: its sky view
 * factor over that of the same face in the open, i.e. the cosine- and solid-angle-weighted share of
 * the sky patches in front of that side that its rays reach (1 for an open wall or roof, 0 for a
 * party wall or an inner floor). Undersides (outward n_z < −0.5) have no sky in front of them and
 * are not judged (1); ground cells 1. Trees are not in the trace, so a wall behind a tree is not hidden.
 */
export function skyExposure(trace: Pick<RadiationTrace, "grids" | "bits" | "dirs">, signs: Int8Array[], solidAngle: ArrayLike<number>): Float32Array[] {
  const nd = trace.dirs.count, W = Math.ceil(nd / 32), dv = trace.dirs.vectors, n = trace.dirs.skyCount ?? nd;
  return trace.grids.map((g, gi) => {
    const out = new Float32Array(g.count).fill(1);
    if (g.kind === "ground") return out;
    const bits = trace.bits[gi], nn = g.normals, sg = signs[gi];
    for (let c = 0; c < g.count; c++) {
      const k = sg[c], nx = k * nn[3 * c], ny = k * nn[3 * c + 1], nz = k * nn[3 * c + 2];
      if (nz < -WALL_LIMIT) continue;
      let all = 0, seen = 0;
      for (let j = 0; j < n; j++) {
        const dot = nx * dv[3 * j] + ny * dv[3 * j + 1] + nz * dv[3 * j + 2];
        if (dot <= 0) continue;
        const w = dot * (solidAngle[j] ?? 1);
        all += w;
        if (bits[c * W + (j >>> 5)] & (1 << (j & 31))) seen += w;
      }
      out[c] = all > 0 ? seen / all : 0;
    }
    return out;
  });
}

/** Compass bearing (degrees clockwise from true north, 0-360) of a horizontal model direction. north: counter-clockwise from model +Y to north. */
export function bearing(x: number, y: number, northDeg: number): number {
  const a = (northDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const east = x * c + y * s, northC = -x * s + y * c;
  const b = (Math.atan2(east, northC) * 180) / Math.PI;
  return (b + 360) % 360;
}

/** Group of one cell from its outward normal. */
export function groupOf(nx: number, ny: number, nz: number, northDeg: number): GroupKey {
  if (nz > WALL_LIMIT) return "roof";
  if (nz < -WALL_LIMIT) return "down";
  return WALL_DIRS[Math.round(bearing(nx, ny, northDeg) / 45) % 8];
}

/** Group index of every cell (ground grids: "ground"; wall and roof cells that see no sky (isHidden): "hidden"). */
export function cellGroups(grids: AnalysisGrid[], signs: Int8Array[], northDeg: number, exposure?: Float32Array[]): Uint8Array[] {
  return grids.map((g, gi) => {
    const out = new Uint8Array(g.count);
    const gIdx = GROUP_INDEX.get("ground")!, hIdx = GROUP_INDEX.get("hidden")!;
    for (let c = 0; c < g.count; c++) {
      if (g.kind === "ground") { out[c] = gIdx; continue; }
      if (exposure && isHidden(exposure[gi][c])) { out[c] = hIdx; continue; }
      const k = signs[gi][c];
      out[c] = GROUP_INDEX.get(groupOf(k * g.normals[3 * c], k * g.normals[3 * c + 1], k * g.normals[3 * c + 2], northDeg))!;
    }
    return out;
  });
}

/** Area-weighted mean, min and max of each group. */
export function groupStats(grids: AnalysisGrid[], groups: Uint8Array[], values: Float32Array[]): GroupStats {
  const acc = GROUPS.map(() => ({ a: 0, s: 0, min: Infinity, max: -Infinity }));
  grids.forEach((g, gi) => {
    const v = values[gi], gr = groups[gi];
    for (let c = 0; c < g.count; c++) {
      const x = acc[gr[c]], a = g.areas[c];
      x.a += a; x.s += a * v[c];
      if (v[c] < x.min) x.min = v[c];
      if (v[c] > x.max) x.max = v[c];
    }
  });
  const out: GroupStats = {};
  GROUPS.forEach((k, i) => { const x = acc[i]; if (x.a > 0) out[k] = { area: x.a, mean: x.s / x.a, min: x.min, max: x.max }; });
  return out;
}

function areas(grids: AnalysisGrid[], groups: Uint8Array[]): Partial<Record<GroupKey, number>> {
  const out: Partial<Record<GroupKey, number>> = {};
  grids.forEach((g, gi) => { for (let c = 0; c < g.count; c++) { const k = GROUPS[groups[gi][c]]; out[k] = (out[k] ?? 0) + g.areas[c]; } });
  return out;
}

function mapOf(grids: AnalysisGrid[], groups: Uint8Array[], values: Float32Array[], legend: Legend & { ticks: number[] }, surfacesOnly = false): StudyMap {
  const keep = grids.map((g) => !surfacesOnly || g.kind !== "ground");
  const sel = <T>(a: T[]) => a.filter((_, i) => keep[i]);
  const s = gridStats(sel(grids), sel(values));
  return { values, legend, groups: groupStats(sel(grids), sel(groups), sel(values)), mean: s.mean, min: s.min, max: s.max, ...(surfacesOnly ? { surfacesOnly } : {}) };
}

/** Values of the surface grids only (the ground grids left out), in grid order. */
function surfaceValues(grids: AnalysisGrid[], values: Float32Array[]): Float32Array[] {
  return values.filter((_, i) => grids[i].kind !== "ground");
}

function merged(a: Float32Array[], b: Float32Array[]): Float32Array {
  const n = [...a, ...b].reduce((k, v) => k + v.length, 0);
  const out = new Float32Array(n);
  let o = 0;
  for (const v of [...a, ...b]) { out.set(v, o); o += v.length; }
  return out;
}

export interface StudyInput {
  model: THREE.Object3D;
  site: { lat: number; lon: number; tz: number };
  north: number;
  weather: EpwData;
  /** The viewport's scene radius (m), for the tools' automatic cell size. */
  sceneRadius: number;
  pool?: SunHoursPool;
  signal?: AbortSignal;
  onProgress?: (stage: StudyStage, f: number | null) => void;
}

/** Runs the whole study. Throws NoGeometryError when the model has nothing that blocks the sun or no cells to analyse. */
export async function runBuildingStudy(o: StudyInput): Promise<BuildingStudy> {
  const t0 = Date.now();
  const pool = o.pool ?? analysisPool();
  const P = o.onProgress ?? (() => {});
  const meshes = collectMeshInputs(o.model);
  if (!meshes.some((m) => m.blocker)) throw new NoGeometryError();
  P("grid", null);
  const cellSize = autoCellSize(o.sceneRadius);
  const prep = await pool.prepare({ meshes, cellSize, ground: true, groundZ: modelGroundZ(o.model) }, { signal: o.signal });
  const grids = prep.grids.filter((g) => g.count > 0);
  if (!grids.length || !grids.some((g) => g.kind === "surface")) throw new NoGeometryError();
  const S = STUDY;

  // Radiation first: its trace also decides each cell's outer side.
  P("radiation", 0);
  const skyOf = (period: Required<SkyPeriod>) => pool.call<SkyMatrix>("sky", { weather: o.weather, period, options: { density: S.density, groundReflectance: S.reflectance } }, { signal: o.signal });
  const skySummer = await skyOf(S.summer);
  const trace = await radiationTrace({ pool, grids, maxAbs: prep.maxAbs, patches: skySummer.patches, north: o.north, signal: o.signal, onProgress: (f) => P("radiation", 0.95 * f) });
  const skyWinter = await skyOf(S.winter);
  const rad = (sky: SkyMatrix, period: Required<SkyPeriod>) => radiationOnTrace({
    pool, trace, sky, weather: o.weather, period, density: S.density, reflectance: S.reflectance, part: "total", scale: 1, signal: o.signal,
  });
  const radS = await rad(skySummer, S.summer);
  const radW = await rad(skyWinter, S.winter);
  const signs = outwardSigns(trace);
  const exposure = skyExposure(trace, signs, skySummer.patches.solidAngle);
  const groups = cellGroups(grids, signs, o.north, exposure);
  P("radiation", 1);

  // Sun hours on the two solstices and the equinox, on the building's surfaces only (the ground
  // grid gets zeros: no sun-hours map, scale or figure reads it).
  const surf = grids.filter((g) => g.kind !== "ground");
  const withGround = (v: Float32Array[]) => { let i = 0; return grids.map((g) => (g.kind === "ground" ? new Float32Array(g.count) : v[i++])); };
  const sunOf = (d: { month: number; day: number }) => sunVectors({ lat: o.site.lat, lon: o.site.lon, tz: o.site.tz, northDeg: o.north },
    { startMonth: d.month, startDay: d.day, endMonth: d.month, endDay: d.day, startHour: 0, endHour: 23, timestep: S.timestep });
  const junS = await sunHoursOnGrids({ pool, grids: surf, maxAbs: prep.maxAbs, sun: sunOf(S.sunDays.jun), signal: o.signal, onProgress: (f) => P("sun", f / 3) });
  const marS = await sunHoursOnGrids({ pool, grids: surf, maxAbs: prep.maxAbs, sun: sunOf(S.sunDays.mar), signal: o.signal, onProgress: (f) => P("sun", (1 + f) / 3) });
  const decS = await sunHoursOnGrids({ pool, grids: surf, maxAbs: prep.maxAbs, sun: sunOf(S.sunDays.dec), signal: o.signal, onProgress: (f) => P("sun", (2 + f) / 3) });
  const [jun, mar, dec] = [junS, marS, decS].map((r) => ({ ...r, values: withGround(r.values) }));

  // Sky view factor.
  P("sky", 0);
  // Trees count as in the Sky view panel's default: crowns in leaf.
  const treeList = trees();
  const svf = await runSvf({
    pool, grids, north: o.north, measure: "svf", rays: S.svfRays, groundHeight: S.groundHeight, signal: o.signal,
    trees: treeList.length ? treeList : undefined, treeSeason: "leaf", onProgress: (f) => P("sky", f),
  });

  // Solar energy on the roofs: never fails the booklet (only a cancel stops it).
  P("solar", 0);
  // Only the exposed roof carries panels (not inner floors or other hidden up-facing cells).
  const roofI = GROUP_INDEX.get("roof")!;
  const roofMask = groups.map((gr) => Uint8Array.from(gr, (k) => (k === roofI ? 1 : 0)));
  const pv = await runSolarStudy({ pool, grids, maxAbs: prep.maxAbs, weather: o.weather, north: o.north, roofs: roofMask, signal: o.signal, onProgress: (f) => P("solar", f) });

  // Scales from the building's surfaces alone (the ground is not on these maps).
  const sunLegend = sunHoursLegend(merged([...junS.values, ...marS.values], decS.values), 6, paletteFor("sunHours"));
  // One scale for both seasons (and one for both days), so the colours compare across maps.
  const radMax = Math.max(gridStats(surf, surfaceValues(grids, radS)).max, gridStats(surf, surfaceValues(grids, radW)).max);
  const nr = niceRange(0, radMax > 0 ? radMax : 1, 6);
  const radLegend = { min: nr.min, max: nr.max, ticks: nr.ticks, palette: paletteFor("radiation"), zeroColor: null };
  const sv = niceRange(0, 1, 6);
  const svfLegend = { min: 0, max: 1, ticks: sv.ticks, palette: paletteFor("radiation") };
  return {
    grids, groups, exposure, area: areas(grids, groups), cellSize: grids[0].size, coarsened: grids.some((g) => g.coarsened), cells: grids.reduce((n, g) => n + g.count, 0),
    sunJun: mapOf(grids, groups, jun.values, sunLegend, true),
    sunMar: mapOf(grids, groups, mar.values, sunLegend, true),
    sunDec: mapOf(grids, groups, dec.values, sunLegend, true),
    radSummer: mapOf(grids, groups, radS, radLegend, true),
    radWinter: mapOf(grids, groups, radW, radLegend, true),
    svf: mapOf(grids, groups, svf, svfLegend),
    trees: jun.trees,
    rayOffset: Math.max(trace.rayOffset, jun.rayOffset, mar.rayOffset, dec.rayOffset),
    maxAbs: prep.maxAbs,
    north: o.north,
    pv,
    seconds: (Date.now() - t0) / 1000,
  };
}
