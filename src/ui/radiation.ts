/**
 * Radiation tool: incident solar radiation on the model (kWh/m2 over a
 * period, or the average W/m2), like Ladybug's "LB Incident Radiation".
 *
 * Steps of a run:
 * 1. Load the site's climate file (built-in ERA5 EPW) and build the
 *    cumulative sky for the period (src/analysis/sky.ts: Perez all-weather
 *    sky on 145 or 577 patches, gendaymtx-compatible; ~0.1-0.2 s).
 * 2. Grids as in Sun Hours (analysis surfaces + optional ground outside the
 *    buildings); every mesh, context included, blocks the sky.
 * 3. Visibility: one ray per cell and sky/ground patch on the worker pool
 *    (src/analysis/radiation.ts). Kept between runs: changing only the
 *    period, the output or the ground reflectance reuses the rays.
 * 4. Radiation per cell = visible patches' energy x cosine.
 */
import { gridErrorText } from "./griderror";
import * as THREE from "three";
import {
  isColorSetName,
  niceRange,
  legendRampCss,
  applyLegendRange, cleanLegendRange, DEFAULT_LEGEND_RANGE, type LegendRangeSetting,
  paletteFor,
  SunHoursPool,
  analysisPool,
  USER_COLORSETS,
  type AnalysisGrid,
  cellRadiationParts,
  directionValues,
  type ColorSetName,
  type Legend,
  type RadiationDirections,
  type SkyDensity,
  type SkyMatrix,
  type SkyPeriod,
} from "../analysis";
import { loadBuiltinClimate } from "../climate/builtin";
import { fmt, t } from "../i18n";
import type { Site } from "../site";
import type { Viewport } from "../viewport/viewport";
import { resultMaterial } from "../viewport/resultmaterial";
import { setProbe } from "../viewport/probe";
import { ltr, unitSymbol, fromMetres, len, lenNum, toMetres } from "./lengths";
import { clear, h } from "./dom";
import { methodsLink } from "./methods";
import { startTask, type TaskHandle } from "./progress";
import { collectMeshInputs, drawGeometry, modelGroundZ } from "../analysis/prepare";
import { legendRangeControl } from "./legendrange";
import { clampPeriodDays, MONTH_DAYS, periodWraps } from "./period";
import type { ResultExport } from "./results";
import type { RadiationSettings } from "../project/format";
import { STACKED_FACES } from "../analysis/context";
import { isOutOfDate, runKey } from "./runstate";
import { onTreesChanged, treeState, trees } from "../urban/treestore";
import { gridStats, radiationOnTrace, radiationTrace } from "../analysis/runs";

type PresetId = "year" | "summer" | "hotSeason" | "winter" | "month" | "custom";
type Output = "total" | "average";
type Part = "total" | "direct" | "diffuse";


interface Result {
  grids: AnalysisGrid[];
  values: Float32Array[];
  legend: Legend & { ticks: number[] };
  /** The automatic legend; `legend` is this with the legend-range setting applied. */
  auto: Legend & { ticks: number[] };
  stats: { min: number; max: number; mean: number; surfaceMean?: number; groundMean?: number; cells: number; seconds: number; size: number; coarsened: boolean; rays: number; reused: boolean };
  spec: Required<SkyPeriod>;
  density: SkyDensity;
  output: Output;
  part: Part;
  reflectance: number;
  sky: SkyMatrix;
  climateLabel: string;
  rayOffset: number;
  /** Trees (U3) in the run; 0 = the plain path. */
  trees: number;
}

/** Rays of the last run, reusable while the geometry, grid, sky density and north angle stay the same. */
interface Trace {
  key: string;
  grids: AnalysisGrid[];
  bits: Uint32Array[];
  dirs: RadiationDirections;
  rays: number;
  /** Ray start offset actually used (m). */
  rayOffset: number;
}

export class RadiationTool {
  private preset: PresetId = "year";
  private month = 7;
  private custom: Required<SkyPeriod> = { startMonth: 6, startDay: 1, endMonth: 8, endDay: 31, startHour: 0, endHour: 23 };
  private density: SkyDensity = 1;
  private cellSize = 0; // 0 = automatic
  private ground = true;
  private reflectance = 0.2;
  private output: Output = "total";
  private part: Part = "total";
  private showResults = true;
  private suppressed = false;
  private legendRange: LegendRangeSetting = { ...DEFAULT_LEGEND_RANGE };
  private smooth = localStorage.getItem("shams.smoothResults") !== "0";
  private colorSet: ColorSetName = (() => {
    const s = localStorage.getItem("shams.radColours");
    return s && isColorSetName(s) ? s : paletteFor("radiation");
  })();
  private running: AbortController | null = null;
  /** The last run was cancelled (a note under Run); the settings key of the result on screen (out-of-date hint). */
  private cancelled = false;
  private ranWith: string | null = null;
  /** A run is in progress (the live link does not replace the model meanwhile). */
  get isRunning(): boolean {
    return this.running !== null;
  }
  private progress = 0;
  private stage = "";
  private error: string | null = null;
  private result: Result | null = null;
  private trace: Trace | null = null;
  private pool: SunHoursPool | null = null;
  private resultsRoot = new THREE.Group();
  private legendEl: HTMLElement;

  constructor(
    private vp: Viewport,
    private getModel: () => THREE.Object3D | null,
    private getSite: () => { site: Site; north: number; release?: string | null },
    private rerenderPanel: () => void,
  ) {
    this.resultsRoot.name = "radiation-results";
    this.resultsRoot.userData.directDraw = true;
    vp.scene.add(this.resultsRoot);
    this.legendEl = h("div", { class: "legend", hidden: true });
    vp.container.parentElement?.append(this.legendEl);
    // Trees changed: the results no longer match. The cached rays stay valid: the visibility bits
    // are made without trees (crowns are a separate pass after them, urban/treerun.ts). This holds
    // only while trees never enter the BVH: if they ever do, drop the trace here too.
    onTreesChanged(() => {
      if (this.running) this.running.abort();
      if (this.result) { this.clearResults(); this.rerenderPanel(); }
    });
  }

  // ---------------------------------------------------------------- public state

  get hasResult(): boolean {
    return !!this.result;
  }

  /** "Whole year · 145 patches" in the current language (null if no result). */
  get resultLabel(): string | null {
    return this.result ? this.resultText(this.result) : null;
  }

  /** The cumulative sky of the result on screen (for the Sky Dome view and checks); null if none. */
  get sky(): SkyMatrix | null {
    return this.result?.sky ?? null;
  }

  /** Another analysis is on screen: hide these results and their legend without clearing them. */
  setSuppressed(on: boolean) {
    this.suppressed = on;
    this.resultsRoot.visible = this.showResults && !on;
    this.legendEl.hidden = !this.result || !this.showResults || on;
    this.vp.requestRender();
  }

  /** Panel settings for the project file (period, sky detail, cell size, ground, reflectance, output). */
  getSettings(): RadiationSettings {
    return { preset: this.preset, month: this.month, custom: { ...this.custom }, density: this.density, cellSize: this.cellSize, ground: this.ground, reflectance: this.reflectance, output: this.output, part: this.part, legendRange: { ...this.legendRange } };
  }

  /** Restores saved panel settings (already validated by the project reader). Results are not stored: run again. */
  applySettings(r: RadiationSettings) {
    this.preset = r.preset;
    this.month = r.month;
    this.custom = { ...r.custom };
    this.density = r.density;
    this.cellSize = r.cellSize;
    this.ground = r.ground;
    this.reflectance = r.reflectance;
    this.output = r.output;
    this.part = r.part;
    this.legendRange = cleanLegendRange(r.legendRange);
  }

  /** The model, roles, site or north changed: results and cached rays no longer match. */
  reset() {
    this.running?.abort();
    this.cancelled = false;
    this.trace = null;
    this.clearResults();
  }

  /** Results in the common export form (src/ui/results.ts); null if none. */
  exportData(sizeText: (m: number) => string): ResultExport | null {
    const r = this.result;
    if (!r) return null;
    const T = t().radiation;
    const S = T.sheet;
    const unit = r.output === "average" ? "W/m²" : "kWh/m²";
    const fx = (v: number) => Number(v.toFixed(3));
    const partText = { total: "direct + diffuse + ground-reflected", direct: "direct sun only", diffuse: "diffuse sky + ground-reflected only" }[r.part];
    return {
      kind: "radiation",
      grids: r.grids, values: r.values, legend: r.legend, stats: r.stats,
      label: this.resultText(r), period: this.periodLabel(r.spec), root: this.resultsRoot, shown: this.showResults && !this.suppressed,
      legendTitle: this.legendTitle(r), unit, decimals: r.output === "average" ? 1 : 0, climateUsed: true,
      sunFormula: "radiance", colourSet: r.legend.palette ?? "original", rayOffset: r.rayOffset,
      fileWord: T.fileWord,
      sheet: {
        title: S.title, map: S.map, stats: this.legendTitle(r), unitsValue: fmt(S.unitsValue, { r: unit, u: "{u}" }),
        method: fmt(S.method, { n: r.sky.patches.count, g: r.reflectance, s: sizeText(r.stats.size), c: r.climateLabel, o: sizeText(r.rayOffset) }),
      },
      csv: {
        title: `incident solar radiation (${r.output === "average" ? "average W/m2 over every hour of the period" : "kWh/m2 over the period"}), one row per grid cell`,
        columns: ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", r.output === "average" ? "radiation_avg_w_m2" : "radiation_kwh_m2"],
        digits: 2,
        comments: [
          `Period: ${this.periodLabel(r.spec)} (${r.sky.hours} hours; hour h = h:00 to h+1:00 local standard time)`,
          `Climate file: ${r.climateLabel}; period sums from the file: GHI ${fx(r.sky.ghi)} kWh/m2, DNI ${fx(r.sky.dni)} kWh/m2, DHI ${fx(r.sky.dhi)} kWh/m2`,
          `Sky: Perez all-weather cumulative sky, ${r.sky.patches.count} patches (${r.density === 2 ? "Reinhart" : "Tregenza"}), sun shared into the 4 nearest patches (as Radiance gendaymtx / Ladybug); ground reflectance ${r.reflectance}`,
          `Values: ${partText}; rays from ${fx(r.rayOffset)} m off each surface to every sky and ground patch; no reflections between surfaces`,
          ...(r.trees ? [`Trees: ${r.trees}; each visible patch scaled by the transmittance of the crowns on its ray (leafless value in leaf-off months, ${treeState().leafOffMonths.join(", ")}); trunks opaque; light reflected by the ground is not reduced by tree shade on the ground`] : []),
        ],
        normals: "Normals: unit vectors; surface cells take the brighter of their two faces (closed buildings: the outer face), ground cells their upper side",
      },
    };
  }

  // ---------------------------------------------------------------- labels

  private legendTitle(r: Result): string {
    const T = t().radiation;
    const base = r.output === "average" ? T.legendAverage : T.legendTotal;
    return r.part === "total" ? base : `${base} · ${r.part === "direct" ? T.partDirectShort : T.partDiffuseShort}`;
  }

  private resultText(r: Result): string {
    const T = t().radiation;
    return `${this.periodLabel(r.spec)} · ${fmt(T.patchesN, { n: r.sky.patches.count })}`;
  }

  private period(): Required<SkyPeriod> {
    if (this.preset === "custom") return { ...this.custom };
    if (this.preset === "month") return { startMonth: this.month, startDay: 1, endMonth: this.month, endDay: MONTH_DAYS[this.month - 1], startHour: 0, endHour: 23 };
    if (this.preset === "summer") return { startMonth: 6, startDay: 1, endMonth: 8, endDay: 31, startHour: 0, endHour: 23 };
    if (this.preset === "hotSeason") return { startMonth: 5, startDay: 1, endMonth: 9, endDay: 30, startHour: 0, endHour: 23 };
    if (this.preset === "winter") return { startMonth: 12, startDay: 1, endMonth: 2, endDay: 28, startHour: 0, endHour: 23 };
    return { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31, startHour: 0, endHour: 23 };
  }

  private periodLabel(p: Required<SkyPeriod>): string {
    const L = t();
    const M = L.months;
    const whole = p.startDay === 1 && p.endDay === MONTH_DAYS[p.endMonth - 1];
    let dates: string;
    if (p.startMonth === 1 && p.endMonth === 12 && whole) dates = L.radiation.presets.year;
    else if (p.startMonth === p.endMonth && whole) dates = M[p.startMonth - 1];
    else dates = `${p.startDay} ${M[p.startMonth - 1]} – ${p.endDay} ${M[p.endMonth - 1]}`;
    const hours = p.startHour === 0 && p.endHour === 23 ? "" : ` · ${String(p.startHour).padStart(2, "0")}:00–${String(p.endHour).padStart(2, "0")}:59`;
    return `${dates}${hours}`;
  }

  private autoCell(): number {
    const r = this.vp.sceneRadius;
    const raw = Math.min(Math.max(r / 80, 0.25), 2.5);
    return Math.max(0.25, Math.round(raw * 4) / 4);
  }

  // ---------------------------------------------------------------- panel

  renderPanel(el: HTMLElement) {
    const T = t().radiation;
    const model = this.getModel();
    if (!model) {
      el.append(h("p", { class: "muted" }, T.needModel));
      return;
    }
    const busy = !!this.running;
    const select = <V extends string | number>(value: V, choices: [V, string][], f: (v: V) => void, rerender = true) =>
      h("select", {
        class: "rad-select",
        disabled: busy,
        onchange: (e: Event) => {
          const raw = (e.target as HTMLSelectElement).value;
          f((typeof value === "number" ? Number(raw) : raw) as V);
          if (rerender) this.rerenderPanel();
        },
      }, ...choices.map(([v, label]) => h("option", { value: String(v), selected: v === value }, label)));

    el.append(h("label", { class: "field" }, T.period, select(this.preset, (["year", "summer", "hotSeason", "winter", "month", "custom"] as PresetId[]).map((id) => [id, T.presets[id]] as [PresetId, string]), (v) => (this.preset = v))));
    if (this.preset === "month") el.append(h("label", { class: "field" }, T.month, select(this.month, t().months.map((m, i) => [i + 1, m] as [number, string]), (v) => (this.month = v))));
    if (this.preset === "custom") el.append(this.customFields(busy));

    const cellIn = h("input", {
      type: "number", min: "0", step: String(fromMetres(0.25)), value: this.cellSize ? lenNum(this.cellSize).replace(/,/g, "") : "", placeholder: `${T.auto} (${ltr(len(this.autoCell()))})`, disabled: busy,
      onchange: (e: Event) => {
        const v = toMetres(Number((e.target as HTMLInputElement).value));
        this.cellSize = Number.isFinite(v) && v > 0 ? v : 0;
      },
    });
    const reflIn = h("input", {
      type: "number", min: "0", max: "1", step: "0.05", value: String(this.reflectance), disabled: busy, class: "num",
      onchange: (e: Event) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (Number.isFinite(v)) this.reflectance = Math.min(1, Math.max(0, v));
      },
    });
    el.append(
      h("label", { class: "field" }, T.sky, select(this.density, [[1, T.skyStandard], [2, T.skyHigh]] as [SkyDensity, string][], (v) => (this.density = v))),
      h("p", { class: "muted small" }, T.skyHint),
      h("label", { class: "field" }, fmt(T.cell, { u: unitSymbol() }), cellIn),
      toggle(T.ground, this.ground, (v) => (this.ground = v), busy),
      h("label", { class: "field" }, T.reflectance, reflIn),
      h("label", { class: "field" }, T.output, select(this.output, [["total", T.outTotal], ["average", T.outAverage]] as [Output, string][], (v) => (this.output = v))),
      h("label", { class: "field" }, T.part, select(this.part, [["total", T.partTotal], ["direct", T.partDirect], ["diffuse", T.partDiffuse]] as [Part, string][], (v) => (this.part = v))),
      legendRangeControl(this.legendRange, this.result ? this.result.auto : null, (s) => { this.legendRange = s; if (this.result) { this.relegend(this.result); this.redraw(); } this.rerenderPanel(); }, busy),
      h("p", { class: "muted small" }, T.contextNote),
      ...(trees().length ? [h("p", { class: "muted small" }, fmt(T.treesNote, { n: trees().length }))] : []),
      h("p", { class: "muted small" }, T.reflNote),
      methodsLink("radiation"),
    );

    if (busy) {
      el.append(
        h("p", { class: "muted small rad-stage", role: "status" }, this.stage),
        h("div", { class: "progress" }, h("div", { class: "bar", style: `width:${Math.round(this.progress * 100)}%` })),
        h("button", { class: "btn wide", onclick: () => this.running?.abort() }, T.cancel),
      );
    } else {
      el.append(h("button", { class: "btn primary wide", onclick: () => void this.run() }, this.result ? T.rerun : T.run));
      if (this.trace) el.append(h("p", { class: "muted small" }, T.reuseHint));
    }
    if (this.error) el.append(h("p", { class: "error" }, this.error));
    else if (this.cancelled && !busy) el.append(h("p", { class: "muted small", role: "status" }, T.cancelled));
    else if (this.result && !busy && isOutOfDate(this.ranWith, this.getSettings())) el.append(h("p", { class: "muted small", role: "status" }, T.outOfDate));

    const r = this.result;
    if (r) {
      const unit = r.output === "average" ? "W/m²" : "kWh/m²";
      const v = (x: number) => `${x.toLocaleString("en-US", { maximumFractionDigits: r.output === "average" ? 1 : 0 })} ${unit}`;
      el.append(
        h("h3", {}, T.results),
        h("p", { class: "muted small" }, `${this.legendTitle(r)} · ${this.resultText(r)}`),
        h("table", { class: "kv" },
          row(T.mean, v(r.stats.mean)),
          ...(r.stats.surfaceMean != null && r.stats.groundMean != null ? [row(T.meanSurface, v(r.stats.surfaceMean)), row(T.meanGround, v(r.stats.groundMean))] : []),
          row(T.min, v(r.stats.min)),
          row(T.max, v(r.stats.max)),
          row(T.open, v(this.openGround(r))),
          row(T.cells, `${r.stats.cells.toLocaleString()} · ${len(r.stats.size)}`),
          row(T.time, `${r.stats.seconds.toFixed(1)} s${r.stats.reused ? ` · ${T.reused}` : ""}`),
          row(T.climate, r.climateLabel),
        ),
        ...(r.stats.coarsened ? [h("p", { class: "warn" }, fmt(T.coarsened, { s: len(r.stats.size) }))] : []),
        toggle(T.show, this.showResults, (on) => {
          this.showResults = on;
          this.resultsRoot.visible = on && !this.suppressed;
          this.legendEl.hidden = !on || this.suppressed;
          this.vp.requestRender();
        }, false),
        h("label", { class: "field" }, T.colours,
          h("select", {
            class: "rad-select",
            onchange: (e: Event) => {
              const c = (e.target as HTMLSelectElement).value;
              if (isColorSetName(c)) { this.colorSet = c; localStorage.setItem("shams.radColours", c); r.auto.palette = c; this.relegend(r); this.redraw(); }
            },
          }, ...USER_COLORSETS.map((n) => h("option", { value: n, selected: (r.legend.palette ?? "original") === n }, T.colourNames[n as keyof typeof T.colourNames] ?? n))),
        ),
        toggle(T.smooth, this.smooth, (on) => {
          this.smooth = on;
          localStorage.setItem("shams.smoothResults", on ? "1" : "0");
          this.redraw();
        }, false),
        h("p", { class: "muted small" }, T.smoothHint),
        h("button", { class: "btn wide", onclick: () => { this.clearResults(); this.rerenderPanel(); } }, T.clear),
      );
    }
  }

  /** What an open horizontal surface gets in the same sky, part and output: the reference for the colours. */
  private openGround(r: Result): number {
    const p = r.sky.patches;
    let s = 0;
    for (let i = 0; i < p.count; i++) s += p.vectors[3 * i + 2] * ((r.part !== "diffuse" ? r.sky.direct[i] : 0) + (r.part !== "direct" ? r.sky.diffuse[i] : 0));
    return r.output === "average" ? (s * 1000) / Math.max(1, r.sky.hours) : s;
  }

  private customFields(disabled: boolean) {
    const L = t();
    const c = this.custom;
    const monthSel = (key: "startMonth" | "endMonth") => h("select", {
      disabled, onchange: (e: Event) => { c[key] = Number((e.target as HTMLSelectElement).value); Object.assign(c, clampPeriodDays(c)); this.rerenderPanel(); },
    }, ...L.months.map((m, i) => h("option", { value: String(i + 1), selected: c[key] === i + 1 }, m)));
    const num = (key: "startDay" | "endDay" | "startHour" | "endHour", min: number, max: number) => h("input", {
      type: "number", min: String(min), max: String(max), value: String(c[key]), class: "num", disabled,
      onchange: (e: Event) => {
        const v = Math.round(Number((e.target as HTMLInputElement).value));
        if (Number.isFinite(v)) c[key] = Math.min(Math.max(v, min), max);
        if (key !== "startHour" && key !== "endHour") { Object.assign(c, clampPeriodDays(c)); this.rerenderPanel(); } // the "wraps over New Year" note
      },
    });
    const T = L.radiation;
    return h("div", { class: "custom-period" },
      h("div", { class: "field" }, h("span", {}, T.from), h("span", { class: "pair" }, num("startDay", 1, 31), monthSel("startMonth"))),
      h("div", { class: "field" }, h("span", {}, T.to), h("span", { class: "pair" }, num("endDay", 1, 31), monthSel("endMonth"))),
      h("div", { class: "field" }, h("span", {}, T.hours), h("span", { class: "pair" }, num("startHour", 0, 23), "–", num("endHour", 0, 23))),
      ...(periodWraps(c) ? [h("p", { class: "muted small", role: "note" }, T.wrapsNote)] : []),
      h("p", { class: "muted small" }, T.hourNote),
    );
  }

  // ---------------------------------------------------------------- run

  private task: TaskHandle | null = null;

  private setStage(stage: string, progress: number | null) {
    this.stage = stage;
    this.task?.update(stage, progress);
    if (progress == null) return;
    this.progress = progress;
    const bar = document.querySelector(".panel .progress .bar") as HTMLElement | null;
    if (bar) bar.style.width = `${Math.round(progress * 100)}%`;
    const st = document.querySelector(".panel .rad-stage");
    if (st) st.textContent = stage;
  }

  async run() {
    const model = this.getModel();
    if (!model || this.running) return;
    const T = t().radiation;
    this.error = null;
    this.cancelled = false;
    const ranWith = runKey(this.getSettings());
    const ctrl = new AbortController();
    this.running = ctrl;
    this.stage = T.stageClimate;
    this.progress = 0;
    this.rerenderPanel();
    const t0 = performance.now();
    const TT = t().tasks;
    this.task = startTask(TT.radiation, { onCancel: () => ctrl.abort() });
    this.task.update(T.stageClimate, null);
    try {
      const { site, north, release } = this.getSite();
      // Clamp days to the month (custom fields allow 31 everywhere).
      const spec = clampPeriodDays(this.period());
      const climate = await loadBuiltinClimate(site.id, release ?? undefined);
      if (ctrl.signal.aborted) throw abortErr();
      this.setStage(T.stageSky, 0.02);
      if (!this.pool) this.pool = analysisPool(); // shared with the other tool
      // The sky (~0.1-0.2 s for a year) is made in a worker.
      const sky = await this.pool.call<SkyMatrix>("sky", { weather: climate.data, period: spec, options: { density: this.density, groundReflectance: this.reflectance } }, { signal: ctrl.signal });

      const size = this.cellSize || this.autoCell();
      const key = `${model.uuid}|${size}|${this.ground}|${this.density}|${north}`;
      let trace = this.trace && this.trace.key === key ? this.trace : null;
      const reused = !!trace;
      if (!trace) {
        this.setStage(T.stageGrid, 0.04);
        // Glass blocks the sky unless "Glass lets sunlight through" is on (userData.letsSunThrough, as in Sun Hours).
        // The blocker BVH and the grids are built in a worker (analysis/prepare.ts).
        const meshes = collectMeshInputs(model);
        if (!meshes.some((m) => m.blocker)) throw new Error(T.noGeometry);
        const stageLabel = { blockers: TT.stageBlockers, grid: TT.stageGrid, ground: TT.stageGrid };
        const prep = await this.pool.prepare({ meshes, cellSize: size, ground: this.ground, groundZ: modelGroundZ(model) }, { signal: ctrl.signal, onStage: (st) => this.setStage(stageLabel[st], null) });
        const grids = prep.grids;
        if (!grids.length || grids.every((g) => g.count === 0)) throw new Error(T.noAnalysis);
        const total = grids.reduce((n, g) => n + g.count, 0);
        const run = await radiationTrace({
          pool: this.pool, grids, maxAbs: prep.maxAbs, patches: sky.patches, north, signal: ctrl.signal,
          onProgress: (f) => this.setStage(fmt(T.stageRays, { n: total.toLocaleString() }), 0.05 + 0.93 * f),
        });
        trace = { key, ...run };
        this.trace = trace;
      }
      this.setStage(T.stageSum, 0.99);
      const scale = this.output === "average" ? 1000 / Math.max(1, sky.hours) : 1;
      const treeCount = trees().length;
      const values = await radiationOnTrace({
        pool: this.pool, trace, sky, weather: climate.data, period: spec, density: this.density, reflectance: this.reflectance, part: this.part, scale, signal: ctrl.signal,
      });
      const { min, max, mean, byKind, cells } = gridStats(trace.grids, values);
      const nr = niceRange(min, max > min ? max : min + 1, 6);
      const auto = { min: nr.min, max: nr.max, ticks: nr.ticks, palette: this.colorSet, zeroColor: null };
      this.result = {
        grids: trace.grids, values,
        legend: applyLegendRange(auto, this.legendRange), auto,
        stats: { min, max, mean, surfaceMean: byKind.surface?.mean, groundMean: byKind.ground?.mean, cells, seconds: (performance.now() - t0) / 1000, size: trace.grids[0].size, coarsened: trace.grids.some((g) => g.coarsened), rays: trace.rays, reused },
        spec, density: this.density, output: this.output, part: this.part, reflectance: this.reflectance, sky, climateLabel: climate.label, rayOffset: trace.rayOffset, trees: treeCount,
      };
      this.setStage(TT.stageColours, null);
      await this.draw(ctrl.signal);
      this.ranWith = ranWith;
    } catch (e) {
      if ((e as Error)?.name === "AbortError") this.cancelled = true;
      else this.error = (e as Error)?.message === STACKED_FACES ? T.stackedFaces : gridErrorText((e as Error)?.message) ?? (e as Error)?.message ?? String(e);
    } finally {
      this.task?.done();
      this.task = null;
      this.running = null;
      this.rerenderPanel();
    }
  }

  // ---------------------------------------------------------------- drawing

  private clearResults() {
    this.result = null;
    this.disposeMeshes();
    this.legendEl.hidden = true;
    this.vp.requestRender();
  }

  private disposeMeshes() {
    this.resultsRoot.traverse((o) => {
      (o as THREE.Mesh).geometry?.dispose();
      ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose?.();
    });
    this.resultsRoot.clear();
  }

  private drawToken = 0;

  /** The legend to draw: the automatic one (which carries the chosen colour set) with the legend-range setting applied. */
  private relegend(r: Result) {
    r.legend = applyLegendRange(r.auto, this.legendRange);
  }

  /** A redraw from a toggle: a worker failure is shown in the panel, never an unhandled rejection. */
  private redraw() {
    this.draw().catch((e) => {
      if ((e as Error)?.name === "AbortError") return;
      this.error = (e as Error)?.message ?? String(e);
      this.rerenderPanel();
    });
  }

  /** Result meshes; their arrays (and the smooth colours) are made in a worker. */
  private async draw(signal?: AbortSignal) {
    const r = this.result;
    if (!r || !this.pool) return;
    const token = ++this.drawToken;
    const arrays = await this.pool.draw(r.grids, r.values, this.smooth, { signal });
    if (token !== this.drawToken || r !== this.result) return; // a newer draw or result came meanwhile
    this.disposeMeshes();
    r.grids.forEach((g, i) => {
      const geo = drawGeometry(arrays[i]);
      const mesh = new THREE.Mesh(geo, resultMaterial(r.legend));
      mesh.userData.noAO = true;
      setProbe(mesh, { grid: g, read: (c) => this.probeCell(r, i, c) });
      if (g.kind === "ground") mesh.position.z = this.vp.sceneRadius * 2e-4;
      this.resultsRoot.add(mesh);
    });
    this.resultsRoot.visible = this.showResults && !this.suppressed;
    this.renderLegend();
    this.vp.requestRender();
  }

  /** Value probe: the cell's value, and its direct / diffuse parts from the kept rays (no trees). */
  private probeCell(r: Result, gi: number, c: number) {
    const v = r.values[gi][c];
    if (!Number.isFinite(v)) return null;
    const L = t();
    const unit = r.output === "average" ? "W/m²" : "kWh/m²";
    const f = (x: number) => `${x.toLocaleString("en-US", { maximumFractionDigits: r.output === "average" ? 1 : 0 })} ${unit}`;
    const rows: [string, string][] = [];
    let note: string | undefined;
    const tr = this.trace;
    if (r.trees) note = L.probe.splitTrees;
    else if (tr && tr.grids === r.grids) {
      const scale = r.output === "average" ? 1000 / Math.max(1, r.sky.hours) : 1;
      const vals = this.probeVals?.sky === r.sky ? this.probeVals : (this.probeVals = { sky: r.sky, direct: directionValues(r.sky, "direct"), diffuse: directionValues(r.sky, "diffuse") });
      const p = cellRadiationParts(tr.bits[gi], r.grids[gi].normals, c, tr.dirs, vals.direct, vals.diffuse, r.grids[gi].kind !== "ground");
      if (r.part !== "diffuse") rows.push([L.probe.direct, f(p.direct * scale)]);
      if (r.part !== "direct") rows.push([L.probe.diffuse, f(p.diffuse * scale)]);
    }
    return { title: this.legendTitle(r), value: f(v), rows, note };
  }
  private probeVals: { sky: SkyMatrix; direct: Float64Array; diffuse: Float64Array } | null = null;

  renderLegend() {
    const r = this.result;
    const el = this.legendEl;
    clear(el);
    if (!r) {
      el.hidden = true;
      return;
    }
    const L = r.legend;
    el.hidden = !this.showResults || this.suppressed;
    el.append(
      h("div", { class: "legend-title" }, this.legendTitle(r)),
      h("div", { class: "legend-sub" }, this.resultText(r)),
      h("div", { class: "legend-body", dir: "ltr" },
        h("div", { class: "legend-ramp", style: `background:${legendRampCss({ ...L, palette: L.palette ?? "original" })}` }),
        h("div", { class: "legend-ticks" }, ...[...L.ticks].reverse().map((v) => h("span", {}, v.toLocaleString("en-US")))),
      ),
    );
  }
}


function row(k: string, v: string) {
  return h("tr", {}, h("th", {}, k), h("td", {}, h("bdi", { dir: "ltr" }, v)));
}
function toggle(label: string, value: boolean, set: (v: boolean) => void, disabled: boolean) {
  return h("label", { class: "toggle" },
    h("input", { type: "checkbox", checked: value, disabled, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }),
    label);
}
const abortErr = () => new DOMException("Radiation run cancelled", "AbortError");
