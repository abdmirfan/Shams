/**
 * The booklet's solar-energy study: the Solar energy tool's own PV engine (src/solar/pvrun.ts
 * runPv) run once on the roofs of the booklet's study grid, with the tool's default settings
 * (src/ui/analyses/pv.ts defaultSettings) except that the tool's rack option is on, as panels on
 * Iraqi flat roofs are mounted: flat roofs (slope <= 10°) carry rows tilted at the tool's default
 * tilt (pvtilt.ts optimumTilt of the site latitude) facing the equator (defaultAzimuth), spaced so
 * they do not shade each other at noon on 21 December (pvrun.ts rackCoverage); the row-to-row
 * shade at other hours and the roof's reflection (the ground reflectance, 0.2) are computed by the
 * engine, rack cells open-rack mounted. Sloped roofs keep panels flush. Standard modules (19 % at
 * STC), PVWatts losses with shading 0 (Noor traces it) and dust cleaned monthly, DC/AC ratio 1.2,
 * 145 sky patches, trees in the scene counted. The system is every roof cell that reaches 80 % of
 * the best unshaded yield (the tool's "usable" rule). No calculation of its own beyond sums of the
 * run's result.
 *
 * Never fails the booklet: no roofs or a failed run give null (a cancel is thrown on).
 */
import { niceRange, paletteFor, type AnalysisGrid, type SunHoursPool } from "../../analysis";
import { ZERO_GREY } from "../../analysis/colors";
import type { EpwData } from "../../climate/epw";
import { MODULES } from "../../solar/pvmodel";
import { runPv } from "../../solar/pvrun";
import { optimumTilt } from "../../solar/pvtilt";
import { defaultAzimuth, defaultSettings, eligibleMasks } from "../../ui/analyses/pv";
import { treeState } from "../../urban/treestore";
import type { StudyMap } from "./building";

/** The fixed settings of the booklet's PV run (printed on the methods page). */
export const SOLAR = (() => {
  const d = defaultSettings();
  return {
    surfaces: "roofs" as const,
    module: d.module,
    efficiency: MODULES[d.module].efficiency,
    losses: d.losses,
    dcAc: d.dcAc,
    albedo: d.albedo,
    density: d.density,
    /** Racks on flat roofs (the tool's option, its default tilt and direction for the site). */
    racks: true,
    /** Share of the best unshaded yield a cell must reach to carry panels (pvrun.ts, research spec U9). */
    usableShare: 0.8,
  };
})();

export interface SolarStudy {
  /** kWh of AC electricity per m² of roof per year, per cell; cells that carry no panels: 0 (grey). */
  map: StudyMap;
  /** Roof area that may carry panels (exposed cells facing up within 60° of vertical, building.ts), m². */
  roofArea: number;
  /** AC electricity per year if every roof cell carried panels, kWh (shaded cells included). */
  allRoofKWh: number;
  /** Of it, the roof area reaching the usable share (the system), m². */
  usableArea: number;
  /** Module area on that roof area (racks: the rows' ground coverage ratio of it), m². */
  panelArea: number;
  /** The rows on flat roofs: tilt and azimuth (clockwise from true north), degrees, and the share of the roof they cover; null without racks. */
  rack: { tilt: number; azimuth: number; gcr: number } | null;
  kWp: number;
  /** AC electricity per year, kWh. */
  annual: number;
  /** AC electricity per month, kWh (12). */
  monthly: number[];
  /** kWh per kWp per year. */
  specific: number;
  /** Best unshaded orientation of the sweep (tilt, azimuth clockwise from north, kWh/kWp). */
  best: { tilt: number; azimuth: number; specific: number };
  /** Total system losses used (fraction) and the dust share of them, %. */
  lossFraction: number;
  soilingPct: number;
}

const abortLike = (e: unknown) => (e as Error)?.name === "AbortError";

export async function runSolarStudy(o: {
  pool: SunHoursPool; grids: AnalysisGrid[]; maxAbs: number; weather: EpwData; north: number;
  /** Per grid and cell, 1 = may carry panels (the study's exposed roof, building.ts); unset: every roof cell. */
  roofs?: Uint8Array[];
  signal?: AbortSignal; onProgress?: (f: number) => void;
}): Promise<SolarStudy | null> {
  const eligible = eligibleMasks(o.grids, SOLAR.surfaces);
  if (o.roofs) eligible.forEach((e, gi) => { for (let c = 0; c < e.length; c++) if (!o.roofs![gi]?.[c]) e[c] = 0; });
  if (!eligible.some((e) => e.some((v) => v))) return null;
  const w = o.weather;
  try {
    const ts = treeState();
    const lat = w.location.lat;
    const rack = SOLAR.racks ? { tilt: Math.round(optimumTilt(lat) * 10) / 10, azimuth: defaultAzimuth(lat) } : undefined;
    const run = await runPv({
      pool: o.pool, grids: o.grids, eligible, north: o.north, maxAbs: o.maxAbs,
      weather: { location: w.location, dni: w.dni, dhi: w.dhi, ghi: w.ghi, dryBulb: w.dryBulb, windSpeed: w.windSpeed },
      density: SOLAR.density, albedo: SOLAR.albedo, panelFilter: SOLAR.surfaces, mode: "pv", module: SOLAR.module,
      mounting: "roofMount", rack, losses: SOLAR.losses, dcAcRatio: SOLAR.dcAc,
      trees: ts.trees.length ? ts.trees : undefined, leafOffMonths: ts.leafOffMonths,
      signal: o.signal,
      onProgress: (st, f) => o.onProgress?.(({ setup: 0, sky: 0.1, sun: 0.4, yield: 0.75, sweep: 0.95 }[st]) + f * ({ setup: 0.1, sky: 0.3, sun: 0.35, yield: 0.2, sweep: 0.05 }[st])),
    });
    let roofArea = 0, usableArea = 0, max = 0, sum = 0, min = Infinity;
    const values = run.perArea.map((v, gi) => {
      const out = new Float32Array(v.length);
      const g = o.grids[gi];
      for (let c = 0; c < v.length; c++) {
        if (!Number.isFinite(v[c])) continue;
        out[c] = v[c];
        roofArea += g.areas[c]; sum += g.areas[c] * v[c];
        if (run.usable[gi][c]) usableArea += g.areas[c];
        if (v[c] > max) max = v[c];
        if (v[c] < min) min = v[c];
      }
      return out;
    });
    if (roofArea <= 0) return null;
    const nr = niceRange(0, max > 0 ? max : 1, 6);
    const map: StudyMap = {
      values, groups: {}, mean: sum / roofArea, min: Number.isFinite(min) ? min : 0, max,
      legend: { min: nr.min, max: nr.max, ticks: nr.ticks, palette: paletteFor("radiation"), zeroColor: ZERO_GREY },
    };
    const s = run.system;
    return {
      map, roofArea, allRoofKWh: sum, usableArea, panelArea: s.area,
      rack: rack ? { ...rack, gcr: run.coverage.rack } : null,
      kWp: s.kWp, annual: s.annual, monthly: [...s.monthly], specific: s.specificYield,
      best: { tilt: run.sweep.best.tilt, azimuth: run.sweep.best.azimuth, specific: run.sweep.best.specific },
      lossFraction: run.lossFraction, soilingPct: SOLAR.losses.soiling,
    };
  } catch (e) {
    if (abortLike(e) || o.signal?.aborted) throw e;
    console.warn("booklet: the solar energy run failed", e);
    return null;
  }
}
