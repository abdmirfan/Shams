/**
 * Natural ventilation panel: air changes of every room with operable windows through the year
 * (src/ventilation: airflow.ts per hour, annual.ts per room), run in the analysis workers.
 *
 * Rooms come from the app's one room store (host.services.rooms, src/energy/room-store.ts of the
 * engines thread): the same rooms, ids and issues as the EnergyPlus runs. The result is stamped
 * with the snapshot's version and cleared when the rooms go out of date.
 */
import * as THREE from "three";
import { analysisPool, DEFAULT_COLORSET, isColorSetName, niceRange, USER_COLORSETS, type ColorSetName, type Legend, type SunHoursPool } from "../../analysis";
import { drawGeometry } from "../../analysis/prepare";
import { loadBuiltinClimate } from "../../climate/builtin";
import type { EnergyRoom } from "../../energy/model";
import type { Cell } from "../../export/csv";
import { fmt, t } from "../../i18n";
import { TERRAINS, type Terrain } from "../../ventilation/airflow";
import { fitBlock, ventilated, ventPrepare, ventRoom, VENT_DEFAULTS, type BlockFit, type VentRoomResult, type VentSettings } from "../../ventilation/annual";
import { cellValues, roomGrid, type RoomGrid } from "../../ventilation/roomgrid";
import type { VentSetupMessage } from "../../ventilation/workercalls";
import { resultMaterial } from "../../viewport/resultmaterial";
import { h } from "../dom";
import { methodsLink } from "../methods";
import type { TaskHandle } from "../progress";
import type { ResultExport } from "../results";
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "./index";
import { abortErr, drawLegend, fnum, int, num, numberEl, oneOf, rnd, row, saveCsv, selectEl, Slicer, tickLabels, toggle } from "./urbancommon";

// ------------------------------------------------------------------ the room store (engines thread)

/** What this panel uses of the app's room store (src/energy/room-store.ts RoomStore). */
export interface RoomSource {
  rooms(signal?: AbortSignal): Promise<{ rooms: EnergyRoom[]; version: number }>;
  subscribe(fn: (s: { version: number } | null) => void): () => void;
}

const roomSource = (host: AnalysisHost): RoomSource | null => (host.services as { rooms?: RoomSource } | undefined)?.rooms ?? null;

// ------------------------------------------------------------------ settings

export type VentShow = "mean" | "median" | "p10" | "atTarget" | "usefulAtTarget";
const SHOWS: VentShow[] = ["mean", "median", "p10", "atTarget", "usefulAtTarget"];
const TERRAIN_IDS = Object.keys(TERRAINS) as Terrain[];

export interface VentPanelSettings {
  terrain: Terrain;
  /** Indoor air above outdoor (K). */
  dT: number;
  /** Counted hours [from, to). */
  from: number;
  to: number;
  targetAch: number;
  usefulMin: number;
  /** Ground level (m, model z); null = automatic (annual.ts fitBlock). */
  groundLevel: number | null;
  show: VentShow;
}

export function defaultVentSettings(): VentPanelSettings {
  return { terrain: VENT_DEFAULTS.terrain, dT: VENT_DEFAULTS.dT, from: VENT_DEFAULTS.hours[0], to: VENT_DEFAULTS.hours[1], targetAch: VENT_DEFAULTS.targetAch, usefulMin: VENT_DEFAULTS.usefulMin, groundLevel: null, show: "mean" };
}

export function cleanVentSettings(raw: unknown): VentPanelSettings {
  const d = defaultVentSettings();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  const from = int(o.from, 0, 23, d.from);
  let to = int(o.to, 1, 24, d.to);
  if (to === from) to = d.to === from ? (from + 1) % 24 || 24 : d.to;
  return {
    terrain: oneOf(o.terrain, TERRAIN_IDS, d.terrain),
    dT: num(o.dT, 0, 10, d.dT),
    from, to,
    targetAch: num(o.targetAch, 0.1, 100, d.targetAch),
    usefulMin: num(o.usefulMin, 0, 35, d.usefulMin),
    groundLevel: typeof o.groundLevel === "number" && Number.isFinite(o.groundLevel) ? Math.min(1e4, Math.max(-1e4, o.groundLevel)) : null,
    show: oneOf(o.show, SHOWS, d.show),
  };
}

export const toVentSettings = (s: VentPanelSettings): VentSettings =>
  ({ terrain: s.terrain, dT: s.dT, hours: [s.from, s.to], targetAch: s.targetAch, usefulMin: s.usefulMin });

/** A room's value for the map (air changes per hour, or a share in %). */
export function roomValue(r: VentRoomResult, show: VentShow): number {
  switch (show) {
    case "mean": return r.mean;
    case "median": return r.median;
    case "p10": return r.p10;
    case "atTarget": return 100 * r.atTarget;
    case "usefulAtTarget": return r.useful ? 100 * r.usefulAtTarget : NaN;
  }
}

// ------------------------------------------------------------------ the module

export const crossVentModule: AnalysisModule = {
  id: "crossVent",
  tab: "energy",
  title: () => t().crossVent.title,
  create: (host) => new VentilationPanel(host),
};

export interface Result {
  used: VentPanelSettings;
  version: number;
  fit: BlockFit;
  /** Rooms with a result, in the order of `rows`; the grid's room indices point here. */
  rows: VentRoomResult[];
  closed: string[];
  /** Rooms with windows but no closed volume (left out). */
  unclosed: string[];
  grid: RoomGrid;
  counted: number;
  useful: number;
  /** Weather of the run (CSV). */
  weather: { dryBulb: Float32Array; windSpeed: Float32Array; windDir: Float32Array };
  usefulHour: Uint8Array;
  climateLabel: string;
  seconds: number;
  values: Float32Array;
  legend: Legend & { ticks: number[] };
}

/** Rooms per worker task: one room-year is about 40 ms. */
const ROOMS_PER_CHUNK = 4;
let nextKey = 1;

export class VentilationPanel implements AnalysisPanel {
  private s: VentPanelSettings = defaultVentSettings();
  private result: Result | null = null;
  private stale = false;
  private running: AbortController | null = null;
  private task: TaskHandle | null = null;
  private stage = "";
  private progress = 0;
  private error: string | null = null;
  private message: { ok: boolean; text: string } | null = null;
  private active = true;
  private showResults = true;
  private advancedOpen = false;
  private colorSet: ColorSetName = (() => {
    const c = localStorage.getItem("shams.ventColours");
    return c && isColorSetName(c) ? c : DEFAULT_COLORSET;
  })();
  private resultsRoot = new THREE.Group();
  private legendEl: HTMLElement;
  private pool: SunHoursPool | null = null;
  private saving = false;
  private offRooms: () => void = () => {};
  /** Bumped by every room-store change; a run started before the last change is out of date. */
  private roomChanges = 0;

  constructor(private host: AnalysisHost) {
    this.resultsRoot.name = "ventilation-results";
    this.resultsRoot.userData.directDraw = true;
    host.viewport.scene.add(this.resultsRoot);
    this.legendEl = h("div", { class: "legend", hidden: true });
    host.viewport.container.parentElement?.append(this.legendEl);
    // The rooms went out of date (roles, glass, another model): the result no longer matches them.
    this.offRooms = roomSource(host)?.subscribe((snap) => {
      if (snap && this.result && snap.version === this.result.version) return;
      this.roomChanges++;
      if (!this.result) return;
      this.stale = true;
      this.host.rerenderPanel();
    }) ?? (() => {});
  }

  // ---------------------------------------------------------------- AnalysisPanel

  isRunning(): boolean { return this.running !== null; }
  getSettings(): VentPanelSettings { return { ...this.s }; }
  applySettings(raw: unknown) { this.s = cleanVentSettings(raw); }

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
    this.offRooms();
    this.running?.abort();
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
    const T = t().crossVent, S = T.sheet;
    let min = Infinity, max = -Infinity, sum = 0, vol = 0;
    r.rows.forEach((row) => {
      const v = roomValue(row, r.used.show);
      if (!Number.isFinite(v)) return;
      if (v < min) min = v; if (v > max) max = v;
      sum += v * row.volume; vol += row.volume;
    });
    if (!Number.isFinite(min)) { min = 0; max = 0; }
    const pct = r.used.show === "atTarget" || r.used.show === "usefulAtTarget";
    return {
      kind: "crossVent",
      grids: [r.grid.grid], values: [r.values.slice()], legend: r.legend,
      stats: { min, max, mean: vol ? sum / vol : 0, cells: r.rows.length, size: 0, coarsened: false },
      label: this.resultLabel(r), period: this.hoursLabel(r.used), root: this.resultsRoot, shown: this.showResults && this.active,
      legendTitle: this.legendTitle(r.used), unit: pct ? "%" : "1/h", decimals: 1, climateUsed: true,
      sunFormula: "noaa", colourSet: r.legend.palette ?? DEFAULT_COLORSET, rayOffset: 0,
      fileWord: T.fileWord,
      sheet: {
        title: S.title, map: S.map, stats: this.legendTitle(r.used), unitsValue: fmt(S.unitsValue, { u: "{u}", v: pct ? "%" : "1/h" }),
        method: fmt(S.method, { t: T.terrainNames[r.used.terrain], b: T.blockTypes[r.fit.block.type], d: fnum(r.used.dT, 1), h: this.hoursLabel(r.used) }),
      },
      csv: {
        title: `natural ventilation, ${this.legendTitle(r.used)}, one row per room face (each face carries its room's value)`,
        columns: ["kind", "layer", "x_m", "y_m", "z_m", "nx", "ny", "nz", "area_m2", r.used.show === "atTarget" || r.used.show === "usefulAtTarget" ? "percent" : "air_changes_per_hour"],
        digits: 2,
        comments: this.csvComments(r),
        normals: "Normals: outward normal of each room face",
      },
    };
  }

  // ---------------------------------------------------------------- labels

  private hoursLabel(s: VentPanelSettings): string {
    return `${String(s.from).padStart(2, "0")}:00–${String(s.to).padStart(2, "0")}:00`;
  }

  private legendTitle(s: VentPanelSettings): string {
    return fmt(t().crossVent.legendNames[s.show], { n: fnum(s.targetAch, 1) });
  }

  private resultLabel(r: Result): string {
    return `${t().crossVent.showNames[r.used.show]} · ${this.hoursLabel(r.used)}`;
  }

  private csvComments(r: Result): string[] {
    const b = r.fit.block;
    return [
      `Climate file: ${r.climateLabel}; hours counted ${this.hoursLabel(r.used)} local standard time, every day (${r.counted} hours); target ${r.used.targetAch} air changes per hour`,
      `Wind: file wind at 10 m brought to each window's mid height over ${r.used.terrain} terrain (EnergyPlus power law); indoor air ${r.used.dT} K above outdoor`,
      `Block for the wind pressure coefficients: ${b.type}, long axis ${fnum(b.azimuth, 1)} deg from north, ${fnum(r.fit.long, 2)} x ${fnum(r.fit.short, 2)} m, ${fnum(r.fit.height, 2)} m high (EnergyPlus AirflowNetwork surface averages)`,
      `Useful outdoor air: ${r.used.usefulMin} C to the EN 16798-1 category II upper limit (${r.useful} of the counted hours)`,
      `Ground level: ${fnum(r.fit.groundZ, 2)} m (${r.fit.groundFrom === "set" ? "set in the panel" : r.fit.groundFrom === "groundFaces" ? "top of the room faces touching the ground" : "lowest room point"})`,
      ...(r.closed.length ? [`No operable window in a wall (left out): ${r.closed.join(", ")}`] : []),
      ...(r.unclosed.length ? [`Windows but no closed volume (left out): ${r.unclosed.join(", ")}`] : []),
    ];
  }

  private after = () => { this.host.markDirty(); this.host.rerenderPanel(); };

  // ---------------------------------------------------------------- panel

  render(el: HTMLElement) {
    const T = t().crossVent;
    if (!this.host.model()) { el.append(h("p", { class: "muted" }, T.needModel)); return; }
    el.append(h("p", { class: "muted small" }, T.intro));
    if (!roomSource(this.host)) { el.append(h("p", { class: "warn" }, T.noRooms), methodsLink("crossVent")); return; }
    const busy = !!this.running;
    const s = this.s;
    const hours = (lo: number, hi: number) => Array.from({ length: hi - lo + 1 }, (_, k) => [lo + k, `${String(lo + k).padStart(2, "0")}:00`] as [number, string]);
    el.append(
      h("p", { class: "muted small" }, T.roomsHint),
      h("label", { class: "field" }, T.target, numberEl(busy, s.targetAch, { min: 0.1, max: 100, step: 0.5 }, (v) => (s.targetAch = v == null ? VENT_DEFAULTS.targetAch : Math.min(100, Math.max(0.1, v))), this.after)),
      h("p", { class: "muted small" }, T.targetHint),
      h("h4", {}, T.hours),
      h("label", { class: "field" }, T.from, selectEl(busy, s.from, hours(0, 23), (v) => { s.from = v; if (s.to === v) s.to = (v + 1) % 24 || 24; }, this.after)),
      h("label", { class: "field" }, T.to, selectEl(busy, s.to, hours(1, 24), (v) => { s.to = v; if (s.from === v) s.from = v - 1; }, this.after)),
      this.advanced(busy), methodsLink("crossVent"),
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
      h("button", { class: "btn wide", onclick: () => this.running?.abort() }, t().crossVent.cancel),
    ];
  }

  private advanced(busy: boolean): HTMLElement {
    const T = t().crossVent;
    const s = this.s;
    const d = h("details", { class: "pv-advanced" }, h("summary", {}, T.advanced));
    d.open = this.advancedOpen;
    d.addEventListener("toggle", () => { this.advancedOpen = d.open; });
    d.append(
      h("label", { class: "field" }, T.terrain, selectEl(busy, s.terrain, TERRAIN_IDS.map((k) => [k, T.terrainNames[k]] as [Terrain, string]), (v) => (s.terrain = v), this.after)),
      h("label", { class: "field" }, T.dT, numberEl(busy, s.dT, { min: 0, max: 10, step: 0.5 }, (v) => (s.dT = v == null ? VENT_DEFAULTS.dT : Math.min(10, Math.max(0, v))), this.after)),
      h("p", { class: "muted small" }, T.dTHint),
      h("label", { class: "field" }, T.usefulMin, numberEl(busy, s.usefulMin, { min: 0, max: 35, step: 1 }, (v) => (s.usefulMin = v == null ? VENT_DEFAULTS.usefulMin : Math.min(35, Math.max(0, v))), this.after)),
      h("p", { class: "muted small" }, T.usefulHint),
      h("label", { class: "field" }, T.ground, numberEl(busy, s.groundLevel, { min: -1e4, max: 1e4, step: 0.1, placeholder: T.groundAuto }, (v) => (s.groundLevel = v == null || !Number.isFinite(v) ? null : Math.min(1e4, Math.max(-1e4, v))), this.after)),
      h("p", { class: "muted small" }, T.groundHint),
    );
    return d;
  }

  private resultsEl(r: Result, busy: boolean): HTMLElement[] {
    const T = t().crossVent;
    const out: HTMLElement[] = [h("h3", {}, T.results)];
    if (this.stale) out.push(h("p", { class: "warn" }, T.stale));
    out.push(h("label", { class: "field" }, T.show, selectEl(busy, r.used.show, SHOWS.map((k) => [k, T.showNames[k]] as [VentShow, string]), (v) => this.setShow(v), () => undefined)));
    const n = fnum(r.used.targetAch, 1);
    const head = h("tr", {}, h("th", {}, T.room), h("th", {}, T.cross), h("th", {}, T.openArea), h("th", {}, T.meanAch), h("th", {}, fmt(T.atTargetCol, { n })));
    const cell = (s: string) => h("td", {}, h("bdi", { dir: "ltr" }, s));
    const body = [...r.rows].sort((a, b) => a.name.localeCompare(b.name)).map((row) => h("tr", {},
      h("th", {}, h("bdi", {}, row.name)), h("td", {}, row.cross ? T.crossYes : T.crossNo),
      cell(`${fnum(row.openArea, 2)} m²`), cell(fnum(row.mean, 1)), cell(Number.isFinite(row.atTarget) ? `${fnum(100 * row.atTarget, 0)} %` : "–")));
    out.push(h("table", { class: "kv sky-stats" }, head, ...body));
    const b = r.fit.block;
    out.push(h("table", { class: "kv" },
      row(T.block, fmt(T.blockValue, { type: T.blockTypes[b.type], az: fnum(b.azimuth, 0), l: fnum(r.fit.long, 1), s: fnum(r.fit.short, 1), h: fnum(r.fit.height, 1) })),
      row(T.groundRow, fmt(T.groundValue, { z: fnum(r.fit.groundZ, 2), from: T.groundFrom[r.fit.groundFrom] })),
      row(T.counted, fmt(T.countedValue, { n: fnum(r.counted), from: String(r.used.from).padStart(2, "0"), to: String(r.used.to).padStart(2, "0") })),
      row(T.useful, fmt(T.usefulValue, { n: fnum(r.useful), p: fnum(r.counted ? (100 * r.useful) / r.counted : 0, 0) })),
      row(T.time, `${fnum(r.seconds, 1)} s`)));
    if (r.rows.some((x) => !x.cross)) out.push(h("p", { class: "muted small" }, T.singleNote));
    if (r.closed.length) out.push(h("p", { class: "warn" }, fmt(T.closed, { list: r.closed.join(", ") })));
    if (r.unclosed.length) out.push(h("p", { class: "warn" }, fmt(T.unclosed, { list: r.unclosed.join(", ") })));
    const sel = (value: string, choices: [string, string][], f: (v: string) => void) =>
      h("select", { class: "rad-select", onchange: (e: Event) => f((e.target as HTMLSelectElement).value) }, ...choices.map(([v, l]) => h("option", { value: v, selected: v === value }, l)));
    out.push(
      toggle(T.show3d, this.showResults, (on) => { this.showResults = on; this.applyVisibility(); this.host.requestRender(); }, false),
      h("label", { class: "field" }, T.colours,
        sel(r.legend.palette ?? DEFAULT_COLORSET, USER_COLORSETS.map((c) => [c, t().pv.colourNames[c as keyof ReturnType<typeof t>["pv"]["colourNames"]] ?? c] as [string, string]), (c) => {
          if (isColorSetName(c)) { this.colorSet = c; localStorage.setItem("shams.ventColours", c); r.legend.palette = c; this.draw(); this.host.rerenderPanel(); }
        })),
      h("button", { class: "btn wide", disabled: busy || this.saving, onclick: () => void this.downloadCsv() }, T.downloadCsv),
    );
    return out;
  }

  private setShow(show: VentShow) {
    this.s.show = show;
    const r = this.result;
    if (r) {
      r.used = { ...r.used, show };
      this.recolour(r);
      this.draw();
    }
    this.after();
  }

  private recolour(r: Result) {
    r.values = cellValues(r.grid, r.rows.map((x) => roomValue(x, r.used.show)));
    let mn = Infinity, mx = -Infinity;
    for (const v of r.values) { if (!Number.isFinite(v)) continue; if (v < mn) mn = v; if (v > mx) mx = v; }
    const pct = r.used.show === "atTarget" || r.used.show === "usefulAtTarget";
    if (!Number.isFinite(mn)) { mn = 0; mx = 1; }
    if (pct) { mn = 0; mx = 100; } else { mn = 0; if (mx < 1) mx = 1; }
    const nr = niceRange(mn, mx, 6);
    r.legend = { min: nr.min, max: nr.max, ticks: nr.ticks, palette: r.legend?.palette ?? this.colorSet };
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
    const src = roomSource(this.host);
    if (!this.host.model() || !src || this.running) return;
    const T = t().crossVent;
    const s = this.getSettings();
    const ctrl = new AbortController();
    this.running = ctrl;
    this.error = null;
    this.message = null;
    this.progress = 0;
    this.stage = T.stageRooms;
    this.host.rerenderPanel();
    this.task = this.host.startTask(T.task, { onCancel: () => ctrl.abort() });
    this.task.update(T.stageRooms, null);
    const t0 = Date.now();
    const pool = (this.pool ??= analysisPool());
    let setUp = false;
    const key = nextKey++;
    const changesAtStart = this.roomChanges;
    try {
      const snap = await src.rooms(ctrl.signal);
      if (!snap.rooms.length) throw new Error(T.noRoomsFound);
      this.setStage(T.stageClimate, 0.02);
      const { site, north, release } = this.host.site();
      const climate = await loadBuiltinClimate(site.id, release ?? undefined);
      if (ctrl.signal.aborted) throw abortErr();
      const e = climate.data;
      let fit;
      try { fit = fitBlock(snap.rooms, north, s.groundLevel); } catch { throw new Error(T.noRoomsFound); }
      // Rooms to openings on this thread, in short slices.
      const slicer = new Slicer();
      const vrs = [];
      for (const room of snap.rooms) { vrs.push(ventRoom(room, north, fit)); await slicer.check(ctrl.signal); }
      slicer.finish();
      const open = vrs.filter(ventilated);
      const closed = vrs.filter((v) => !ventilated(v) && !v.windows).map((v) => v.name);
      const unclosed = vrs.filter((v) => !ventilated(v) && v.windows > 0).map((v) => v.name);
      const settings = toVentSettings(s);
      const weather = { dryBulb: e.dryBulb, windSpeed: e.windSpeed, windDir: e.windDir, pressure: e.pressure };
      const setup: VentSetupMessage = { key, block: fit.block, weather, settings };
      const chunks = [];
      for (let i = 0; i < open.length; i += ROOMS_PER_CHUNK) chunks.push({ args: { key, rooms: open.slice(i, i + ROOMS_PER_CHUNK) } });
      this.setStage(T.stageFlow, 0.05);
      setUp = true;
      const parts = open.length ? await pool.mapChunks<VentRoomResult[]>({ fn: "ventSetup", args: setup }, "ventChunk", chunks,
        { signal: ctrl.signal, onProgress: (f) => this.setStage(T.stageFlow, 0.05 + 0.9 * f) }) : [];
      if (ctrl.signal.aborted) throw abortErr();
      const rows = parts.flat();
      // Hour masks for the summary (cheap; same code as the workers).
      const prep = ventPrepare(fit.block, weather, settings);
      let counted = 0, useful = 0;
      for (let i = 0; i < prep.counted.length; i++) if (prep.counted[i]) { counted++; if (prep.usefulHour[i]) useful++; }
      const byId = new Map(snap.rooms.map((rm) => [rm.id, rm]));
      const grid = roomGrid(rows.map((x) => byId.get(x.id)!));
      const r: Result = {
        used: s, version: snap.version, fit, rows, closed, unclosed, grid, counted, useful,
        weather: { dryBulb: e.dryBulb, windSpeed: e.windSpeed, windDir: e.windDir }, usefulHour: prep.usefulHour,
        climateLabel: climate.label, seconds: (Date.now() - t0) / 1000,
        values: new Float32Array(0), legend: { min: 0, max: 1, ticks: [0, 1], palette: this.colorSet },
      };
      this.recolour(r);
      this.result = r;
      // The rooms changed while this ran: the result is already out of date.
      this.stale = this.roomChanges !== changesAtStart;
      this.setStage(T.stageColours, null);
      this.draw();
    } catch (err) {
      if ((err as Error)?.name !== "AbortError") this.error = (err as Error)?.message ?? String(err);
    } finally {
      // Not awaited: the release waits in the shared queue behind other tools' work, and this run is over.
      if (setUp) void pool.callAll("ventRelease", { key }).catch(() => undefined);
      this.task?.done();
      this.task = null;
      this.running = null;
      this.host.rerenderPanel();
    }
  }

  // ---------------------------------------------------------------- drawing

  private clearResults() {
    this.result = null;
    this.stale = false;
    this.message = null;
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

  /** Rooms are few: the mesh is made on this thread (flat colours, one value per face). */
  private draw() {
    const r = this.result;
    if (!r) return;
    this.disposeMeshes();
    const g = r.grid.grid;
    const nTri = g.triangleCell.length;
    const position = new Float32Array(9 * nTri), normal = new Float32Array(9 * nTri), value = new Float32Array(3 * nTri);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let tIdx = 0; tIdx < nTri; tIdx++) {
      const c = g.triangleCell[tIdx];
      for (let k = 0; k < 3; k++) {
        const v = g.faces[3 * tIdx + k];
        const x = g.vertices[3 * v], y = g.vertices[3 * v + 1], z = g.vertices[3 * v + 2];
        position.set([x, y, z], 9 * tIdx + 3 * k);
        normal.set(g.normals.subarray(3 * c, 3 * c + 3), 9 * tIdx + 3 * k);
        value[3 * tIdx + k] = r.values[c];
        if (x < x0) x0 = x; if (y < y0) y0 = y; if (z < z0) z0 = z; if (x > x1) x1 = x; if (y > y1) y1 = y; if (z > z1) z1 = z;
      }
    }
    const mesh = new THREE.Mesh(drawGeometry({ position, normal, index: null, value, bounds: [x0, y0, z0, x1, y1, z1] }), resultMaterial(r.legend));
    mesh.userData.noAO = true;
    this.resultsRoot.add(mesh);
    this.applyVisibility();
    drawLegend(this.legendEl, { title: this.legendTitle(r.used), sub: this.resultLabel(r), palette: r.legend.palette ?? DEFAULT_COLORSET, ticks: tickLabels(r.legend.ticks) });
    this.legendEl.hidden = !this.showResults || !this.active;
    this.host.requestRender();
  }

  // ---------------------------------------------------------------- CSV

  private async downloadCsv() {
    const r = this.result;
    if (!r || this.saving) return;
    const T = t().crossVent;
    this.saving = true;
    this.host.rerenderPanel();
    try {
      const { site, north } = this.host.site();
      const label = await saveCsv(T.fileRooms, T.saveTitle, [
        "Noor - natural ventilation, air changes per hour of every room, one row per hour of the climate file (hour hh = hh:00 to hh+1:00 local standard time)",
        `Site: ${site.name.en}, north angle ${north} deg`,
        ...this.csvComments(r),
        `Rooms (open area m2, volume m3, cross-ventilated): ${r.rows.map((x) => `${x.name} (${fnum(x.openArea, 2)}, ${fnum(x.volume, 1)}, ${x.cross ? "yes" : "no"})`).join("; ")}`,
      ], ventColumns(r), ventRows(r));
      if (label) this.message = { ok: true, text: fmt(T.saved, { f: label }) };
    } catch (e) {
      this.message = { ok: false, text: fmt(T.saveFailed, { e: (e as Error)?.message ?? String(e) }) };
    } finally {
      this.saving = false;
      this.host.rerenderPanel();
    }
  }
}

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Columns of the hourly CSV (exported for tests). */
export function ventColumns(r: Result): string[] {
  return ["month", "day", "hour", "outdoor_c", "wind_m_s", "wind_dir_deg", "outdoor_air_useful", ...r.rows.map((x) => `ach_${x.id}`)];
}

/** Rows of the hourly CSV: one per hour of the climate file. */
export function* ventRows(r: Result): Generator<Cell[]> {
  let m = 0, d = 1;
  for (let i = 0; i < r.weather.dryBulb.length; i++) {
    const hr = i % 24;
    if (i && hr === 0) { d++; if (d > MONTH_DAYS[m]) { d = 1; m = Math.min(11, m + 1); } }
    const row: Cell[] = [m + 1, d, hr, rnd(r.weather.dryBulb[i], 1), rnd(r.weather.windSpeed[i], 1), rnd(r.weather.windDir[i], 0), r.usefulHour[i]];
    for (const x of r.rows) row.push(rnd(x.ach[i], 2));
    yield row;
  }
}
