/**
 * Full-year energy panel: air conditioning and building settings, Run / Cancel, then the year's
 * energy by use, intensity, peaks, unmet hours, water, design days, a per-room table and the CSV.
 * Numbers come from run.ts; this file draws and wires. When a run finishes, its room temperatures
 * go to the overheating check (onResult, wired in module.ts).
 *
 * Nothing runs until the user presses Run. Every outcome leaves a message: never a blank panel.
 */
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import { engineErrorText } from "../../engines/errors";
import { DEFAULT_CONSTRUCTION_SETS, DEFAULT_PROGRAMS } from "../../energy/assemble";
import { fsi, iso } from "../powercut/format";
import type { EngineState, TaskLike } from "../powercut/panel";
import { ENERGY_TERRAINS, type EnergyTerrain } from "../powercut/scenario";
import type { PowerCutDeps } from "../powercut/run";
import {
  CONSTRUCTION_SET_IDS, defaultAnnualSettings, NoRoomsError, normalizeAnnualSettings, PROGRAM_IDS, simulateYear, SYSTEM_CHOICES, systemName,
  type AnnualResult, type AnnualSettings, type AnnualStage, type SystemChoice,
} from "./run";
import { AR, EN, fill, type AStrings } from "./strings";

export const astr = (): AStrings => (lang() === "ar" ? AR : EN);

export interface AnnualPanelDeps {
  run: PowerCutDeps;
  engine(): Promise<EngineState>;
  startTask?(title: string, opts: { onCancel?: () => void }): TaskLike;
  save?(fileName: string, text: string): Promise<string | null>;
  onEdit?(): void;
  /** A run finished (the overheating check reads its room temperatures), or its results went out of date (null). */
  onResult?(r: AnnualResult | null): void;
}

type View =
  | { kind: "idle" }
  | { kind: "blocked"; state: EngineState }
  | { kind: "running"; stage: AnnualStage }
  | { kind: "cancelled" }
  | { kind: "noRooms" }
  | { kind: "failed"; why: string }
  | { kind: "done" };

const programName = (id: string) => { const p = DEFAULT_PROGRAMS.find((x) => x.id === id); return p ? (lang() === "ar" ? p.names.ar : p.names.en) : id; };
const setName = (id: string) => { const c = DEFAULT_CONSTRUCTION_SETS.find((x) => x.id === id); return c ? (lang() === "ar" ? c.names.ar : c.names.en) : id; };

/** Number with fixed decimals, isolated for right-to-left text; "–" when not a number. */
const isCooler = (s: SystemChoice) => s === "evaporative-wood-wool" || s === "evaporative-honeycomb";

export const num = (x: number | null | undefined, d = 0) => (x !== null && x !== undefined && Number.isFinite(x) ? iso(x.toFixed(d)) : "–");

export class AnnualPanel {
  private s: AnnualSettings = defaultAnnualSettings();
  private root: HTMLElement | null = null;
  private out: HTMLElement | null = null;
  private view: View = { kind: "idle" };
  private busy = false;
  private ctrl: AbortController | null = null;
  private disposed = false;
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => { if (!this.disposed && this.root) this.build(); };
  last: AnnualResult | null = null;
  private stale = false;
  private changedDuringRun = false;

  constructor(private deps: AnnualPanelDeps) {}

  getSettings(): AnnualSettings { return { ...this.s }; }
  applySettings(s: unknown) {
    this.s = normalizeAnnualSettings(s);
    if (this.root) this.build();
  }
  isRunning() { return this.busy; }
  /** The model, north, site or climate changed: results are out of date, and the overheating check stops using them. */
  modelChanged() {
    if (this.busy) { this.changedDuringRun = true; return; }
    if (this.last && !this.stale) { this.stale = true; this.deps.onResult?.(null); this.redrawResults(); }
    if (this.root && (this.view.kind === "blocked" || this.view.kind === "idle")) void this.checkEngine();
  }
  setActive(on: boolean) { if (on && this.root && this.view.kind === "idle") void this.checkEngine(); }

  renderPanel(el: HTMLElement) {
    this.root = el;
    this.disposed = false;
    if (!this.langSet) this.langSet = onLang(this.langFn) as unknown as Set<() => void>;
    this.build();
    if (this.view.kind === "idle") void this.checkEngine();
  }

  dispose() {
    this.disposed = true;
    this.ctrl?.abort();
    this.langSet?.delete(this.langFn);
    this.langSet = null;
  }

  cancel() { this.ctrl?.abort(); }

  private changed() {
    this.s = normalizeAnnualSettings(this.s);
    this.deps.onEdit?.();
    this.build();
  }

  private async checkEngine() {
    const st = await this.deps.engine().catch((e): EngineState => ({ ok: false, why: "missing", detail: e instanceof Error ? e.message : String(e) }));
    if (this.disposed || this.busy || (this.view.kind !== "idle" && this.view.kind !== "blocked")) return;
    this.view = st.ok ? { kind: "idle" } : { kind: "blocked", state: st };
    this.redrawResults();
  }

  private build() {
    const root = this.root;
    if (!root) return;
    const T = astr();
    const s = this.s;
    const ar = lang() === "ar";
    clear(root);
    const field = (label: string, ...control: (Node | string | null)[]) =>
      h("label", { class: "field stack", style: "flex-direction:column;align-items:stretch;gap:4px" }, h("span", {}, label), ...control);
    const sel = <V extends string>(label: string, value: V, opts: [V, string][], set: (v: V) => void, role: string) =>
      field(label, h("select", { style: "width:100%;min-width:0", "data-role": role, disabled: this.busy, onchange: (e: Event) => { set((e.target as HTMLSelectElement).value as V); this.changed(); } },
        ...opts.map(([v, t]) => h("option", { value: v, selected: v === value }, t))));
    const form = h("div", { class: "annual-form", "data-role": "annual-form" },
      h("h3", {}, T.settingsTitle),
      sel(T.system, s.system, SYSTEM_CHOICES.map((k) => [k, systemName(k, ar, T)] as [SystemChoice, string]), (v) => { this.s.system = v; }, "system"),
      h("p", { class: "muted small", "data-role": "system-hint" }, T.systemHints[s.system]),
      isCooler(s.system) ? field(T.coolerRh,
        h("input", { type: "number", min: 1, max: 100, step: 1, value: s.coolerShutOffRh === null ? "" : String(s.coolerShutOffRh), "data-role": "cooler-rh", disabled: this.busy, style: "width:100%",
          onchange: (e: Event) => { const t = (e.target as HTMLInputElement).value.trim(); this.s.coolerShutOffRh = t === "" ? null : Number(t); this.changed(); } }),
        h("span", { class: "muted small" }, T.coolerRhHint)) : null,
      sel(T.program, s.programId, PROGRAM_IDS.map((id) => [id, programName(id)] as [string, string]), (v) => { this.s.programId = v; }, "program"),
      sel(T.construction, s.constructionSetId, CONSTRUCTION_SET_IDS.map((id) => [id, setName(id)] as [string, string]), (v) => { this.s.constructionSetId = v; }, "construction"),
      sel(T.terrain, s.terrain, ENERGY_TERRAINS.map((k) => [k, T.terrainNames[k]] as [EnergyTerrain, string]), (v) => { this.s.terrain = v; }, "terrain"),
    );
    const actions = h("div", { class: "row" },
      this.busy
        ? h("button", { type: "button", class: "btn", "data-role": "cancel", onclick: () => this.cancel() }, T.cancel)
        : h("button", { type: "button", class: "btn primary", "data-role": "run", onclick: () => void this.start() }, T.run));
    this.out = h("div", { class: "annual-results", role: "status", "aria-live": "polite", "data-role": "annual-results" });
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, T.intro),
      h("p", { class: "warn", "data-role": "estimate" }, T.estimate),
      form, actions, this.out,
      h("h3", {}, T.methodTitle),
      h("ul", { class: "muted small", style: "padding-inline-start:18px", "data-role": "method" }, ...T.method.map((m) => h("li", {}, m))),
    );
    this.redrawResults();
  }

  /** Runs the year (Run button). Resolves when it ended, whatever the outcome. */
  async start() {
    if (this.busy) return;
    const T = astr();
    this.busy = true;
    const st = await this.deps.engine().catch((e): EngineState => ({ ok: false, why: "missing", detail: e instanceof Error ? e.message : String(e) }));
    if (this.disposed) { this.busy = false; return; }
    if (!st.ok) { this.busy = false; this.view = { kind: "blocked", state: st }; this.redrawResults(); return; }
    const ctrl = new AbortController();
    this.ctrl = ctrl;
    this.changedDuringRun = false;
    this.view = { kind: "running", stage: "rooms" };
    this.build();
    const task = this.deps.startTask?.(T.taskTitle, { onCancel: () => ctrl.abort() });
    try {
      const res = await simulateYear(this.getSettings(), this.deps.run, {
        signal: ctrl.signal,
        onStage: (stage, f) => {
          task?.update(astr().stages[stage], f);
          if (this.view.kind === "running" && this.view.stage !== stage) { this.view = { kind: "running", stage }; this.redrawResults(); }
        },
      });
      if (ctrl.signal.aborted) throw new DOMException("Cancelled.", "AbortError");
      this.last = res;
      this.stale = this.changedDuringRun;
      this.view = { kind: "done" };
      // Results already out of date (the model changed during the run) are not handed on.
      this.deps.onResult?.(this.stale ? null : res);
    } catch (e) {
      if (ctrl.signal.aborted || (e instanceof DOMException && e.name === "AbortError") || (e as Error)?.name === "CancelledError") this.view = { kind: "cancelled" };
      else if (e instanceof NoRoomsError) this.view = { kind: "noRooms" };
      else this.view = { kind: "failed", why: e instanceof Error ? e.message : String(e) };
    } finally {
      if (this.changedDuringRun && this.last && !this.stale) { this.stale = true; this.deps.onResult?.(null); }
      this.changedDuringRun = false;
      task?.done();
      this.busy = false;
      this.ctrl = null;
      if (!this.disposed) this.build();
    }
  }

  private redrawResults() {
    const el = this.out;
    if (!el || this.disposed) return;
    const T = astr();
    clear(el);
    const v = this.view;
    const msg = (cls: string, text: string, role: string) => el.append(h("p", { class: cls, role: cls === "warn" ? "alert" : "note", "data-role": role }, text));
    switch (v.kind) {
      case "idle": msg("muted", T.idle, "idle"); break;
      case "blocked": {
        const st = v.state;
        if (st.ok) break;
        const text = st.why === "missing" ? fill(T.noEngine, { why: engineErrorText(st.detail, lang() === "ar") }).trim()
          : { noApp: T.needsApp, noHostRooms: T.needsRooms, noHostSha: T.needsHash, noModel: T.noModel, noSha: T.noSha }[st.why];
        msg("warn", text, "blocked");
        break;
      }
      case "running": msg("muted", T.stages[v.stage], "running"); break;
      case "cancelled": msg("warn", T.cancelled, "cancelled"); break;
      case "noRooms": msg("warn", T.noRooms, "no-rooms"); break;
      case "failed": msg("warn", fill(T.failed, { why: engineErrorText(v.why, lang() === "ar") }), "failed"); break;
      case "done": break;
    }
    if (this.last && v.kind !== "running") this.showResults(el, this.last, T);
  }

  private showResults(el: HTMLElement, r: AnnualResult, T: AStrings) {
    const ar = lang() === "ar";
    el.append(h("h3", {}, T.resultsTitle));
    if (this.stale) el.append(h("p", { class: "warn", role: "alert", "data-role": "stale" }, T.stale));
    el.append(h("p", { class: "small", "data-role": "system" }, `${T.system}: ${systemName(r.settings.system, ar, T)}`));

    // Energy by use and carrier
    const perM2 = (kWh: number) => (r.conditionedArea > 0 ? num(kWh / r.conditionedArea, 1) : "–");
    const total = r.endUses.reduce((a, e) => a + e.kWh, 0);
    el.append(h("h4", {}, T.endUseTitle));
    el.append(h("div", { style: "overflow-x:auto" }, h("table", { class: "annual-table", "data-role": "enduse-table" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, T.colEndUse), h("th", { scope: "col" }, T.colCarrier), h("th", { scope: "col" }, T.colKWh), h("th", { scope: "col" }, T.colKWhM2))),
      h("tbody", {},
        ...r.endUses.map((e) => h("tr", {}, h("th", { scope: "row" }, T.endUses[e.endUse]), h("td", {}, T.carriers[e.carrier]), h("td", {}, num(e.kWh)), h("td", {}, perM2(e.kWh)))),
        h("tr", { style: "font-weight:600" }, h("th", { scope: "row" }, T.total), h("td", {}), h("td", {}, num(total)), h("td", {}, perM2(total)))))));

    const line = (text: string, role: string, cls = "small") => el.append(h("p", { class: cls, "data-role": role }, text));
    if (Number.isFinite(r.eui)) line(fill(T.euiLine, { eui: num(r.eui, 1), area: num(r.conditionedArea, 1), total: num(r.floorArea, 1) }), "eui");
    if (r.mode !== "free-running") {
      line(fill(T.peaksLine, { h: num(r.peaks.heating, 2), c: num(r.peaks.cooling, 2) }), "peaks");
      if (r.peaks.hvacElectricity !== undefined) line(fill(T.peakElecLine, { e: num(r.peaks.hvacElectricity, 2) }), "peak-elec");
      line(fill(T.unmetLine, { h: num(r.unmetHours.heating), c: num(r.unmetHours.cooling) }), "unmet");
      if (isCooler(r.settings.system)) line(T.unmetEvapNote, "unmet-evap", "muted small");
      if (isCooler(r.settings.system) && r.settings.coolerShutOffRh !== null) line(fill(T.coolerRhLine, { rh: num(r.settings.coolerShutOffRh) }), "cooler-rh-line", "muted small");
    }
    if (r.waterM3 !== null) line(fill(T.waterLine, { m3: num(r.waterM3, 1) }), "water");
    if (r.mode === "hvac") line(fill(T.designLine, { h: num(r.design.heatingC, 1), c: num(r.design.coolingC, 1), wb: num(r.design.coolingWetBulbC, 1) }), "design", "muted small");

    // Rooms
    el.append(h("h4", {}, T.roomsTitle));
    if (r.missing.length) el.append(h("p", { class: "warn small" }, fill(T.roomsSkipped, { names: r.missing.map(fsi).join(T.listSep) })));
    el.append(h("div", { style: "overflow-x:auto" }, h("table", { class: "annual-table", "data-role": "room-table" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, T.colRoom), h("th", { scope: "col" }, T.colHeat), h("th", { scope: "col" }, T.colCool), h("th", { scope: "col" }, T.colMaxT), h("th", { scope: "col" }, T.colMaxRh))),
      h("tbody", {}, ...r.rooms.map((x) => h("tr", {},
        h("th", { scope: "row" }, x.conditioned ? x.name : `${x.name} (${T.notConditioned})`),
        h("td", {}, x.conditioned ? num(x.heatingKWh) : "–"), h("td", {}, x.conditioned ? num(x.coolingKWh) : "–"),
        h("td", {}, num(x.maxOperativeC, 1)), h("td", {}, num(x.maxRh))))))));

    if (!this.stale && r.overheating.zones.length) line(T.overheatingLine, "overheating", "muted small");
    line(fill(T.sourceLine, { climate: fsi(r.climateLabel), program: programName(r.settings.programId), construction: setName(r.settings.constructionSetId), version: iso(r.engineVersion) }), "source", "muted small");
    const save = this.deps.save;
    if (save) {
      const m = h("p", { class: "muted small", role: "status" });
      el.append(h("button", { type: "button", class: "btn", "data-role": "save-csv", onclick: async () => {
        try {
          const l = await save("energy-year.csv", annualCsv(r));
          if (l) m.textContent = fill(astr().saved, { label: l });
        } catch (e) {
          m.textContent = fill(astr().saveFailed, { why: e instanceof Error ? e.message : String(e) });
        }
      } }, T.saveCsv), m);
    }
    if (r.notes.length) el.append(h("details", { class: "small" }, h("summary", {}, T.notesTitle), h("ul", {}, ...r.notes.map((n) => h("li", {}, engineErrorText(n, lang() === "ar"))))));
  }
}

const csvCell = (x: string | number | null) => {
  if (x === null) return "";
  if (typeof x === "number") return Number.isFinite(x) ? String(Math.round(x * 1000) / 1000) : "";
  return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
};

/** The results as CSV (English headers): energy by use, then rooms. Comment lines start with #. */
export function annualCsv(r: AnnualResult): string {
  const s = r.settings;
  const rows: (string | number | null)[][] = [];
  const c = (t: string) => `# ${t}`;
  const lines = [
    c("Noor full-year energy study: simulation estimate (EnergyPlus) for one typical climate year, not a bill."),
    c(`Air conditioning: ${s.system} (run mode ${r.mode}); program: ${s.programId}; construction set: ${s.constructionSetId}; terrain: ${s.terrain}${isCooler(s.system) ? `; cooler humidity shut-off: ${s.coolerShutOffRh === null ? "none" : `${s.coolerShutOffRh} %`}` : ""}.`),
    c(`Climate: ${r.climateLabel}; EnergyPlus ${r.engineVersion}. Energy is site energy in kWh over the year; conditioned floor ${csvCell(r.conditionedArea)} m2 of ${csvCell(r.floorArea)} m2.`),
  ];
  if (r.mode !== "free-running") lines.push(c(`Peak heat delivered: heating ${csvCell(r.peaks.heating)} kW, cooling ${csvCell(r.peaks.cooling)} kW${r.peaks.hvacElectricity !== undefined ? `; peak AC electricity ${csvCell(r.peaks.hvacElectricity)} kW` : ""}. Unmet hours (more than 1.11 K off the set point): heating ${r.unmetHours.heating}, cooling ${r.unmetHours.cooling}.`));
  if (r.waterM3 !== null) lines.push(c(`Evaporative cooler water: ${csvCell(r.waterM3)} m3.`));
  if (r.mode === "hvac") lines.push(c(`Design days (from the climate file): heating ${csvCell(r.design.heatingC)} C, cooling ${csvCell(r.design.coolingC)} C, coincident wet-bulb ${csvCell(r.design.coolingWetBulbC)} C.`));
  rows.push(["end_use", "carrier", "kWh_per_year", "kWh_per_m2_conditioned"]);
  for (const e of r.endUses) rows.push([e.endUse, e.carrier, e.kWh, r.conditionedArea > 0 ? e.kWh / r.conditionedArea : null]);
  rows.push([]);
  rows.push(["room", "conditioned", "heating_delivered_kWh", "cooling_delivered_kWh", "max_operative_C", "max_RH_percent"]);
  for (const x of r.rooms) rows.push([x.name, x.conditioned ? "yes" : "no", x.conditioned ? x.heatingKWh : null, x.conditioned ? x.coolingKWh : null, x.maxOperativeC, x.maxRh]);
  return [...lines, ...rows.map((row) => row.map(csvCell).join(","))].join("\n") + "\n";
}
