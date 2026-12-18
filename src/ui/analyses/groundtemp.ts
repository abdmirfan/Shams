/**
 * Ground temperature panel (urban track U4): the surface temperature of the open ground over one
 * day, from the 1-D ground model of src/urban/groundtemp.ts run for every ground cell in the
 * analysis workers (src/urban/groundrun.ts), with sun and sky seen past the buildings and trees.
 *
 * Cells: (1) the cells of the model's own ground surfaces: analysis surfaces facing up within 30°
 * and lying within 0.3 m of the ground (paving or lawn slabs, pools), each on its own material; and
 * (2) the ground grid around the model (cells inside building footprints dropped), on the "open
 * ground" material, or on the material of a context or downward-wound surface lying on it (found
 * in plan, src/urban/groundmaterial.ts). A ground cell under an upward analysis surface is left out:
 * that surface's own cell stands for it.
 */
import { ltr } from "../lengths";
import { gridErrorText } from "../griderror";
import * as THREE from "three";
import { analysisPool, filterGrid, isColorSetName, niceRange, paletteFor, USER_COLORSETS, type AnalysisGrid, type ColorSetName, type Legend, type SunHoursPool } from "../../analysis";
import { STACKED_FACES } from "../../analysis/context";
import { collectMeshInputs, drawGeometry, modelGroundZ } from "../../analysis/prepare";
import { loadBuiltinClimate } from "../../climate/builtin";
import type { Cell } from "../../export/csv";
import { fmt, lang, t } from "../../i18n";
import { getMaterial } from "../../materials/library";
import { materialTrianglesWhere } from "../../materials/scene";
import { facesUp, groundCellTriangles, lowUpwardFilter } from "../../urban/groundmaterial";
import { GROUND_MATERIAL_IDS, groundProfile } from "../../urban/groundprofiles";
import { GROUND_SPINUP_DAYS, runGroundTemperature } from "../../urban/groundrun";
import { leafOffMask, onTreesChanged, trees } from "../../urban/treestore";
import { resultMaterial } from "../../viewport/resultmaterial";
import { h } from "../dom";
import { methodsLink } from "../methods";
import type { TaskHandle } from "../progress";
import type { ResultExport } from "../results";
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "./index";
import { abortErr, bool, drawLegend, fnum, int, modelMinZ, num, numberEl, oneOf, rnd, row, saveCsv, selectEl, Slicer, tick, tickLabels, toggle } from "./urbancommon";

// ------------------------------------------------------------------ settings

export type GroundShow = "max" | "mean" | "min" | "hour";
export type GroundTerrain = "open" | "suburbs" | "city";
const SHOWS: GroundShow[] = ["max", "mean", "min", "hour"];
const TERRAINS: GroundTerrain[] = ["open", "suburbs", "city"];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
/** A model surface counts as ground when it faces up within this angle ... */
export const GROUND_MAX_TILT = 30;
/** ... and lies entirely within this height of the ground (m). */
export const GROUND_MAX_ABOVE = 0.3;

export interface GroundTempSettings {
  month: number;
  day: number;
  show: GroundShow;
  /** Hour of the day 0–23 for "hour": the mean of hh:00 to hh+1:00. */
  hour: number;
  /** Material of the ground where the model has no ground surface. */
  openGround: string;
  /** Model surfaces at the ground set the material under them. */
  useModel: boolean;
  spinupDays: number;
  terrain: GroundTerrain;
  /** Cell size, m; 0 = automatic. */
  cellSize: number;
}

export function defaultGroundTempSettings(): GroundTempSettings {
  return { month: 7, day: 21, show: "max", hour: 14, openGround: "ground-soil-dry", useModel: true, spinupDays: GROUND_SPINUP_DAYS, terrain: "suburbs", cellSize: 0 };
}

export function cleanGroundTempSettings(raw: unknown): GroundTempSettings {
  const d = defaultGroundTempSettings();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const month = int(o.month, 1, 12, d.month);
  return {
    month,
    day: int(o.day, 1, MONTH_DAYS[month - 1], Math.min(d.day, MONTH_DAYS[month - 1])),
    show: oneOf(o.show, SHOWS, d.show),
    hour: int(o.hour, 0, 23, d.hour),
    openGround: oneOf(o.openGround, GROUND_MATERIAL_IDS, d.openGround),
    useModel: bool(o.useModel, d.useModel),
    spinupDays: int(o.spinupDays, 3, 60, d.spinupDays),
    terrain: oneOf(o.terrain, TERRAINS, d.terrain),
    cellSize: num(o.cellSize, 0, 1000, 0),
  };
}

// ------------------------------------------------------------------ result helpers

/** Map value per cell from the 24 hour means: daily max, mean, min or one hour. */
export function mapValues(surface: Float32Array, n: number, show: GroundShow, hour: number): Float32Array {
  const out = new Float32Array(n);
  for (let c = 0; c < n; c++) {
    const o = 24 * c;
    if (show === "hour") { out[c] = surface[o + hour]; continue; }
    let mx = -Infinity, mn = Infinity, s = 0;
    for (let k = 0; k < 24; k++) { const v = surface[o + k]; if (v > mx) mx = v; if (v < mn) mn = v; s += v; }
    out[c] = show === "max" ? mx : show === "min" ? mn : s / 24;
  }
  return out;
}

export interface MaterialStats { id: string; cells: number; area: number; mean: number; min: number; max: number }

/** Area-weighted mean, min and max of the map value per ground material, largest area first. */
export function materialStats(values: Float32Array, areas: Float32Array, profileOf: Uint8Array, ids: string[]): MaterialStats[] {
  const acc = ids.map((id) => ({ id, cells: 0, area: 0, sum: 0, min: Infinity, max: -Infinity }));
  for (let c = 0; c < values.length; c++) {
    const a = acc[profileOf[c]], v = values[c];
    if (!Number.isFinite(v)) continue;
    a.cells++; a.area += areas[c]; a.sum += v * areas[c];
    if (v < a.min) a.min = v; if (v > a.max) a.max = v;
  }
  return acc.filter((a) => a.cells > 0).map((a) => ({ id: a.id, cells: a.cells, area: a.area, mean: a.area > 0 ? a.sum / a.area : NaN, min: a.min, max: a.max }))
    .sort((x, y) => y.area - x.area);
}

export interface CellSet {
  grids: AnalysisGrid[];
  offsets: number[];
  areas: Float32Array;
  profileOf: Uint8Array;
  /** 24 per cell. */
  surface: Float32Array;
  skyView: Float32Array;
  absorbed: Float32Array;
}

/** Leaves out the cells with no sky in view (enclosed, indoors); grids left empty are dropped. */
export function dropEnclosed(set: CellSet, minSky = 1e-3): CellSet {
  const n = set.areas.length;
  let k = 0;
  for (let c = 0; c < n; c++) if (set.skyView[c] >= minSky) k++;
  if (k === n) return set;
  const out: CellSet = { grids: [], offsets: [], areas: new Float32Array(k), profileOf: new Uint8Array(k), surface: new Float32Array(24 * k), skyView: new Float32Array(k), absorbed: new Float32Array(k) };
  let at = 0;
  set.grids.forEach((g, gi) => {
    const o = set.offsets[gi];
    const keep = Array.from({ length: g.count }, (_, j) => set.skyView[o + j] >= minSky);
    const kg = filterGrid(g, keep);
    if (!kg.count) return;
    out.grids.push(kg); out.offsets.push(at);
    for (let j = 0; j < g.count; j++) {
      if (!keep[j]) continue;
      const c = o + j;
      out.areas[at] = set.areas[c]; out.profileOf[at] = set.profileOf[c]; out.skyView[at] = set.skyView[c]; out.absorbed[at] = set.absorbed[c];
      out.surface.set(set.surface.subarray(24 * c, 24 * c + 24), 24 * at);
      at++;
    }
  });
  return out;
}

export function materialName(id: string): string {
  const m = getMaterial(id);
  return m ? m.names[lang() === "ar" ? "ar" : "en"] : id;
}

export const GROUND_COLUMNS = ["cell", "x_m", "y_m", "z_m", "area_m2", "ground", "sky_view", "absorbed_kwh_m2", ...Array.from({ length: 24 }, (_, h) => `t_${String(h).padStart(2, "0")}_c`)];

// ------------------------------------------------------------------ the module

export const groundTempModule: AnalysisModule = {
  id: "groundTemp",
  tab: "urban",
  title: () => t().groundTemp.title,
  create: (host) => new GroundTempPanel(host),
};

interface Result {
  /** Model ground surfaces and/or the open ground grid; cells numbered in this order. */
  grids: AnalysisGrid[];
  /** First cell of each grid. */
  offsets: number[];
  /** Area per cell, all grids. */
  areas: Float32Array;
  /** 24 hour means per cell, cell-major. */
  surface: Float32Array;
  skyView: Float32Array;
  absorbed: Float32Array;
  /** Index into `ids` per cell. */
  profileOf: Uint8Array;
  ids: string[];
  defaulted: string[];
  air: Float32Array;
  bottomT: number;
  runs: number;
  used: GroundTempSettings;
  climateLabel: string;
  trees: number;
  seconds: number;
  /** Map values for the current display choice, all cells. */
  values: Float32Array;
  /** Cell count and (smallest) cell size. */
  cells: number;
  size: number;
  coarsened: boolean;
  legend: Legend & { ticks: number[] };
}

export class GroundTempPanel implements AnalysisPanel {
  private s: GroundTempSettings = defaultGroundTempSettings();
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
    const c = localStorage.getItem("shams.groundColours");
    return c && isColorSetName(c) ? c : paletteFor("hourlyPlot");
  })();
  private resultsRoot = new THREE.Group();
  private legendEl: HTMLElement;
  private pool: SunHoursPool | null = null;
  private drawToken = 0;
  private saving = false;
  private offTrees: () => void;

  constructor(private host: AnalysisHost) {
    this.resultsRoot.name = "ground-temperature-results";
    this.resultsRoot.userData.directDraw = true;
    host.viewport.scene.add(this.resultsRoot);
    this.legendEl = h("div", { class: "legend", hidden: true });
    host.viewport.container.parentElement?.append(this.legendEl);
    // Trees (U3) changed: the shade on the ground no longer matches.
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

  getSettings(): GroundTempSettings {
    return { ...this.s };
  }

  applySettings(raw: unknown) {
    this.s = cleanGroundTempSettings(raw);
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

  headerLabel(): string | null { return this.result ? this.resultLabel(this.result) : null; }

  exportData(): ResultExport | null {
    const r = this.result;
    if (!r) return null;
    const T = t().groundTemp, S = T.sheet;
    let min = Infinity, max = -Infinity, sum = 0, area = 0;
    for (let c = 0; c < r.values.length; c++) {
      const v = r.values[c];
      if (!Number.isFinite(v)) continue;
      if (v < min) min = v; if (v > max) max = v;
      sum += v * r.areas[c]; area += r.areas[c];
    }
    if (!Number.isFinite(min)) { min = 0; max = 0; }
    return {
      kind: "groundTemp",
      grids: r.grids, values: this.perGrid(r), legend: r.legend,
      stats: { min, max, mean: area ? sum / area : 0, groundMean: area ? sum / area : 0, cells: r.cells, size: r.size, coarsened: r.coarsened },
      label: this.resultLabel(r), period: this.dateLabel(r.used), root: this.resultsRoot, shown: this.showResults && this.active,
      legendTitle: T.legend, unit: "°C", decimals: 1, climateUsed: true,
      sunFormula: "noaa", colourSet: r.legend.palette ?? "original", rayOffset: 0.1,
      fileWord: T.fileWord,
      sheet: {
        title: S.title, map: S.map, stats: T.legend, unitsValue: fmt(S.unitsValue, { u: "{u}" }),
        method: fmt(S.method, { d: this.dateLabel(r.used), s: r.used.spinupDays, c: `${fnum(r.size, 2)} m` }),
      },
      csv: {
        title: `ground surface temperature, ${this.resultLabel(r)}, one row per ground cell`,
        columns: ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", "surface_temperature_c"],
        digits: 2,
        comments: this.csvComments(r),
        normals: "Normals: ground grid cells face up; model ground surfaces keep their own upward normal",
      },
    };
  }

  // ---------------------------------------------------------------- helpers

  /** Map values split per grid (copies: each goes to a worker for drawing). */
  private perGrid(r: Result): Float32Array[] {
    return r.grids.map((g, i) => r.values.slice(r.offsets[i], r.offsets[i] + g.count));
  }

  private dateLabel(s: GroundTempSettings): string {
    return `${s.day} ${t().months[s.month - 1]}`;
  }

  private resultLabel(r: Result): string {
    const L = t().groundTemp.labelNames;
    const what = r.used.show === "hour" ? fmt(L.hour, { h: String(r.used.hour).padStart(2, "0"), h2: String(r.used.hour + 1).padStart(2, "0") }) : L[r.used.show];
    return `${this.dateLabel(r.used)} · ${what}`;
  }

  private csvComments(r: Result): string[] {
    let aMin = Infinity, aMax = -Infinity;
    for (const v of r.air) { if (v < aMin) aMin = v; if (v > aMax) aMax = v; }
    return [
      `Climate file: ${r.climateLabel}; day ${r.used.day}/${r.used.month}, after ${r.used.spinupDays} days of the file's weather; air ${fnum(aMin, 1)} to ${fnum(aMax, 1)} C; soil at 2 m held at ${fnum(r.bottomT, 2)} C (annual mean air)`,
      `Open ground: ${r.used.openGround}; model ground surfaces ${r.used.useModel ? `used (faces up within ${GROUND_MAX_TILT} deg, within ${GROUND_MAX_ABOVE} m of the ground)` : "not used"}; terrain ${r.used.terrain}`,
      `Ground materials: ${r.ids.join(", ")}${r.defaulted.length ? `; no library thermal values (dry soil used): ${r.defaulted.join(", ")}` : ""}`,
      `Trees: ${r.trees ? `${r.trees}, crowns filter sun and sky by their transmittance, leafless in leaf-off months` : "none"}`,
    ];
  }

  private autoCell(): number {
    const rad = this.host.viewport.sceneRadius;
    const raw = Math.min(Math.max(rad / 60, 0.5), 4);
    return Math.max(0.5, Math.round(raw * 2) / 2);
  }

  private after = () => { this.host.markDirty(); this.host.rerenderPanel(); };

  /** Re-colours for a new display choice (no new run). */
  private setShow(show: GroundShow, hour: number) {
    this.s.show = show;
    this.s.hour = hour;
    const r = this.result;
    if (r) {
      r.used = { ...r.used, show, hour };
      r.values = mapValues(r.surface, r.cells, show, hour);
      r.legend = this.legendFor(r.values, r.legend.palette ?? this.colorSet);
      this.redraw();
    }
    this.after();
  }

  private legendFor(values: Float32Array, palette: ColorSetName): Legend & { ticks: number[] } {
    let mn = Infinity, mx = -Infinity;
    for (const v of values) { if (!Number.isFinite(v)) continue; if (v < mn) mn = v; if (v > mx) mx = v; }
    if (!Number.isFinite(mn)) { mn = 0; mx = 1; }
    if (mx - mn < 1) { mn -= 0.5; mx += 0.5; }
    const nr = niceRange(mn, mx, 7);
    return { min: nr.min, max: nr.max, ticks: nr.ticks, palette };
  }

  // ---------------------------------------------------------------- panel

  render(el: HTMLElement) {
    const T = t().groundTemp;
    if (!this.host.model()) {
      el.append(h("p", { class: "muted" }, T.needModel));
      return;
    }
    const busy = !!this.running;
    const s = this.s;
    const months = t().months.map((m, i) => [i + 1, m] as [number, string]);
    const days = Array.from({ length: MONTH_DAYS[s.month - 1] }, (_, i) => [i + 1, String(i + 1)] as [number, string]);
    const grounds = GROUND_MATERIAL_IDS.map((id) => [id, materialName(id)] as [string, string]);
    el.append(
      h("p", { class: "muted small" }, T.intro),
      h("h4", {}, T.day),
      h("label", { class: "field" }, T.month, selectEl(busy, s.month, months, (v) => { s.month = v; s.day = Math.min(s.day, MONTH_DAYS[v - 1]); }, this.after)),
      h("label", { class: "field" }, T.dayOfMonth, selectEl(busy, s.day, days, (v) => (s.day = v), this.after)),
      h("label", { class: "field" }, T.openGround, selectEl(busy, s.openGround, grounds, (v) => (s.openGround = v), this.after)),
      toggle(T.useModel, s.useModel, (v) => { s.useModel = v; this.after(); }, busy),
      h("p", { class: "muted small" }, T.useModelHint),
      this.advanced(busy), methodsLink("groundTemp"),
    );
    if (busy) el.append(...this.busyEls());
    else el.append(h("button", { class: "btn primary wide", onclick: () => void this.run() }, this.result ? T.rerun : T.run));
    if (this.error) el.append(h("p", { class: "error" }, this.error));
    if (this.result) el.append(...this.resultsEl(this.result, busy));
    if (this.message) el.append(h("p", { class: this.message.ok ? "export-done" : "error" }, h("bdi", {}, this.message.text)));
  }

  private busyEls(): HTMLElement[] {
    return [
      h("p", { class: "muted small pv-stage", role: "status" }, this.stage),
      h("div", { class: "progress" }, h("div", { class: "bar", style: `width:${Math.round(this.progress * 100)}%` })),
      h("button", { class: "btn wide", onclick: () => this.running?.abort() }, t().groundTemp.cancel),
    ];
  }

  private advanced(busy: boolean): HTMLElement {
    const T = t().groundTemp;
    const s = this.s;
    const d = h("details", { class: "pv-advanced" }, h("summary", {}, T.advanced));
    d.open = this.advancedOpen;
    d.addEventListener("toggle", () => { this.advancedOpen = d.open; });
    d.append(
      h("label", { class: "field" }, T.spinup, numberEl(busy, s.spinupDays, { min: 3, max: 60, step: 1 }, (v) => (s.spinupDays = Math.round(Math.min(60, Math.max(3, v ?? GROUND_SPINUP_DAYS)))), this.after)),
      h("p", { class: "muted small" }, T.spinupHint),
      h("label", { class: "field" }, T.terrain, selectEl(busy, s.terrain, TERRAINS.map((k) => [k, T.terrainNames[k]] as [GroundTerrain, string]), (v) => (s.terrain = v), this.after)),
      h("label", { class: "field" }, T.cell, numberEl(busy, s.cellSize || null, { min: 0, max: 1000, step: 0.5, placeholder: `${T.auto} (${ltr(fnum(this.autoCell(), 1))})` }, (v) => (s.cellSize = v ?? 0), this.after)),
    );
    return d;
  }

  private resultsEl(r: Result, busy: boolean): HTMLElement[] {
    const T = t().groundTemp;
    const out: HTMLElement[] = [h("h3", {}, T.results), h("p", { class: "muted small" }, this.resultLabel(r))];
    const showChoices = SHOWS.map((k) => [k, T.showNames[k]] as [GroundShow, string]);
    out.push(h("label", { class: "field" }, T.show, selectEl(busy, r.used.show, showChoices, (v) => this.setShow(v, r.used.hour), () => undefined)));
    if (r.used.show === "hour") {
      const hours = Array.from({ length: 24 }, (_, k) => [k, `${String(k).padStart(2, "0")}:00–${String(k + 1).padStart(2, "0")}:00`] as [number, string]);
      out.push(h("label", { class: "field" }, T.hour, selectEl(busy, r.used.hour, hours, (v) => this.setShow("hour", v), () => undefined)));
    }
    const stats = materialStats(r.values, r.areas, r.profileOf, r.ids);
    const head = h("tr", {}, h("th", {}, T.material), h("th", {}, T.area), h("th", {}, T.meanOf), h("th", {}, T.coolest), h("th", {}, T.hottest));
    const num1 = (v: number) => h("td", {}, h("bdi", { dir: "ltr" }, fnum(v, 1)));
    const body = stats.map((st) => h("tr", {}, h("th", {}, materialName(st.id)), h("td", {}, h("bdi", { dir: "ltr" }, `${fnum(st.area, 0)} m²`)), num1(st.mean), num1(st.min), num1(st.max)));
    out.push(h("table", { class: "kv sky-stats" }, head, ...body));
    let aMin = Infinity, aMax = -Infinity;
    for (const v of r.air) { if (v < aMin) aMin = v; if (v > aMax) aMax = v; }
    out.push(h("table", { class: "kv" },
      row(T.air, fmt(T.airValue, { min: fnum(aMin, 1), max: fnum(aMax, 1) })),
      row(T.deep, `${fnum(r.bottomT, 1)} °C`),
      row(T.cells, `${fnum(r.cells)} · ${fnum(r.size, 2)} m`),
      row(T.runs, fnum(r.runs)),
      row(T.time, `${fnum(r.seconds, 1)} s`)));
    if (r.defaulted.length) out.push(h("p", { class: "warn" }, fmt(T.defaulted, { list: r.defaulted.map(materialName).join(", ") })));
    if (r.trees) out.push(h("p", { class: "muted small" }, fmt(T.treesNote, { n: fnum(r.trees) })));
    if (r.coarsened) out.push(h("p", { class: "warn" }, fmt(t().sky.coarsened, { s: `${fnum(r.size, 2)} m` })));
    const sel = (value: string, choices: [string, string][], f: (v: string) => void) =>
      h("select", { class: "rad-select", onchange: (e: Event) => f((e.target as HTMLSelectElement).value) }, ...choices.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
    out.push(
      toggle(T.show3d, this.showResults, (on) => { this.showResults = on; this.applyVisibility(); this.host.requestRender(); }, false),
      h("label", { class: "field" }, T.colours,
        sel(r.legend.palette ?? "original", USER_COLORSETS.map((n) => [n, t().pv.colourNames[n as keyof ReturnType<typeof t>["pv"]["colourNames"]] ?? n] as [string, string]), (c) => {
          if (isColorSetName(c)) { this.colorSet = c; localStorage.setItem("shams.groundColours", c); r.legend.palette = c; this.redraw(); this.host.rerenderPanel(); }
        })),
      h("button", { class: "btn wide", disabled: busy || this.saving, onclick: () => void this.downloadCsv() }, T.downloadCsv),
    );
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
    const T = t().groundTemp, TT = t().tasks;
    const s = this.getSettings();
    const ctrl = new AbortController();
    this.running = ctrl;
    this.error = null;
    this.message = null;
    this.stage = T.stageClimate;
    this.progress = 0;
    this.host.rerenderPanel();
    this.task = this.host.startTask(T.task, { onCancel: () => ctrl.abort() });
    this.task.update(T.stageClimate, null);
    const t0 = Date.now();
    try {
      const { site, north, release } = this.host.site();
      const climate = await loadBuiltinClimate(site.id, release ?? undefined);
      if (ctrl.signal.aborted) throw abortErr();
      const pool = (this.pool ??= analysisPool());
      const meshes = collectMeshInputs(model);
      if (!meshes.some((m) => m.blocker)) throw new Error(T.noGeometry);
      this.setStage(T.stageGrid, 0.03);
      const stageLabel = { blockers: TT.stageBlockers, grid: TT.stageGrid, ground: T.stageGrid };
      // Surface cells only where a face points up (the model's own ground surfaces among them).
      const cosTilt = Math.cos((GROUND_MAX_TILT * Math.PI) / 180);
      const prep = await pool.prepare(
        { meshes: s.useModel ? meshes : meshes.map((m) => ({ ...m, analysis: false })), cellSize: s.cellSize || this.autoCell(), ground: true, minNormalZ: cosTilt, groundZ: modelGroundZ(model) },
        { signal: ctrl.signal, onStage: (st) => this.setStage(stageLabel[st], null) },
      );
      const set = await groundCellSet(model, prep.grids, s, ctrl.signal, () => this.setStage(T.stageMaterials, 0.08));
      const { grids, profs, ids, groundZ } = set;
      const n = grids.reduce((k, g) => k + g.count, 0);
      if (!n) throw new Error(T.noGround);
      const offsets: number[] = [];
      const points = new Float32Array(3 * n), normals = new Float32Array(3 * n), areas = new Float32Array(n), profileOf = new Uint8Array(n);
      let at = 0;
      grids.forEach((g, i) => {
        offsets.push(at);
        points.set(g.centroids, 3 * at); normals.set(g.normals, 3 * at); areas.set(g.areas, at); profileOf.set(profs[i], at);
        at += g.count;
      });
      const resolved = ids.map((id) => groundProfile(id));
      const defaulted = [...new Set(resolved.flatMap((p) => p.defaulted.filter((d) => !d.endsWith(": optics"))))];
      const treeList = trees();
      const e = climate.data;
      const res = await runGroundTemperature({
        pool, cells: { points, normals, profile: profileOf }, profiles: resolved.map((p) => p.profile),
        weather: { location: e.location, dryBulb: e.dryBulb, rh: e.rh, pressure: e.pressure, windSpeed: e.windSpeed, horIR: e.horIR, dni: e.dni, dhi: e.dhi, ghi: e.ghi },
        north, month: s.month, day: s.day, spinupDays: s.spinupDays, terrain: s.terrain, groundZ,
        trees: treeList.length ? treeList : undefined, leafOff: leafOffMask(), signal: ctrl.signal,
        onProgress: (st, f) => {
          if (st === "sky") this.setStage(T.stageSky, 0.1 + 0.3 * f);
          else if (st === "sun") this.setStage(T.stageSun, 0.4 + 0.3 * f);
          else this.setStage(T.stageModel, 0.7 + 0.25 * f);
        },
      });
      if (ctrl.signal.aborted) throw abortErr();
      // Cells that see no sky at all are indoors (a ground-floor slab inside a building): left out.
      const kept = dropEnclosed({ grids, offsets, areas, profileOf, surface: res.surface, skyView: res.skyView, absorbed: res.absorbed });
      if (!kept.grids.length) throw new Error(T.noGround);
      const cells = kept.areas.length;
      const values = mapValues(kept.surface, cells, s.show, s.hour);
      this.result = {
        ...kept, cells, size: Math.min(...kept.grids.map((g) => g.size)), coarsened: kept.grids.some((g) => g.coarsened),
        ids, defaulted, air: res.air, bottomT: res.bottomT, runs: res.runs,
        used: s, climateLabel: climate.label, trees: treeList.length, seconds: (Date.now() - t0) / 1000,
        values, legend: this.legendFor(values, this.colorSet),
      };
      this.setStage(TT.stageColours, null);
      await this.draw(ctrl.signal);
    } catch (err) {
      this.fail(err);
    } finally {
      this.task?.done();
      this.task = null;
      this.running = null;
      this.host.rerenderPanel();
    }
  }

  private fail(err: unknown) {
    if ((err as Error)?.name === "AbortError") return;
    const msg = (err as Error)?.message ?? String(err);
    this.error = msg === STACKED_FACES ? t().radiation.stackedFaces : gridErrorText(msg) ?? (/infrared/i.test(msg) ? t().groundTemp.noIR : msg);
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
    const arrays = await pool.draw(r.grids, this.perGrid(r), this.smooth, { signal });
    if (token !== this.drawToken || r !== this.result) return;
    this.disposeMeshes();
    for (const a of arrays) {
      const mesh = new THREE.Mesh(drawGeometry(a), resultMaterial(r.legend));
      mesh.userData.noAO = true;
      this.resultsRoot.add(mesh);
    }
    this.applyVisibility();
    this.renderLegend();
    this.host.requestRender();
  }

  private renderLegend() {
    const r = this.result;
    if (!r) { this.legendEl.hidden = true; return; }
    drawLegend(this.legendEl, { title: t().groundTemp.legend, sub: this.resultLabel(r), palette: r.legend.palette ?? "original", ticks: tickLabels(r.legend.ticks) });
    this.legendEl.hidden = !this.showResults || !this.active;
  }

  // ---------------------------------------------------------------- CSV

  private async downloadCsv() {
    const r = this.result;
    if (!r || this.saving) return;
    const T = t().groundTemp;
    this.saving = true;
    this.host.rerenderPanel();
    try {
      const { site, north } = this.host.site();
      const label = await saveCsv(T.fileCells, T.saveTitle, [
        "Noor - ground surface temperature, one row per ground cell; t_HH_c is the mean of HH:00 to HH+1:00 local standard time",
        `Site: ${site.name.en}, north angle ${north} deg`,
        ...this.csvComments(r),
        "Coordinates: metres, Noor model axes; sky_view cosine-weighted 0-1 (trees with leaves of that day); absorbed_kwh_m2: shortwave absorbed over the day",
      ], GROUND_COLUMNS, groundRows(r));
      if (label) this.message = { ok: true, text: fmt(T.saved, { f: label }) };
    } catch (e) {
      this.message = { ok: false, text: fmt(T.saveFailed, { e: (e as Error)?.message ?? String(e) }) };
    } finally {
      this.saving = false;
      this.host.rerenderPanel();
    }
  }
}

function* groundRows(r: Result): Generator<Cell[]> {
  for (let gi = 0; gi < r.grids.length; gi++) {
    const g = r.grids[gi], o = r.offsets[gi];
    for (let j = 0; j < g.count; j++) {
      const c = o + j;
      const row: Cell[] = [g.kind === "surface" ? "model" : "open", rnd(g.centroids[3 * j], 3), rnd(g.centroids[3 * j + 1], 3), rnd(g.centroids[3 * j + 2], 3), rnd(r.areas[c], 4), r.ids[r.profileOf[c]], rnd(r.skyView[c], 4), rnd(r.absorbed[c], 3)];
      for (let k = 0; k < 24; k++) row.push(rnd(r.surface[24 * c + k], 2));
      yield row;
    }
  }
}

// ------------------------------------------------------------------ ground cells (shared with outdoor comfort)

export interface GroundCellSetResult {
  /** The model's ground surfaces (if any) then the ground grid; one profile slot per cell. */
  grids: AnalysisGrid[];
  profs: Uint8Array[];
  /** Material id per profile slot; slot 0 is the open ground. */
  ids: string[];
  groundZ: number;
  /** Surface cells that are not ground surfaces (walls, roofs, soffits), or null. */
  rest: AnalysisGrid | null;
  /** Upward cells above GROUND_MAX_ABOVE taken as ground (`raisedGround`): their count and area. */
  raised: { cells: number; area: number };
}

/**
 * Ground cells from a prepare: (1) the model's ground surfaces, upward analysis cells (within
 * GROUND_MAX_TILT) lying within GROUND_MAX_ABOVE of the ground, each on its own material; (2) the
 * ground grid, on the open-ground material or the material of a surface lying on it; a ground cell
 * under a model ground surface is left out. The other surface cells come back as `rest`.
 */
export async function groundCellSet(model: THREE.Object3D, prepGrids: AnalysisGrid[], s: { openGround: string; useModel: boolean },
  signal: AbortSignal, onMaterials: () => void,
  /**
   * Upward cells higher than GROUND_MAX_ABOVE (their centres): 1 for those that are still ground
   * (raised plazas, steps, terrain; outdoor comfort, urban/surfaceclass.ts groundColumns). Unset:
   * every such cell is a roof.
   */
  raisedGround?: (points: Float32Array, groundZ: number) => Promise<Uint8Array>): Promise<GroundCellSetResult> {
  const cosTilt = Math.cos((GROUND_MAX_TILT * Math.PI) / 180);
  const groundAll = prepGrids.find((g) => g.kind === "ground");
  const groundZ = groundAll?.count ? groundAll.centroids[2] : await modelMinZ(model, new Slicer(), signal);
  const top = groundZ + GROUND_MAX_ABOVE + 1e-3;
  // (1) Model ground surfaces: upward cells no higher than the limit (roofs and terraces drop out,
  // unless `raisedGround` says they are ground).
  let lowSurf: AnalysisGrid | null = null, rest: AnalysisGrid | null = null;
  const surfAll = prepGrids.find((g) => g.kind === "surface");
  const raised = { cells: 0, area: 0 };
  if (surfAll) {
    const low = Array.from({ length: surfAll.count }, (_, c) => s.useModel && surfAll.centroids[3 * c + 2] <= top && surfAll.normals[3 * c + 2] >= cosTilt - 1e-6);
    if (raisedGround && s.useModel) {
      const up: number[] = [];
      for (let c = 0; c < surfAll.count; c++) if (!low[c] && surfAll.normals[3 * c + 2] >= cosTilt - 1e-6) up.push(c);
      if (up.length) {
        const pts = new Float32Array(3 * up.length);
        up.forEach((c, i) => { pts[3 * i] = surfAll.centroids[3 * c]; pts[3 * i + 1] = surfAll.centroids[3 * c + 1]; pts[3 * i + 2] = surfAll.centroids[3 * c + 2]; });
        const isGround = await raisedGround(pts, groundZ);
        up.forEach((c, i) => { if (isGround[i]) { low[c] = true; raised.cells++; raised.area += surfAll.areas[c]; } });
      }
    }
    if (low.some((k) => k)) lowSurf = filterGrid(surfAll, low);
    if (low.some((k) => !k)) rest = low.every((k) => !k) ? surfAll : filterGrid(surfAll, low.map((k) => !k));
  }
  // Ground materials: the low, upward-facing triangles of the model, analysis and context.
  onMaterials();
  const ids = [s.openGround];
  const slotOf = new Map<string, number>();
  const slot = (id: string) => {
    let k = slotOf.get(id);
    if (k === undefined) { k = ids.indexOf(id); if (k < 0) { if (ids.length >= 255) k = 0; else { k = ids.length; ids.push(id); } } slotOf.set(id, k); }
    return k;
  };
  let ground = groundAll && groundAll.count ? groundAll : null;
  let groundProf = ground ? new Uint8Array(ground.count) : null;
  const surfProf = lowSurf ? new Uint8Array(lowSurf.count) : null;
  if (s.useModel) {
    const between = async () => { await tick(); if (signal.aborted) throw abortErr(); };
    // With raised ground: every upward triangle (each cell then takes the face it lies on).
    const tris = await materialTrianglesWhere(model, between, lowUpwardFilter(groundZ, raised.cells ? Infinity : GROUND_MAX_ABOVE, GROUND_MAX_TILT));
    const gt = { positions: tris.positions, material: tris.material, palette: tris.palette, role: tris.role, count: tris.count };
    if (lowSurf && surfProf) {
      // Each surface cell on its own face (the highest within 2 cm of the cell).
      const own = groundCellTriangles(lowSurf.centroids, gt, 0.02);
      for (let c = 0; c < own.length; c++) surfProf[c] = own[c] >= 0 ? slot(tris.palette[tris.material[own[c]]]) : 0;
    }
    if (ground && groundProf) {
      const under = groundCellTriangles(ground.centroids, gt, GROUND_MAX_ABOVE + 0.05);
      const keep = new Array<boolean>(ground.count);
      for (let c = 0; c < ground.count; c++) {
        const tIdx = under[c];
        // An upward analysis face here has its own surface cell (above): leave the ground cell out.
        keep[c] = !(tIdx >= 0 && lowSurf && tris.role[tIdx] === 0 && facesUp(gt, tIdx));
        groundProf[c] = tIdx >= 0 ? slot(tris.palette[tris.material[tIdx]]) : 0;
      }
      if (keep.some((k) => !k)) {
        const g = filterGrid(ground, keep);
        groundProf = groundProf.filter((_, c) => keep[c]);
        ground = g.count ? g : null;
        if (!ground) groundProf = null;
      }
    }
  }
  const grids: AnalysisGrid[] = [], profs: Uint8Array[] = [];
  if (lowSurf && surfProf) { grids.push(lowSurf); profs.push(surfProf); }
  if (ground && groundProf) { grids.push(ground); profs.push(groundProf); }
  return { grids, profs, ids, groundZ, rest, raised };
}
