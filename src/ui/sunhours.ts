/**
 * Sun Hours tool: panel, run/cancel, false-colour result meshes and legend.
 * Uses the analysis engine in src/analysis (ray casting on a worker pool).
 *
 * Analysis surfaces = meshes whose role is not "context". All meshes (context
 * included) block the sun. Ground cells are optional and evaluated one-sided.
 */
import { gridErrorText } from "./griderror";
import * as THREE from "three";
import {
  legendRampCss,
  applyLegendRange, cleanLegendRange, DEFAULT_LEGEND_RANGE, type LegendRangeSetting,
  paletteFor,
  isColorSetName,
  USER_COLORSETS,
  type ColorSetName,
  sunHoursLegend,
  SunHoursPool,
  analysisPool,
  sunVectors,
  type AnalysisGrid,
  type Legend,
  type SunPeriod,
} from "../analysis";
import { fmt, t } from "../i18n";
import type { Site } from "../site";
import type { Viewport } from "../viewport/viewport";
import { resultMaterial } from "../viewport/resultmaterial";
import { setProbe } from "../viewport/probe";
import { ltr, unitSymbol, fromMetres, len, lenNum, toMetres } from "./lengths";
import { clear, h } from "./dom";
import { methodsLink } from "./methods";
import { legendRangeControl } from "./legendrange";
import { startTask } from "./progress";
import { collectMeshInputs, drawGeometry, modelGroundZ } from "../analysis/prepare";
import { clampPeriodDays, periodWraps } from "./period";
import type { SunHoursSettings } from "../project/format";
import { STACKED_FACES } from "../analysis/context";
import { isOutOfDate, runKey } from "./runstate";
import { onTreesChanged, trees } from "../urban/treestore";
import { gridStats, sunHoursOnGrids } from "../analysis/runs";

type PresetId = "dec21" | "jun21" | "mar21" | "winter" | "summer" | "hotSeason" | "year" | "custom";
const PRESETS: Record<Exclude<PresetId, "custom">, Omit<SunPeriod, "timestep">> = {
  dec21: { startMonth: 12, startDay: 21, endMonth: 12, endDay: 21 },
  jun21: { startMonth: 6, startDay: 21, endMonth: 6, endDay: 21 },
  mar21: { startMonth: 3, startDay: 21, endMonth: 3, endDay: 21 },
  winter: { startMonth: 12, startDay: 1, endMonth: 2, endDay: 28 },
  summer: { startMonth: 6, startDay: 1, endMonth: 8, endDay: 31 },
  hotSeason: { startMonth: 5, startDay: 1, endMonth: 9, endDay: 30 },
  year: { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 },
};

interface Result {
  grids: AnalysisGrid[];
  values: Float32Array[];
  legend: Legend & { ticks: number[] };
  /** The automatic legend; `legend` is this with the legend-range setting applied. */
  auto: Legend & { ticks: number[] };
  stats: { min: number; max: number; mean: number; surfaceMean?: number; groundMean?: number; cells: number; seconds: number; size: number; coarsened: boolean };
  /** Period the result was run with; labels are made from it in the current UI language. */
  spec: SunPeriod;
  timestep: number;
  /** Ray start offset actually used (m). */
  rayOffset: number;
  /** Trees (U3) in the run; 0 = the plain sun-hours path. */
  trees: number;
}

export class SunHoursTool {
  private preset: PresetId = "dec21";
  private custom: SunPeriod = { startMonth: 12, startDay: 1, endMonth: 2, endDay: 28, startHour: 0, endHour: 23 };
  private timestep: 1 | 2 | 4 | 6 = 4;
  private cellSize = 0; // 0 = automatic
  private ground = true;
  private showResults = true;
  /** Hidden while another analysis's results are on screen (setSuppressed). */
  private suppressed = false;
  /** Legend range of the result map (automatic or fixed min-max, colour bands). */
  private legendRange: LegendRangeSetting = { ...DEFAULT_LEGEND_RANGE };
  /** Smooth colours between cells (display only; numbers are per cell). */
  private smooth = localStorage.getItem("shams.smoothResults") !== "0";
  /** Ladybug colour set for the result map (default Ladybug's "original", as every map). */
  private colorSet: ColorSetName = (() => {
    const s = localStorage.getItem("shams.sunColours");
    return s && isColorSetName(s) ? s : paletteFor("sunHours");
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
  private error: string | null = null;
  private result: Result | null = null;
  private pool: SunHoursPool | null = null;
  private resultsRoot = new THREE.Group();
  private legendEl: HTMLElement;

  constructor(
    private vp: Viewport,
    private getModel: () => THREE.Object3D | null,
    private getSite: () => { site: Site; north: number },
    private rerenderPanel: () => void,
  ) {
    this.resultsRoot.name = "results";
    // Drawn after AO / tone mapping in Rendered and Arctic modes (display.ts).
    this.resultsRoot.userData.directDraw = true;
    vp.scene.add(this.resultsRoot);
    this.legendEl = h("div", { class: "legend", hidden: true });
    vp.container.parentElement?.append(this.legendEl);
    // Trees changed: results no longer match the scene (there are no cached rays here).
    onTreesChanged(() => { if (this.result || this.running) { this.reset(); this.rerenderPanel(); } });
  }

  /** Period and timestep of the results on screen, for the result header (null if none). */
  get resultLabel(): string | null {
    return this.result ? this.resultText(this.result) : null;
  }

  /** "21 Dec · 4 per hour" in the language shown now (not the one the run started in). */
  private resultText(r: Result): string {
    return `${this.periodLabel(r.spec)} · ${fmt(t().sunHours.perHour, { n: r.timestep })}`;
  }

  /** Panel settings for the project file. */
  getSettings(): SunHoursSettings {
    return { preset: this.preset, custom: { startMonth: this.custom.startMonth, startDay: this.custom.startDay, endMonth: this.custom.endMonth, endDay: this.custom.endDay, startHour: this.custom.startHour ?? 0, endHour: this.custom.endHour ?? 23 }, timestep: this.timestep, cellSize: this.cellSize, ground: this.ground, legendRange: { ...this.legendRange }, colourSet: this.colorSet };
  }

  /** Restores saved panel settings (validated by the project reader). */
  applySettings(r: SunHoursSettings) {
    this.preset = r.preset;
    this.custom = { ...r.custom };
    this.timestep = r.timestep;
    this.cellSize = r.cellSize;
    this.ground = r.ground;
    this.legendRange = cleanLegendRange(r.legendRange);
    // A project saved with a colour set keeps it; an older one keeps this machine's choice.
    if (r.colourSet && isColorSetName(r.colourSet)) this.colorSet = r.colourSet;
  }

  /** Results and their result meshes, for Export (src/ui/export.ts); null if none. */
  get exportData() {
    const r = this.result;
    return r ? { grids: r.grids, values: r.values, legend: r.legend, stats: r.stats, label: this.resultText(r), period: this.periodLabel(r.spec), timestep: r.timestep, rayOffset: r.rayOffset, trees: r.trees, root: this.resultsRoot, shown: this.showResults } : null;
  }

  /** Another analysis (Radiation) is on screen: hide these results and their legend without clearing them. */
  setSuppressed(on: boolean) {
    this.suppressed = on;
    this.resultsRoot.visible = this.showResults && !on;
    this.legendEl.hidden = !this.result || !this.showResults || on;
    this.vp.requestRender();
  }

  /** The model changed: old results no longer match it. */
  reset() {
    this.running?.abort();
    this.cancelled = false;
    this.clearResults();
  }

  private clearResults() {
    this.result = null;
    this.resultsRoot.traverse((o) => {
      (o as THREE.Mesh).geometry?.dispose();
      ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose?.();
    });
    this.resultsRoot.clear();
    this.legendEl.hidden = true;
    this.vp.requestRender();
  }

  /**
   * Automatic cell size: about 1/80 of the scene radius, 0.25-2.5 m, in
   * quarter metres. Cells are squares of this size (before 2026-12-06 they
   * were triangles with this longest edge, about 4x smaller in area, and the
   * divisor was 40), so the default resolution and cell count stay similar.
   */
  private autoCell(): number {
    const r = this.vp.sceneRadius;
    const raw = Math.min(Math.max(r / 80, 0.25), 2.5);
    return Math.max(0.25, Math.round(raw * 4) / 4);
  }

  private period(): SunPeriod {
    const base = this.preset === "custom" ? clampPeriodDays(this.custom) : { ...PRESETS[this.preset], startHour: 0, endHour: 23 };
    return { ...base, timestep: this.timestep };
  }

  /** Colour-set name in the current language, the default marked. */
  private colourLabel(n: string): string {
    const names = t().radiation.colourNames as Record<string, string>;
    // Radiation's names mark Original as the default; re-mark whichever set is this tool's default.
    const name = (names[n] ?? n).replace(/\s*\([^)]*\)$/, "");
    return n === paletteFor("sunHours") ? fmt(t().sunHours.colourDefault, { c: name }) : name;
  }

  private periodLabel(p: SunPeriod = this.period()): string {
    const T = t();
    const M = T.months;
    const d = (m: number, day: number) => `${day} ${M[m - 1]}`;
    const dates = p.startMonth === p.endMonth && p.startDay === p.endDay ? d(p.startMonth, p.startDay) : `${d(p.startMonth, p.startDay)} – ${d(p.endMonth, p.endDay)}`;
    const hours = (p.startHour ?? 0) === 0 && (p.endHour ?? 23) === 23 ? "" : ` · ${String(p.startHour).padStart(2, "0")}:00–${String(p.endHour).padStart(2, "0")}:59`;
    return `${dates}${hours}`;
  }

  renderPanel(el: HTMLElement) {
    const T = t().sunHours;
    const model = this.getModel();
    if (!model) {
      el.append(h("p", { class: "muted" }, T.needModel));
      return;
    }
    const busy = !!this.running;
    const presetSel = h("select", {
      disabled: busy,
      onchange: (e: Event) => {
        this.preset = (e.target as HTMLSelectElement).value as PresetId;
        this.rerenderPanel();
      },
    }, ...(["dec21", "jun21", "mar21", "winter", "summer", "hotSeason", "year", "custom"] as PresetId[]).map((id) =>
      h("option", { value: id, selected: this.preset === id }, T.presets[id])));
    el.append(h("label", { class: "field" }, T.period, presetSel));

    if (this.preset === "custom") el.append(this.customFields(busy));

    const stepSel = h("select", {
      disabled: busy,
      onchange: (e: Event) => (this.timestep = Number((e.target as HTMLSelectElement).value) as 1 | 2 | 4 | 6),
    }, ...[1, 2, 4, 6].map((n) => h("option", { value: String(n), selected: this.timestep === n }, fmt(T.perHour, { n }))));
    const cellIn = h("input", {
      type: "number", min: "0", step: String(fromMetres(0.25)), value: this.cellSize ? lenNum(this.cellSize).replace(/,/g, "") : "", placeholder: `${T.auto} (${ltr(len(this.autoCell()))})`, disabled: busy,
      onchange: (e: Event) => {
        // Typed in the model's unit, kept in metres.
        const v = toMetres(Number((e.target as HTMLInputElement).value));
        this.cellSize = Number.isFinite(v) && v > 0 ? v : 0;
      },
    });
    el.append(
      h("label", { class: "field" }, T.timestep, stepSel),
      h("label", { class: "field" }, fmt(T.cell, { u: unitSymbol() }), cellIn),
      toggle(T.ground, this.ground, (v) => (this.ground = v), busy),
      legendRangeControl(this.legendRange, this.result ? this.result.auto : null, (s) => { this.legendRange = s; if (this.result) { this.relegend(this.result); this.redraw(); } this.rerenderPanel(); }, busy),
      h("p", { class: "muted small" }, T.contextNote),
      ...(trees().length ? [h("p", { class: "muted small" }, fmt(T.treesNote, { n: trees().length }))] : []),
      methodsLink("sunHours"),
    );

    if (busy) {
      el.append(
        h("div", { class: "progress" }, h("div", { class: "bar", style: `width:${Math.round(this.progress * 100)}%` })),
        h("button", { class: "btn wide", onclick: () => this.running?.abort() }, T.cancel),
      );
    } else {
      el.append(h("button", { class: "btn primary wide", onclick: () => void this.run() }, this.result ? T.rerun : T.run));
    }
    if (this.error) el.append(h("p", { class: "error" }, this.error));
    else if (this.cancelled && !busy) el.append(h("p", { class: "muted small", role: "status" }, T.cancelled));
    else if (this.result && !busy && isOutOfDate(this.ranWith, this.getSettings())) el.append(h("p", { class: "muted small", role: "status" }, T.outOfDate));

    const r = this.result;
    const U = t().export.sheet.hUnit;
    if (r) {
      el.append(
        h("h3", {}, T.results),
        h("p", { class: "muted small" }, this.resultText(r)),
        h("table", { class: "kv" },
          row(T.mean, `${r.stats.mean.toFixed(1)} ${U}`),
          ...(r.stats.surfaceMean != null && r.stats.groundMean != null ? [row(T.meanSurface, `${r.stats.surfaceMean.toFixed(1)} ${U}`), row(T.meanGround, `${r.stats.groundMean.toFixed(1)} ${U}`)] : []),
          row(T.min, `${r.stats.min.toFixed(1)} ${U}`),
          row(T.max, `${r.stats.max.toFixed(1)} ${U}`),
          row(T.cells, `${r.stats.cells.toLocaleString()} · ${len(r.stats.size)}`),
          row(T.time, `${r.stats.seconds.toFixed(1)} s`),
        ),
        ...(r.stats.coarsened ? [h("p", { class: "warn" }, fmt(T.coarsened, { s: len(r.stats.size) }))] : []),
        toggle(T.show, this.showResults, (v) => {
          this.showResults = v;
          this.resultsRoot.visible = v;
          this.legendEl.hidden = !v;
          this.vp.requestRender();
        }, false),
        h("label", { class: "field" }, T.colours,
          h("select", {
            onchange: (e: Event) => {
              const v = (e.target as HTMLSelectElement).value;
              if (isColorSetName(v)) { this.colorSet = v; localStorage.setItem("shams.sunColours", v); r.auto.palette = v; this.relegend(r); this.redraw(); }
            },
          }, ...USER_COLORSETS.map((n) => h("option", { value: n, selected: (r.legend.palette ?? paletteFor("sunHours")) === n }, this.colourLabel(n)))),
        ),
        toggle(T.smooth, this.smooth, (v) => {
          this.smooth = v;
          localStorage.setItem("shams.smoothResults", v ? "1" : "0");
          this.redraw();
        }, false),
        h("p", { class: "muted small" }, T.smoothHint),
        h("button", { class: "btn wide", onclick: () => { this.clearResults(); this.rerenderPanel(); } }, T.clear),
      );
    }
  }

  private customFields(disabled: boolean) {
    const T = t();
    const c = this.custom;
    const monthSel = (key: "startMonth" | "endMonth") => h("select", {
      disabled, onchange: (e: Event) => { c[key] = Number((e.target as HTMLSelectElement).value); Object.assign(c, clampPeriodDays(c)); this.rerenderPanel(); },
    }, ...T.months.map((m, i) => h("option", { value: String(i + 1), selected: c[key] === i + 1 }, m)));
    const num = (key: "startDay" | "endDay" | "startHour" | "endHour", min: number, max: number) => h("input", {
      type: "number", min: String(min), max: String(max), value: String(c[key] ?? 0), class: "num", disabled,
      onchange: (e: Event) => {
        const v = Math.round(Number((e.target as HTMLInputElement).value));
        if (Number.isFinite(v)) (c as unknown as Record<string, number>)[key] = Math.min(Math.max(v, min), max);
        if (key !== "startHour" && key !== "endHour") { Object.assign(c, clampPeriodDays(c)); this.rerenderPanel(); } // the "wraps over New Year" note
      },
    });
    const S = T.sunHours;
    return h("div", { class: "custom-period" },
      h("div", { class: "field" }, h("span", {}, S.from), h("span", { class: "pair" }, num("startDay", 1, 31), monthSel("startMonth"))),
      h("div", { class: "field" }, h("span", {}, S.to), h("span", { class: "pair" }, num("endDay", 1, 31), monthSel("endMonth"))),
      h("div", { class: "field" }, h("span", {}, S.hours), h("span", { class: "pair" }, num("startHour", 0, 23), "–", num("endHour", 0, 23))),
      ...(periodWraps(c) ? [h("p", { class: "muted small", role: "note" }, T.radiation.wrapsNote)] : []),
    );
  }

  async run() {
    const model = this.getModel();
    if (!model || this.running) return;
    const T = t().sunHours;
    this.error = null;
    this.cancelled = false;
    const ranWith = runKey(this.getSettings());
    this.progress = 0;
    const ctrl = new AbortController();
    this.running = ctrl;
    this.rerenderPanel();
    const t0 = performance.now();
    const TT = t().tasks;
    const task = startTask(TT.sunHours, { onCancel: () => ctrl.abort() });
    try {
      const { site, north } = this.getSite();
      const size = this.cellSize || this.autoCell();
      // Geometry: everything blocks the sun; only non-context meshes get results.
      // (Glass blocks the sun unless "Glass lets sunlight through" is on: userData.letsSunThrough, import/glass.ts.)
      // The blocker BVH and the grids are built in a worker (analysis/prepare.ts).
      const meshes = collectMeshInputs(model);
      if (!meshes.some((m) => m.blocker)) throw new Error(T.noGeometry);
      if (!this.pool) this.pool = analysisPool(); // shared with the other tool
      task.update(TT.stagePrepare, null);
      const stageLabel = { blockers: TT.stageBlockers, grid: TT.stageGrid, ground: TT.stageGrid };
      const prep = await this.pool.prepare({ meshes, cellSize: size, ground: this.ground, groundZ: modelGroundZ(model) }, { signal: ctrl.signal, onStage: (st) => task.update(stageLabel[st], null) });
      const grids = prep.grids;
      const maxAbs = prep.maxAbs;
      if (!grids.length) throw new Error(T.noAnalysis);
      const sun = sunVectors({ lat: site.lat, lon: site.lon, tz: site.tz, northDeg: north }, this.period());
      const total = grids.reduce((n, g) => n + g.count, 0);
      const run = await sunHoursOnGrids({
        pool: this.pool, grids, maxAbs, sun, signal: ctrl.signal,
        onProgress: (f) => {
          this.progress = f;
          const bar = document.querySelector(".panel .progress .bar") as HTMLElement | null;
          if (bar) bar.style.width = `${Math.round(this.progress * 100)}%`;
          task.update(fmt(TT.stageRays, { n: total.toLocaleString() }), this.progress);
        },
      });
      const { values, rayOffset } = run;
      // Area-weighted statistics over all cells, and per kind (building surfaces / ground).
      const { min, max, mean, byKind } = gridStats(grids, values);
      const merged = new Float32Array(total);
      let o = 0;
      values.forEach((v) => (merged.set(v, o), (o += v.length)));
      const auto = sunHoursLegend(merged, 6, this.colorSet);
      const legend = applyLegendRange(auto, this.legendRange);
      this.result = {
        grids, values, legend, auto,
        stats: { min, max, mean, surfaceMean: byKind.surface?.mean, groundMean: byKind.ground?.mean, cells: total, seconds: (performance.now() - t0) / 1000, size: grids[0].size, coarsened: grids.some((g) => g.coarsened) },
        spec: this.period(),
        timestep: this.timestep,
        rayOffset,
        trees: run.trees,
      };
      task.update(TT.stageColours, null);
      await this.draw(ctrl.signal);
      this.ranWith = ranWith;
    } catch (e) {
      if ((e as Error)?.name === "AbortError") this.cancelled = true;
      else this.error = (e as Error)?.message === STACKED_FACES ? T.stackedFaces : gridErrorText((e as Error)?.message) ?? (e as Error)?.message ?? String(e);
    } finally {
      task.done();
      this.running = null;
      this.rerenderPanel();
    }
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
    this.resultsRoot.traverse((o) => {
      (o as THREE.Mesh).geometry?.dispose();
      ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose?.();
    });
    this.resultsRoot.clear();
    r.grids.forEach((g, i) => {
      const geo = drawGeometry(arrays[i]);
      const mat = resultMaterial(r.legend);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.userData.noAO = true;
      const vals = r.values[i];
      setProbe(mesh, {
        grid: g,
        read: (c) => {
          const v = vals[c];
          if (!Number.isFinite(v)) return null;
          const L = t();
          return {
            title: r.trees ? L.sunHours.legendTitleTrees : L.sunHours.legendTitle,
            value: `${v.toLocaleString("en-US", { maximumFractionDigits: 1 })} ${L.export.sheet.hUnit}`,
            rows: [[L.probe.period, this.resultText(r)]],
            note: r.trees ? L.probe.equivalent : undefined,
          };
        },
      });
      // Lift ground cells a hair so they never fight with a site plane.
      if (g.kind === "ground") mesh.position.z = this.vp.sceneRadius * 2e-4;
      this.resultsRoot.add(mesh);
    });
    this.resultsRoot.visible = this.showResults && !this.suppressed;
    this.renderLegend();
    this.vp.requestRender();
  }

  renderLegend() {
    const r = this.result;
    const el = this.legendEl;
    clear(el);
    if (!r) {
      el.hidden = true;
      return;
    }
    const T = t().sunHours;
    const L = r.legend;
    el.hidden = !this.showResults || this.suppressed;
    el.append(
      h("div", { class: "legend-title" }, r.trees ? T.legendTitleTrees : T.legendTitle),
      h("div", { class: "legend-sub" }, this.resultText(r)),
      h("div", { class: "legend-body", dir: "ltr" },
        h("div", { class: "legend-ramp", style: `background:${legendRampCss({ ...L, palette: L.palette ?? paletteFor("sunHours") })}` }),
        h("div", { class: "legend-ticks" }, ...[...L.ticks].reverse().map((v) => h("span", {}, `${fmtNum(v)}`))),
      ),
      h("div", { class: "legend-zero" }, h("span", { class: "swatch" }), T.zero),
    );
  }
}

function fmtNum(v: number) {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
function row(k: string, v: string) {
  return h("tr", {}, h("th", {}, k), h("td", {}, h("bdi", { dir: "ltr" }, v)));
}
function toggle(label: string, value: boolean, set: (v: boolean) => void, disabled: boolean) {
  return h("label", { class: "toggle" },
    h("input", { type: "checkbox", checked: value, disabled, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }),
    label);
}
