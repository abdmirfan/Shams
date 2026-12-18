/**
 * Sky view panel (urban track U2): sky view factor (SVF) or sky exposure on
 * the analysis surfaces and/or a ground grid, and the street canyon tool.
 *
 * Surfaces and ground: the equal-solid-angle hemisphere of src/urban/svf.ts,
 * rays traced in the analysis workers (same pool as Sun Hours). Ground cells
 * are evaluated at pedestrian height (1.1 m) by default.
 *
 * Street canyon: two clicked ground points define the street axis; walls and
 * their heights are traced on the main thread in short slices (canyon.ts),
 * then SVF and the summer sun hours at the samples run in the workers.
 */
import { ltr } from "../lengths";
import { gridErrorText } from "../griderror";
import * as THREE from "three";
import { engineErrorText } from "../../engines/errors";
import {
  analysisPool, isColorSetName, niceRange, paletteFor, sunVectors, USER_COLORSETS, type AnalysisGrid, type ColorSetName, type Legend, type SunHoursPool,
} from "../../analysis";
import { STACKED_FACES } from "../../analysis/context";
import { collectMeshInputs, drawGeometry, modelGroundZ } from "../../analysis/prepare";
import type { Cell } from "../../export/csv";
import { fmt, lang, t } from "../../i18n";
import { runSvf, SVF_RAYS, type SkyMeasure } from "../../urban/svf";
import { onTreesChanged, trees } from "../../urban/treestore";
import { resultMaterial } from "../../viewport/resultmaterial";
import { setProbe } from "../../viewport/probe";
import { h } from "../dom";
import { methodsLink } from "../methods";
import type { TaskHandle } from "../progress";
import type { ResultExport } from "../results";
import {
  canyonMeans, canyonSamples, canyonSketchSvg, EYE_HEIGHT, modelCast, traceCanyon, type Cast, type CanyonMeans, type CanyonSample, type CanyonTrace,
} from "./canyon";
import { disposeOverlay, GroundPicker, polylineOverlay, type XY } from "./groundpick";
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "./index";
import {
  abortErr, bool, drawLegend, fnum, modelMinZ, num, numberEl, oneOf, oneOfNum, rnd, row, saveCsv, selectEl, Slicer, tickLabels, toggle,
} from "./urbancommon";

// ------------------------------------------------------------------ settings

export const RAY_CHOICES = [1024, 2048, 4096] as const;
export const GROUND_HEIGHTS = [1.1, 0] as const;
/** Summer period of the canyon tool: 21 July, 10:00 to 17:00 (hours 10..16 as Sun Hours counts them), every 15 minutes. */
export const CANYON_SUN = { startMonth: 7, startDay: 21, endMonth: 7, endDay: 21, startHour: 10, endHour: 16, timestep: 4 as const };

export interface SkySettings {
  measure: SkyMeasure;
  surfaces: boolean;
  ground: boolean;
  /** Height above the ground of the ground cells (m): 1.1 pedestrian, 0 at the ground. */
  groundHeight: number;
  rays: number;
  /** Cell size, m; 0 = automatic. */
  cellSize: number;
  /** The street canyon's centre line (two ground points, model axes), saved with the project; null = none. */
  line: [XY, XY] | null;
  /** Trees (U3): crowns in leaf, or deciduous crowns leafless. */
  treeSeason: "leaf" | "bare";
}

export function defaultSkySettings(): SkySettings {
  return { measure: "svf", surfaces: true, ground: true, groundHeight: 1.1, rays: SVF_RAYS, cellSize: 0, line: null, treeSeason: "leaf" };
}

/** Saved settings (any version, any junk) to a complete valid SkySettings. */
export function cleanSkySettings(raw: unknown): SkySettings {
  const d = defaultSkySettings();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const s: SkySettings = {
    measure: oneOf(o.measure, ["svf", "exposure"] as const, d.measure),
    surfaces: bool(o.surfaces, d.surfaces),
    ground: bool(o.ground, d.ground),
    groundHeight: num(o.groundHeight, 0, 3, d.groundHeight),
    rays: oneOfNum(o.rays, RAY_CHOICES, d.rays as 2048),
    cellSize: num(o.cellSize, 0, 1000, 0),
    line: cleanLine(o.line),
    treeSeason: oneOf(o.treeSeason, ["leaf", "bare"] as const, d.treeSeason),
  };
  if (!s.surfaces && !s.ground) s.surfaces = true;
  return s;
}

/** Two distinct finite ground points, or null. */
function cleanLine(v: unknown): [XY, XY] | null {
  if (!Array.isArray(v) || v.length !== 2) return null;
  const pt = (p: unknown): XY | null =>
    Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number" && Number.isFinite(p[0]) && Number.isFinite(p[1]) ? [p[0], p[1]] : null;
  const a = pt(v[0]), b = pt(v[1]);
  return a && b && (a[0] !== b[0] || a[1] !== b[1]) ? [a, b] : null;
}

// ------------------------------------------------------------------ result helpers

export interface SetStats { kind: "surface" | "ground"; cells: number; area: number; mean: number; min: number; max: number }

/** Area-weighted mean, min and max per kind of grid (surfaces, ground). */
export function setStats(grids: AnalysisGrid[], values: Float32Array[]): SetStats[] {
  const out: SetStats[] = [];
  for (const kind of ["surface", "ground"] as const) {
    let cells = 0, area = 0, sum = 0, min = Infinity, max = -Infinity;
    grids.forEach((g, gi) => {
      if (g.kind !== kind) return;
      const v = values[gi];
      for (let c = 0; c < g.count; c++) {
        if (!Number.isFinite(v[c])) continue;
        cells++;
        area += g.areas[c];
        sum += v[c] * g.areas[c];
        if (v[c] < min) min = v[c];
        if (v[c] > max) max = v[c];
      }
    });
    if (cells) out.push({ kind, cells, area, mean: area > 0 ? sum / area : 0, min, max });
  }
  return out;
}

export const SVF_COLUMNS = ["kind", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", "value"];
export const CANYON_COLUMNS = ["sample", "distance_m", "x_m", "y_m", "width_m", "height_left_m", "height_right_m", "height_mean_m", "h_over_w", "svf_traced", "svf_analytic", "sun_hours_21jul", "shaded_hours_21jul"];

export function* skyCellRows(grids: AnalysisGrid[], values: Float32Array[], groundHeight: number): Generator<Cell[]> {
  for (let g = 0; g < grids.length; g++) {
    const gr = grids[g], dz = gr.kind === "ground" ? groundHeight : 0;
    for (let c = 0; c < gr.count; c++) {
      yield [gr.kind, rnd(gr.centroids[3 * c], 3), rnd(gr.centroids[3 * c + 1], 3), rnd(gr.centroids[3 * c + 2] + dz, 3),
        rnd(gr.normals[3 * c], 4), rnd(gr.normals[3 * c + 1], 4), rnd(gr.normals[3 * c + 2], 4), rnd(gr.areas[c], 4), rnd(values[g][c], 4)];
    }
  }
}

export function* canyonRows(samples: CanyonSample[]): Generator<Cell[]> {
  for (const s of samples) {
    yield [s.index + 1, rnd(s.s, 2), rnd(s.x, 3), rnd(s.y, 3), rnd(s.width, 3), rnd(s.hLeft, 3), rnd(s.hRight, 3), rnd(s.height, 3), rnd(s.hw, 4), rnd(s.svf, 4), rnd(s.svfAnalytic, 4), rnd(s.sunHours, 2), rnd(s.shadedHours, 2)];
  }
}

/** A ground grid made of single points (canyon samples): only what runSvf reads. */
export function pointGrid(points: Float32Array): AnalysisGrid {
  const n = points.length / 3;
  const normals = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) normals[3 * i + 2] = 1;
  return { kind: "ground", count: n, centroids: points, normals, areas: new Float32Array(n).fill(1) } as unknown as AnalysisGrid;
}

// ------------------------------------------------------------------ the module

export const skyModule: AnalysisModule = {
  id: "sky",
  tab: "urban",
  title: () => t().sky.title,
  create: (host) => new SkyPanel(host),
};

interface Result {
  grids: AnalysisGrid[];
  values: Float32Array[];
  used: SkySettings;
  size: number;
  coarsened: boolean;
  cells: number;
  sets: SetStats[];
  seconds: number;
  legend: Legend & { ticks: number[] };
  /** Trees in the run (U3). */
  trees: number;
}

export interface CanyonResult {
  a: XY; b: XY;
  trace: CanyonTrace;
  samples: CanyonSample[];
  means: CanyonMeans;
  rays: number;
}

export class SkyPanel implements AnalysisPanel {
  private s: SkySettings = defaultSkySettings();
  private result: Result | null = null;
  private canyon: CanyonResult | null = null;
  private line: [XY, XY] | null = null;
  private picking = false;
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
    const c = localStorage.getItem("shams.skyColours");
    return c && isColorSetName(c) ? c : paletteFor("radiation");
  })();
  private resultsRoot = new THREE.Group();
  private lineRoot = new THREE.Group();
  private legendEl: HTMLElement;
  private pool: SunHoursPool | null = null;
  private picker: GroundPicker | null = null;
  private drawToken = 0;
  private saving = false;
  private groundZCache: number | null = null;
  /** Ray cast of the street tool; tests may replace it. */
  private castOverride: Cast | null = null;
  private offTrees: () => void;
  /** The sky map (not the street canyon) is running. */
  private mapRun = false;

  constructor(private host: AnalysisHost) {
    this.resultsRoot.name = "sky-results";
    this.resultsRoot.userData.directDraw = true;
    this.lineRoot.name = "sky-street";
    host.viewport.scene.add(this.resultsRoot, this.lineRoot);
    this.legendEl = h("div", { class: "legend", hidden: true });
    host.viewport.container.parentElement?.append(this.legendEl);
    // Trees (U3) changed: the sky map no longer matches the scene. The street canyon leaves trees out.
    this.offTrees = onTreesChanged(() => {
      if (!this.mapRun && !this.result) return;
      if (this.mapRun) this.running?.abort();
      this.clearResults();
      this.host.rerenderPanel();
    });
  }

  // ---------------------------------------------------------------- AnalysisPanel

  /** A run is in progress on the model on screen. */
  isRunning(): boolean { return this.running !== null; }

  getSettings(): SkySettings {
    return { ...this.s, line: this.line ? [[...this.line[0]], [...this.line[1]]] : null };
  }

  applySettings(raw: unknown) {
    this.picker?.stop();
    this.picking = false;
    this.s = cleanSkySettings(raw);
    this.line = this.s.line;
    this.canyon = null;
    this.redrawLine();
  }

  onModelChange() {
    this.running?.abort();
    this.picker?.stop();
    this.picking = false;
    this.groundZCache = null;
    // The street line stays (as the solar panel's site): a north-angle change or a re-import does not move the street.
    this.canyon = null;
    this.redrawLine();
    this.clearResults();
  }

  setActive(on: boolean) {
    this.active = on;
    if (!on) { this.picker?.stop(); this.picking = false; }
    this.applyVisibility();
    this.host.requestRender();
  }

  dispose() {
    this.offTrees();
    this.running?.abort();
    this.drawToken++;
    this.picker?.dispose();
    this.picker = null;
    this.disposeMeshes();
    disposeOverlay(this.lineRoot);
    this.host.viewport.scene.remove(this.resultsRoot, this.lineRoot);
    this.legendEl.remove();
    this.task?.done();
    this.task = null;
    this.result = null;
    this.canyon = null;
  }

  exportData(): ResultExport | null {
    const r = this.result;
    if (!r) return null;
    const T = t().sky;
    const S = T.sheet;
    const exposure = r.used.measure === "exposure";
    const st = this.statsOf(r);
    const word = exposure ? T.measureExposureShort : T.measureSvfShort;
    return {
      kind: "svf",
      grids: r.grids, values: r.values, legend: r.legend, stats: st,
      label: this.resultLabel(r), period: word, root: this.resultsRoot, shown: this.showResults && this.active,
      legendTitle: this.legendTitle(r), unit: "", decimals: 2, climateUsed: false,
      sunFormula: "noaa", colourSet: r.legend.palette ?? "original", rayOffset: 0.1,
      fileWord: T.fileWord,
      sheet: {
        title: S.title, map: S.map, stats: this.legendTitle(r), unitsValue: fmt(S.unitsValue, { r: "0–1", u: "{u}" }),
        method: fmt(exposure ? S.methodExposure : S.methodSvf, { n: r.used.rays, s: fmt("{v}", { v: fnum(r.size, 2) }) + " m", h: fnum(r.used.groundHeight, 1) }),
      },
      csv: {
        title: exposure ? "sky exposure (share of the sky dome that is visible), one row per grid cell" : "sky view factor (cosine-weighted), one row per grid cell",
        columns: ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", exposure ? "sky_exposure" : "svf"],
        digits: 3,
        comments: [
          `Rays per cell: ${r.used.rays} (equal solid angle hemisphere)`, `Ground cells are evaluated ${fnum(r.used.groundHeight, 1)} m above the ground`,
          `Trees: ${r.trees ? `${r.trees}, crowns filter by their transmittance (${r.used.treeSeason === "leaf" ? "in leaf" : "deciduous trees bare"}), trunks block` : "none"}`,
        ],
        normals: "Normals: unit vectors; surface cells use the face that sees more sky, ground cells the upper side",
      },
    };
  }

  // ---------------------------------------------------------------- helpers

  private legendTitle(r: Result) {
    return r.used.measure === "exposure" ? t().sky.legendExposure : t().sky.legendSvf;
  }

  private resultLabel(r: Result) {
    const T = t().sky;
    const parts = [r.used.measure === "exposure" ? T.measureExposureShort : T.measureSvfShort];
    if (r.sets.some((s) => s.kind === "ground")) parts.push(r.used.groundHeight > 0 ? T.groundPedShort : T.groundZeroShort);
    return parts.join(" · ");
  }

  private statsOf(r: Result): ResultExport["stats"] {
    let min = Infinity, max = -Infinity, sum = 0, area = 0;
    for (const s of r.sets) { min = Math.min(min, s.min); max = Math.max(max, s.max); sum += s.mean * s.area; area += s.area; }
    if (!Number.isFinite(min)) { min = 0; max = 0; }
    const surf = r.sets.find((s) => s.kind === "surface"), gr = r.sets.find((s) => s.kind === "ground");
    return { min, max, mean: area ? sum / area : 0, surfaceMean: surf?.mean, groundMean: gr?.mean, cells: r.cells, size: r.size, coarsened: r.coarsened };
  }

  private autoCell(): number {
    const rad = this.host.viewport.sceneRadius;
    const raw = Math.min(Math.max(rad / 80, 0.25), 2.5);
    return Math.max(0.25, Math.round(raw * 4) / 4);
  }

  private changed() {
    this.host.markDirty();
  }

  private after = () => { this.changed(); this.host.rerenderPanel(); };

  /** Ground level of the street: the model's lowest point. */
  private async groundZ(signal?: AbortSignal): Promise<number> {
    if (this.groundZCache != null) return this.groundZCache;
    const model = this.host.model();
    const z = model ? await modelMinZ(model, new Slicer(), signal) : 0;
    this.groundZCache = z;
    return z;
  }

  // ---------------------------------------------------------------- street line

  /** Sets the street centre line (two ground points); clears an older canyon result. */
  setLine(a: XY, b: XY) {
    this.line = [a, b];
    this.canyon = null;
    this.redrawLine();
    this.host.markDirty();
    this.host.rerenderPanel();
  }

  private redrawLine() {
    disposeOverlay(this.lineRoot.children[0] ?? null);
    if (this.line) this.lineRoot.add(polylineOverlay(this.line, (this.groundZCache ?? 0) + 0.05, false, 0x2f6fdb));
    this.host.requestRender();
  }

  private async startPick() {
    if (this.picking) { this.picker?.stop(); this.picking = false; this.host.rerenderPanel(); return; }
    const z = await this.groundZ();
    this.picker ??= new GroundPicker(this.host.viewport);
    this.picking = true;
    this.picker.start({
      mode: "line", z: () => z,
      onChange: () => this.host.rerenderPanel(),
      onDone: (pts) => { this.picking = false; this.setLine(pts[0], pts[1]); },
      onCancel: () => { this.picking = false; this.host.rerenderPanel(); },
    });
    this.host.rerenderPanel();
  }

  // ---------------------------------------------------------------- panel

  render(el: HTMLElement) {
    const T = t().sky;
    if (!this.host.model()) {
      el.append(h("p", { class: "muted" }, T.needModel));
      return;
    }
    const busy = !!this.running;
    const s = this.s;
    el.append(
      h("p", { class: "muted small" }, T.intro),
      h("h4", {}, T.where),
      toggle(T.whereSurfaces, s.surfaces, (v) => { s.surfaces = v; if (!v && !s.ground) s.ground = true; this.after(); }, busy),
      toggle(T.whereGround, s.ground, (v) => { s.ground = v; if (!v && !s.surfaces) s.surfaces = true; this.after(); }, busy),
    );
    if (s.ground) {
      const heights: [number, string][] = [[1.1, T.groundPed], [0, T.groundZero]];
      if (!heights.some(([v]) => v === s.groundHeight)) heights.push([s.groundHeight, fmt(T.groundCustom, { h: fnum(s.groundHeight, 2) })]);
      el.append(h("label", { class: "field" }, T.groundHeight, selectEl(busy, s.groundHeight, heights, (v) => (s.groundHeight = v), this.after)));
    }
    el.append(this.advanced(busy), methodsLink("sky"));
    if (busy) el.append(...this.busyEls());
    else el.append(h("button", { class: "btn primary wide", onclick: () => void this.run() }, this.result ? T.rerun : T.run));
    if (this.error) el.append(h("p", { class: "error" }, engineErrorText(this.error, lang() === "ar")));
    if (this.result) el.append(...this.resultsEl(this.result, busy));
    el.append(...this.canyonEl(busy));
    if (this.message) el.append(h("p", { class: this.message.ok ? "export-done" : "error" }, h("bdi", {}, this.message.text)));
  }

  private busyEls(): HTMLElement[] {
    const T = t().sky;
    return [
      h("p", { class: "muted small pv-stage", role: "status" }, this.stage),
      h("div", { class: "progress" }, h("div", { class: "bar", style: `width:${Math.round(this.progress * 100)}%` })),
      h("button", { class: "btn wide", onclick: () => this.running?.abort() }, T.cancel),
    ];
  }

  private advanced(busy: boolean): HTMLElement {
    const T = t().sky;
    const s = this.s;
    const d = h("details", { class: "pv-advanced" }, h("summary", {}, T.advanced));
    d.open = this.advancedOpen;
    d.addEventListener("toggle", () => { this.advancedOpen = d.open; });
    d.append(
      h("label", { class: "field" }, T.measure, selectEl(busy, s.measure, [["svf", T.measureSvf], ["exposure", T.measureExposure]] as [SkyMeasure, string][], (v) => { s.measure = v; this.clearResults(); }, this.after)),
      h("p", { class: "muted small" }, T.measureHint),
      h("label", { class: "field" }, T.rays, selectEl(busy, s.rays, RAY_CHOICES.map((n) => [n, fnum(n)] as [number, string]), (v) => (s.rays = v), this.after)),
      ...(trees().length ? [h("label", { class: "field" }, T.treeSeason, selectEl(busy, s.treeSeason, [["leaf", T.seasonLeaf], ["bare", T.seasonBare]] as ["leaf" | "bare", string][], (v) => { s.treeSeason = v; this.clearResults(); }, this.after))] : []),
      h("label", { class: "field" }, T.cell, numberEl(busy, s.cellSize || null, { min: 0, max: 1000, step: 0.25, placeholder: `${T.auto} (${ltr(fnum(this.autoCell(), 2))})` }, (v) => (s.cellSize = v ?? 0), this.after)),
    );
    return d;
  }

  private resultsEl(r: Result, busy: boolean): HTMLElement[] {
    const T = t().sky;
    const out: HTMLElement[] = [h("h3", {}, T.results), h("p", { class: "muted small" }, this.resultLabel(r))];
    const head = h("tr", {}, h("th", {}, ""), h("th", {}, T.mean), h("th", {}, T.min), h("th", {}, T.max), h("th", {}, T.cells));
    const body = r.sets.map((st) => h("tr", {},
      h("th", {}, st.kind === "surface" ? T.setSurfaces : fmt(T.setGround, { h: fnum(r.used.groundHeight, 1) })),
      h("td", {}, h("bdi", { dir: "ltr" }, fnum(st.mean, 2))), h("td", {}, h("bdi", { dir: "ltr" }, fnum(st.min, 2))),
      h("td", {}, h("bdi", { dir: "ltr" }, fnum(st.max, 2))), h("td", {}, h("bdi", { dir: "ltr" }, fnum(st.cells)))));
    out.push(h("table", { class: "kv sky-stats" }, head, ...body));
    out.push(h("table", { class: "kv" }, row(T.cellsSize, `${fnum(r.cells)} · ${fnum(r.size, 2)} m`), row(T.raysUsed, fnum(r.used.rays)), row(T.time, `${fnum(r.seconds, 1)} s`)));
    if (r.coarsened) out.push(h("p", { class: "warn" }, fmt(T.coarsened, { s: `${fnum(r.size, 2)} m` })));
    if (r.trees) out.push(h("p", { class: "muted small" }, fmt(T.treesNote, { n: fnum(r.trees), season: T.treesSeasonWord[r.used.treeSeason] })));
    const sel = (value: string, choices: [string, string][], f: (v: string) => void) =>
      h("select", { class: "rad-select", onchange: (e: Event) => f((e.target as HTMLSelectElement).value) }, ...choices.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
    out.push(
      toggle(T.show, this.showResults, (on) => { this.showResults = on; this.applyVisibility(); this.host.requestRender(); }, false),
      h("label", { class: "field" }, T.colours,
        sel(r.legend.palette ?? "original", USER_COLORSETS.map((n) => [n, t().pv.colourNames[n as keyof ReturnType<typeof t>["pv"]["colourNames"]] ?? n] as [string, string]), (c) => {
          if (isColorSetName(c)) { this.colorSet = c; localStorage.setItem("shams.skyColours", c); r.legend.palette = c; this.redraw(); this.host.rerenderPanel(); }
        })),
      toggle(T.smooth, this.smooth, (on) => { this.smooth = on; localStorage.setItem("shams.smoothResults", on ? "1" : "0"); this.redraw(); }, false),
      h("button", { class: "btn wide", disabled: busy || this.saving, onclick: () => void this.downloadCsv() }, T.downloadCsv),
      h("button", { class: "btn wide", onclick: () => { this.clearResults(); this.host.rerenderPanel(); } }, T.clear),
    );
    return out;
  }

  private canyonEl(busy: boolean): HTMLElement[] {
    const T = t().sky.canyon;
    const out: HTMLElement[] = [h("h3", {}, T.title), h("p", { class: "muted small" }, this.picking ? T.pickHint : T.hint)];
    if (this.line) {
      const L = Math.hypot(this.line[1][0] - this.line[0][0], this.line[1][1] - this.line[0][1]);
      out.push(h("p", { class: "small" }, fmt(T.lineSet, { l: fnum(L, 1) })));
    }
    out.push(h("button", { class: "btn wide", disabled: busy, onclick: () => void this.startPick() }, this.picking ? T.pickCancel : this.line ? T.pickAgain : T.pick));
    if (!busy) out.push(h("button", { class: "btn primary wide", disabled: !this.line, onclick: () => void this.runCanyon() }, this.canyon ? T.rerun : T.run));
    const c = this.canyon;
    if (!c) return out;
    const m = c.means;
    out.push(h("h4", {}, T.results));
    if (!m.valid) out.push(h("p", { class: "warn" }, T.noWalls));
    else {
      out.push(h("div", { class: "pv-chart", innerHTML: canyonSketchSvg({ width: m.width, hLeft: m.hLeft, hRight: m.hRight }, { street: T.sketchStreet, left: T.sketchLeft, right: T.sketchRight, sky: T.sketchSky }) }));
      out.push(h("table", { class: "kv" },
        row(T.width, `${fnum(m.width, 1)} m`), row(T.heightLeft, `${fnum(m.hLeft, 1)} m`), row(T.heightRight, `${fnum(m.hRight, 1)} m`), row(T.heightMean, `${fnum(m.height, 1)} m`),
        row(T.hw, fnum(m.hw, 2)), row(T.orientation, `${fnum(c.trace.orientation, 0)}°`),
        row(T.svfTraced, fnum(m.svf, 3)), row(T.svfAnalytic, fnum(m.svfAnalytic, 3)),
        row(T.shaded, fmt(T.shadedOf, { s: fnum(m.shadedHours, 1), u: fnum(m.sunUpHours, 1) })),
        row(T.samples, fmt(T.samplesOf, { n: fnum(m.valid), m: fnum(m.total), d: fnum(c.trace.spacing, 1) }))));
      out.push(h("p", { class: "muted small" }, T.note));
      if (trees().length) out.push(h("p", { class: "muted small" }, t().sky.canyonNoTrees));
      out.push(this.sampleTable(c));
    }
    out.push(h("button", { class: "btn wide", disabled: busy || this.saving, onclick: () => void this.downloadCanyonCsv() }, T.downloadCsv));
    return out;
  }

  private sampleTable(c: CanyonResult): HTMLElement {
    const T = t().sky.canyon;
    const every = Math.max(1, Math.ceil(c.samples.length / 40));
    const rows = c.samples.filter((_, i) => i % every === 0).map((s) => h("tr", {},
      h("td", {}, fnum(s.s, 0)), h("td", {}, fnum(s.width, 1)), h("td", {}, fnum(s.height, 1)), h("td", {}, fnum(s.hw, 2)), h("td", {}, fnum(s.svf, 3)), h("td", {}, fnum(s.svfAnalytic, 3)), h("td", {}, fnum(s.shadedHours, 1))));
    const d = h("details", { class: "pv-advanced" }, h("summary", {}, T.perSample),
      h("table", { class: "kv sky-samples", dir: "ltr" },
        h("tr", {}, ...T.columns.map((x) => h("th", {}, x))), ...rows));
    if (every > 1) d.append(h("p", { class: "muted small" }, fmt(T.everyNth, { k: every })));
    return d;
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

  private begin(title: string, stage: string): AbortController {
    const ctrl = new AbortController();
    this.running = ctrl;
    this.error = null;
    this.message = null;
    this.stage = stage;
    this.progress = 0;
    this.host.rerenderPanel();
    this.task = this.host.startTask(title, { onCancel: () => ctrl.abort() });
    this.task.update(stage, null);
    return ctrl;
  }

  private end() {
    this.task?.done();
    this.task = null;
    this.running = null;
    this.host.rerenderPanel();
  }

  private fail(err: unknown) {
    if ((err as Error)?.name === "AbortError") return;
    this.error = (err as Error)?.message === STACKED_FACES ? t().radiation.stackedFaces : gridErrorText((err as Error)?.message) ?? (err as Error)?.message ?? String(err);
  }

  async run() {
    const model = this.host.model();
    if (!model || this.running) return;
    const T = t().sky, TT = t().tasks;
    const s = this.getSettings();
    const ctrl = this.begin(T.task, T.stageGrid);
    this.mapRun = true;
    try {
      const { north } = this.host.site();
      const pool = (this.pool ??= analysisPool());
      const size = s.cellSize || this.autoCell();
      const meshes = collectMeshInputs(model).map((m) => (s.surfaces ? m : { ...m, analysis: false }));
      if (!meshes.some((m) => m.blocker)) throw new Error(T.noGeometry);
      this.setStage(T.stageGrid, 0.03);
      const stageLabel = { blockers: TT.stageBlockers, grid: TT.stageGrid, ground: TT.stageGrid };
      const t0 = Date.now();
      const prep = await pool.prepare({ meshes, cellSize: size, ground: s.ground, groundZ: modelGroundZ(model) }, { signal: ctrl.signal, onStage: (st) => this.setStage(stageLabel[st], null) });
      const grids = prep.grids;
      if (!grids.length) throw new Error(s.surfaces ? T.noAnalysis : T.noGround);
      const treeList = trees();
      const values = await runSvf({
        pool, grids, north, measure: s.measure, rays: s.rays, groundHeight: s.groundHeight, signal: ctrl.signal,
        trees: treeList.length ? treeList : undefined, treeSeason: s.treeSeason,
        onProgress: (f) => this.setStage(T.stageRays, 0.1 + 0.85 * f),
      });
      if (ctrl.signal.aborted) throw abortErr();
      const nr = niceRange(0, 1, 6);
      const result: Result = {
        grids, values, used: s, size: grids[0].size, coarsened: grids.some((g) => g.coarsened), cells: grids.reduce((n, g) => n + g.count, 0),
        sets: setStats(grids, values), seconds: (Date.now() - t0) / 1000, trees: treeList.length,
        legend: { min: 0, max: 1, ticks: nr.ticks, palette: this.colorSet },
      };
      this.result = result;
      this.setStage(TT.stageColours, null);
      await this.draw(ctrl.signal);
    } catch (err) {
      this.fail(err);
    } finally {
      this.mapRun = false;
      this.end();
    }
  }

  async runCanyon() {
    const model = this.host.model();
    const line = this.line;
    if (!model || !line || this.running) return;
    const T = t().sky, TC = T.canyon;
    const s = this.getSettings();
    const ctrl = this.begin(TC.task, TC.stageTrace);
    try {
      const { site, north } = this.host.site();
      const pool = (this.pool ??= analysisPool());
      const groundZ = await this.groundZ(ctrl.signal);
      const cast = this.castOverride ?? modelCast(model);
      const slicer = new Slicer();
      const trace = await traceCanyon({
        a: line[0], b: line[1], groundZ, north, cast, slicer, signal: ctrl.signal,
        onProgress: (f) => this.setStage(TC.stageTrace, 0.4 * f),
      });
      // Context for the rays of the workers: every mesh blocks, none is analysed.
      this.setStage(t().tasks.stageBlockers, 0.45);
      const meshes = collectMeshInputs(model).map((m) => ({ ...m, analysis: false }));
      await pool.prepare({ meshes, cellSize: 1, ground: false }, { signal: ctrl.signal });
      const n = trace.samples.length;
      const pts = new Float32Array(3 * n);
      trace.samples.forEach((p, i) => { pts[3 * i] = p.x; pts[3 * i + 1] = p.y; pts[3 * i + 2] = groundZ; });
      this.setStage(TC.stageSvf, 0.5);
      const [svf] = await runSvf({ pool, grids: [pointGrid(pts)], north, measure: "svf", rays: s.rays, groundHeight: EYE_HEIGHT, signal: ctrl.signal, onProgress: (f) => this.setStage(TC.stageSvf, 0.5 + 0.3 * f) });
      this.setStage(TC.stageSun, 0.85);
      const sun = sunVectors({ lat: site.lat, lon: site.lon, tz: site.tz, northDeg: north }, CANYON_SUN);
      const eye = pts.slice();
      for (let i = 0; i < n; i++) eye[3 * i + 2] = groundZ + EYE_HEIGHT;
      const up = new Float32Array(3 * n);
      for (let i = 0; i < n; i++) up[3 * i + 2] = 1;
      const hours = await pool.run({ points: eye, normals: up, sun: { count: sun.count, vectors: sun.vectors, weights: sun.weights }, twoSided: false }, { signal: ctrl.signal });
      if (ctrl.signal.aborted) throw abortErr();
      const sunUp = sun.weights.reduce((a, b) => a + b, 0);
      const samples = canyonSamples(trace, svf, hours, sunUp);
      this.canyon = { a: line[0], b: line[1], trace, samples, means: canyonMeans(samples, sunUp), rays: s.rays };
    } catch (err) {
      this.fail(err);
    } finally {
      this.end();
    }
  }

  // ---------------------------------------------------------------- drawing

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
    this.lineRoot.visible = this.active;
    this.legendEl.hidden = !this.result || !this.showResults || !this.active;
  }

  private redraw() {
    this.draw().catch((e) => {
      if ((e as Error)?.name === "AbortError") return;
      this.error = (e as Error)?.message ?? String(e);
      this.host.rerenderPanel();
    });
  }

  private async draw(signal?: AbortSignal) {
    const r = this.result;
    if (!r) return;
    const pool = (this.pool ??= analysisPool());
    const token = ++this.drawToken;
    const arrays = await pool.draw(r.grids, r.values, this.smooth, { signal });
    if (token !== this.drawToken || r !== this.result) return;
    this.disposeMeshes();
    r.grids.forEach((g, i) => {
      const mesh = new THREE.Mesh(drawGeometry(arrays[i]), resultMaterial(r.legend));
      mesh.userData.noAO = true;
      setProbe(mesh, {
        grid: g,
        read: (c) => {
          const v = r.values[i][c];
          if (!Number.isFinite(v)) return null;
          return { title: this.legendTitle(r), value: v.toFixed(2), rows: [["", fmt(t().probe.percent, { p: (100 * v).toFixed(0) })]] };
        },
      });
      this.resultsRoot.add(mesh);
    });
    this.applyVisibility();
    this.renderLegend();
    this.host.requestRender();
  }

  private renderLegend() {
    const r = this.result;
    if (!r) { this.legendEl.hidden = true; return; }
    drawLegend(this.legendEl, { title: this.legendTitle(r), sub: this.resultLabel(r), palette: r.legend.palette ?? "original", ticks: tickLabels(r.legend.ticks) });
    this.legendEl.hidden = !this.showResults || !this.active;
  }

  // ---------------------------------------------------------------- CSV

  private async downloadCsv() {
    const r = this.result;
    if (!r || this.saving) return;
    const T = t().sky;
    this.saving = true;
    this.host.rerenderPanel();
    try {
      const { site, north } = this.host.site();
      const label = await saveCsv(T.fileCells, T.saveTitle, [
        `Noor - ${r.used.measure === "exposure" ? "sky exposure" : "sky view factor"}`,
        `Site: ${site.name.en}, north angle ${north} deg`,
        `Rays per cell: ${r.used.rays}; ground cells ${fnum(r.used.groundHeight, 1)} m above the ground (z_m of ground rows includes this)`,
        "Coordinates: metres, Noor model axes; value 0-1",
      ], SVF_COLUMNS, skyCellRows(r.grids, r.values, r.used.groundHeight));
      if (label) this.message = { ok: true, text: fmt(T.saved, { f: label }) };
    } catch (e) {
      this.message = { ok: false, text: fmt(T.saveFailed, { e: (e as Error)?.message ?? String(e) }) };
    } finally {
      this.saving = false;
      this.host.rerenderPanel();
    }
  }

  private async downloadCanyonCsv() {
    const c = this.canyon;
    if (!c || this.saving) return;
    const T = t().sky;
    this.saving = true;
    this.host.rerenderPanel();
    try {
      const { site, north } = this.host.site();
      const m = c.means;
      const label = await saveCsv(T.canyon.fileName, T.saveTitle, [
        "Noor - street canyon, one row per sample along the street centre line",
        `Site: ${site.name.en}, north angle ${north} deg; street orientation ${fnum(c.trace.orientation, 1)} deg from true north (0-180)`,
        `Samples every ${fnum(c.trace.spacing, 2)} m at ${EYE_HEIGHT} m; walls found by horizontal rays perpendicular to the axis, heights by raising the ray until it stops hitting`,
        `Means over ${m.valid} of ${m.total} samples with a wall on both sides: W ${fnum(m.width, 2)} m, H ${fnum(m.height, 2)} m, H/W ${fnum(m.hw, 3)}, SVF ${fnum(m.svf, 3)}, analytic at ${EYE_HEIGHT} m ${fnum(m.svfAnalytic, 3)}, shaded ${fnum(m.shadedHours, 2)} h of ${fnum(m.sunUpHours, 2)} h`,
        "Shaded hours = sun-up hours minus sunlit hours on 21 July, 10:00 to 17:00, every 15 minutes, at the sample point",
        `SVF rays per sample: ${c.rays}; svf_analytic = cos(atan(2 (H - ${EYE_HEIGHT}) / W)), the infinite symmetric canyon at the traced height (H/W stays measured from the ground)`,
      ], CANYON_COLUMNS, canyonRows(c.samples));
      if (label) this.message = { ok: true, text: fmt(T.saved, { f: label }) };
    } catch (e) {
      this.message = { ok: false, text: fmt(T.saveFailed, { e: (e as Error)?.message ?? String(e) }) };
    } finally {
      this.saving = false;
      this.host.rerenderPanel();
    }
  }
}
