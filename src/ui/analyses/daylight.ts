/**
 * Daylight panel: daylight factor (CIE overcast), illuminance at a moment (CIE skies or a weather hour
 * with the Perez sky) and annual daylight metrics (DA, cDA, UDI, sDA, ASE) on a grid of sensors above
 * the chosen floors, calculated with the bundled Radiance programs.
 *
 * Steps of a run (src/daylight/*):
 * 1. Sensors: the floor grid (upward faces of the chosen analysis layers, built in an analysis worker),
 *    lifted to the work plane, facing up. Cells open to the sky (roofs, terraces) and cells with less
 *    than 2 m clear above them (sills, wall tops) get no sensor (screen.ts); the open ones can be kept.
 * 2. Scene: every triangle with a Radiance modifier from its library material (plastic with visible
 *    reflectance, glass with visible transmittance), written as text in slices that yield to the event
 *    loop (model.ts).
 * 3. Radiance: daylight factor and point-in-time runs are rtrace; annual runs are rcontrib daylight
 *    coefficients plus exact suns (annual.ts). The annual combine and metrics run in the analysis
 *    workers (reduce.ts), so this thread only moves bytes, and only per-sensor metrics are kept.
 * 4. The map is the floor grid in false colour; the summary, legend and CSV come from the same arrays.
 *
 * No step on this thread may take more than 100 ms (standing rule): every loop that scales with the
 * model or the sensors is in a worker or sliced (test/daylight/mainthread.test.ts measures it).
 */
import { gridErrorText } from "../griderror";
import * as THREE from "three";
import { engineErrorText } from "../../engines/errors";
import {
  analysisPool, filterGrid, isColorSetName, niceRange, paletteFor, USER_COLORSETS, type AnalysisGrid, type ColorSetName, type Legend, type SunHoursPool,
} from "../../analysis";
import { collectMeshInputs, drawGeometry } from "../../analysis/prepare";
import { loadBuiltinClimate, type ClimateSource } from "../../climate/builtin";
import { APP_VERSION } from "../../export/credits";
import type { Cell } from "../../export/csv";
import { fmt, lang, t } from "../../i18n";
import { LIBRARY_VERSION } from "../../materials/library";
import { getRadianceExec } from "../../daylight/exec";
import { DEFAULT_METRICS, LM83_OCCUPANCY, type PointMetrics } from "../../daylight/metrics";
import type { ThinGlassReport } from "../../daylight/glass";
import { buildRadModel, type DefaultedMaterial } from "../../daylight/model";
import { GROUP_NAMES, SHADE_PRESETS, type ShadeKind } from "../../daylight/blinds";
import type { FloorScreen } from "../../daylight/screen";
import { poolReducer } from "../../daylight/pool-reducer";
import type { BlindsSetup } from "../../daylight/reduce";
import { RTRACE_PARAMS, type RadQuality } from "../../daylight/run";
import { RCONTRIB_PARAMS, SKY_DIRECT_PARAMS, SUN_PARAMS } from "../../daylight/annual";
import {
  annualSummary, DF_TARGET, fieldStats, LUX_TARGET, pickSky, runStudy, type AnnualSummary, type DaylightMode, type FieldStats, type PointSkyKind, type StudyOutput, type StudyStage,
} from "../../daylight/study";
import { resultMaterial } from "../../viewport/resultmaterial";
import { h } from "../dom";
import { displayUnit, fromMetres, len, toMetres } from "../lengths";
import { methodsLink } from "../methods";
import type { TaskHandle } from "../progress";
import type { ResultExport } from "../results";
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "./index";
import { abortErr, bool, drawLegend, fnum, int, num, numberEl, oneOf, rnd, row, saveCsv, selectEl, Slicer, toggle } from "./urbancommon";

// ------------------------------------------------------------------ settings

export type AnnualMetric = "da" | "cda" | "udiUseful" | "udiLow" | "udiHigh" | "aseHours";
export const ANNUAL_METRICS: AnnualMetric[] = ["da", "cda", "udiUseful", "udiLow", "udiHigh", "aseHours"];
const MODES: DaylightMode[] = ["df", "point", "annual"];
const SKIES: PointSkyKind[] = ["clear", "intermediate", "overcast", "epw"];
const QUALITIES: RadQuality[] = ["standard", "high"];
/** Sensors a run may have, by quality (the annual run costs about half a second of one core per sensor). */
export const MAX_SENSORS: Record<RadQuality, number> = { standard: 20000, high: 10000 };
/** Floor cells the screen may look at, as a multiple of MAX_SENSORS (roofs and terraces are left out after it). */
export const SCREEN_FACTOR = 3;
/** Floor cells: normals at most about 25 degrees from vertical. */
export const FLOOR_MIN_NZ = 0.9;

export interface DaylightSettings {
  mode: DaylightMode;
  /** Layers whose upward faces are the floor; null = every analysis layer. */
  layers: string[] | null;
  /** Keep the floor cells open to the sky (courtyards, terraces); by default they get no sensor. */
  keepOpen: boolean;
  /** Work plane above the floor face, m. */
  height: number;
  /** Sensor spacing, m. */
  cellSize: number;
  quality: RadQuality;
  /** Ground reflectance of the sky's ground half. */
  ground: number;
  sky: PointSkyKind;
  month: number;
  day: number;
  /** Local standard time, decimal hours. */
  hour: number;
  /** Occupied hours of the annual metrics: from (inclusive) to (exclusive), local standard time. */
  occStart: number;
  occEnd: number;
  metric: AnnualMetric;
  /** Annual: operable blinds as IES LM-83 asks (closed per window group when the sun gets in). */
  blinds: boolean;
  /** The closed blind: a preset or a custom diffuse transmittance. */
  shade: ShadeKind;
  /** Custom closed-blind transmittance (used when shade is "custom"). */
  shadeT: number;
}

/** Closed-blind transmittance range accepted for a custom blind. */
export const SHADE_T_RANGE = { min: 0.01, max: 0.6 } as const;
const SHADES: ShadeKind[] = ["unknown", "louvres", "custom"];

/** A closed-blind transmittance as per cent text: "5", "12.8". */
const shadePct = (t: number) => { const p = Math.round(1000 * t) / 10; return fnum(p, Number.isInteger(p) ? 0 : 1); };

/** Diffuse transmittance of the closed blind the settings choose. */
export const shadeTransmittance = (s: Pick<DaylightSettings, "shade" | "shadeT">) => (s.shade === "custom" ? s.shadeT : SHADE_PRESETS[s.shade]);

export function defaultDaylightSettings(): DaylightSettings {
  return {
    mode: "df", layers: null, keepOpen: false, height: 0.75, cellSize: 0.5, quality: "standard", ground: 0.2,
    sky: "clear", month: 3, day: 21, hour: 12, occStart: LM83_OCCUPANCY.start, occEnd: LM83_OCCUPANCY.end, metric: "da",
    blinds: true, shade: "unknown", shadeT: 0.1,
  };
}

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Saved settings (any version, any junk) to a complete valid DaylightSettings. */
export function cleanDaylightSettings(raw: unknown): DaylightSettings {
  const d = defaultDaylightSettings();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const month = int(o.month, 1, 12, d.month);
  const layers = Array.isArray(o.layers) ? o.layers.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 300).slice(0, 2000) : null;
  return {
    mode: oneOf(o.mode, MODES, d.mode),
    layers: layers && layers.length ? layers : null,
    keepOpen: bool(o.keepOpen, d.keepOpen),
    height: num(o.height, 0, 20, d.height),
    cellSize: num(o.cellSize, 0.1, 50, d.cellSize),
    quality: oneOf(o.quality, QUALITIES, d.quality),
    ground: num(o.ground, 0, 1, d.ground),
    sky: oneOf(o.sky, SKIES, d.sky),
    month,
    day: int(o.day, 1, DAYS[month - 1], d.day),
    hour: num(o.hour, 0, 23.99, d.hour),
    occStart: int(o.occStart, 0, 23, d.occStart),
    occEnd: int(o.occEnd, 1, 24, d.occEnd),
    metric: oneOf(o.metric, ANNUAL_METRICS, d.metric),
    blinds: bool(o.blinds, d.blinds),
    shade: oneOf(o.shade, SHADES, d.shade),
    shadeT: num(o.shadeT, SHADE_T_RANGE.min, SHADE_T_RANGE.max, d.shadeT),
  };
}

// ------------------------------------------------------------------ pure helpers

/** Layer names the floor can come from: every analysis (not context) layer of the model, in model order. */
export function analysisLayerNames(root: THREE.Object3D): string[] {
  const names: string[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.isEdges || m.userData.layer === undefined || m.userData.role === "context") return;
    const n = String(m.userData.layer);
    if (!names.includes(n)) names.push(n);
  });
  return names;
}

/** True when the chosen layers include this one (null = all). */
export const layerChosen = (layers: string[] | null, name: string) => layers == null || layers.includes(name);

/** Per-sensor values of a result's metric, as drawn (percent for shares, hours for ASE). */
export function metricValues(m: PointMetrics, metric: AnnualMetric): Float32Array {
  const src = m[metric];
  if (metric === "aseHours") return Float32Array.from(src);
  return Float32Array.from(src, (v) => 100 * v);
}

export const FLOOR_COLUMNS = ["x_m", "y_m", "z_m", "area_m2"];
export const POINT_COLUMNS = [...FLOOR_COLUMNS, "illuminance_lux"];
export const DF_COLUMNS = [...FLOOR_COLUMNS, "daylight_factor_percent"];
export const ANNUAL_COLUMNS = [...FLOOR_COLUMNS, "da_300lx_percent", "cda_300lx_percent", "udi_below_100lx_percent", "udi_100_3000lx_percent", "udi_above_3000lx_percent", "ase_hours_over_1000lx_direct"];

/** One row per sensor: position (with the work-plane height), the cell's area and the metric values. */
export function* sensorRows(points: ArrayLike<number>, areas: ArrayLike<number>, o: { df?: Float32Array | null; lux?: Float32Array | null; metrics?: PointMetrics | null }): Generator<Cell[]> {
  const n = points.length / 3;
  for (let i = 0; i < n; i++) {
    const head: Cell[] = [rnd(points[3 * i], 3), rnd(points[3 * i + 1], 3), rnd(points[3 * i + 2], 3), rnd(areas[i], 4)];
    if (o.df) yield [...head, rnd(o.df[i], 3)];
    else if (o.lux) yield [...head, rnd(o.lux[i], 1)];
    else if (o.metrics) {
      const m = o.metrics;
      yield [...head, rnd(100 * m.da[i], 2), rnd(100 * m.cda[i], 2), rnd(100 * m.udiLow[i], 2), rnd(100 * m.udiUseful[i], 2), rnd(100 * m.udiHigh[i], 2), rnd(m.aseHours[i], 0)];
    }
  }
}

let jobSeq = 0;
const newJobId = () => `daylight-${Date.now().toString(36)}-${(jobSeq++).toString(36)}`;

// ------------------------------------------------------------------ the module

export const daylightModule: AnalysisModule = {
  id: "daylight",
  tab: "daylight",
  title: () => t().daylight.title,
  create: (host) => new DaylightPanel(host),
};

interface Result {
  grids: AnalysisGrid[];
  used: DaylightSettings;
  out: StudyOutput;
  /** Sensor positions (model axes, with the work-plane height). */
  points: Float64Array;
  areas: Float32Array;
  stats: FieldStats | null;
  annual: AnnualSummary | null;
  defaulted: DefaultedMaterial[];
  triangles: number;
  /** Thin glass solids written as one pane; glass that may still be crossed twice. */
  glass: ThinGlassReport;
  /** Floor cells left out (open to the sky, too little headroom); null when every cell was a sensor. */
  screen: FloorScreen | null;
  size: number;
  coarsened: boolean;
  seconds: number;
  /** "Clear sky, 21 Mar 12:00" and the like. */
  skyLabel: string;
  climateLabel: string | null;
  sun: { altitude: number; azimuth: number } | null;
  shown: Float32Array[];
  legend: Legend & { ticks: number[] };
}

export class DaylightPanel implements AnalysisPanel {
  private s: DaylightSettings = defaultDaylightSettings();
  private result: Result | null = null;
  private running: AbortController | null = null;
  private task: TaskHandle | null = null;
  private stage = "";
  private progress = 0;
  /** The run reported a blinds pass (annual with blinds), so the coefficients start later on the bar. */
  private sawBlinds = false;
  private error: string | null = null;
  private message: { ok: boolean; text: string } | null = null;
  private active = true;
  private showResults = true;
  private advancedOpen = false;
  private smooth = localStorage.getItem("shams.smoothResults") !== "0";
  private colorSet: ColorSetName = (() => {
    const c = localStorage.getItem("shams.daylightColours");
    return c && isColorSetName(c) ? c : paletteFor("radiation");
  })();
  private resultsRoot = new THREE.Group();
  private legendEl: HTMLElement;
  private pool: SunHoursPool | null = null;
  private drawToken = 0;
  private saving = false;
  /** Longest slice of this thread's own work in the last run (ms), for tests. */

  constructor(private host: AnalysisHost) {
    this.resultsRoot.name = "daylight-results";
    this.resultsRoot.userData.directDraw = true;
    host.viewport.scene.add(this.resultsRoot);
    this.legendEl = h("div", { class: "legend", hidden: true });
    host.viewport.container.parentElement?.append(this.legendEl);
  }

  // ---------------------------------------------------------------- AnalysisPanel

  /** A run is in progress on the model on screen. */
  isRunning(): boolean { return this.running !== null; }

  getSettings(): DaylightSettings {
    return { ...this.s, layers: this.s.layers ? [...this.s.layers] : null };
  }

  applySettings(raw: unknown) {
    this.s = cleanDaylightSettings(raw);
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
    this.running?.abort();
    this.drawToken++;
    this.disposeMeshes();
    this.host.viewport.scene.remove(this.resultsRoot);
    this.legendEl.remove();
    this.task?.done();
    this.task = null;
    this.result = null;
  }

  exportData(): ResultExport | null {
    const r = this.result;
    if (!r) return null;
    const T = t().daylight;
    const S = T.sheet;
    const st = this.statsOf(r);
    const method = r.used.mode === "annual" ? S.methodAnnual : r.used.mode === "point" ? S.methodPoint : S.methodDf;
    return {
      kind: "daylight",
      grids: r.grids, values: r.shown, legend: r.legend, stats: st,
      label: this.resultLabel(r), period: r.skyLabel, root: this.resultsRoot, shown: this.showResults && this.active,
      legendTitle: this.legendTitle(r), unit: this.unitOf(r), decimals: r.used.mode === "df" ? 2 : 0, climateUsed: this.weatherUsed(r),
      // The annual run and a weather hour place the sun with gendaymtx's (gendaylit's) short formula; CIE skies with NOAA's.
      sunFormula: this.weatherUsed(r) ? "radiance" : "noaa", colourSet: r.legend.palette ?? "original", rayOffset: 0, materialsUsed: true,
      fileWord: T.fileWord,
      sheet: {
        title: S.title, map: S.map, stats: this.legendTitle(r), unitsValue: fmt(S.unitsValue, { r: this.unitOf(r), u: "{u}" }),
        method: fmt(method, { s: fnum(r.size, 2), h: fnum(r.used.height, 2), q: T.qualityNames[r.used.quality], g: fnum(r.used.ground, 2), c: r.climateLabel ?? "–", k: r.skyLabel, b: this.blindsSheet(r) }),
      },
      csv: {
        title: this.csvTitle(r),
        columns: ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", this.csvColumn(r)],
        digits: r.used.mode === "df" ? 2 : 1,
        comments: this.stamp(r),
        normals: "Normals: unit vectors of the floor faces; the sensors sit above them (z_m of the full CSV includes the work-plane height) and face up",
      },
    };
  }

  // ---------------------------------------------------------------- labels

  private unitOf(r: Result): string {
    if (r.used.mode === "df") return "%";
    if (r.used.mode === "point") return "lx";
    return r.used.metric === "aseHours" ? "h" : "%";
  }

  /** The numbers come from the weather file (annual, or a weather hour). */
  private weatherUsed(r: Result): boolean {
    return r.used.mode === "annual" || (r.used.mode === "point" && r.used.sky === "epw");
  }

  private legendTitle(r: Result): string {
    const T = t().daylight;
    if (r.used.mode === "df") return T.legendDf;
    if (r.used.mode === "point") return T.legendLux;
    return T.legendMetric[r.used.metric];
  }

  private csvColumn(r: Result): string {
    if (r.used.mode === "df") return "daylight_factor_percent";
    if (r.used.mode === "point") return "illuminance_lux";
    return { da: "da_300lx_percent", cda: "cda_300lx_percent", udiUseful: "udi_100_3000lx_percent", udiLow: "udi_below_100lx_percent", udiHigh: "udi_above_3000lx_percent", aseHours: "ase_hours_over_1000lx_direct" }[r.used.metric];
  }

  private csvTitle(r: Result): string {
    if (r.used.mode === "df") return "daylight factor (CIE standard overcast sky, 10 000 lux horizontal), one row per floor grid cell";
    if (r.used.mode === "point") return `illuminance at ${r.skyLabel}, one row per floor grid cell`;
    return "annual daylight metrics (IES LM-83), one row per floor grid cell";
  }

  private resultLabel(r: Result): string {
    const T = t().daylight;
    if (r.used.mode === "annual") return `${T.modeAnnualShort} · ${T.metricShort[r.used.metric]}`;
    return `${r.used.mode === "df" ? T.modeDfShort : T.modePointShort} · ${r.skyLabel}`;
  }

  private statsOf(r: Result): ResultExport["stats"] {
    let min = Infinity, max = -Infinity, sum = 0, area = 0;
    const v = r.shown[0];
    for (let i = 0; i < v.length; i++) {
      if (!Number.isFinite(v[i])) continue;
      min = Math.min(min, v[i]); max = Math.max(max, v[i]);
      sum += v[i] * r.areas[i]; area += r.areas[i];
    }
    if (!Number.isFinite(min)) { min = 0; max = 0; }
    return { min, max, mean: area ? sum / area : 0, cells: v.length, size: r.size, coarsened: r.coarsened };
  }

  /** The header of the CSV files: what produced the numbers. */
  private stamp(r: Result): string[] {
    const u = r.used;
    const lines = [
      `Noor ${APP_VERSION} - daylight (Radiance); material library ${LIBRARY_VERSION}`,
      `Quality: ${u.quality}; ground reflectance ${fnum(u.ground, 2)}; sensors ${fnum(r.points.length / 3)} at ${fnum(u.height, 2)} m above the floor, spacing ${fnum(r.size, 2)} m, facing up`,
      `Sky: ${r.skyLabel}${r.sun ? ` (sun altitude ${fnum(r.sun.altitude, 1)} deg, azimuth ${fnum(r.sun.azimuth, 1)} deg from north)` : ""}`,
      `Weather file: ${r.climateLabel ?? (u.mode === "df" ? "not used (the CIE standard overcast sky needs none)" : "not used (a CIE sky needs none)")}`,
      ...(u.mode === "annual"
        ? [
          `Radiance parameters, sky coefficients DCtot (rcontrib): ${RCONTRIB_PARAMS[u.quality].join(" ")}`,
          `Radiance parameters, direct sky view DCdir (rcontrib, black scene): ${SKY_DIRECT_PARAMS[u.quality].join(" ")}`,
          `Radiance parameters, exact suns SUN (rcontrib, black scene): ${SUN_PARAMS.join(" ")}`,
        ]
        : [`Radiance parameters (rtrace): ${RTRACE_PARAMS[u.quality].join(" ")}`]),
    ];
    if (u.mode === "annual") {
      lines.push(
        `Occupied hours: ${u.occStart}:00 to ${u.occEnd}:00 every day; DA ${DEFAULT_METRICS.daLux} lx, UDI ${DEFAULT_METRICS.udiLow}-${DEFAULT_METRICS.udiHigh} lx, ASE ${DEFAULT_METRICS.aseLux} lx for more than 250 h (direct sun only)`,
        this.blindsStamp(r),
      );
      for (const g of r.out.blinds?.summary ?? []) lines.push(`Blinds ${GROUP_NAMES[g.group]}: closed ${fnum(100 * g.closedShare, 1)} % of occupied hours (${fnum(g.closedHours)} h), ${fnum(g.zoneSensors)} sensors in its zone`);
      const a = r.annual;
      if (a) lines.push(`Summary: mean DA ${fnum(100 * a.da, 1)} %, mean cDA ${fnum(100 * a.cda, 1)} %, sDA ${fnum(100 * a.sda, 1)} %, ASE ${fnum(100 * a.ase, 1)} %`);
    } else if (r.stats) {
      lines.push(u.mode === "df" ? `Summary: mean DF ${fnum(r.stats.mean, 2)} %, ${fnum(100 * r.stats.share, 1)} % of the floor at or above ${DF_TARGET} %` : `Summary: mean ${fnum(r.stats.mean, 0)} lx, ${fnum(100 * r.stats.share, 1)} % of the floor at or above ${LUX_TARGET} lx`);
    }
    if (r.defaulted.length) lines.push(`Generic defaults used for: ${r.defaulted.map((d) => `${d.id} (${d.property})`).join(", ")}`);
    const f = r.screen;
    if (f) lines.push(`Floor cells screened (one upward ray each): ${fnum(f.open)} open to the sky (${fnum(f.openArea, 1)} m2) ${f.openKept ? "kept on request" : "left out"}; ${fnum(f.low)} with less than ${fnum(f.headroom, 1)} m clear above them (${fnum(f.lowArea, 1)} m2) left out`);
    const g = r.glass;
    lines.push(`Glass: ${fnum(g.solids)} glass solids written as one pane each (${fnum(g.dropped)} triangles, ${fnum(g.droppedArea, 1)} m2 left out); glass possibly crossed twice ${fnum(g.ambiguousArea, 1)} m2; separate glass layers 0.1-0.3 m apart ${fnum(g.layeredArea, 1)} m2`);
    lines.push("Coordinates: metres, Noor model axes");
    return lines;
  }

  /** The sheet's sentence on the blinds (annual). */
  private blindsSheet(r: Result): string {
    const S = t().daylight.sheet;
    const b = r.out.blinds;
    if (!b) return S.blindsOff;
    return b.applied ? fmt(S.blindsOn, { t: shadePct(b.shade) }) : S.blindsNone;
  }

  /** One CSV header line on the blinds. */
  private blindsStamp(r: Result): string {
    const b = r.out.blinds;
    if (!b) return "Operable blinds: not modelled (open all year, on request)";
    if (!b.applied) return "Operable blinds: asked for, but no exterior glass was found (open all year)";
    return `Operable blinds (IES LM-83): per window group (facade orientation), closed in an occupied hour when more than 2 % of the group's zone gets over 1000 lx of direct sun through it; closed blind ${shadePct(b.shade)} % diffuse transmittance, no direct part; ASE with blinds open`;
  }

  private changed() {
    this.host.markDirty();
  }

  private after = () => { this.changed(); this.host.rerenderPanel(); };

  // ---------------------------------------------------------------- panel

  render(el: HTMLElement) {
    const T = t().daylight;
    const model = this.host.model();
    if (!model) {
      el.append(h("p", { class: "muted" }, T.needModel));
      return;
    }
    const busy = !!this.running;
    const s = this.s;
    const ready = getRadianceExec() !== null;
    el.append(h("p", { class: "muted small" }, T.intro));
    if (!ready) el.append(h("p", { class: "warn", role: "alert" }, T.noEngine));
    el.append(
      h("label", { class: "field" }, T.mode, selectEl(busy, s.mode, MODES.map((m) => [m, T.modeNames[m]] as [DaylightMode, string]), (v) => { s.mode = v; this.clearResults(); }, this.after)),
      h("p", { class: "muted small" }, T.modeHints[s.mode]),
    );
    el.append(...this.floorEls(model, busy));
    el.append(h("label", { class: "field" }, fmt(T.height, { u: displayUnit() }), numberEl(busy, Number(fromMetres(s.height).toFixed(3)), { min: 0, step: 0.05 }, (v) => (s.height = v == null ? 0.75 : Math.min(20, Math.max(0, toMetres(v)))), this.after)));
    if (s.mode === "point") el.append(...this.momentEls(busy));
    if (s.mode === "annual") el.append(h("p", { class: "muted small" }, fmt(T.annualNote, { a: s.occStart, b: s.occEnd })), ...this.blindsEls(busy));
    el.append(this.advanced(busy), methodsLink("daylight"));
    if (busy) el.append(...this.busyEls());
    else el.append(h("button", { class: "btn primary wide", disabled: !ready, onclick: () => void this.run() }, this.result ? T.rerun : T.run));
    if (this.error) el.append(h("p", { class: "error" }, engineErrorText(this.error, lang() === "ar")));
    if (this.result) el.append(...this.resultsEl(this.result, busy));
    if (this.message) el.append(h("p", { class: this.message.ok ? "export-done" : "error" }, h("bdi", {}, this.message.text)));
  }

  private floorEls(model: THREE.Object3D, busy: boolean): HTMLElement[] {
    const T = t().daylight;
    const s = this.s;
    const names = analysisLayerNames(model);
    const out: HTMLElement[] = [h("h4", {}, T.floors), h("p", { class: "muted small" }, T.floorsHint)];
    if (!names.length) return [...out, h("p", { class: "warn" }, T.noLayers)];
    for (const name of names) {
      out.push(toggle(name, layerChosen(s.layers, name), (on) => {
        const cur = s.layers ?? names.slice();
        const next = on ? [...cur, name] : cur.filter((x) => x !== name);
        s.layers = next.length === names.length ? null : next;
        this.after();
      }, busy));
    }
    out.push(toggle(T.keepOpen, s.keepOpen, (on) => { s.keepOpen = on; this.after(); }, busy), h("p", { class: "muted small" }, T.screenHint));
    return out;
  }

  /** Annual: the LM-83 operable-blinds setting and the closed blind's transmittance. */
  private blindsEls(busy: boolean): HTMLElement[] {
    const T = t().daylight;
    const s = this.s;
    const out: HTMLElement[] = [
      toggle(T.blinds, s.blinds, (on) => { s.blinds = on; this.clearResults(); this.after(); }, busy),
      h("p", { class: s.blinds ? "muted small" : "warn small" }, s.blinds ? T.blindsHint : T.blindsOff),
    ];
    if (!s.blinds) return out;
    out.push(h("label", { class: "field" }, T.shade, selectEl(busy, s.shade, SHADES.map((k) => [k, fmt(T.shadeNames[k], { t: k === "custom" ? "" : fnum(100 * SHADE_PRESETS[k]) })] as [ShadeKind, string]), (v) => { s.shade = v; this.clearResults(); }, this.after)));
    if (s.shade === "custom") {
      out.push(h("label", { class: "field" }, T.shadeT, numberEl(busy, Number((100 * s.shadeT).toFixed(1)), { min: 100 * SHADE_T_RANGE.min, max: 100 * SHADE_T_RANGE.max, step: 1 }, (v) => {
        s.shadeT = v == null ? 0.1 : Math.min(SHADE_T_RANGE.max, Math.max(SHADE_T_RANGE.min, v / 100));
        this.clearResults();
      }, this.after)));
    }
    out.push(h("p", { class: "muted small" }, T.shadeHint));
    return out;
  }

  private momentEls(busy: boolean): HTMLElement[] {
    const T = t().daylight;
    const s = this.s;
    const months = t().months;
    return [
      h("label", { class: "field" }, T.sky, selectEl(busy, s.sky, SKIES.map((k) => [k, T.skyNames[k]] as [PointSkyKind, string]), (v) => { s.sky = v; this.clearResults(); }, this.after)),
      h("label", { class: "field" }, T.month, selectEl(busy, s.month, months.map((m, i) => [i + 1, m] as [number, string]), (v) => { s.month = v; s.day = Math.min(s.day, DAYS[v - 1]); this.clearResults(); }, this.after)),
      h("label", { class: "field" }, T.day, numberEl(busy, s.day, { min: 1, max: DAYS[s.month - 1], step: 1 }, (v) => (s.day = int(v, 1, DAYS[s.month - 1], s.day)), this.after)),
      h("label", { class: "field" }, s.sky === "epw" ? T.hourEpw : T.hour, numberEl(busy, s.hour, { min: 0, max: 23.99, step: s.sky === "epw" ? 1 : 0.25 }, (v) => (s.hour = v == null ? 12 : v), this.after)),
      h("p", { class: "muted small" }, s.sky === "epw" ? T.epwHint : T.cieHint),
    ];
  }

  private busyEls(): HTMLElement[] {
    const T = t().daylight;
    return [
      h("p", { class: "muted small pv-stage", role: "status" }, this.stage),
      h("div", { class: "progress" }, h("div", { class: "bar", style: `width:${Math.round(this.progress * 100)}%` })),
      h("button", { class: "btn wide", onclick: () => this.running?.abort() }, T.cancel),
    ];
  }

  private advanced(busy: boolean): HTMLElement {
    const T = t().daylight;
    const s = this.s;
    const d = h("details", { class: "pv-advanced" }, h("summary", {}, T.advanced));
    d.open = this.advancedOpen;
    d.addEventListener("toggle", () => { this.advancedOpen = d.open; });
    d.append(
      h("label", { class: "field" }, fmt(T.cell, { u: displayUnit() }), numberEl(busy, Number(fromMetres(s.cellSize).toFixed(3)), { min: 0.05, step: 0.05 }, (v) => (s.cellSize = v == null ? 0.5 : Math.min(50, Math.max(0.1, toMetres(v)))), this.after)),
      h("p", { class: "muted small" }, fmt(T.cellHint, { n: fnum(MAX_SENSORS[s.quality]) })),
      h("label", { class: "field" }, T.quality, selectEl(busy, s.quality, QUALITIES.map((q) => [q, T.qualityNames[q]] as [RadQuality, string]), (v) => { s.quality = v; this.clearResults(); }, this.after)),
      h("p", { class: "muted small" }, T.qualityHint),
      h("label", { class: "field" }, T.ground, numberEl(busy, s.ground, { min: 0, max: 1, step: 0.05 }, (v) => { s.ground = v ?? 0.2; this.clearResults(); }, this.after)),
    );
    if (s.mode === "annual") {
      d.append(
        h("label", { class: "field" }, T.occFrom, numberEl(busy, s.occStart, { min: 0, max: 23, step: 1 }, (v) => { s.occStart = int(v, 0, 23, 8); this.clearResults(); }, this.after)),
        h("label", { class: "field" }, T.occTo, numberEl(busy, s.occEnd, { min: 1, max: 24, step: 1 }, (v) => { s.occEnd = int(v, 1, 24, 18); this.clearResults(); }, this.after)),
        h("p", { class: "muted small" }, T.occHint),
      );
    }
    return d;
  }

  private resultsEl(r: Result, busy: boolean): HTMLElement[] {
    const T = t().daylight;
    const out: HTMLElement[] = [h("h3", {}, T.results), h("p", { class: "muted small" }, this.resultLabel(r))];
    const rows: HTMLElement[] = [];
    if (r.used.mode === "df" && r.stats) {
      rows.push(row(T.meanDf, `${fnum(r.stats.mean, 2)} %`), row(fmt(T.shareDf, { g: DF_TARGET }), `${fnum(100 * r.stats.share, 1)} %`), row(T.minMaxDf, `${fnum(r.stats.min, 2)} – ${fnum(r.stats.max, 2)} %`));
    } else if (r.used.mode === "point" && r.stats) {
      rows.push(row(T.meanLux, `${fnum(r.stats.mean, 0)} lx`), row(fmt(T.shareLux, { g: LUX_TARGET }), `${fnum(100 * r.stats.share, 1)} %`), row(T.minMaxLux, `${fnum(r.stats.min, 0)} – ${fnum(r.stats.max, 0)} lx`));
      if (r.sun) rows.push(row(T.sunRow, `${fnum(r.sun.altitude, 1)}° / ${fnum(r.sun.azimuth, 1)}°`));
    } else if (r.annual) {
      const a = r.annual;
      rows.push(
        row(T.metricNames.da, `${fnum(100 * a.da, 1)} %`), row(T.metricNames.cda, `${fnum(100 * a.cda, 1)} %`),
        row(T.metricNames.udiUseful, `${fnum(100 * a.udiUseful, 1)} %`), row(T.metricNames.udiLow, `${fnum(100 * a.udiLow, 1)} %`), row(T.metricNames.udiHigh, `${fnum(100 * a.udiHigh, 1)} %`),
        row(T.sda, `${fnum(100 * a.sda, 1)} %`), row(T.ase, `${fnum(100 * a.ase, 1)} %`),
        row(T.occupied, fmt(T.occupiedValue, { a: r.used.occStart, b: r.used.occEnd, n: fnum(a.occupiedHours) })),
      );
    }
    rows.push(row(T.sensors, `${fnum(r.points.length / 3)} · ${len(r.size)}`), row(T.time, `${fnum(r.seconds, 1)} s`));
    if (r.climateLabel) rows.push(row(T.climate, r.climateLabel));
    out.push(h("table", { class: "kv" }, ...rows));
    if (r.used.mode === "annual") out.push(...this.blindsResultEls(r), h("p", { class: "muted small" }, T.aseNote));
    if (r.coarsened) out.push(h("p", { class: "warn" }, fmt(T.coarsened, { s: len(r.size) })));
    if (r.defaulted.length) {
      out.push(h("p", { class: "warn small" }, fmt(T.defaulted, { m: r.defaulted.map((d) => `${d.name[lang()]} (${d.property === "vt" ? T.propVt : T.propRefl} ${fnum(d.value, 2)})`).join(", ") })));
    }
    out.push(...this.screenEls(r));
    out.push(h("p", { class: "muted small" }, fmt(T.sceneInfo, { n: fnum(r.triangles) })));
    if (r.glass.solids) out.push(h("p", { class: "muted small" }, fmt(T.glassSolids, { n: fnum(r.glass.solids) })));
    if (r.glass.ambiguousArea >= 0.01) out.push(h("p", { class: "warn small", role: "alert" }, fmt(T.glassAmbiguous, { a: fnum(r.glass.ambiguousArea, 1) })));
    if (r.glass.layeredArea >= 0.01) out.push(h("p", { class: "muted small" }, fmt(T.glassLayered, { a: fnum(r.glass.layeredArea, 1) })));

    const sel = (value: string, choices: [string, string][], f: (v: string) => void) =>
      h("select", { class: "rad-select", onchange: (e: Event) => f((e.target as HTMLSelectElement).value) }, ...choices.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
    if (r.used.mode === "annual") {
      out.push(h("label", { class: "field" }, T.mapShows, sel(this.s.metric, ANNUAL_METRICS.map((m) => [m, T.metricNames[m]] as [string, string]), (v) => {
        this.s.metric = v as AnnualMetric; this.changed(); this.refreshShown();
      })));
    }
    out.push(
      toggle(T.show, this.showResults, (on) => { this.showResults = on; this.applyVisibility(); this.host.requestRender(); }, false),
      h("label", { class: "field" }, T.colours,
        sel(r.legend.palette ?? "original", USER_COLORSETS.map((n) => [n, t().pv.colourNames[n as keyof ReturnType<typeof t>["pv"]["colourNames"]] ?? n] as [string, string]), (c) => {
          if (isColorSetName(c)) { this.colorSet = c; localStorage.setItem("shams.daylightColours", c); r.legend.palette = c; this.redraw(); this.host.rerenderPanel(); }
        })),
      toggle(T.smooth, this.smooth, (on) => { this.smooth = on; localStorage.setItem("shams.smoothResults", on ? "1" : "0"); this.redraw(); }, false),
      h("button", { class: "btn wide", disabled: busy || this.saving, onclick: () => void this.downloadCsv() }, T.downloadCsv),
      h("button", { class: "btn wide", onclick: () => { this.clearResults(); this.host.rerenderPanel(); } }, T.clear),
    );
    return out;
  }

  /** Annual: how the blinds were handled, and how often each window group's blinds closed. */
  private blindsResultEls(r: Result): HTMLElement[] {
    const T = t().daylight;
    const b = r.out.blinds;
    if (!b) return [h("p", { class: "warn small" }, T.blindsOff)];
    if (!b.applied) return [h("p", { class: "warn small", role: "alert" }, T.blindsNone)];
    const out: HTMLElement[] = [h("h4", {}, fmt(T.blindsResult, { t: shadePct(b.shade) }))];
    const rows = b.summary.map((g) => row(T.groupNames[GROUP_NAMES[g.group]], fmt(T.closedValue, { p: fnum(100 * g.closedShare, 1), n: fnum(g.closedHours) })));
    out.push(h("table", { class: "kv" }, ...rows));
    const base = b.groups ? b.groups.triangles - b.groups.exterior : 0;
    if (base > 0) out.push(h("p", { class: "muted small" }, fmt(T.blindsInterior, { n: fnum(base) })));
    return out;
  }

  /** What the screen left out (or kept on purpose). */
  private screenEls(r: Result): HTMLElement[] {
    const T = t().daylight;
    const f = r.screen;
    if (!f) return [];
    const out: HTMLElement[] = [];
    if (f.open) out.push(h("p", { class: "muted small" }, fmt(f.openKept ? T.screenOpenKept : T.screenOpen, { n: fnum(f.open), a: fnum(f.openArea, 1) })));
    if (f.low) out.push(h("p", { class: "muted small" }, fmt(T.screenLow, { n: fnum(f.low), a: fnum(f.lowArea, 1), h: fnum(f.headroom, 1) })));
    // Most of the floor left out: say what that usually means (a massing model has no rooms inside).
    const total = f.kept + f.low + (f.openKept ? 0 : f.open), covered = f.kept - (f.openKept ? f.open : 0);
    if (covered < 0.25 * total) out.push(h("p", { class: "warn small" }, fmt(T.screenFew, { n: fnum(covered), t: fnum(total) })));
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

  /** Stage of the engine to a label and a bar position (the engine takes 0.2 to 1.0 of the bar). */
  private engineStage(mode: DaylightMode, stage: StudyStage, done: number, total: number) {
    const T = t().daylight;
    const base = 0.2, span = 0.78;
    if (stage === "screen") { this.setStage(T.stageScreen, base); return; }
    if (mode !== "annual") {
      const f = { sky: 0.05, octree: 0.15, rays: 0.3 }[stage as "sky" | "octree" | "rays"] ?? 0;
      this.setStage({ sky: T.stageSky, octree: T.stageOctree, rays: T.stageRays }[stage as "sky" | "octree" | "rays"] ?? stage, base + span * f);
      return;
    }
    const sensors = fmt(T.sensorsOf, { a: fnum(Math.min(done, total)), n: fnum(total) });
    switch (stage) {
      case "sky": this.setStage(T.stageSky, base + 0.04 * (done / Math.max(1, total))); break;
      case "groups": this.setStage(T.stageGroups, base); break;
      case "octree": this.setStage(T.stageOctree, base + 0.05); break;
      case "blinds": this.sawBlinds = true; this.setStage(`${T.stageBlinds} ${sensors}`, base + 0.08 + 0.15 * (done / total)); break;
      case "coefficients": case "sun": case "combine": {
        const from = base + (this.sawBlinds ? 0.23 : 0.08);
        const label = { coefficients: T.stageCoefficients, sun: T.stageSun, combine: T.stageCombine }[stage];
        this.setStage(`${label} ${sensors}`, from + (base + span - from) * (done / total));
        break;
      }
    }
  }

  async run() {
    const model = this.host.model();
    const exec = getRadianceExec();
    const T = t().daylight;
    if (!model || this.running) return;
    if (!exec) { this.error = T.noEngine; this.host.rerenderPanel(); return; }
    const s = this.getSettings();
    const ctrl = new AbortController();
    this.running = ctrl;
    this.error = null;
    this.message = null;
    this.stage = T.stageGrid;
    this.progress = 0;
    this.host.rerenderPanel();
    this.task = this.host.startTask(T.task, { onCancel: () => ctrl.abort() });
    this.task.update(T.stageGrid, null);
    const slicer = new Slicer();
    this.sawBlinds = false;
    let reducer = null as ReturnType<typeof poolReducer> | null;
    const pool = (this.pool ??= analysisPool());
    try {
      const t0 = Date.now();
      const { site, north, release } = this.host.site();
      // 1. The floor grid, in a worker.
      this.setStage(T.stageGrid, 0.02);
      const flags: boolean[] = [];
      const meshes = collectMeshInputs(model, (m) => {
        if (m.userData.role === "context") return false;
        const chosen = layerChosen(s.layers, String(m.userData.layer));
        flags.push(chosen);
        return chosen;
      }).map((m) => ({ ...m, blocker: false, analysis: true }));
      if (!meshes.length) throw new Error(flags.length ? T.noFloorLayers : T.noLayers);
      const prep = await pool.prepare({ meshes, cellSize: s.cellSize, ground: false, minNormalZ: FLOOR_MIN_NZ }, { signal: ctrl.signal, onStage: () => this.setStage(T.stageGrid, 0.04) });
      const cells = prep.grids[0];
      if (!cells || cells.count === 0) throw new Error(T.noFloor);
      // Sensor cap: on the cells the screen looks at (a multiple of the cap), then on the sensors it keeps.
      const max = MAX_SENSORS[s.quality];
      const tooMany = (n: number, cap: number, text = T.tooMany) => {
        const need = Math.ceil(100 * s.cellSize * Math.sqrt(n / cap)) / 100;
        return new Error(fmt(text, { n: fnum(n), max: fnum(cap), q: T.qualityNames[s.quality], s: len(need) }));
      };
      if (cells.count > SCREEN_FACTOR * max) throw tooMany(cells.count, SCREEN_FACTOR * max, T.tooManyCells);
      // The cells' source index counts the chosen meshes only; the common export names layers from the full list.
      const chosenAt = flags.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
      for (let c = 0; c < cells.source.length; c++) cells.source[c] = chosenAt[cells.source[c]] ?? cells.source[c];

      // 2. The Radiance scene, in slices.
      this.setStage(T.stageScene, 0.06);
      const radModel = await buildRadModel(model, north, () => slicer.check(ctrl.signal));
      if (ctrl.signal.aborted) throw abortErr();

      // 3. The sky and the weather file.
      let climate: ClimateSource | null = null;
      if (s.mode === "annual" || (s.mode === "point" && s.sky === "epw")) {
        this.setStage(T.stageClimate, 0.18);
        climate = await loadBuiltinClimate(site.id, release ?? undefined);
        if (ctrl.signal.aborted) throw abortErr();
      }
      let sky;
      let skyLabel = T.skyNames.overcast;
      let sun: Result["sun"] = null;
      const moment = { month: s.month, day: s.day, minutes: Math.round(s.hour * 60) };
      if (s.mode === "df") skyLabel = T.dfSkyLabel;
      if (s.mode === "point") {
        const pick = pickSky({ kind: s.sky, moment }, site, climate?.data ?? null, s.ground, { sunDown: T.sunDown, noEpw: T.noWeather, noLight: T.noLight });
        sky = pick.sky;
        sun = { altitude: pick.altitude, azimuth: pick.azimuth };
        skyLabel = `${T.skyNames[s.sky]}, ${this.momentLabel(s, pick.hoy)}`;
      }
      if (s.mode === "annual") {
        if (!climate?.text) throw new Error(T.noWeather);
        skyLabel = T.annualSkyLabel;
      }
      const makeReducer = (sensors: number, blinds?: BlindsSetup) => (reducer = poolReducer(pool, { sensors, occupancy: { start: s.occStart, end: s.occEnd }, metrics: DEFAULT_METRICS, blinds, signal: ctrl.signal }));

      // 4. Radiance.
      this.setStage(T.stageSky, 0.2);
      const out = await runStudy({
        exec, jobId: newJobId(), model: radModel, cells: cells.centroids, count: cells.count, areas: cells.areas, height: s.height,
        screen: { keepOpen: s.keepOpen },
        onScreen: (f) => {
          if (f.kept === 0) throw new Error(fmt(T.noRoomFloor, { o: fnum(f.open), l: fnum(f.low), h: fnum(f.headroom, 1) }));
          if (f.kept > max) throw tooMany(f.kept, max);
        },
        northDeg: north, mode: s.mode, quality: s.quality, ground: s.ground,
        sky, epwText: climate?.text, reducer: s.mode === "annual" ? makeReducer : undefined, signal: ctrl.signal,
        blinds: s.mode === "annual" && s.blinds ? { shade: shadeTransmittance(s) } : undefined,
        onStage: (stage, done, total) => this.engineStage(s.mode, stage, done, total),
      });
      if (ctrl.signal.aborted) throw abortErr();
      // The map, the summary and the CSV are the sensors' cells only.
      const grid = out.screen ? filterGrid(cells, Array.from(out.screen.keep, Boolean)) : cells;
      const points = out.points;

      const result: Result = {
        grids: [grid], used: s, out, points, areas: grid.areas, stats: null, annual: null,
        defaulted: radModel.defaulted, triangles: radModel.triangles, glass: radModel.glass, screen: out.screen, size: grid.size, coarsened: grid.coarsened,
        seconds: (Date.now() - t0) / 1000, skyLabel, climateLabel: climate?.label ?? null, sun,
        shown: [], legend: { min: 0, max: 1, ticks: [0, 1], palette: this.colorSet },
      };
      if (out.df) result.stats = fieldStats(out.df, grid.areas, DF_TARGET);
      else if (out.lux) result.stats = fieldStats(out.lux, grid.areas, LUX_TARGET);
      else if (out.metrics) result.annual = annualSummary(out.metrics, grid.areas, { start: s.occStart, end: s.occEnd });
      this.result = result;
      this.refreshValues(result);
      this.setStage(t().tasks.stageColours, null);
      await this.draw(ctrl.signal);
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") this.error = gridErrorText((err as Error)?.message) ?? (err as Error)?.message ?? String(err);
    } finally {
      if (reducer) await reducer.release().catch(() => undefined);
      this.task?.done();
      this.task = null;
      this.running = null;
      this.host.rerenderPanel();
    }
  }

  private momentLabel(s: DaylightSettings, hoy: number | null): string {
    const month = t().months[s.month - 1];
    const hh = Math.floor(s.hour), mm = Math.round((s.hour - hh) * 60);
    const p2 = (n: number) => String(n).padStart(2, "0");
    if (hoy != null) {
      const h0 = hoy % 24;
      return `${s.day} ${month} ${p2(h0)}:00–${p2(h0 + 1)}:00 (${t().daylight.weatherHour})`;
    }
    return `${s.day} ${month} ${p2(hh)}:${p2(mm)}`;
  }

  // ---------------------------------------------------------------- drawing

  /** Shown values and legend from the mode (and the chosen annual metric). */
  private refreshValues(r: Result) {
    const o = r.out;
    let values: Float32Array;
    if (r.used.mode === "annual" && o.metrics) {
      r.used = { ...r.used, metric: this.s.metric };
      values = metricValues(o.metrics, this.s.metric);
    } else values = (o.df ?? o.lux)!;
    let max = 0;
    for (let i = 0; i < values.length; i++) if (values[i] > max) max = values[i];
    let top: number;
    if (r.used.mode === "annual" && r.used.metric !== "aseHours") top = 100;
    else if (r.used.mode === "df") top = Math.max(DF_TARGET * 2, max);
    else if (r.used.mode === "annual") top = Math.max(250, max);
    else top = Math.max(LUX_TARGET, max);
    const nr = niceRange(0, top, 6);
    r.shown = [values];
    r.legend = { min: 0, max: nr.max, ticks: nr.ticks, palette: r.legend.palette ?? this.colorSet };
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

  private async draw(signal?: AbortSignal) {
    const r = this.result;
    if (!r) return;
    const pool = (this.pool ??= analysisPool());
    const token = ++this.drawToken;
    const arrays = await pool.draw(r.grids, r.shown, this.smooth, { signal });
    if (token !== this.drawToken || r !== this.result) return;
    this.disposeMeshes();
    r.grids.forEach((_, i) => {
      const mesh = new THREE.Mesh(drawGeometry(arrays[i]), resultMaterial(r.legend));
      mesh.userData.noAO = true;
      this.resultsRoot.add(mesh);
    });
    this.applyVisibility();
    this.renderLegend();
    this.host.requestRender();
  }

  private renderLegend() {
    const r = this.result;
    if (!r) { this.legendEl.hidden = true; return; }
    const T = t().daylight;
    const mark = r.used.mode === "df" ? { at: DF_TARGET / r.legend.max, label: fmt(T.legendMarkDf, { g: DF_TARGET }) }
      : r.used.mode === "point" ? { at: LUX_TARGET / r.legend.max, label: fmt(T.legendMarkLux, { g: LUX_TARGET }) } : undefined;
    drawLegend(this.legendEl, {
      title: this.legendTitle(r), sub: this.resultLabel(r), palette: r.legend.palette ?? "original",
      ticks: r.legend.ticks.map((v) => fnum(v, r.used.mode === "df" ? 1 : 0)),
      ...(mark && mark.at <= 1 ? { mark } : {}),
    });
    this.legendEl.hidden = !this.showResults || !this.active;
  }

  // ---------------------------------------------------------------- CSV

  private async downloadCsv() {
    const r = this.result;
    if (!r || this.saving) return;
    const T = t().daylight;
    this.saving = true;
    this.host.rerenderPanel();
    try {
      const o = r.out;
      const columns = r.used.mode === "df" ? DF_COLUMNS : r.used.mode === "point" ? POINT_COLUMNS : ANNUAL_COLUMNS;
      const label = await saveCsv(T.fileWord, T.saveTitle, [`Noor - ${this.csvTitle(r)}`, ...this.stamp(r)], columns, sensorRows(r.points, r.areas, { df: o.df, lux: o.lux, metrics: o.metrics }));
      if (label) this.message = { ok: true, text: fmt(T.saved, { f: label }) };
    } catch (e) {
      this.message = { ok: false, text: fmt(T.saveFailed, { e: (e as Error)?.message ?? String(e) }) };
    } finally {
      this.saving = false;
      this.host.rerenderPanel();
    }
  }
}

