/**
 * Power-cut survival panel: scenario on top, Run / Cancel, then the results
 * (summary, per-room table with the most-at-risk room marked, hourly chart,
 * CSV) and the method. Numbers are in scenario.ts, metrics.ts and run.ts,
 * wording and SVG in format.ts; this file draws and wires.
 *
 * Nothing runs until the user presses Run (a run simulates the study period and 14 days before it).
 * Every outcome leaves a message in the results area: never a blank panel.
 */
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import { engineErrorText } from "../../engines/errors";
import { DEFAULT_CONSTRUCTION_SETS, DEFAULT_PROGRAMS } from "../../energy/assemble";
import { chartSvg, cutHours, dateText, fsi, hourlyCsv, hoursText, iso, tableRows, tempText, thresholdHeads } from "./format";
import { CONSTRUCTION_SET_IDS, NoRoomsError, PROGRAM_IDS, simulatePowerCut, type PowerCutDeps, type PowerCutResult, type Stage } from "./run";
import { defaultSettings, ENERGY_TERRAINS, normalizeSettings, type EnergyTerrain, parseThresholds, PATTERNS, type CutPattern, type PowerCutSettings } from "./scenario";
import { AR, EN, fill, type PStrings } from "./strings";

export const pstr = (): PStrings => (lang() === "ar" ? AR : EN);

/**
 * Whether the engine can run here: "ok", or why not: "noApp" (browser), "noHostRooms" / "noHostSha"
 * (the host does not pass the rooms / the model's hash), "noModel", "noSha" (the open model has no
 * recorded hash), "missing" (no EnergyPlus).
 */
export type EngineState = { ok: true } | { ok: false; why: "noApp" | "noHostRooms" | "noHostSha" | "noModel" | "noSha" } | { ok: false; why: "missing"; detail: string };

export interface TaskLike {
  update(stage: string, fraction?: number | null): void;
  done(): void;
}

export interface PowerCutPanelDeps {
  /** The run's inputs (rooms, climate, engine...); null fields are checked by `engine()`. */
  run: PowerCutDeps;
  /** Can a run start now? Checked when Run is pressed and when the panel is drawn. */
  engine(): Promise<EngineState>;
  /** Progress card with Cancel (host.startTask). */
  startTask?(title: string, opts: { onCancel?: () => void }): TaskLike;
  /** Saves a text file; returns the label shown to the user, or null when cancelled. */
  save?(fileName: string, text: string): Promise<string | null>;
  onEdit?(): void;
}

type View =
  | { kind: "idle" }
  | { kind: "blocked"; state: EngineState }
  | { kind: "running"; stage: Stage }
  | { kind: "cancelled" }
  | { kind: "noRooms" }
  | { kind: "failed"; why: string }
  | { kind: "done" };

const programName = (id: string) => { const p = DEFAULT_PROGRAMS.find((x) => x.id === id); return p ? (lang() === "ar" ? p.names.ar : p.names.en) : id; };
const setName = (id: string) => { const c = DEFAULT_CONSTRUCTION_SETS.find((x) => x.id === id); return c ? (lang() === "ar" ? c.names.ar : c.names.en) : id; };

export class PowerCutPanel {
  private s: PowerCutSettings = defaultSettings();
  private root: HTMLElement | null = null;
  private out: HTMLElement | null = null;
  private view: View = { kind: "idle" };
  private busy = false;
  private ctrl: AbortController | null = null;
  private disposed = false;
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => { if (!this.disposed && this.root) this.build(); };
  /** Last finished run, and whether the model changed after it. */
  last: PowerCutResult | null = null;
  private stale = false;
  /** The model, site or climate changed while a run was going: its results are out of date at once. */
  private changedDuringRun = false;
  /** The last thresholds text could not be read (an inline hint is shown). */
  private thresholdsBad = false;
  private chartRoom: string | null = null;

  constructor(private deps: PowerCutPanelDeps) {}

  getSettings(): PowerCutSettings { return { ...this.s, thresholds: [...this.s.thresholds] }; }
  applySettings(s: unknown) {
    this.s = normalizeSettings(s, { programs: PROGRAM_IDS, constructionSets: CONSTRUCTION_SET_IDS });
    if (this.root) this.build();
  }
  isRunning() { return this.busy; }
  /**
   * The model, north, site, climate or room roles changed (analyses.modelChanged()). Results are out
   * of date; a run in progress keeps going but its results will be marked out of date, since it may
   * have read the old north or climate. A panel waiting for a model checks again.
   */
  modelChanged() {
    if (this.busy) { this.changedDuringRun = true; return; }
    if (this.last) { this.stale = true; this.redrawResults(); }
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

  /** Any control changed: settings are normalised in one place (limits that depend on each other), saved and redrawn. */
  private changed() {
    this.s = normalizeSettings(this.s, { programs: PROGRAM_IDS, constructionSets: CONSTRUCTION_SET_IDS });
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
    const T = pstr();
    const s = this.s;
    clear(root);
    const field = (label: string, ...control: (Node | string | null)[]) =>
      h("label", { class: "field stack", style: "flex-direction:column;align-items:stretch;gap:4px" }, h("span", {}, label), ...control);
    const sel = <V extends string>(label: string, value: V, opts: [V, string][], set: (v: V) => void, role?: string) =>
      field(label, h("select", { style: "width:100%;min-width:0", "data-role": role, disabled: this.busy, onchange: (e: Event) => { set((e.target as HTMLSelectElement).value as V); this.changed(); } },
        ...opts.map(([v, t]) => h("option", { value: v, selected: v === value }, t))));
    const numIn = (label: string, value: number, min: number, max: number, set: (v: number) => void, role: string) =>
      field(label, h("input", { type: "number", min, max, step: 1, value: String(value), "data-role": role, disabled: this.busy, style: "width:100%",
        onchange: (e: Event) => {
          const v = Number((e.target as HTMLInputElement).value);
          if (Number.isFinite(v)) set(Math.min(max, Math.max(min, Math.round(v))));
          this.changed();
        } }));

    const p = s.pattern;
    const form = h("div", { class: "powercut-form", "data-role": "powercut-form" },
      h("h3", {}, T.scenarioTitle),
      sel(T.windowLabel, s.window, [["hottest", T.windowHottest], ["date", T.windowDate]], (v) => { this.s.window = v; }, "window"),
      s.window === "date" ? sel(T.month, String(s.month), T.months.map((m, i) => [String(i + 1), m] as [string, string]), (v) => { this.s.month = Number(v); }, "month") : null,
      s.window === "date" ? numIn(T.day, s.day, 1, 31, (v) => { this.s.day = v; }, "day") : null,
      numIn(T.days, s.days, 1, 14, (v) => { this.s.days = v; }, "days"),
      sel(T.pattern, p, PATTERNS.map((k) => [k, T.patterns[k]] as [CutPattern, string]), (v) => { this.s.pattern = v; }, "pattern"),
      h("p", { class: "muted small" }, T.patternHints[p]),
      p === "daily" || p === "once" || p === "rotation" ? numIn(T.startHour, s.startHour, 0, 23, (v) => { this.s.startHour = v; }, "startHour") : null,
      p === "daily" || p === "once" ? numIn(T.duration, s.durationH, 1, p === "daily" ? 24 : s.days * 24 - s.startHour, (v) => { this.s.durationH = v; }, "duration") : null,
      p === "rotation" ? numIn(T.offH, s.offH, 1, 24, (v) => { this.s.offH = v; }, "offH") : null,
      p === "rotation" ? numIn(T.onH, s.onH, 1, 24, (v) => { this.s.onH = v; }, "onH") : null,
      sel(T.program, s.programId, PROGRAM_IDS.map((id) => [id, programName(id)] as [string, string]), (v) => { this.s.programId = v; }, "program"),
      sel(T.construction, s.constructionSetId, CONSTRUCTION_SET_IDS.map((id) => [id, setName(id)] as [string, string]), (v) => { this.s.constructionSetId = v; }, "construction"),
      sel(T.terrain, s.terrain, ENERGY_TERRAINS.map((k) => [k, T.terrainNames[k]] as [EnergyTerrain, string]), (v) => { this.s.terrain = v; }, "terrain"),
      field(T.thresholds,
        h("input", { type: "text", value: s.thresholds.join(", "), "data-role": "thresholds", disabled: this.busy, style: "width:100%",
          onchange: (e: Event) => {
            const v = parseThresholds((e.target as HTMLInputElement).value);
            this.thresholdsBad = !v;
            if (v) this.s.thresholds = v;
            this.changed(); // redraws the field with the thresholds in use, and the hint when the text was not usable
          } }),
        this.thresholdsBad ? h("span", { class: "warn small", role: "alert", "data-role": "thresholds-bad" }, T.thresholdsBad) : null,
        h("span", { class: "muted small" }, T.thresholdsHint)),
      h("label", { class: "field" },
        h("input", { type: "checkbox", checked: s.baseline, "data-role": "baseline", disabled: this.busy, onchange: (e: Event) => { this.s.baseline = (e.target as HTMLInputElement).checked; this.changed(); } }),
        h("span", {}, T.baseline)),
      h("p", { class: "muted small", "data-role": "gains-note" }, T.gainsNote),
    );
    const actions = h("div", { class: "row" },
      this.busy
        ? h("button", { type: "button", class: "btn", "data-role": "cancel", onclick: () => this.cancel() }, T.cancel)
        : h("button", { type: "button", class: "btn primary", "data-role": "run", onclick: () => void this.start() }, T.run));
    this.out = h("div", { class: "powercut-results", role: "status", "aria-live": "polite", "data-role": "powercut-results" });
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

  /** Runs the study (Run button). Resolves when it ended, whatever the outcome. */
  async start() {
    if (this.busy) return;
    const T = pstr();
    this.busy = true; // from the first moment: the live link must not swap the model under the run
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
      const res = await simulatePowerCut(this.getSettings(), this.deps.run, {
        signal: ctrl.signal,
        onStage: (stage, f) => {
          task?.update(pstr().stages[stage], f);
          if (this.view.kind === "running" && this.view.stage !== stage) { this.view = { kind: "running", stage }; this.redrawResults(); }
        },
      });
      if (ctrl.signal.aborted) throw new DOMException("Cancelled.", "AbortError");
      this.last = res;
      this.stale = this.changedDuringRun;
      this.chartRoom = res.metrics[res.worst]?.roomId ?? null;
      this.view = { kind: "done" };
    } catch (e) {
      if (ctrl.signal.aborted || (e instanceof DOMException && e.name === "AbortError") || (e as Error)?.name === "CancelledError") this.view = { kind: "cancelled" };
      else if (e instanceof NoRoomsError) this.view = { kind: "noRooms" };
      else this.view = { kind: "failed", why: e instanceof Error ? e.message : String(e) };
    } finally {
      // A change during a failed or cancelled run still makes the earlier results out of date.
      if (this.changedDuringRun && this.last) this.stale = true;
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
    const T = pstr();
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
    // The last results stay visible under a message (cancelled, failed...), marked out of date when they are.
    if (this.last && v.kind !== "running") this.showResults(el, this.last, T);
  }

  private showResults(el: HTMLElement, r: PowerCutResult, T: PStrings) {
    el.append(h("h3", {}, T.resultsTitle));
    if (this.stale) el.append(h("p", { class: "warn", role: "alert", "data-role": "stale" }, T.stale));
    el.append(h("p", { class: "warn small", "data-role": "estimate-results" }, T.estimate));
    const startDay = Math.floor(r.window.start / 24);
    el.append(h("p", { class: "small", "data-role": "period" }, fill(T.windowLine, { from: dateText(startDay, T), to: dateText(startDay + r.settings.days - 1, T), days: iso(String(r.settings.days)) })));
    if (r.window.hottestMeanC !== undefined) el.append(h("p", { class: "muted small" }, fill(T.hottestNote, { days: iso(String(r.settings.days)), t: tempText(r.window.hottestMeanC) })));
    if (r.window.shiftedFromDay !== undefined) el.append(h("p", { class: "warn small", "data-role": "shifted" }, fill(T.shiftNote, { asked: dateText(r.window.shiftedFromDay, T), from: dateText(startDay, T) })));
    el.append(h("p", { class: "small", "data-role": "cuts" }, r.settings.pattern === "freeRunning" ? T.freeRunningLine : fill(T.cutsLine, { n: iso(String(r.cuts.length)), h: hoursText(cutHours(r.cuts), T) })));
    if (r.settings.pattern !== "freeRunning" && r.settings.pattern !== "allOff" && r.cuts.some((c) => c.clipped)) el.append(h("p", { class: "muted small", "data-role": "clipped" }, T.clippedNote));
    el.append(h("p", { class: "muted small" }, T.gainsNote));
    if (r.missing.length) el.append(h("p", { class: "warn small" }, fill(T.roomsSkipped, { names: r.missing.map(fsi).join(T.listSep) })));
    const worst = r.metrics[r.worst];
    if (worst) el.append(h("p", { class: "warn", "data-role": "worst" }, fill(T.worstLine, { name: fsi(worst.name), peak: tempText(worst.peak) })));

    // Table
    const heads = thresholdHeads(r.settings.thresholds, T);
    const rows = tableRows(r.metrics, r.baseMetrics, r.worst, T);
    el.append(h("div", { style: "overflow-x:auto", "data-role": "powercut-table-wrap" }, h("table", { class: "powercut-table", "data-role": "powercut-table" },
      h("thead", {}, h("tr", {},
        h("th", { scope: "col" }, T.colRoom), h("th", { scope: "col" }, T.colPeak),
        ...(r.baseMetrics ? [h("th", { scope: "col" }, T.colPeakBase)] : []),
        ...heads.flatMap((x) => [h("th", { scope: "col" }, x.hours), h("th", { scope: "col" }, x.time), h("th", { scope: "col" }, x.dh)]))),
      h("tbody", {}, ...rows.map((row) => h("tr", { "data-worst": row.worst ? "true" : null, style: row.worst ? "font-weight:600" : null },
        h("th", { scope: "row" }, row.worst ? `▲ ${row.name} (${T.worst})` : row.name),
        h("td", {}, row.peak),
        ...(row.peakBase !== null ? [h("td", {}, row.peakBase)] : []),
        ...row.cells.flatMap((c) => [h("td", {}, c.hours), h("td", {}, c.time), h("td", {}, c.dh)])))))));

    // Chart
    const roomId = this.chartRoom && r.scenario.has(this.chartRoom) ? this.chartRoom : r.metrics[r.worst]?.roomId;
    if (roomId) {
      el.append(h("h3", {}, T.chartTitle));
      el.append(h("label", { class: "field stack", style: "flex-direction:column;align-items:stretch;gap:4px" }, h("span", {}, T.chartRoom),
        h("select", { "data-role": "chart-room", style: "width:100%;min-width:0", onchange: (e: Event) => { this.chartRoom = (e.target as HTMLSelectElement).value; this.redrawResults(); } },
          ...r.rooms.map((x) => h("option", { value: x.id, selected: x.id === roomId }, x.name)))));
      const box = h("div", { class: "powercut-chart", "data-role": "powercut-chart" });
      box.innerHTML = chartSvg({ window: r.window, cuts: r.cuts, indoor: r.scenario.get(roomId)!, baseline: r.baseline?.get(roomId) ?? null, outdoor: r.outdoor, thresholds: r.settings.thresholds }, T); // numbers and escaped strings only
      el.append(box);
      const key = (colour: string, text: string, dash = false) => h("span", { style: "display:inline-flex;align-items:center;gap:4px;margin-inline-end:10px" },
        h("span", { style: `display:inline-block;width:16px;height:0;border-top:2px ${dash ? "dashed" : "solid"} ${colour}` }), text);
      el.append(h("div", { class: "muted small", "data-role": "chart-legend" },
        key("#c0392b", T.legIndoor), ...(r.baseline ? [key("#4a6a8a", T.legBase, true)] : []), key("#8a8a8a", T.legOutdoor),
        h("span", { style: "display:inline-flex;align-items:center;gap:4px;margin-inline-end:10px" }, h("span", { style: "display:inline-block;width:12px;height:10px;background:#f2c48d" }), T.legCut),
        key("#b03a2e", T.legThreshold, true)));
    }

    el.append(h("p", { class: "muted small", "data-role": "source" }, fill(T.sourceLine, { climate: fsi(r.climateLabel), program: programName(r.settings.programId), construction: setName(r.settings.constructionSetId), version: iso(r.engineVersion) })));
    const save = this.deps.save;
    if (save) {
      const msg = h("p", { class: "muted small", role: "status" });
      el.append(h("button", { type: "button", class: "btn", "data-role": "save-csv", onclick: async () => {
        try {
          const l = await save("power-cut-hourly.csv", await this.csv());
          if (l) msg.textContent = fill(pstr().saved, { label: l });
        } catch (e) {
          msg.textContent = fill(pstr().saveFailed, { why: e instanceof Error ? e.message : String(e) });
        }
      } }, T.saveCsv), msg);
    }
    if (r.notes.length) {
      el.append(h("details", { class: "small" }, h("summary", {}, T.notesTitle), h("ul", {}, ...r.notes.map((n) => h("li", {}, engineErrorText(n, lang() === "ar"))))));
    }
  }

  /** The hourly CSV of the last run (English headers and comments), or "" without one. */
  async csv(): Promise<string> {
    const r = this.last;
    if (!r) return "";
    const s = r.settings;
    const clipped = s.pattern !== "allOff" && s.pattern !== "freeRunning" && r.cuts.some((c) => c.clipped) ? " (the last cut is cut short by the end of the period)" : "";
    const pattern = (s.pattern === "daily" ? `daily from ${s.startHour}:00 for ${s.durationH} h` : s.pattern === "once" ? `once from ${s.startHour}:00 on day 1 for ${s.durationH} h`
      : s.pattern === "rotation" ? `rotation from ${s.startHour}:00 on day 1: ${s.offH} h off / ${s.onH} h on` : s.pattern === "allOff" ? "AC off for the whole period" : "no AC in the period or the 14 days before it (free-running)") + clipped;
    return hourlyCsv({
      window: r.window, cuts: r.cuts, rooms: r.rooms, scenario: r.scenario, baseline: r.baseline, outdoor: r.outdoor,
      comments: [
        "Noor power-cut survival study: simulation estimate (EnergyPlus), not a measurement or a safety guarantee.",
        `Power cut: ${pattern}; ${s.days} day(s) from hour ${r.window.start} of the climate year${r.window.hottestMeanC !== undefined ? " (hottest period of the climate file)" : ""}${r.window.shiftedFromDay !== undefined ? ` (moved earlier from day ${r.window.shiftedFromDay + 1} so that it ends by 31 December)` : ""}. EnergyPlus simulated the period and up to 14 days before it.`,
        `Program: ${s.programId}; construction set: ${s.constructionSetId}; terrain: ${s.terrain}; reference temperatures: ${s.thresholds.join(", ")} C (Noor defaults, not health limits).`,
        "People, lights and equipment follow the program's schedules during cuts; windows closed; ideal AC (no capacity limit, recovers instantly) when available; mechanical outdoor air stops with the AC.",
        `Climate: ${r.climateLabel}; EnergyPlus ${r.engineVersion}. Operative temperature = mean of air and mean radiant temperature. Each value is the mean over the hour in the hour column (12:00-13:00 = EnergyPlus hour 13). Times: local standard time of the climate file.`,
      ],
    });
  }
}
