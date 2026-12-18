/**
 * Sky & radiation domes panel: Ladybug-style Sky Dome, Radiation Dome and
 * Radiation Rose drawn in the 3D view around the building.
 *
 * A run: climate file -> cumulative sky of the period (worker, sky.ts) ->
 * optional visibility of every sky and ground patch from the centre (one ray
 * each, on the analysis worker pool against the model and/or context) ->
 * values (src/analysis/domes.ts, a few ms) -> meshes (src/viewport/domes.ts).
 * The sky and visibility are kept, so changing what is shown (part, units,
 * size, colours) redraws without a new run.
 *
 * Centre: the model's plan centre on top of its highest roof (default,
 * everything blocks), at the ground (context layers block, the point being
 * inside the building), or a clicked ground point at a chosen height
 * (everything blocks). The drawings stand around the building at the centre
 * (domeLayout): one dome (the sky dome when on, as Ladybug users mean by
 * "sky dome"), the rose flat at its base; with both domes on, the radiation
 * dome stands beside. All are computed at the centre.
 */
import { gridErrorText } from "../griderror";
import * as THREE from "three";
import { analysisPool, isColorSetName, niceRange, paletteFor, USER_COLORSETS, type ColorSetName, type Legend, type SkyDensity, type SkyMatrix, type SkyPeriod, type SunHoursPool } from "../../analysis";
import { STACKED_FACES } from "../../analysis/context";
import { domeDirections, planeValues, roseDirections, skyDomeValues, vectorAngles, visibilityFromBits, type DomePart, type DomeUnit, type DomeVisibility, type GroundModel } from "../../analysis/domes";
import { collectMeshInputs, groundLevel, modelGroundZ } from "../../analysis/prepare";
import { radiationDirections } from "../../analysis/radiation";
import { loadBuiltinClimate } from "../../climate/builtin";
import { ERA5_CITATION, ERA5_CREDIT } from "../../export/credits";
import type { Cell } from "../../export/csv";
import { fmt, lang, onLang, t } from "../../i18n";
import { h } from "../dom";
import { methodsLink } from "../methods";
import { cleanPeriodChoice, defaultPeriodChoice, periodFields, periodOf, periodText, type PeriodChoice } from "../period";
import type { TaskHandle } from "../progress";
import type { ResultExport } from "../results";
import { DOMES_AR, DOMES_EN, type DomesStrings } from "./domes-strings";
import { disposeOverlay, GroundPicker, polylineOverlay, type XY } from "./groundpick";
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "./index";
import { abortErr, bool, drawLegend, fnum, num, oneOf, oneOfNum, rnd, row, saveCsv, selectEl, tickLabels, toggle } from "./urbancommon";

export const S = (): DomesStrings => (lang() === "ar" ? DOMES_AR : DOMES_EN);

// ------------------------------------------------------------------ settings

export type DomeCentre = "ground" | "roof" | "point";
export const DOME_RESOLUTIONS = [[72, 18], [36, 9], [24, 6]] as const;
export const ROSE_COUNTS = [36, 24, 16, 8] as const;
export const SIZE_MIN = 0.3, SIZE_MAX = 3;
export const OPACITY_MIN = 0.1, OPACITY_MAX = 1, OPACITY_DEFAULT = 0.5;

export interface DomesSettings {
  showSky: boolean;
  showDome: boolean;
  showRose: boolean;
  period: PeriodChoice;
  density: SkyDensity;
  part: DomePart;
  unit: DomeUnit;
  centre: DomeCentre;
  /** Clicked ground point (model axes), or null. */
  point: XY | null;
  /** Height of the clicked point above the ground (m). */
  pointHeight: number;
  obstruction: boolean;
  /** Size relative to the auto-fit radius (1 = just encloses the model, as the sun path). */
  scale: number;
  /** Draw the domes with their base on the ground (true, default) or at the centre's height; display only. */
  standOnGround: boolean;
  /** Opacity of the coloured fills (domes and rose), 0.1-1; display only. */
  opacity: number;
  reflectance: number;
  ground: GroundModel;
  /** Radiation dome azimuths (its altitudes follow: 72 -> 18, 36 -> 9, 24 -> 6). */
  azimuths: 72 | 36 | 24;
  roseCount: 36 | 24 | 16 | 8;
  /** Tilt of the rose's surfaces up from vertical, degrees. */
  roseTilt: number;
}

export function defaultDomesSettings(): DomesSettings {
  return {
    showSky: true, showDome: false, showRose: false, period: defaultPeriodChoice(), density: 1, part: "total", unit: "kwh",
    centre: "roof", point: null, pointHeight: 0, obstruction: true, scale: 1, standOnGround: true, opacity: OPACITY_DEFAULT, reflectance: 0.2, ground: "isotropic",
    azimuths: 72, roseCount: 36, roseTilt: 0,
  };
}

/** Saved settings (any version, any junk) to complete valid settings. */
export function cleanDomesSettings(raw: unknown): DomesSettings {
  const d = defaultDomesSettings();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const pt = Array.isArray(o.point) && o.point.length === 2 && o.point.every((v) => typeof v === "number" && Number.isFinite(v)) ? [o.point[0], o.point[1]] as XY : null;
  const s: DomesSettings = {
    showSky: bool(o.showSky, d.showSky), showDome: bool(o.showDome, d.showDome), showRose: bool(o.showRose, d.showRose),
    period: cleanPeriodChoice(o.period),
    density: oneOfNum(o.density, [1, 2] as const, 1),
    part: oneOf(o.part, ["total", "direct", "diffuse"] as const, d.part),
    unit: oneOf(o.unit, ["kwh", "w"] as const, d.unit),
    centre: oneOf(o.centre, ["ground", "roof", "point"] as const, d.centre),
    point: pt,
    pointHeight: num(o.pointHeight, 0, 500, d.pointHeight),
    obstruction: bool(o.obstruction, d.obstruction),
    scale: num(o.scale, SIZE_MIN, SIZE_MAX, d.scale),
    standOnGround: bool(o.standOnGround, d.standOnGround),
    opacity: num(o.opacity, OPACITY_MIN, OPACITY_MAX, d.opacity),
    reflectance: num(o.reflectance, 0, 1, d.reflectance),
    ground: oneOf(o.ground, ["isotropic", "ladybug"] as const, d.ground),
    azimuths: oneOfNum(o.azimuths, [72, 36, 24] as const, 72),
    roseCount: oneOfNum(o.roseCount, ROSE_COUNTS, 36),
    roseTilt: num(o.roseTilt, 0, 90, 0),
  };
  if (s.centre === "point" && !s.point) s.centre = "roof";
  if (!s.showSky && !s.showDome && !s.showRose) s.showSky = true;
  return s;
}

/** Where each drawing stands: a station is a set of drawings sharing one compass, `offset` radii along model +X. */
export interface DomeLayoutStation { kinds: ("sky" | "dome" | "rose")[]; offset: number }

/**
 * Layout of the shown drawings: the main dome (sky dome if on, else the radiation dome) around the building at the
 * centre, the rose flat at its base (or alone at the centre); with both domes on, the radiation dome stands beside,
 * 2.8 radii along model +X, so the two shells never overlap.
 */
export function domeLayout(show: { sky: boolean; dome: boolean; rose: boolean }): DomeLayoutStation[] {
  const main: DomeLayoutStation = { kinds: [], offset: 0 };
  if (show.sky) main.kinds.push("sky");
  else if (show.dome) main.kinds.push("dome");
  if (show.rose) main.kinds.push("rose");
  const out = [main];
  if (show.sky && show.dome) out.push({ kinds: ["dome"], offset: 2.8 });
  return out.filter((st) => st.kinds.length > 0);
}

export const domeResolution = (azimuths: number): [number, number] => (DOME_RESOLUTIONS.find(([a]) => a === azimuths) ?? DOME_RESOLUTIONS[0]) as unknown as [number, number];

/** Compass word of an azimuth (16 points), in the UI language. */
export function compassWord(az: number): string {
  const en = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
  const ar = ["شمال", "شمال شمال شرق", "شمال شرق", "شرق شمال شرق", "شرق", "شرق جنوب شرق", "جنوب شرق", "جنوب جنوب شرق", "جنوب", "جنوب جنوب غرب", "جنوب غرب", "غرب جنوب غرب", "غرب", "غرب شمال غرب", "شمال غرب", "شمال شمال غرب"];
  const i = Math.round((((az % 360) + 360) % 360) / 22.5) % 16;
  return (lang() === "ar" ? ar : en)[i];
}

// ------------------------------------------------------------------ the module

export const domesModule: AnalysisModule = {
  id: "skyDomes",
  tab: "sun",
  title: () => S().title,
  create: (host) => new DomesPanel(host),
};

interface Computed {
  sky: { total: Float64Array; direct: Float64Array; diffuse: Float64Array } | null;
  dome: { values: Float64Array; best: number; vectors: Float64Array; az: number; alt: number } | null;
  rose: { values: Float64Array; best: number; vectors: Float64Array } | null;
  skyLegend: Legend & { ticks: number[] };
  planeLegend: Legend & { ticks: number[] };
  horizontal: number;
}

interface Result {
  used: DomesSettings;
  sky: SkyMatrix;
  /** Visibility from the centre (null = unobstructed). */
  vis: DomeVisibility | null;
  /** Centre in model axes (where the values are computed). */
  centre: THREE.Vector3;
  /** Ground level under the centre (model z), where the drawings stand by default. */
  groundZ: number;
  climateLabel: string;
  /** Period of the run; its text is made in the current UI language when shown. */
  period: Required<SkyPeriod>;
  seconds: number;
  computed: Computed;
}

export class DomesPanel implements AnalysisPanel {
  private s: DomesSettings = defaultDomesSettings();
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
  private saving = false;
  private picking = false;
  private picker: GroundPicker | null = null;
  private colorSet: ColorSetName = (() => {
    const c = typeof localStorage === "undefined" ? null : localStorage.getItem("shams.domeColours");
    return c && isColorSetName(c) ? c : paletteFor("skyDome");
  })();
  private root = new THREE.Group();
  private pointRoot = new THREE.Group();
  private legendEl: HTMLElement;
  private pool: SunHoursPool | null = null;
  /** Drawing code, loaded with the first run (it reads the theme, which needs a document: kept out of the module graph of tests). */
  private gfx: typeof import("../../viewport/domes") | null = null;

  constructor(private host: AnalysisHost) {
    this.root.name = "sky-domes";
    this.root.userData.directDraw = true;
    this.pointRoot.name = "sky-domes-point";
    host.viewport.scene.add(this.root, this.pointRoot);
    this.legendEl = h("div", { class: "legend legend-domes", hidden: true });
    host.viewport.container.parentElement?.append(this.legendEl);
    this.langSet = onLang(this.langFn) as unknown as Set<() => void>;
  }

  /** Legend, compass letters and period text follow the language at once (DOME-4). */
  private langFn = () => { if (this.result) this.draw(); };
  private langSet: Set<() => void> | null = null;

  // ---------------------------------------------------------------- AnalysisPanel

  isRunning(): boolean { return this.running !== null; }

  getSettings(): DomesSettings {
    return cleanDomesSettings(JSON.parse(JSON.stringify(this.s)));
  }

  applySettings(raw: unknown) {
    this.picker?.stop();
    this.picking = false;
    this.s = cleanDomesSettings(raw);
    this.redrawPoint();
  }

  onModelChange() {
    this.running?.abort();
    this.picker?.stop();
    this.picking = false;
    this.clearResults();
    this.redrawPoint();
  }

  setActive(on: boolean) {
    this.active = on;
    if (!on) { this.picker?.stop(); this.picking = false; }
    this.applyVisibility();
    this.host.requestRender();
  }

  dispose() {
    this.hideSunPath(false);
    this.running?.abort();
    this.picker?.dispose();
    this.picker = null;
    this.clearMeshes();
    this.host.viewport.setFitSphere("domes", null);
    disposeOverlay(this.pointRoot);
    this.host.viewport.scene.remove(this.root, this.pointRoot);
    this.legendEl.remove();
    this.langSet?.delete(this.langFn);
    this.langSet = null;
    this.task?.done();
    this.task = null;
    this.result = null;
  }

  exportData(): ResultExport | null {
    const r = this.result;
    if (!r) return null;
    const T = S();
    const c = r.computed;
    const first = c.dome || c.rose ? c.planeLegend : c.skyLegend;
    const vals = [...(c.dome?.values ?? []), ...(c.rose?.values ?? [])];
    const all = vals.length ? vals : [...(c.sky?.total ?? [])];
    const min = Math.min(...all), max = Math.max(...all), mean = all.reduce((a, b) => a + b, 0) / Math.max(1, all.length);
    return {
      kind: "skyDomes",
      grids: [], values: [], legend: first, stats: { min, max, mean, cells: 0, size: 0, coarsened: false },
      label: this.resultLabel(r), period: periodText(r.period), root: this.root, shown: this.showResults && this.active,
      legendTitle: this.legendTitle(r.used, c.dome || c.rose ? "plane" : "sky"),
      skyLegend: c.sky && (c.dome || c.rose) ? { legend: c.skyLegend, title: this.legendTitle(r.used, "sky") } : undefined,
      unit: this.unitText(r.used), decimals: r.used.unit === "w" ? 1 : 0,
      climateUsed: true, sunFormula: "radiance", colourSet: first.palette ?? "original", rayOffset: 0.1,
      fileWord: T.fileWord,
      // The mean / min / max of the direction values mean nothing for a dome (EXP DOME-5): the sheet lists the best orientations.
      noGenericStats: true, headline: this.bestRows(r),
      sheet: {
        title: T.sheet.title, map: T.sheet.map, stats: this.legendTitle(r.used, "plane"), unitsValue: fmt(T.sheet.unitsValue, { r: this.unitText(r.used), u: "{u}" }),
        method: fmt(T.sheet.method, { n: r.sky.patches.count, c: r.climateLabel, g: r.sky.groundReflectance, o: r.vis ? T.sheet.obstructed : "" }) + " " + this.bestText(r),
      },
      csv: {
        title: "sky dome (energy from each sky patch), radiation dome and radiation rose (energy on a plane facing each direction), one row per patch or direction",
        columns: this.tableColumns(r), digits: 4,
        comments: [...this.csvComments(r), "visible: 1 = the patch is seen from the centre, 0 = blocked (empty: no obstruction test)"], normals: "",
        table: this.tableRows(r),
      },
    };
  }

  // ---------------------------------------------------------------- labels

  private unitText(s: DomesSettings) { return s.unit === "w" ? "W/m²" : "kWh/m²"; }

  private legendTitle(s: DomesSettings, which: "sky" | "plane") {
    const T = S();
    const base = s.unit === "w" ? T.legendW : T.legendKwh;
    const name = which === "sky" ? T.legendSky : [s.showDome ? T.legendDome : "", s.showRose ? T.legendRose : ""].filter(Boolean).join(" · ");
    return `${name}: ${base}`;
  }

  private resultLabel(r: Result) {
    const T = S();
    const parts = [periodText(r.period), T.partShort[r.used.part], fmt(t().radiation.patchesN, { n: r.sky.patches.count })];
    return parts.join(" · ");
  }

  /** The best orientation(s) as [label, value] rows for the sheet's statistics block. */
  private bestRows(r: Result): [string, string][] {
    const T = S(), c = r.computed, u = this.unitText(r.used), d = r.used.unit === "w" ? 1 : 0;
    const rows: [string, string][] = [];
    if (c.dome) rows.push([T.bestLabel, fmt(T.bestValue, { az: fnum(c.dome.az, 0), dir: compassWord(c.dome.az), tilt: fnum(90 - c.dome.alt, 0), v: fnum(c.dome.values[c.dome.best], d), u })]);
    if (c.rose) {
      const i = c.rose.best, a = vectorAngles(c.rose.vectors[3 * i], c.rose.vectors[3 * i + 1], c.rose.vectors[3 * i + 2]);
      rows.push([fmt(T.roseBestLabel, { t: fnum(r.used.roseTilt, 0) }), fmt(T.roseBestValue, { az: fnum(a.azimuth, 0), dir: compassWord(a.azimuth), v: fnum(c.rose.values[i], d), u })]);
    }
    return rows;
  }

  private bestText(r: Result): string {
    const T = S(), c = r.computed, u = this.unitText(r.used), d = r.used.unit === "w" ? 1 : 0;
    const out: string[] = [];
    if (c.dome) {
      const v = c.dome.values[c.dome.best];
      out.push(fmt(T.best, { az: fnum(c.dome.az, 0), dir: compassWord(c.dome.az), tilt: fnum(90 - c.dome.alt, 0), v: fnum(v, d), u }));
    }
    if (c.rose) {
      const i = c.rose.best, a = vectorAngles(c.rose.vectors[3 * i], c.rose.vectors[3 * i + 1], c.rose.vectors[3 * i + 2]);
      out.push(fmt(T.roseBest, { t: fnum(r.used.roseTilt, 0), az: fnum(a.azimuth, 0), dir: compassWord(a.azimuth), v: fnum(c.rose.values[i], d), u }));
    }
    return out.join(" ");
  }

  // ---------------------------------------------------------------- panel

  private after = () => { this.host.markDirty(); this.host.rerenderPanel(); };
  /** A change that only redraws (no new rays). */
  private afterView = () => { this.host.markDirty(); this.recompute(); this.host.rerenderPanel(); };

  render(el: HTMLElement) {
    const T = S();
    if (!this.host.model()) {
      el.append(h("p", { class: "muted" }, T.needModel));
      return;
    }
    const busy = !!this.running;
    const s = this.s;
    el.append(
      h("p", { class: "muted small" }, T.intro),
      h("h4", {}, T.show),
      toggle(T.showSky, s.showSky, (v) => { s.showSky = v; this.afterView(); }, busy),
      toggle(T.showDome, s.showDome, (v) => { s.showDome = v; this.afterView(); }, busy),
      toggle(T.showRose, s.showRose, (v) => { s.showRose = v; this.afterView(); }, busy),
      h("p", { class: "muted small" }, T.layoutHint),
    );
    if (!s.showSky && !s.showDome && !s.showRose) el.append(h("p", { class: "warn" }, T.pickOne));
    el.append(...periodFields(s.period, busy, this.after));
    el.append(
      h("label", { class: "field" }, T.part, selectEl(busy, s.part, [["total", T.partTotal], ["direct", T.partDirect], ["diffuse", T.partDiffuse]] as [DomePart, string][], (v) => (s.part = v), this.afterView)),
      h("label", { class: "field" }, T.unit, selectEl(busy, s.unit, [["kwh", T.unitKwh], ["w", T.unitW]] as [DomeUnit, string][], (v) => (s.unit = v), this.afterView)),
      h("label", { class: "field" }, T.centre, selectEl(busy, s.centre, [["roof", T.centreRoof], ["ground", T.centreGround], ["point", T.centrePoint]] as [DomeCentre, string][], (v) => { s.centre = v; if (v === "point" && !s.point) void this.startPick(); }, this.after)),
    );
    if (s.centre === "point") {
      if (s.point) el.append(h("p", { class: "small" }, h("bdi", {}, fmt(T.pointSet, { x: fnum(s.point[0], 1), y: fnum(s.point[1], 1) }))));
      el.append(
        h("p", { class: "muted small" }, this.picking ? T.pickHint : ""),
        h("button", { class: "btn wide", disabled: busy, onclick: () => void this.startPick() }, this.picking ? T.pickCancel : s.point ? T.pickAgain : T.pick),
        h("label", { class: "field" }, T.pointHeight, h("input", {
          type: "number", class: "num", min: "0", max: "500", step: "0.5", value: String(s.pointHeight), disabled: busy,
          onchange: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); s.pointHeight = Number.isFinite(v) ? Math.min(500, Math.max(0, v)) : 0; this.after(); },
        })),
      );
    }
    el.append(
      toggle(T.obstruction, s.obstruction, (v) => { s.obstruction = v; this.after(); }, busy),
      h("p", { class: "muted small" }, T.obstructionHint),
      toggle(T.standOnGround, s.standOnGround, (v) => { s.standOnGround = v; this.host.markDirty(); this.draw(); }, busy),
      h("p", { class: "muted small" }, T.standOnGroundHint),
      this.sizeRow(),
      this.opacityRow(),
      this.advanced(busy),
      methodsLink("domes"),
    );
    if (busy) {
      el.append(
        h("p", { class: "muted small pv-stage", role: "status" }, this.stage),
        h("div", { class: "progress" }, h("div", { class: "bar", style: `width:${Math.round(this.progress * 100)}%` })),
        h("button", { class: "btn wide", onclick: () => this.running?.abort() }, T.cancel),
      );
    } else {
      el.append(h("button", { class: "btn primary wide", disabled: s.centre === "point" && !s.point, onclick: () => void this.run() }, this.result ? T.rerun : T.run));
    }
    if (this.error) el.append(h("p", { class: "error" }, this.error));
    if (this.result) el.append(...this.resultsEl(this.result, busy));
    if (this.message) el.append(h("p", { class: this.message.ok ? "export-done" : "error" }, h("bdi", {}, this.message.text)));
  }

  private sizeRow(): HTMLElement {
    const T = S();
    const pct = (v: number) => `${Math.round(v * 100)} %`;
    const out = h("span", { class: "small" }, pct(this.s.scale));
    let frame = 0;
    const apply = (v: number) => {
      this.s.scale = v;
      out.textContent = pct(v);
      this.host.markDirty();
      if (frame) return;
      frame = requestAnimationFrame(() => { frame = 0; this.draw(); });
    };
    const slider = h("input", {
      type: "range", min: String(SIZE_MIN), max: String(SIZE_MAX), step: "0.05", value: String(this.s.scale), class: "slider", "aria-label": T.size,
      oninput: (e: Event) => apply(Number((e.target as HTMLInputElement).value)),
    }) as HTMLInputElement;
    const fit = h("button", { class: "btn", title: T.fitHint, onclick: () => { slider.value = "1"; apply(1); } }, T.fit);
    return h("div", { class: "field" }, h("label", {}, T.size, " ", out), h("div", { class: "row-buttons" }, slider, fit));
  }

  /** Opacity of the fills: applied to the drawn materials at once (no rebuild, no run). */
  private opacityRow(): HTMLElement {
    const T = S();
    const pct = (v: number) => `${Math.round(v * 100)} %`;
    const out = h("span", { class: "small" }, pct(this.s.opacity));
    const slider = h("input", {
      type: "range", min: String(OPACITY_MIN), max: String(OPACITY_MAX), step: "0.05", value: String(this.s.opacity), class: "slider", "aria-label": T.opacity,
      oninput: (e: Event) => {
        const v = Math.min(OPACITY_MAX, Math.max(OPACITY_MIN, Number((e.target as HTMLInputElement).value)));
        if (!Number.isFinite(v)) return;
        this.s.opacity = v;
        if (this.result) this.result.used.opacity = v;
        out.textContent = pct(v);
        this.gfx?.setDomeOpacity(this.root, v);
        this.host.markDirty();
        this.host.requestRender();
      },
    }) as HTMLInputElement;
    return h("div", { class: "field" }, h("label", {}, T.opacity, " ", out), h("div", { class: "row-buttons" }, slider));
  }

  private advanced(busy: boolean): HTMLElement {
    const T = S(), R = t().radiation;
    const s = this.s;
    const d = h("details", { class: "pv-advanced" }, h("summary", {}, T.advanced));
    d.open = this.advancedOpen;
    d.addEventListener("toggle", () => { this.advancedOpen = d.open; });
    d.append(
      h("label", { class: "field" }, T.sky, selectEl(busy, s.density, [[1, R.skyStandard], [2, R.skyHigh]] as [SkyDensity, string][], (v) => (s.density = v), this.after)),
      h("label", { class: "field" }, T.reflectance, h("input", {
        type: "number", class: "num", min: "0", max: "1", step: "0.05", value: String(s.reflectance), disabled: busy,
        onchange: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) s.reflectance = Math.min(1, Math.max(0, v)); this.after(); },
      })),
      h("label", { class: "field" }, T.groundModel, selectEl(busy, s.ground, [["isotropic", T.groundIsotropic], ["ladybug", T.groundLadybug]] as [GroundModel, string][], (v) => (s.ground = v), this.afterView)),
      h("p", { class: "muted small" }, T.groundHint),
      h("label", { class: "field" }, T.resolution, selectEl(busy, s.azimuths, DOME_RESOLUTIONS.map(([a, b]) => [a, fmt(T.resolutionN, { a, b, n: a * b + 1 })] as [72 | 36 | 24, string]), (v) => (s.azimuths = v), this.afterView)),
      h("label", { class: "field" }, T.roseCount, selectEl(busy, s.roseCount, ROSE_COUNTS.map((n) => [n, String(n)] as [36 | 24 | 16 | 8, string]), (v) => (s.roseCount = v), this.afterView)),
      h("label", { class: "field" }, T.roseTilt, h("input", {
        type: "number", class: "num", min: "0", max: "90", step: "5", value: String(s.roseTilt), disabled: busy,
        onchange: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); s.roseTilt = Number.isFinite(v) ? Math.min(90, Math.max(0, v)) : 0; this.afterView(); },
      })),
    );
    return d;
  }

  private resultsEl(r: Result, busy: boolean): HTMLElement[] {
    const T = S();
    const c = r.computed, u = this.unitText(r.used), d = r.used.unit === "w" ? 1 : 0;
    const out: HTMLElement[] = [h("h3", {}, T.results), h("p", { class: "muted small" }, this.resultLabel(r))];
    if (c.dome) {
      const v = c.dome.values[c.dome.best];
      out.push(h("p", { class: "domes-best" }, h("strong", {}, fmt(T.best, { az: fnum(c.dome.az, 0), dir: compassWord(c.dome.az), tilt: fnum(90 - c.dome.alt, 0), v: fnum(v, d), u }))));
      out.push(h("p", { class: "muted small" }, fmt(T.bestNote, { alt: fnum(c.dome.alt, 0) })));
    }
    if (c.rose) {
      const i = c.rose.best, a = vectorAngles(c.rose.vectors[3 * i], c.rose.vectors[3 * i + 1], c.rose.vectors[3 * i + 2]);
      out.push(h("p", {}, fmt(T.roseBest, { t: fnum(r.used.roseTilt, 0), az: fnum(a.azimuth, 0), dir: compassWord(a.azimuth), v: fnum(c.rose.values[i], d), u })));
    }
    const rows: HTMLElement[] = [];
    if (c.sky) {
      let m = 0;
      for (let i = 1; i < c.sky.total.length; i++) if (this.partOf(c.sky, r.used.part)[i] > this.partOf(c.sky, r.used.part)[m]) m = i;
      const p = r.sky.patches;
      rows.push(row(T.showSky, fmt(T.skyMax, { az: fnum((p.azimuth[m] * 180) / Math.PI, 0), alt: fnum((p.altitude[m] * 180) / Math.PI, 0), v: fnum(this.partOf(c.sky, r.used.part)[m], d + 1), u })));
    }
    rows.push(row(t().radiation.open, `${fnum(c.horizontal, d)} ${u}`));
    if (r.vis) {
      const n = r.sky.patches.count;
      let sb = 0, gb = 0;
      for (let i = 0; i < n; i++) { if (r.vis.sky[i] < 1) sb++; if (r.vis.ground[i] < 1) gb++; }
      rows.push(row(T.obstruction, fmt(T.blocked, { s: sb, g: gb, n })));
      if (n && sb >= 0.9 * n) out.push(h("p", { class: "warn" }, T.mostlyBlocked));
    } else rows.push(row(T.obstruction, T.open));
    rows.push(row(T.climate, r.climateLabel), row(T.time, `${fnum(r.seconds, 1)} s`));
    out.push(h("table", { class: "kv" }, ...rows));
    const sel = h("select", {
      class: "rad-select",
      onchange: (e: Event) => {
        const v = (e.target as HTMLSelectElement).value;
        if (isColorSetName(v)) { this.colorSet = v; localStorage.setItem("shams.domeColours", v); this.recompute(); this.host.rerenderPanel(); }
      },
    }, ...USER_COLORSETS.map((n) => h("option", { value: n, selected: this.colorSet === n }, t().radiation.colourNames[n as keyof ReturnType<typeof t>["radiation"]["colourNames"]] ?? n)));
    out.push(
      toggle(T.showResults, this.showResults, (on) => { this.showResults = on; this.applyVisibility(); this.host.requestRender(); }, false),
      h("label", { class: "field" }, T.colours, sel),
      h("button", { class: "btn wide", disabled: busy || this.saving, onclick: () => void this.downloadCsv() }, T.downloadCsv),
      h("button", { class: "btn wide", onclick: () => { this.clearResults(); this.host.rerenderPanel(); } }, T.clear),
    );
    return out;
  }

  private partOf(v: { total: Float64Array; direct: Float64Array; diffuse: Float64Array }, part: DomePart) {
    return part === "direct" ? v.direct : part === "diffuse" ? v.diffuse : v.total;
  }

  // ---------------------------------------------------------------- point picking

  private async startPick() {
    if (this.picking) { this.picker?.stop(); this.picking = false; this.host.rerenderPanel(); return; }
    const model = this.host.model();
    if (!model) return;
    const z = this.siteGeometry(model).groundZ;
    this.picker ??= new GroundPicker(this.host.viewport);
    this.picking = true;
    // A click on the model picks that surface (moved 0.1 m off it, so the centre is in the air in front of it); a click on empty ground picks the ground.
    this.picker.start({
      mode: "point", z: () => z, surface: model, surfaceOffset: 0.1,
      onDone: (pts, zs) => {
        this.picking = false;
        this.s.point = pts[0];
        this.s.pointHeight = zs?.[0] != null ? Math.round(Math.min(500, Math.max(0, zs[0] - z)) * 100) / 100 : 0;
        this.s.centre = "point";
        this.redrawPoint();
        this.after();
      },
      onCancel: () => { this.picking = false; this.host.rerenderPanel(); },
    });
    this.host.rerenderPanel();
  }

  private redrawPoint() {
    disposeOverlay(this.pointRoot.children[0] ?? null);
    const model = this.host.model();
    if (this.s.point && this.s.centre === "point" && model) {
      const z = this.siteGeometry(model).groundZ + this.s.pointHeight;
      this.pointRoot.add(polylineOverlay([this.s.point], z + 0.05, false, 0xd9480f));
    }
    this.host.requestRender();
  }

  // ---------------------------------------------------------------- geometry

  /** Plan box of the analysis meshes (all meshes when none) and the ground level (top of a site slab, else the lowest point). */
  private siteGeometry(model: THREE.Object3D): { box: THREE.Box3; groundZ: number } {
    model.updateMatrixWorld(true);
    const box = new THREE.Box3(), all = new THREE.Box3();
    const context: THREE.BufferGeometry[] = [];
    const b = new THREE.Box3();
    model.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry?.getAttribute("position")) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      b.copy(m.geometry.boundingBox!).applyMatrix4(m.matrixWorld);
      all.union(b);
      if (m.userData.role === "context") {
        if (!m.userData.letsSunThrough) context.push(m.geometry.clone().applyMatrix4(m.matrixWorld));
      } else box.union(b);
    });
    const plan = box.isEmpty() ? all : box;
    // The import's ground (z = 0) when the model has one: a basement does not sink it (review IMP-2).
    const known = modelGroundZ(model);
    let groundZ = all.isEmpty() ? 0 : known != null ? Math.min(Math.max(known, all.min.z), all.max.z) : all.min.z;
    if (context.length && !all.isEmpty()) groundZ = groundLevel(context, all, 0.5, 0.25, known);
    context.forEach((g) => g.dispose());
    return { box: plan, groundZ };
  }

  private centreOf(model: THREE.Object3D, s: DomesSettings): THREE.Vector3 {
    const { box, groundZ } = this.siteGeometry(model);
    const c = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3());
    if (s.centre === "point" && s.point) return new THREE.Vector3(s.point[0], s.point[1], groundZ + s.pointHeight);
    if (s.centre === "roof") return new THREE.Vector3(c.x, c.y, box.isEmpty() ? groundZ : box.max.z);
    return new THREE.Vector3(c.x, c.y, groundZ);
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
    const T = S();
    const s = this.getSettings();
    if (s.centre === "point" && !s.point) { this.error = T.needPoint; this.host.rerenderPanel(); return; }
    const ctrl = new AbortController();
    this.running = ctrl;
    this.error = null;
    this.message = null;
    this.stage = T.stageClimate;
    this.progress = 0;
    this.host.rerenderPanel();
    this.task = this.host.startTask(T.task, { onCancel: () => ctrl.abort() });
    this.task.update(T.stageClimate, null);
    const t0 = performance.now();
    try {
      const { site, north, release } = this.host.site();
      const period = periodOf(s.period);
      const climate = await loadBuiltinClimate(site.id, release ?? undefined);
      this.gfx ??= await import("../../viewport/domes");
      if (ctrl.signal.aborted) throw abortErr();
      this.setStage(T.stageSky, 0.1);
      const pool = (this.pool ??= analysisPool());
      const sky = await pool.call<SkyMatrix>("sky", { weather: climate.data, period, options: { density: s.density, groundReflectance: s.reflectance } }, { signal: ctrl.signal });
      const centre = this.centreOf(model, s);
      const groundZ = this.siteGeometry(model).groundZ;
      let vis: DomeVisibility | null = null;
      if (s.obstruction) {
        // At the model centre on the ground the point is inside the building: only context layers block there.
        const meshes = collectMeshInputs(model).map((m) => ({ ...m, analysis: false, blocker: m.blocker && (s.centre !== "ground" || !m.analysis) }));
        if (meshes.some((m) => m.blocker)) {
          this.setStage(T.stageBlockers, 0.3);
          const prep = await pool.prepare({ meshes: meshes.filter((m) => m.blocker), cellSize: 1, ground: false }, { signal: ctrl.signal });
          this.setStage(T.stageRays, 0.7);
          const dirs = radiationDirections(sky.patches, north);
          const bits = await pool.runVisibility({
            points: new Float32Array([centre.x, centre.y, centre.z]), normals: new Float32Array([0, 0, 1]), dirs, twoSided: true, maxAbs: Math.max(prep.maxAbs, Math.abs(centre.x), Math.abs(centre.y), Math.abs(centre.z)),
          }, { signal: ctrl.signal });
          vis = visibilityFromBits(bits, sky.patches.count);
          // On the roof the point stands on the building: every downward ray hits that roof at once, which would
          // remove all ground-reflected light. The roof is the reflecting surface under the point, so the ground
          // patches stay open there (the centre is the model's highest point: nothing of it can block the sky).
          if (s.centre === "roof") vis = { sky: vis.sky, ground: new Float64Array(sky.patches.count).fill(1) };
        }
      }
      if (ctrl.signal.aborted) throw abortErr();
      this.setStage(T.stageDraw, 0.95);
      const r: Result = { used: s, sky, vis, centre, groundZ, climateLabel: climate.label, period, seconds: 0, computed: null as unknown as Computed };
      r.computed = this.compute(r, s);
      r.seconds = (performance.now() - t0) / 1000;
      this.result = r;
      this.draw();
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") this.error = (e as Error)?.message === STACKED_FACES ? t().radiation.stackedFaces : gridErrorText((e as Error)?.message) ?? (e as Error)?.message ?? String(e);
    } finally {
      this.task?.done();
      this.task = null;
      this.running = null;
      this.host.rerenderPanel();
    }
  }

  /** Values of every shown component for the current view settings. */
  private compute(r: Result, s: DomesSettings): Computed {
    const part = s.part;
    const sky = s.showSky ? skyDomeValues(r.sky, s.unit) : null;
    let dome: Computed["dome"] = null, rose: Computed["rose"] = null;
    const pick = (v: { total: Float64Array; direct: Float64Array; diffuse: Float64Array }) => this.partOf(v, part);
    if (s.showDome) {
      const [a, b] = domeResolution(s.azimuths);
      const g = domeDirections(a, b);
      const pv = planeValues(r.sky, g.vectors, { ground: s.ground, unit: s.unit, visibility: r.vis });
      const values = pick(pv);
      let best = 0;
      for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
      const ang = vectorAngles(g.vectors[3 * best], g.vectors[3 * best + 1], g.vectors[3 * best + 2]);
      dome = { values, best, vectors: g.vectors, az: ang.azimuth, alt: ang.altitude };
    }
    if (s.showRose) {
      const vectors = roseDirections(s.roseCount, s.roseTilt);
      const values = pick(planeValues(r.sky, vectors, { ground: s.ground, unit: s.unit, visibility: r.vis }));
      let best = 0;
      for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
      rose = { values, best, vectors };
    }
    const legendOf = (vals: ArrayLike<number>[]): Legend & { ticks: number[] } => {
      let lo = Infinity, hi = -Infinity;
      for (const v of vals) for (let i = 0; i < v.length; i++) { lo = Math.min(lo, v[i]); hi = Math.max(hi, v[i]); }
      if (!Number.isFinite(lo)) { lo = 0; hi = 1; }
      const nr = niceRange(Math.min(0, lo), hi > lo ? hi : lo + 1, 6);
      return { min: nr.min, max: nr.max, ticks: nr.ticks, palette: this.colorSet, zeroColor: null };
    };
    const horizontal = pick(planeValues(r.sky, [0, 0, 1], { ground: s.ground, unit: s.unit }))[0];
    return {
      sky: sky, dome, rose, horizontal,
      skyLegend: legendOf(sky ? [pick(sky)] : []),
      planeLegend: legendOf([...(dome ? [dome.values] : []), ...(rose ? [rose.values] : [])]),
    };
  }

  /** View settings changed: new values from the kept sky and visibility, then redraw. */
  private recompute() {
    const r = this.result;
    if (!r) return;
    const s = this.getSettings();
    // Keep what the run fixed (sky, centre, obstruction); take the view settings.
    r.used = { ...r.used, showSky: s.showSky, showDome: s.showDome, showRose: s.showRose, part: s.part, unit: s.unit, ground: s.ground, azimuths: s.azimuths, roseCount: s.roseCount, roseTilt: s.roseTilt, scale: s.scale, opacity: s.opacity };
    r.computed = this.compute(r, r.used);
    this.draw();
  }

  // ---------------------------------------------------------------- drawing

  /** What Zoom extents must include while the drawings show (DOME-6); null without drawings. */
  private fitSphere: { c: THREE.Vector3; r: number } | null = null;

  private clearMeshes() {
    this.fitSphere = null;
    for (const c of [...this.root.children]) this.gfx?.disposeDomeObject(c);
  }

  private clearResults() {
    this.result = null;
    this.message = null;
    this.clearMeshes();
    this.applyVisibility();
    this.host.requestRender();
  }

  private applyVisibility() {
    const on = this.showResults && this.active && !!this.result;
    this.root.visible = this.showResults && this.active;
    this.host.viewport.setFitSphere("domes", on ? this.fitSphere : null);
    this.pointRoot.visible = this.active;
    this.legendEl.hidden = !on;
    this.hideSunPath(on);
  }

  /** The sun-path dome stands at the same place and size: hidden while the domes are on screen (its own switch is kept). */
  private hideSunPath(hide: boolean) {
    this.gfx?.hideSunPaths(this, hide);
    this.host.requestRender();
  }

  /** Radius: as the sun path, just enclosing the model at 100 %. */
  private radius() {
    return Math.max(this.host.viewport.domeFitRadius * 1.1, 8) * this.s.scale;
  }

  private draw() {
    const r = this.result;
    this.clearMeshes();
    const G = this.gfx;
    if (!r || !G) { this.applyVisibility(); return; }
    const T = S();
    const { north } = this.host.site();
    const R = this.radius();
    const c = r.computed, part = r.used.part;
    const layout = domeLayout({ sky: !!c.sky, dome: !!c.dome, rose: !!c.rose });
    const names = { sky: T.showSky, dome: T.showDome, rose: T.showRose };
    const stations = layout.map((st) => {
      const underDome = st.kinds.length > 1;
      const parts = st.kinds.map((k) => {
        const op = this.s.opacity;
        if (k === "sky") return G.skyDomeObject(r.sky.patches, this.partOf(c.sky!, part), c.skyLegend, R, op);
        if (k === "dome") {
          const [a, b] = domeResolution(r.used.azimuths);
          return G.radiationDomeObject(a, b, c.dome!.vectors, c.dome!.values, c.planeLegend, R, c.dome!.best, op);
        }
        // Under a dome the rose stays inside the compass ring and its marker short of the dome's.
        return G.radiationRoseObject(c.rose!.vectors, c.rose!.values, c.planeLegend, underDome ? R * 0.92 : R, c.rose!.best, underDome ? R * 0.98 : R * 1.12, op);
      });
      return { parts, caption: layout.length > 1 ? st.kinds.map((k) => names[k]).join(" + ") : "", offset: st.offset };
    });
    // The values are computed at the centre; the drawings stand on the ground under it unless asked otherwise.
    const at = this.s.standOnGround ? new THREE.Vector3(r.centre.x, r.centre.y, Math.min(r.groundZ, r.centre.z)) : r.centre;
    this.root.add(G.domeScene(stations, at, R, north, t().compass));
    // Zoom extents and the standard views keep the drawings in view, with their compass letters and a second dome beside the first.
    const reach = Math.max(...layout.map((st) => st.offset), 0) * R;
    this.fitSphere = { c: at.clone().add(new THREE.Vector3(reach / 2, 0, 0)), r: reach / 2 + 1.3 * R };
    this.renderLegend();
    this.applyVisibility();
    this.host.requestRender();
  }

  private renderLegend() {
    const r = this.result;
    this.legendEl.replaceChildren();
    if (!r) return;
    const c = r.computed;
    // Same corner as the other panels' legends; two scales stack, shorter, under one subtitle, so the card stays narrow.
    const two = !!c.sky && !!(c.dome || c.rose);
    this.legendEl.classList.toggle("legend-domes-two", two);
    const one = (which: "sky" | "plane", L: Legend & { ticks: number[] }, sub: string) => {
      const d = h("div", { class: "legend-domes-one" });
      drawLegend(d, { title: this.legendTitle(r.used, which), sub, palette: L.palette ?? "original", ticks: tickLabels(L.ticks) });
      this.legendEl.append(d);
    };
    if (c.sky) one("sky", c.skyLegend, this.resultLabel(r));
    if (c.dome || c.rose) one("plane", c.planeLegend, c.sky ? "" : this.resultLabel(r));
  }

  // ---------------------------------------------------------------- CSV

  private csvComments(r: Result): string[] {
    const { site, north } = this.host.site();
    const fx = (v: number) => Number(v.toFixed(3));
    return [
      `Period: ${r.period.startDay}/${r.period.startMonth} to ${r.period.endDay}/${r.period.endMonth} (day/month), hours ${r.period.startHour}-${r.period.endHour} (${r.sky.hours} hours; hour h = h:00 to h+1:00 local standard time)`,
      `Climate file: ${r.climateLabel}; period sums: GHI ${fx(r.sky.ghi)}, DNI ${fx(r.sky.dni)}, DHI ${fx(r.sky.dhi)} kWh/m2`,
      `Sky: Perez all-weather cumulative sky, ${r.sky.patches.count} patches, ground reflectance ${r.sky.groundReflectance}; ground-reflected light: ${r.used.ground === "ladybug" ? "Ladybug convention (rho x half the sum of the sky patches)" : "uniform ground, rho x global horizontal (counted as diffuse)"}`,
      `Values: ${r.used.part === "total" ? "direct + diffuse + ground-reflected" : r.used.part}; ${r.used.unit === "w" ? "average W/m2 over every hour of the period" : "kWh/m2 over the period"}`,
      `Centre (model axes, m): ${fx(r.centre.x)}, ${fx(r.centre.y)}, ${fx(r.centre.z)} (${r.used.centre}); site ${site.name.en}, north angle ${north} deg`,
      `Obstruction: ${r.vis ? "one ray from the centre to every sky and ground patch; blocked patches give nothing" : "none (open sky and ground)"}`,
      "Directions: unit vectors in true-north axes (x east, y north, z up); azimuth clockwise from north; a radiation-dome or rose value is the energy on a small plane facing that direction",
      this.bestText(r),
    ].filter(Boolean);
  }

  private tableColumns(r: Result): string[] {
    const u = r.used.unit === "w" ? "w_m2" : "kwh_m2";
    return ["kind", "index", "azimuth_deg", "altitude_deg", "x_east", "y_north", "z_up", `direct_${u}`, `diffuse_${u}`, `total_${u}`, "visible"];
  }

  /** The table of the CSV files (the panel's and the app's Export): sky patches always, then the shown dome and rose directions. */
  private tableRows(r: Result): Cell[][] {
    return domesTable(r.sky, r.vis, r.used, r.computed.dome?.vectors ?? null, r.computed.rose?.vectors ?? null);
  }

  private async downloadCsv() {
    const r = this.result;
    if (!r || this.saving) return;
    const T = S();
    this.saving = true;
    this.host.rerenderPanel();
    try {
      const label = await saveCsv(T.fileName, T.saveTitle, [
        "Noor - sky dome (energy from each sky patch), radiation dome and radiation rose (energy on a plane facing each direction)",
        ...this.csvComments(r),
        "visible: 1 = the patch is seen from the centre, 0 = blocked (empty: no obstruction test)",
        ERA5_CREDIT, ERA5_CITATION,
      ], this.tableColumns(r), this.tableRows(r));
      if (label) this.message = { ok: true, text: fmt(T.saved, { f: label }) };
    } catch (e) {
      this.message = { ok: false, text: fmt(T.saveFailed, { e: (e as Error)?.message ?? String(e) }) };
    } finally {
      this.saving = false;
      this.host.rerenderPanel();
    }
  }
}

/**
 * Rows of the domes table: every sky patch (direct, diffuse, total and whether it is seen from the centre), then the
 * radiation dome and rose directions with the energy on a plane facing each (true-north axes).
 */
export function domesTable(sky: SkyMatrix, vis: DomeVisibility | null, used: Pick<DomesSettings, "ground" | "unit">, dome: Float64Array | null, rose: Float64Array | null): Cell[][] {
  const p = sky.patches;
  const rows: Cell[][] = [];
  const sk = skyDomeValues(sky, used.unit);
  for (let i = 0; i < p.count; i++) {
    const a = vectorAngles(p.vectors[3 * i], p.vectors[3 * i + 1], p.vectors[3 * i + 2]);
    rows.push(["sky_patch", i, rnd(a.azimuth, 2), rnd(a.altitude, 2), rnd(p.vectors[3 * i], 6), rnd(p.vectors[3 * i + 1], 6), rnd(p.vectors[3 * i + 2], 6), rnd(sk.direct[i], 4), rnd(sk.diffuse[i], 4), rnd(sk.total[i], 4), vis ? vis.sky[i] : ""]);
  }
  const planeRows = (kind: string, vectors: Float64Array) => {
    const pv = planeValues(sky, vectors, { ground: used.ground, unit: used.unit, visibility: vis });
    for (let i = 0; i < pv.total.length; i++) {
      const a = vectorAngles(vectors[3 * i], vectors[3 * i + 1], vectors[3 * i + 2]);
      rows.push([kind, i, rnd(a.azimuth, 2), rnd(a.altitude, 2), rnd(vectors[3 * i], 6), rnd(vectors[3 * i + 1], 6), rnd(vectors[3 * i + 2], 6), rnd(pv.direct[i], 4), rnd(pv.diffuse[i], 4), rnd(pv.total[i], 4), ""]);
    }
  };
  if (dome) planeRows("radiation_dome", dome);
  if (rose) planeRows("radiation_rose", rose);
  return rows;
}
