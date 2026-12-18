/**
 * Solar energy panel: photovoltaic yield (kWh/year) and solar hot-water
 * potential on the model's roofs and facades, with shading from the model.
 *
 * Steps of a run (all heavy work is in the analysis workers; src/solar/pvrun.ts):
 * 1. Climate: the site's built-in ERA5 typical year.
 * 2. Grids: analysis surfaces only (no ground), the same pool as Sun Hours and Radiation.
 * 3. runPv: hourly Perez sky, one ray per cell and sun hour, per-patch reflection
 *    loss, NOCT cell temperature, PVWatts DC chain, losses, inverter; or the
 *    collector curve for solar hot water. Unshaded tilt x azimuth sweep.
 * 4. The map shows kWh per m2 of surface or kWh per kWp; the summary box, the
 *    two charts and the CSV files come from the same result.
 */
import { gridErrorText } from "../griderror";
import * as THREE from "three";
import {
  analysisPool,
  isColorSetName,
  niceRange,
  legendRampCss,
  applyLegendRange, cleanLegendRange, DEFAULT_LEGEND_RANGE, type LegendRangeSetting,
  paletteFor,
  paletteRgb,
  rgbToHex,
  USER_COLORSETS,
  ZERO_GREY,
  type AnalysisGrid,
  type ColorSetName,
  type Legend,
  type SunHoursPool,
} from "../../analysis";
import { STACKED_FACES } from "../../analysis/context";
import { collectMeshInputs, drawGeometry, modelGroundZ } from "../../analysis/prepare";
import { loadBuiltinClimate } from "../../climate/builtin";
import { csvFileName, csvParts, type Cell } from "../../export/csv";
import { APP_VERSION, ERA5_CITATION, ERA5_CREDIT } from "../../export/credits";
import { pickSaveTarget } from "../../export/save";
import { fmt, t } from "../../i18n";
import { COLLECTORS, MODULES, PVWATTS_LOSSES, INVERTER, soilingLoss, type CollectorType, type Losses, type ModuleType, type SoilingPreset } from "../../solar/pvmodel";
import { optimumTilt } from "../../solar/pvtilt";
import { runPv, type PvRunResult, type PvStage } from "../../solar/pvrun";
import { resultMaterial } from "../../viewport/resultmaterial";
import { setProbe } from "../../viewport/probe";
import { onTreesChanged, treeState } from "../../urban/treestore";
import { clear, h } from "../dom";
import { ltr, unitSymbol, fromMetres, len, lenNum, toMetres } from "../lengths";
import { methodsLink } from "../methods";
import { legendRangeControl } from "../legendrange";
import type { TaskHandle } from "../progress";
import type { ResultExport } from "../results";
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "./index";

// ------------------------------------------------------------------ settings

export type PvMode = "pv" | "thermal";
export type SurfaceChoice = "roofs" | "roofsFacades" | "all";
export type PvView = "perArea" | "specific";
export type Cleaning = SoilingPreset | "custom";

export interface PvSettings {
  mode: PvMode;
  surfaces: SurfaceChoice;
  module: ModuleType;
  /** Racks on flat roofs; other surfaces stay flush. */
  racks: boolean;
  /** Rack tilt, degrees; null = the latitude's optimum. */
  tilt: number | null;
  /** Rack azimuth, degrees clockwise from north; null = towards the equator. */
  azimuth: number | null;
  cleaning: Cleaning;
  losses: Losses;
  dcAc: number;
  /** Module efficiency override (fraction, 0.05..0.5); null = the module type's. */
  efficiency: number | null;
  density: 1 | 2;
  /** Cell size, m; 0 = automatic. */
  cellSize: number;
  albedo: number;
  /** Reflectance of the roof under racks; null = the ground reflectance. */
  roofAlbedo: number | null;
  collector: CollectorType;
  /** Mean fluid temperature, °C; null = the collector type's. */
  tFluid: number | null;
  view: PvView;
  onlyUsable: boolean;
  /** Legend range of the result map (automatic by default). */
  legendRange: LegendRangeSetting;
}

const MODULE_TYPES: ModuleType[] = ["standard", "premium", "thinFilm"];
const COLLECTOR_TYPES: CollectorType[] = ["glazedFlatPlate", "evacuatedTube", "unglazed"];
const CLEANINGS: SoilingPreset[] = ["daily", "weekly", "monthly", "pvwatts"];
const LOSS_KEYS = Object.keys(PVWATTS_LOSSES) as (keyof Losses)[];

/** Defaults: Baghdad dust (cleaned monthly), PVWatts losses with shading 0 (Noor traces it). */
export function defaultSettings(): PvSettings {
  return {
    mode: "pv", surfaces: "roofs", module: "standard", racks: false, tilt: null, azimuth: null,
    cleaning: "monthly", losses: { ...PVWATTS_LOSSES, shading: 0, soiling: soilingLoss("monthly") },
    dcAc: INVERTER.dcAcRatio, efficiency: null, density: 1, cellSize: 0, albedo: 0.2, roofAlbedo: null,
    collector: "glazedFlatPlate", tFluid: null, view: "perArea", onlyUsable: false, legendRange: { ...DEFAULT_LEGEND_RANGE },
  };
}

const num = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
const numOrNull = (v: unknown, lo: number, hi: number): number | null =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null;
const oneOf = <V extends string>(v: unknown, list: readonly V[], fallback: V): V => (list.includes(v as V) ? (v as V) : fallback);

/** Saved settings (any version, any junk) to a complete valid PvSettings. */
export function cleanSettings(raw: unknown): PvSettings {
  const d = defaultSettings();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const cleaning = oneOf<Cleaning>(o.cleaning, [...CLEANINGS, "custom"], d.cleaning);
  const losses = { ...d.losses };
  const lo = o.losses && typeof o.losses === "object" ? (o.losses as Record<string, unknown>) : {};
  for (const k of LOSS_KEYS) losses[k] = num(lo[k], 0, 99, losses[k]);
  if (cleaning !== "custom" && !(o.losses && typeof (o.losses as Record<string, unknown>).soiling === "number")) losses.soiling = soilingLoss(cleaning);
  const az = numOrNull(o.azimuth, -720, 720);
  return {
    mode: oneOf(o.mode, ["pv", "thermal"] as const, d.mode),
    surfaces: oneOf(o.surfaces, ["roofs", "roofsFacades", "all"] as const, d.surfaces),
    module: oneOf(o.module, MODULE_TYPES, d.module),
    racks: o.racks === true,
    tilt: numOrNull(o.tilt, 0, 90),
    azimuth: az == null ? null : ((az % 360) + 360) % 360,
    cleaning, losses,
    dcAc: num(o.dcAc, 0.5, 3, d.dcAc),
    efficiency: numOrNull(o.efficiency, 0.05, 0.5),
    density: o.density === 2 ? 2 : 1,
    cellSize: num(o.cellSize, 0, 1000, 0),
    albedo: num(o.albedo, 0, 1, d.albedo),
    roofAlbedo: numOrNull(o.roofAlbedo, 0, 1),
    collector: oneOf(o.collector, COLLECTOR_TYPES, d.collector),
    tFluid: numOrNull(o.tFluid, -20, 150),
    view: oneOf(o.view, ["perArea", "specific"] as const, d.view),
    onlyUsable: o.onlyUsable === true,
    legendRange: cleanLegendRange(o.legendRange),
  };
}

// ------------------------------------------------------------------ pure helpers

export { optimumTilt };

/** Azimuth towards the equator, degrees clockwise from north (180 in the north, 0 in the south). */
export function defaultAzimuth(latitude: number): number {
  return latitude < 0 ? 0 : 180;
}

/**
 * Which cells may carry panels, per grid (1 = yes). Surface grids only.
 * "roofs": |nz| >= 0.5 (flat and sloped roofs; the sign does not matter, normals may be flipped).
 * "roofsFacades": roofs and walls (|nz| <= 0.3, within about 17° of vertical).
 * "all": every surface cell.
 */
export function eligibleMasks(grids: AnalysisGrid[], choice: SurfaceChoice): Uint8Array[] {
  return grids.map((g) => {
    const e = new Uint8Array(g.count);
    if (g.kind !== "surface") return e;
    for (let c = 0; c < g.count; c++) {
      const az = Math.abs(g.normals[3 * c + 2]);
      e[c] = choice === "all" || az >= 0.5 || (choice === "roofsFacades" && az <= 0.3) ? 1 : 0;
    }
    return e;
  });
}

/** Values to draw: the chosen view, with cells outside the system optionally dropped (NaN). */
export function displayValues(r: PvRunResult, view: PvView, onlyUsable: boolean): Float32Array[] {
  const src = view === "perArea" ? r.perArea : r.specific;
  return src.map((v, g) => {
    const out = Float32Array.from(v);
    if (onlyUsable) for (let c = 0; c < out.length; c++) if (!r.usable[g][c]) out[c] = NaN;
    return out;
  });
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fnum = (v: number, d = 0) => v.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });

/** Annual energy as text: kWh below 10 MWh, MWh above. */
export function energyText(kwh: number): string {
  return kwh >= 10000 ? `${fnum(kwh / 1000, 1)} MWh` : `${fnum(kwh)} kWh`;
}

/** Monthly bar chart as an SVG string (12 values; labels and titles in the UI language). */
export function monthlyChartSvg(values: ArrayLike<number>, labels: string[], titles: string[], unit: string): string {
  const W = 260, H = 130, L = 34, B = 18, T = 8, R = 4;
  const max = Math.max(1e-9, ...Array.from(values));
  const step = niceRange(0, max, 4);
  const top = step.max || max;
  const bw = (W - L - R) / 12;
  const y = (v: number) => T + (H - T - B) * (1 - v / top);
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" class="pv-svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" direction="ltr" aria-label="${esc(unit)}">`];
  for (const tk of step.ticks) {
    parts.push(`<line x1="${L}" x2="${W - R}" y1="${y(tk).toFixed(1)}" y2="${y(tk).toFixed(1)}" stroke="currentColor" stroke-opacity="0.15"/>`);
    parts.push(`<text x="${L - 3}" y="${(y(tk) + 3).toFixed(1)}" text-anchor="end" font-size="8" fill="currentColor">${fnum(tk)}</text>`);
  }
  for (let m = 0; m < 12; m++) {
    const v = values[m] ?? 0;
    const x = L + m * bw + 1.5;
    parts.push(`<rect x="${x.toFixed(1)}" y="${y(v).toFixed(1)}" width="${(bw - 3).toFixed(1)}" height="${Math.max(0, H - B - y(v)).toFixed(1)}" fill="var(--accent, #2f6fdb)"><title>${esc(titles[m])}: ${fnum(v)} ${esc(unit)}</title></rect>`);
    parts.push(`<text x="${(x + (bw - 3) / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle" font-size="8" fill="currentColor">${esc(labels[m])}</text>`);
  }
  parts.push("</svg>");
  return parts.join("");
}

/** Tilt x azimuth heat map of the unshaded sweep as an SVG string; the best cell is marked. */
export function sweepChartSvg(sweep: PvRunResult["sweep"], palette: ColorSetName, tiltLabel: string, azLabel: string, unit: string): string {
  const { tilts, azimuths, specific, best } = sweep;
  const W = 260, H = 190, L = 28, B = 28, T = 6, R = 6;
  const nA = azimuths.length, nT = tilts.length;
  const azStep = nA > 1 ? azimuths[1] - azimuths[0] : 10;
  const tStep = nT > 1 ? tilts[1] - tilts[0] : 5;
  let lo = Infinity, hi = -Infinity;
  for (const v of specific) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const span = hi - lo || 1;
  const cw = (W - L - R) / (360 / azStep), ch = (H - T - B) / (90 / tStep + 1);
  const X = (az: number) => L + (az / azStep) * cw;
  const Y = (tilt: number) => H - B - ((tilt / tStep) + 1) * ch;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" class="pv-svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" direction="ltr" aria-label="${esc(tiltLabel)} / ${esc(azLabel)}">`];
  for (let ti = 0; ti < nT; ti++) {
    for (let ai = 0; ai < nA; ai++) {
      const v = specific[ti * nA + ai];
      const fill = rgbToHex(paletteRgb((v - lo) / span, palette));
      parts.push(`<rect x="${X(azimuths[ai]).toFixed(1)}" y="${Y(tilts[ti]).toFixed(1)}" width="${(cw + 0.3).toFixed(1)}" height="${(ch + 0.3).toFixed(1)}" fill="${fill}"><title>${esc(tiltLabel)} ${tilts[ti]}°, ${esc(azLabel)} ${azimuths[ai]}°: ${fnum(v)} ${esc(unit)}</title></rect>`);
    }
  }
  for (const az of [0, 90, 180, 270, 360]) parts.push(`<text x="${X(az).toFixed(1)}" y="${H - B + 10}" text-anchor="middle" font-size="8" fill="currentColor">${az}</text>`);
  for (const tl of [0, 30, 60, 90]) parts.push(`<text x="${L - 3}" y="${(Y(tl) + ch / 2 + 3).toFixed(1)}" text-anchor="end" font-size="8" fill="currentColor">${tl}</text>`);
  parts.push(`<text x="${(L + (W - L - R) / 2).toFixed(1)}" y="${H - 3}" text-anchor="middle" font-size="8" fill="currentColor">${esc(azLabel)}</text>`);
  parts.push(`<text transform="translate(7 ${(T + (H - T - B) / 2).toFixed(1)}) rotate(-90)" text-anchor="middle" font-size="8" fill="currentColor">${esc(tiltLabel)}</text>`);
  const bx = X(best.azimuth) + cw / 2, by = Y(best.tilt) + ch / 2;
  parts.push(`<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="4" fill="none" stroke="#fff" stroke-width="2"/><circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="4" fill="none" stroke="#000" stroke-width="1"/>`);
  parts.push("</svg>");
  return parts.join("");
}

/** Hour of year (0-based) to month, day and hour of day (non-leap calendar, as the climate file). */
export function hourToDate(hoy: number): { month: number; day: number; hour: number } {
  let day = Math.floor(hoy / 24), m = 0;
  while (day >= MONTH_DAYS[m]) day -= MONTH_DAYS[m++];
  return { month: m + 1, day: day + 1, hour: hoy % 24 };
}

export const CELL_COLUMNS = ["grid", "cell", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", "poa_kwh_m2_year", "specific_kwh_per_kwp_or_m2_year", "per_area_kwh_m2_year", "usable"];
/**
 * hour_of_year counts from 1 (1 = the first hour of 1 January) and hour_of_day from 0 (0 = 00:00 to 01:00), as before.
 * record_start is the same hour as a clock time ("hh:00") so neither number has to be interpreted.
 * record_start is the last column so readers that go by position keep working.
 */
export const HOURLY_COLUMNS = ["hour_of_year", "month", "day", "hour_of_day", "output_kw", "record_start"];
const MONTH_COLUMNS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** Monthly yield per cell: the same unit as `specific_kwh_per_kwp_or_m2_year`, one column per month. */
export const MONTHLY_COLUMNS = ["grid", "cell", "usable", ...MONTH_COLUMNS.map((m) => `${m}_kwh_per_kwp_or_m2`), "year_kwh_per_kwp_or_m2"];

const rnd = (v: number, d: number): number | "" => (Number.isFinite(v) ? Number(v.toFixed(d)) : "");

/** One row per analysis cell (cells that took no part have empty yields). */
export function* cellRows(grids: AnalysisGrid[], r: PvRunResult): Generator<Cell[]> {
  for (let g = 0; g < grids.length; g++) {
    const gr = grids[g];
    for (let c = 0; c < gr.count; c++) {
      yield [
        g, c,
        rnd(gr.centroids[3 * c], 3), rnd(gr.centroids[3 * c + 1], 3), rnd(gr.centroids[3 * c + 2], 3),
        rnd(gr.normals[3 * c], 4), rnd(gr.normals[3 * c + 1], 4), rnd(gr.normals[3 * c + 2], 4),
        rnd(gr.areas[c], 4),
        rnd(r.poa[g][c], 1), rnd(r.specific[g][c], 1), rnd(r.perArea[g][c], 2), r.usable[g][c],
      ];
    }
  }
}

/** The 8760 hourly outputs (kW, AC for PV, heat for solar hot water). */
export function* hourlyRows(hourly: ArrayLike<number>): Generator<Cell[]> {
  for (let i = 0; i < hourly.length; i++) {
    const d = hourToDate(i);
    yield [i + 1, d.month, d.day, d.hour, rnd(hourly[i], 4), `${String(d.hour).padStart(2, "0")}:00`];
  }
}

/** One row per analysis cell: the 12 monthly yields (PvRunResult.monthly) and their sum. Cells that took no part are empty. */
export function* monthlyRows(grids: AnalysisGrid[], r: PvRunResult): Generator<Cell[]> {
  for (let g = 0; g < grids.length; g++) {
    for (let c = 0; c < grids[g].count; c++) {
      const vals: (number | "")[] = [];
      let sum = 0, ok = true;
      for (let m = 0; m < 12; m++) {
        const v = r.monthly[g][12 * c + m];
        if (!Number.isFinite(v)) ok = false; else sum += v;
        vals.push(rnd(v, 2));
      }
      yield [g, c, r.usable[g][c], ...vals, ok ? rnd(sum, 1) : ""];
    }
  }
}

// ------------------------------------------------------------------ the module

export const pvModule: AnalysisModule = {
  id: "pv",
  tab: "sun",
  title: () => t().pv.title,
  create: (host) => new PvPanel(host),
};

interface Result {
  grids: AnalysisGrid[];
  run: PvRunResult;
  /** Settings the run used. */
  used: PvSettings;
  climateLabel: string;
  size: number;
  coarsened: boolean;
  cells: number;
  eligible: number;
  rack: { tilt: number; azimuth: number } | null;
  /** What is on screen. */
  shown: Float32Array[];
  legend: Legend & { ticks: number[] };
  /** Trees in the run (U3). */
  trees: number;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

export class PvPanel implements AnalysisPanel {
  private s: PvSettings = defaultSettings();
  private result: Result | null = null;
  private running: AbortController | null = null;
  private task: TaskHandle | null = null;
  private stage = "";
  private progress = 0;
  private error: string | null = null;
  private message: { ok: boolean; text: string } | null = null;
  private active = true;
  private showResults = true;
  private advancedOpen = false;
  private smooth = localStorage.getItem("shams.smoothResults") !== "0";
  private colorSet: ColorSetName = (() => {
    const c = localStorage.getItem("shams.pvColours");
    return c && isColorSetName(c) ? c : paletteFor("radiation");
  })();
  private resultsRoot = new THREE.Group();
  private legendEl: HTMLElement;
  private pool: SunHoursPool | null = null;
  private drawToken = 0;
  private saving = false;
  private offTrees: () => void;

  constructor(private host: AnalysisHost) {
    this.resultsRoot.name = "pv-results";
    this.resultsRoot.userData.directDraw = true;
    host.viewport.scene.add(this.resultsRoot);
    this.legendEl = h("div", { class: "legend", hidden: true });
    host.viewport.container.parentElement?.append(this.legendEl);
    // Trees (U3) changed: the yields no longer match the scene.
    this.offTrees = onTreesChanged(() => {
      if (!this.running && !this.result) return;
      this.running?.abort();
      this.clearResults();
      this.host.rerenderPanel();
    });
  }

  // ---------------------------------------------------------------- AnalysisPanel

  /** A run is in progress on the model on screen. */
  isRunning(): boolean { return this.running !== null; }

  getSettings(): PvSettings {
    return { ...this.s, losses: { ...this.s.losses } };
  }

  applySettings(raw: unknown) {
    this.s = cleanSettings(raw);
  }

  onModelChange() {
    this.running?.abort();
    this.clearResults();
  }

  setActive(on: boolean) {
    this.active = on;
    this.applyVisibility();
    this.host.requestRender();
  }

  dispose() {
    this.offTrees();
    this.running?.abort();
    this.drawToken++;
    this.disposeMeshes();
    this.host.viewport.scene.remove(this.resultsRoot);
    this.legendEl.remove();
    this.task?.done();
    this.task = null;
    this.result = null;
  }

  headerLabel(): string | null { return this.result ? t().pv.periodYear : null; }

  /** Results in the common export form (src/ui/results.ts); null if none. */
  exportData(): ResultExport | null {
    const r = this.result;
    if (!r) return null;
    const T = t().pv;
    const S = T.sheet;
    const thermal = r.used.mode === "thermal";
    const unit = r.used.view === "perArea" ? "kWh/m²" : thermal ? "kWh/m²" : "kWh/kWp";
    const st = this.statsOf(r);
    const label = this.resultLabel(r);
    const colName = r.used.view === "perArea" ? (thermal ? "heat_kwh_per_m2_surface_year" : "ac_kwh_per_m2_surface_year") : thermal ? "heat_kwh_per_m2_collector_year" : "ac_kwh_per_kwp_year";
    return {
      kind: "pv",
      grids: r.grids, values: r.shown, legend: r.legend, stats: st,
      label, period: T.periodYear, root: this.resultsRoot, shown: this.showResults && this.active,
      legendTitle: this.legendTitle(r), zeroLabel: T.legendGrey, unit, decimals: 0, climateUsed: true,
      sunFormula: "noaa", colourSet: r.legend.palette ?? "original", rayOffset: 0.1,
      fileWord: T.fileWord,
      headline: this.headlineRows(r).slice(0, 5), // all but the inverter mean: the sheet's statistics box is small
      sheet: {
        title: S.title, map: S.map, stats: this.legendTitle(r), unitsValue: fmt(S.unitsValue, { r: unit, u: "{u}" }),
        method: fmt(thermal ? S.methodThermal : S.methodPv, { c: r.climateLabel, s: len(r.size), l: fnum(100 * r.run.lossFraction, 1), m: thermal ? T.collectorNames[r.used.collector] : T.moduleNames[r.used.module] }),
      },
      csv: {
        title: thermal ? "solar hot water: useful heat of collectors on analysis cells, one row per grid cell" : "photovoltaic: AC energy of panels on analysis cells, one row per grid cell",
        columns: ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", colName],
        digits: 1,
        comments: [
          `Climate file: ${r.climateLabel}; one typical year, 8760 hours, NOAA sun position, Perez all-weather sky on ${r.used.density === 2 ? 577 : 145} patches`,
          `System: ${thermal ? `collector ${r.used.collector}` : `module ${r.used.module}`}, ${r.rack ? `racks on flat roofs (tilt ${fnum(r.rack.tilt, 1)}, azimuth ${fnum(r.rack.azimuth, 0)} deg)` : "flush mounting"}; system losses ${fnum(100 * r.run.lossFraction, 1)} %`,
          `Trees: ${r.trees ? `${r.trees}, crowns filter the sun (each hour) and the sky by their transmittance, leafless in leaf-off months` : "none"}`,
          "Cells that took no part, or are hidden by Show only usable cells, are empty",
        ],
        normals: "Normals: unit vectors; the panel face is the face that sees more sky",
      },
    };
  }

  // ---------------------------------------------------------------- labels

  private legendTitle(r: Result): string {
    const T = t().pv;
    const thermal = r.used.mode === "thermal";
    return r.used.view === "perArea" ? (thermal ? T.legendHeatArea : T.legendPerArea) : thermal ? T.legendHeatSpecific : T.legendSpecific;
  }

  private resultLabel(r: Result): string {
    const T = t().pv;
    return `${r.used.mode === "thermal" ? T.modeThermal : T.modePv} · ${T.periodYear}`;
  }

  private statsOf(r: Result): ResultExport["stats"] {
    let min = Infinity, max = -Infinity, sum = 0, area = 0;
    r.grids.forEach((g, gi) => {
      const v = r.shown[gi];
      for (let c = 0; c < g.count; c++) {
        if (!Number.isFinite(v[c])) continue;
        if (v[c] < min) min = v[c];
        if (v[c] > max) max = v[c];
        sum += v[c] * g.areas[c];
        area += g.areas[c];
      }
    });
    if (!Number.isFinite(min)) { min = 0; max = 0; }
    return { min, max, mean: area ? sum / area : 0, cells: r.cells, size: r.size, coarsened: r.coarsened };
  }

  private autoCell(): number {
    const rad = this.host.viewport.sceneRadius;
    const raw = Math.min(Math.max(rad / 80, 0.25), 2.5);
    return Math.max(0.25, Math.round(raw * 4) / 4);
  }

  private lat(): number {
    return this.host.site().site.lat;
  }

  private changed() {
    this.host.markDirty();
  }

  // ---------------------------------------------------------------- panel

  render(el: HTMLElement) {
    const T = t().pv;
    if (!this.host.model()) {
      el.append(h("p", { class: "muted" }, T.needModel));
      return;
    }
    const busy = !!this.running;
    const s = this.s;
    const thermal = s.mode === "thermal";
    el.append(
      h("label", { class: "field" }, T.mode, this.selectEl(busy, s.mode, [["pv", T.modePv], ["thermal", T.modeThermal]] as [PvMode, string][], (v) => { s.mode = v; this.clearResults(); })),
      h("label", { class: "field" }, T.surfaces, this.selectEl(busy, s.surfaces, [["roofs", T.surfRoofs], ["roofsFacades", T.surfRoofsFacades], ["all", T.surfAll]] as [SurfaceChoice, string][], (v) => (s.surfaces = v))),
    );
    // Dust: PV modules and collector covers alike (collectors: on the optical efficiency only).
    const cleaningEl = [
      h("label", { class: "field" }, T.cleaning, this.selectEl(busy, s.cleaning, [
        ...CLEANINGS.map((c) => [c, fmt(T.cleaningNames[c], { p: fnum(soilingLoss(c), 1) })] as [Cleaning, string]),
        ...(s.cleaning === "custom" ? [["custom", fmt(T.cleaningNames.custom, { p: fnum(s.losses.soiling, 1) })] as [Cleaning, string]] : []),
      ], (v) => { s.cleaning = v; if (v !== "custom") s.losses.soiling = soilingLoss(v); })),
      h("p", { class: "muted small" }, thermal ? T.cleaningHintThermal : T.cleaningHint),
    ];
    if (!thermal) {
      el.append(
        h("label", { class: "field" }, T.module, this.selectEl(busy, s.module, MODULE_TYPES.map((m) => [m, T.moduleNames[m]] as [ModuleType, string]), (v) => (s.module = v))),
        ...cleaningEl,
      );
    } else {
      const c = COLLECTORS[s.collector];
      el.append(
        h("label", { class: "field" }, T.collector, this.selectEl(busy, s.collector, COLLECTOR_TYPES.map((k) => [k, T.collectorNames[k]] as [CollectorType, string]), (v) => (s.collector = v))),
        h("label", { class: "field" }, T.tFluid, this.numberEl(busy, s.tFluid, { min: -20, max: 150, step: 1, placeholder: `${T.auto} (${ltr(String(c.tFluid))})` }, (v) => (s.tFluid = v))),
        ...cleaningEl,
        h("p", { class: "muted small" }, T.collectorHint),
      );
    }
    // Mounting
    el.append(
      toggle(T.racks, s.racks, (v) => { s.racks = v; this.changed(); this.host.rerenderPanel(); }, busy),
    );
    if (s.racks) {
      el.append(
        h("label", { class: "field" }, T.tilt, this.numberEl(busy, s.tilt, { min: 0, max: 90, step: 1, placeholder: `${T.auto} (${ltr(fnum(optimumTilt(this.lat()), 1))})` }, (v) => (s.tilt = v))),
        h("label", { class: "field" }, T.azimuth, this.numberEl(busy, s.azimuth, { min: 0, max: 360, step: 5, placeholder: `${T.auto} (${ltr(String(defaultAzimuth(this.lat())))})` }, (v) => (s.azimuth = v == null ? null : v % 360))),
      );
    }
    el.append(h("p", { class: "muted small" }, s.racks ? T.racksHint : T.flushHint));
    if (this.result && !busy) {
      const best = this.result.run.sweep.best;
      el.append(h("button", {
        class: "btn wide", type: "button",
        onclick: () => { s.racks = true; s.tilt = Math.round(best.tilt); s.azimuth = best.azimuth; this.changed(); this.host.rerenderPanel(); },
      }, fmt(T.useBest, { v: Math.round(best.tilt) })));
    }

    el.append(this.advanced(busy), methodsLink("pv"));

    if (busy) {
      el.append(
        h("p", { class: "muted small pv-stage", role: "status" }, this.stage),
        h("div", { class: "progress" }, h("div", { class: "bar", style: `width:${Math.round(this.progress * 100)}%` })),
        h("button", { class: "btn wide", onclick: () => this.running?.abort() }, T.cancel),
      );
    } else {
      el.append(h("button", { class: "btn primary wide", onclick: () => void this.run() }, this.result ? T.rerun : T.run));
    }
    if (this.error) el.append(h("p", { class: "error" }, this.error));
    if (this.result) el.append(...this.resultsEl(this.result, busy));
  }

  private selectEl<V extends string | number>(busy: boolean, value: V, choices: [V, string][], f: (v: V) => void): HTMLElement {
    return h("select", {
      class: "rad-select", disabled: busy,
      onchange: (e: Event) => {
        const raw = (e.target as HTMLSelectElement).value;
        f((typeof value === "number" ? Number(raw) : raw) as V);
        this.changed();
        this.host.rerenderPanel();
      },
    }, ...choices.map(([v, label]) => h("option", { value: String(v), selected: v === value }, label)));
  }

  private numberEl(busy: boolean, value: number | null, o: { min?: number; max?: number; step?: number | string; placeholder?: string }, f: (v: number | null) => void): HTMLElement {
    return h("input", {
      type: "number", class: "num", disabled: busy, value: value == null ? "" : String(value), placeholder: o.placeholder ?? "",
      min: o.min != null ? String(o.min) : undefined, max: o.max != null ? String(o.max) : undefined, step: o.step != null ? String(o.step) : "any",
      onchange: (e: Event) => {
        const raw = (e.target as HTMLInputElement).value;
        const v = raw.trim() === "" ? null : Number(raw);
        f(v != null && Number.isFinite(v) ? Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, v)) : null);
        this.changed();
        this.host.rerenderPanel();
      },
    });
  }

  private advanced(busy: boolean): HTMLElement {
    const T = t().pv;
    const s = this.s;
    const d = h("details", { class: "pv-advanced" }, h("summary", {}, T.advanced));
    d.open = this.advancedOpen;
    d.addEventListener("toggle", () => { this.advancedOpen = d.open; });
    if (s.mode === "pv") {
      d.append(h("h4", {}, T.lossesTitle));
      for (const k of LOSS_KEYS) {
        d.append(h("label", { class: "field" }, T.lossNames[k], this.numberEl(busy, s.losses[k], { min: 0, max: 99, step: 0.5 }, (v) => {
          s.losses[k] = v ?? defaultSettings().losses[k]; // shading and soiling reset to Noor's defaults, not PVWatts' (shading is traced)
          if (k === "soiling") s.cleaning = "custom";
        })));
      }
      d.append(
        h("p", { class: "muted small" }, T.lossesHint),
        h("label", { class: "field" }, T.dcAc, this.numberEl(busy, s.dcAc, { min: 0.5, max: 3, step: 0.05 }, (v) => (s.dcAc = v ?? INVERTER.dcAcRatio))),
        h("label", { class: "field" }, T.efficiency, this.numberEl(busy, s.efficiency == null ? null : Number((s.efficiency * 100).toFixed(2)), { min: 5, max: 50, step: 0.5, placeholder: `${T.auto} (${ltr(fnum(MODULES[s.module].efficiency * 100, 0))})` }, (v) => (s.efficiency = v == null ? null : v / 100))),
      );
    }
    d.append(
      legendRangeControl(s.legendRange, this.result ? { min: 0, max: this.autoMax(this.result) } : null, (v) => { s.legendRange = v; this.changed(); if (this.result) this.refreshShown(); else this.host.rerenderPanel(); }, busy),
      h("label", { class: "field" }, T.sky, this.selectEl(busy, s.density, [[1, T.skyStandard], [2, T.skyHigh]] as [1 | 2, string][], (v) => (s.density = v))),
      h("label", { class: "field" }, fmt(T.cell, { u: unitSymbol() }), h("input", {
        type: "number", min: "0", step: String(fromMetres(0.25)), class: "num", disabled: busy,
        value: s.cellSize ? lenNum(s.cellSize).replace(/,/g, "") : "", placeholder: `${T.auto} (${ltr(len(this.autoCell()))})`,
        onchange: (e: Event) => {
          const v = toMetres(Number((e.target as HTMLInputElement).value));
          s.cellSize = Number.isFinite(v) && v > 0 ? v : 0;
          this.changed();
        },
      })),
      h("label", { class: "field" }, T.albedo, this.numberEl(busy, s.albedo, { min: 0, max: 1, step: 0.05 }, (v) => (s.albedo = v ?? 0.2))),
      ...(s.racks ? [h("label", { class: "field" }, T.roofAlbedo, this.numberEl(busy, s.roofAlbedo, { min: 0, max: 1, step: 0.05, placeholder: `${T.auto} (${ltr(fnum(s.albedo, 2))})` }, (v) => (s.roofAlbedo = v)))] : []),
    );
    return d;
  }

  /** The panel's headline results as [label, value] pairs (shown in the panel and printed on the PDF sheet). */
  private headlineRows(r: Result): [string, string][] {
    const T = t().pv;
    const sys = r.run.system;
    const th = r.run;
    return r.used.mode === "thermal"
      ? [
        [T.annualHeat, energyText(sys.annual)],
        [T.collectorArea, `${fnum(sys.area, 1)} m²`],
        [T.heatPerArea, sys.area > 0 ? `${fnum(sys.annual / sys.area)} kWh/m²` : "–"],
      ]
      : [
        [T.capacity, `${fnum(sys.kWp, 1)} kWp`],
        [T.panelArea, `${fnum(sys.area, 1)} m²`],
        [T.annualAc, energyText(sys.annual)],
        [T.specificYield, sys.kWp > 0 ? `${fnum(sys.specificYield)} kWh/kWp` : "–"],
        [T.lossesApplied, `${fnum(100 * th.lossFraction, 1)} %`],
        [T.inverterMean, `${fnum(100 * th.inverterMean, 1)} %`],
      ];
  }

  private resultsEl(r: Result, busy: boolean): HTMLElement[] {
    const T = t().pv;
    const sys = r.run.system;
    const thermal = r.used.mode === "thermal";
    const th = r.run;
    const out: HTMLElement[] = [h("h3", {}, T.results)];
    const rows: HTMLElement[] = this.headlineRows(r).map(([k, v]) => row(k, v));
    rows.push(
      row(T.usableCells, fmt(T.usableOf, { n: fnum(countUsable(r)), m: fnum(r.eligible) })),
      row(T.cells, `${fnum(r.cells)} · ${len(r.size)}`),
      row(T.time, `${fnum(th.seconds, 1)} s`),
      row(T.climate, r.climateLabel),
    );
    out.push(h("p", { class: "muted small" }, `${this.resultLabel(r)}${r.rack ? ` · ${fmt(T.racksUsed, { t: fnum(r.rack.tilt, 0), a: fnum(r.rack.azimuth, 0), g: fnum(100 * th.coverage.rack, 0) })}` : ""}`));
    out.push(h("table", { class: "kv" }, ...rows));
    if (r.trees) out.push(h("p", { class: "muted small" }, fmt(t().radiation.treesNote, { n: fnum(r.trees) })));
    if (sys.area <= 0) out.push(h("p", { class: "warn" }, T.noUsable));
    if (r.coarsened) out.push(h("p", { class: "warn" }, fmt(T.coarsened, { s: len(r.size) })));
    out.push(h("p", { class: "muted small" }, thermal ? T.noteThermal : T.note));

    const months = t().monthsShort, full = t().months;
    out.push(
      h("h4", {}, thermal ? T.chartMonthlyHeat : T.chartMonthly),
      h("div", { class: "pv-chart", innerHTML: monthlyChartSvg(sys.monthly, months, full, "kWh") }),
      h("h4", {}, thermal ? T.chartSweepHeat : T.chartSweep),
      h("div", { class: "pv-chart", innerHTML: sweepChartSvg(r.run.sweep, this.colorSet, T.tiltAxis, T.azimuthAxis, thermal ? "kWh/m²" : "kWh/kWp") }),
      h("p", { class: "muted small" }, fmt(T.sweepHint, { t: fnum(r.run.sweep.best.tilt), a: fnum(r.run.sweep.best.azimuth) })),
    );

    const sel = (value: string, choices: [string, string][], f: (v: string) => void) =>
      h("select", { class: "rad-select", onchange: (e: Event) => f((e.target as HTMLSelectElement).value) }, ...choices.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
    out.push(
      h("label", { class: "field" }, T.view, sel(this.s.view, [["perArea", thermal ? T.viewHeatArea : T.viewPerArea], ["specific", thermal ? T.viewHeatSpecific : T.viewSpecific]], (v) => {
        this.s.view = v as PvView; this.changed(); this.refreshShown();
      })),
      toggle(T.onlyUsable, this.s.onlyUsable, (v) => { this.s.onlyUsable = v; this.changed(); this.refreshShown(); }, false),
      h("p", { class: "muted small" }, T.usableNote),
      toggle(T.show, this.showResults, (on) => { this.showResults = on; this.applyVisibility(); this.host.requestRender(); }, false),
      h("label", { class: "field" }, T.colours,
        sel(r.legend.palette ?? "original", USER_COLORSETS.map((n) => [n, T.colourNames[n as keyof typeof T.colourNames] ?? n] as [string, string]), (c) => {
          if (isColorSetName(c)) { this.colorSet = c; localStorage.setItem("shams.pvColours", c); r.legend.palette = c; this.redraw(); this.host.rerenderPanel(); }
        })),
      toggle(T.smooth, this.smooth, (on) => { this.smooth = on; localStorage.setItem("shams.smoothResults", on ? "1" : "0"); this.redraw(); }, false),
      h("button", { class: "btn wide", disabled: busy || this.saving, onclick: () => void this.downloadCsv() }, T.downloadCsv),
    );
    if (this.message) out.push(h("p", { class: this.message.ok ? "export-done" : "error" }, h("bdi", {}, this.message.text)));
    out.push(h("button", { class: "btn wide", onclick: () => { this.clearResults(); this.host.rerenderPanel(); } }, T.clear));
    return out;
  }

  // ---------------------------------------------------------------- run

  private setStage(stage: string, progress: number | null) {
    this.stage = stage;
    this.task?.update(stage, progress);
    if (progress == null) return;
    this.progress = progress;
    const bar = document.querySelector(".panel .progress .bar") as HTMLElement | null;
    if (bar) bar.style.width = `${Math.round(progress * 100)}%`;
    const st = document.querySelector(".panel .pv-stage");
    if (st) st.textContent = stage;
  }

  async run() {
    const model = this.host.model();
    if (!model || this.running) return;
    const T = t().pv;
    const TT = t().tasks;
    const s = this.getSettings();
    this.error = null;
    this.message = null;
    const ctrl = new AbortController();
    this.running = ctrl;
    this.stage = T.stageClimate;
    this.progress = 0;
    this.host.rerenderPanel();
    this.task = this.host.startTask(T.task, { onCancel: () => ctrl.abort() });
    this.task.update(T.stageClimate, null);
    try {
      const { site, north, release } = this.host.site();
      const climate = await loadBuiltinClimate(site.id, release ?? undefined);
      if (ctrl.signal.aborted) throw abortErr();
      const pool = (this.pool ??= analysisPool());
      const size = s.cellSize || this.autoCell();
      this.setStage(T.stageGrid, 0.03);
      const meshes = collectMeshInputs(model);
      if (!meshes.some((m) => m.blocker)) throw new Error(T.noGeometry);
      const stageLabel = { blockers: TT.stageBlockers, grid: TT.stageGrid, ground: TT.stageGrid };
      const prep = await pool.prepare({ meshes, cellSize: size, ground: false, groundZ: modelGroundZ(model) }, { signal: ctrl.signal, onStage: (st) => this.setStage(stageLabel[st], null) });
      const grids = prep.grids;
      const surfaceCells = grids.reduce((n, g) => n + (g.kind === "surface" ? g.count : 0), 0);
      if (!surfaceCells) throw new Error(T.noAnalysis);
      const eligible = eligibleMasks(grids, s.surfaces);
      const eligibleN = eligible.reduce((n, e) => n + e.reduce((a, b) => a + b, 0), 0);
      if (!eligibleN) throw new Error(T.noEligible);
      const rack = s.racks ? { tilt: s.tilt ?? Math.round(optimumTilt(site.lat) * 10) / 10, azimuth: s.azimuth ?? defaultAzimuth(site.lat) } : undefined;
      const thermal = s.mode === "thermal";
      const e = climate.data;
      const weather = { location: e.location, dni: e.dni, dhi: e.dhi, ghi: e.ghi, dryBulb: e.dryBulb, windSpeed: e.windSpeed };
      // Stage -> share of the bar: setup, sky rays, sun rays, yield, sweep.
      const share: Record<PvStage, [number, number, string]> = {
        setup: [0.05, 0.05, T.stageSetup], sky: [0.1, 0.3, T.stageSky], sun: [0.4, 0.35, T.stageSun], yield: [0.75, 0.2, T.stageYield], sweep: [0.95, 0.05, T.stageSweep],
      };
      const run = await runPv({
        pool, grids, eligible, weather, north, maxAbs: prep.maxAbs, density: s.density, albedo: s.albedo, roofAlbedo: s.roofAlbedo ?? undefined, panelFilter: s.surfaces, mode: s.mode,
        module: s.module, efficiency: !thermal && s.efficiency != null ? s.efficiency : undefined,
        // Flush cells are roof-mounted whether or not racks are on; rack cells use the open-rack T_NOCT in the kernel.
        mounting: "roofMount", rack,
        losses: s.losses, dcAcRatio: s.dcAc, collectorType: s.collector, tFluid: thermal && s.tFluid != null ? s.tFluid : undefined,
        trees: treeState().trees, leafOffMonths: treeState().leafOffMonths,
        signal: ctrl.signal,
        onProgress: (st, f) => { const [a, w, label] = share[st]; this.setStage(label, a + w * f); },
      });
      if (ctrl.signal.aborted) throw abortErr();
      const result: Result = {
        grids, run, used: s, climateLabel: climate.label, size: grids[0].size, coarsened: grids.some((g) => g.coarsened),
        cells: grids.reduce((n, g) => n + g.count, 0), eligible: eligibleN - run.excluded, rack: rack ?? null,
        shown: [], legend: { min: 0, max: 1, ticks: [0, 1], palette: this.colorSet, zeroColor: ZERO_GREY }, trees: treeState().trees.length,
      };
      this.result = result;
      this.refreshValues(result);
      this.setStage(TT.stageColours, null);
      await this.draw(ctrl.signal);
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") this.error = (err as Error)?.message === STACKED_FACES ? t().radiation.stackedFaces : gridErrorText((err as Error)?.message) ?? (err as Error)?.message ?? String(err);
    } finally {
      this.task?.done();
      this.task = null;
      this.running = null;
      this.host.rerenderPanel();
    }
  }

  // ---------------------------------------------------------------- drawing

  /** Top of the automatic legend of what is shown. */
  private autoMax(r: Result): number {
    let max = 0;
    for (const v of r.shown) for (let i = 0; i < v.length; i++) if (v[i] > max) max = v[i];
    return niceRange(0, max > 0 ? max : 1, 6).max;
  }

  /** Shown values and legend from the view toggles. */
  private refreshValues(r: Result) {
    r.used = { ...r.used, view: this.s.view, onlyUsable: this.s.onlyUsable };
    r.shown = displayValues(r.run, this.s.view, this.s.onlyUsable);
    let max = 0;
    for (const v of r.shown) for (let i = 0; i < v.length; i++) if (v[i] > max) max = v[i];
    const nr = niceRange(0, max > 0 ? max : 1, 6);
    r.legend = applyLegendRange({ min: 0, max: nr.max, ticks: nr.ticks, palette: r.legend.palette ?? this.colorSet, zeroColor: ZERO_GREY }, this.s.legendRange);
  }

  private refreshShown() {
    const r = this.result;
    if (!r) return;
    this.refreshValues(r);
    this.redraw();
    this.host.rerenderPanel();
  }

  private clearResults() {
    this.result = null;
    this.message = null;
    this.drawToken++;
    this.disposeMeshes();
    this.legendEl.hidden = true;
    this.host.requestRender();
  }

  private disposeMeshes() {
    this.resultsRoot.traverse((o) => {
      (o as THREE.Mesh).geometry?.dispose();
      ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose?.();
    });
    this.resultsRoot.clear();
  }

  private applyVisibility() {
    this.resultsRoot.visible = this.showResults && this.active;
    this.legendEl.hidden = !this.result || !this.showResults || !this.active;
  }

  private redraw() {
    this.draw().catch((e) => {
      if ((e as Error)?.name === "AbortError") return;
      this.error = (e as Error)?.message ?? String(e);
      this.host.rerenderPanel();
    });
  }

  /** Result meshes; arrays are made in a worker. Hidden and non-eligible cells (NaN) get 0 and the grey of "zero". */
  private async draw(signal?: AbortSignal) {
    const r = this.result;
    if (!r) return;
    const pool = (this.pool ??= analysisPool());
    const token = ++this.drawToken;
    let anyHidden = false;
    const vals = r.shown.map((v) => {
      const o = new Float32Array(v.length);
      for (let i = 0; i < v.length; i++) { if (Number.isFinite(v[i])) o[i] = v[i]; else anyHidden = true; }
      return o;
    });
    // Smoothing would blend the grey cells into their neighbours.
    const arrays = await pool.draw(r.grids, vals, this.smooth && !anyHidden, { signal });
    if (token !== this.drawToken || r !== this.result) return;
    this.disposeMeshes();
    r.grids.forEach((g, i) => {
      const mesh = new THREE.Mesh(drawGeometry(arrays[i]), resultMaterial(r.legend));
      mesh.userData.noAO = true;
      setProbe(mesh, { grid: g, read: (c) => this.probeCell(r, i, c) });
      this.resultsRoot.add(mesh);
    });
    this.applyVisibility();
    this.renderLegend();
    this.host.requestRender();
  }

  /** Value probe: the cell's yield as shown, and the sun on its panel plane. */
  private probeCell(r: Result, gi: number, c: number) {
    const L = t();
    const thermal = r.used.mode === "thermal";
    const unit = r.used.view === "perArea" ? "kWh/m²" : thermal ? "kWh/m²" : "kWh/kWp";
    const v = r.shown[gi][c];
    const poa = r.run.poa[gi]?.[c];
    const rows: [string, string][] = [];
    if (Number.isFinite(poa)) rows.push([L.probe.poa, `${poa.toLocaleString("en-US", { maximumFractionDigits: 0 })} kWh/m²`]);
    if (!Number.isFinite(v)) return rows.length ? { title: this.legendTitle(r), value: "—", rows, note: L.probe.notUsed } : null;
    return { title: this.legendTitle(r), value: `${v.toLocaleString("en-US", { maximumFractionDigits: 0 })} ${unit}`, rows };
  }

  private renderLegend() {
    const r = this.result;
    const el = this.legendEl;
    clear(el);
    if (!r) { el.hidden = true; return; }
    const L = r.legend;
    el.hidden = !this.showResults || !this.active;
    el.append(
      h("div", { class: "legend-title" }, this.legendTitle(r)),
      h("div", { class: "legend-sub" }, this.resultLabel(r)),
      h("div", { class: "legend-body", dir: "ltr" },
        h("div", { class: "legend-ramp", style: `background:${legendRampCss({ ...L, palette: L.palette ?? "original" })}` }),
        h("div", { class: "legend-ticks" }, ...[...L.ticks].reverse().map((v) => h("span", {}, v.toLocaleString("en-US")))),
      ),
      h("div", { class: "legend-zero" }, h("span", { class: "swatch" }), t().pv.legendGrey),
    );
  }

  // ---------------------------------------------------------------- CSV

  /** Two files: the cells (poa, yields, usable) and the 8760 hourly outputs. */
  private async downloadCsv() {
    const r = this.result;
    if (!r || this.saving) return;
    const T = t().pv;
    this.saving = true;
    this.message = null;
    this.host.rerenderPanel();
    try {
      const { site, north, release } = this.host.site();
      const thermal = r.used.mode === "thermal";
      const rep = this.host.model()?.userData.report as { fileName?: string } | undefined;
      const pname = this.host.services.projectName?.() ?? "";
      const head = [
        `Noor ${APP_VERSION} - ${thermal ? "solar hot water" : "photovoltaic"} yield`,
        `Project: ${pname || "-"}`,
        `Model file: ${rep?.fileName ?? "-"}`,
        `Model SHA-256: ${this.host.services.modelSha?.() ?? "not available"}`,
        `Site: ${site.name.en}, lat ${site.lat.toFixed(4)}, lon ${site.lon.toFixed(4)}, UTC+${site.tz}, north angle ${north} deg`,
        `Climate file: ${r.climateLabel}${release ? ` (release ${release})` : ""}`,
        `Surfaces: ${r.used.surfaces}; ${thermal ? `collector ${r.used.collector}` : `module ${r.used.module}`}; ${r.rack ? `racks on flat roofs, tilt ${fnum(r.rack.tilt, 1)} deg, azimuth ${fnum(r.rack.azimuth, 0)} deg` : "flush mounting"}`,
        thermal
          ? `Dust on the collector cover ${fnum(r.used.losses.soiling, 1)} % of its transmission (optical efficiency only); no other system losses`
          : `System losses ${fnum(100 * r.run.lossFraction, 1)} % (${LOSS_KEYS.map((k) => `${k} ${fnum(r.used.losses[k], 1)}`).join(", ")}); inverter mean efficiency ${fnum(100 * r.run.inverterMean, 1)} %`,
        thermal
          ? "Estimate: dust on the cover and heat losses at the chosen water temperature included; shading from the model; no storage or hot-water use; typical-year uncertainty of the order of +/-10 %"
          : "Estimate: dust, heat and inverter losses included; shading from the model; no snow; typical-year uncertainty of the order of +/-10 % (NREL PVWatts)",
        "Dust loss: one Baghdad measurement campaign (Saidan et al. 2016; season and tilt not stated), scales almost one-to-one with the result",
        ERA5_CREDIT, ERA5_CITATION,
      ];
      const between = async () => { await tick(); };
      const cells = await pickSaveTarget(csvFileName(pname, T.fileCells), { name: "CSV", ext: "csv" }, T.saveTitle);
      if (!cells) return;
      const cellComments = [...head, "One row per grid cell. poa = plane-of-array irradiance before reflection; specific = kWh per kWp (PV) or per m2 of aperture (hot water); per_area = kWh per m2 of surface; usable = reaches 80 % of the best unshaded yield", "Coordinates: metres, Noor model axes", `Exported: ${new Date().toISOString()}`];
      await cells.write(new Blob((await csvParts(cellComments, CELL_COLUMNS, cellRows(r.grids, r.run), between)) as BlobPart[], { type: "text/csv;charset=utf-8" }));
      const hourly = await pickSaveTarget(csvFileName(pname, T.fileHourly), { name: "CSV", ext: "csv" }, T.saveTitle);
      let text = cells.label;
      if (hourly) {
        const hc = [...head, `Hourly ${thermal ? "useful heat" : "AC output"} of the whole system, kW. hour_of_year counts from 1 (1 = 00:00 to 01:00 on 1 January); hour_of_day counts from 0 (0 = 00:00 to 01:00); record_start is that hour as a clock time. Local standard time`, `Exported: ${new Date().toISOString()}`];
        await hourly.write(new Blob((await csvParts(hc, HOURLY_COLUMNS, hourlyRows(r.run.system.hourly), between)) as BlobPart[], { type: "text/csv;charset=utf-8" }));
        text = `${cells.label}, ${hourly.label}`;
      }
      const monthly = await pickSaveTarget(csvFileName(pname, T.fileMonthly), { name: "CSV", ext: "csv" }, T.saveTitle);
      if (monthly) {
        const mc = [...head, `Monthly yield per grid cell, in the unit of specific_kwh_per_kwp_or_m2_year (kWh per kWp for PV, kWh per m2 of aperture for hot water); month columns jan to dec, year = their sum; usable = reaches 80 % of the best unshaded yield`, `Exported: ${new Date().toISOString()}`];
        await monthly.write(new Blob((await csvParts(mc, MONTHLY_COLUMNS, monthlyRows(r.grids, r.run), between)) as BlobPart[], { type: "text/csv;charset=utf-8" }));
        text = `${text}, ${monthly.label}`;
      }
      this.message = { ok: true, text: fmt(T.saved, { f: text }) };
    } catch (e) {
      this.message = { ok: false, text: fmt(T.saveFailed, { e: (e as Error)?.message ?? String(e) }) };
    } finally {
      this.saving = false;
      this.host.rerenderPanel();
    }
  }
}

function countUsable(r: Result): number {
  let n = 0;
  for (const u of r.run.usable) for (let i = 0; i < u.length; i++) n += u[i];
  return n;
}

function row(k: string, v: string) {
  return h("tr", {}, h("th", {}, k), h("td", {}, h("bdi", { dir: "ltr" }, v)));
}
function toggle(label: string, value: boolean, set: (v: boolean) => void, disabled: boolean) {
  return h("label", { class: "toggle" },
    h("input", { type: "checkbox", checked: value, disabled, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }),
    label);
}
const abortErr = () => new DOMException("Solar run cancelled", "AbortError");
