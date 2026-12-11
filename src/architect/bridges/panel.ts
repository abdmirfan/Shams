/**
 * Thermal-bridge panel (architect tools): junction type, constructions and dimensions on top,
 * then psi in both dimension systems, the flanking elements, f_Rsi against the site's
 * requirement, the effect on the wall's heat loss, the picture of the section and the notes.
 * The section is solved in a Web Worker (client.ts); the wording and the SVG are in format.ts.
 */
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import type { Construction } from "../../materials/types";
import { monthlyClimate } from "../condensation/construction";
import type { ClimateRh } from "../condensation/panel";
import type { BridgeJob, BridgeResult } from "./compute";
import { BridgeClient, CancelledError } from "./client";
import { requiredFRsi, type Required } from "./criterion";
import { flankRows, fRsiLines, htbLines, iso, meshLine, psiLines, sectionSvg, type Line } from "./format";
import { JUNCTION_TYPES, type JunctionType, type Lintel } from "./junctions";
import { BOUNDS, defaultSettings, FLOORS, GROUND_FLOORS, junctionInput, normalizeSettings, ROOFS, WALLS, type BridgeSettings, type HumidityClass } from "./settings";
import { AR, EN, fill, type BStrings } from "./strings";

export const bstr = (): BStrings => (lang() === "ar" ? AR : EN);

export interface BridgeDeps {
  /** Solves a section off the UI thread (default: a BridgeClient worker). */
  compute?(job: BridgeJob): Promise<BridgeResult>;
  /** Hourly dry-bulb temperature and relative humidity of the project's site (for f_Rsi,min). */
  climate(): Promise<ClimateRh>;
  climateKey?(): string;
  onEdit?(): void;
}

type NumKey = keyof typeof BOUNDS;

export class BridgePanel {
  private s: BridgeSettings = defaultSettings();
  private root: HTMLElement | null = null;
  private resultsEl: HTMLElement | null = null;
  private run = 0;
  private busy = false;
  private disposed = false;
  private client: BridgeClient | null = null;
  private climateP: Promise<ClimateRh> | null = null;
  private climateFor: string | null = null;
  private last: { result: BridgeResult; req: Required | null | undefined | Error; label?: string } | null = null;
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => { if (!this.disposed && this.root) this.build(false); };

  constructor(private deps: BridgeDeps) {}

  getSettings(): BridgeSettings { return { ...this.s }; }
  applySettings(s: unknown) { this.s = normalizeSettings(s); if (this.root) this.build(); }
  isRunning() { return this.busy; }

  /** The site or the material library changed. */
  refresh() { this.climateP = null; void this.compute(); }

  setActive(on: boolean) {
    if (on && this.root && this.climateFor !== null && this.climateFor !== (this.deps.climateKey?.() ?? "")) this.refresh();
  }

  renderPanel(el: HTMLElement) {
    this.root = el;
    this.disposed = false;
    if (!this.langSet) this.langSet = onLang(this.langFn) as unknown as Set<() => void>;
    this.build();
  }

  dispose() {
    this.disposed = true;
    this.run++;
    this.busy = false;
    this.client?.dispose();
    this.client = null;
    this.langSet?.delete(this.langFn);
    this.langSet = null;
  }

  private changed(rebuild = false) {
    this.deps.onEdit?.();
    if (rebuild) this.build();
    else void this.compute();
  }

  private build(recompute = true) {
    const root = this.root;
    if (!root) return;
    const T = bstr();
    const ar = lang() === "ar";
    const s = this.s;
    clear(root);
    const field = (label: string, input: HTMLElement) => h("label", { class: "field stack", style: "flex-direction:column;align-items:stretch;gap:4px" }, h("span", {}, label), input);
    const select = <V extends string>(value: V, options: [V, string][], set: (v: V) => void, rebuild = false) =>
      h("select", { style: "width:100%;min-width:0", onchange: (e: Event) => { set((e.target as HTMLSelectElement).value as V); this.changed(rebuild); } },
        ...options.map(([v, t]) => h("option", { value: v, selected: v === value }, t)));
    const consSelect = (list: Construction[], value: string, set: (v: string) => void) => select(value, list.map((c) => [c.id, ar ? c.names.ar : c.names.en] as [string, string]), set);
    /** Number input in metres, shown in mm when `mm`. */
    const number = (key: NumKey, label: string, mm = false, step = mm ? 10 : 0.05) => {
      const f = mm ? 1000 : 1;
      const [lo, hi] = BOUNDS[key];
      const inp = h("input", {
        type: "number", min: String(lo * f), max: String(hi * f), step: String(step), value: String(Math.round(s[key] * f * 1000) / 1000), dir: "ltr",
        onchange: (e: Event) => {
          const el = e.target as HTMLInputElement;
          const v = Number(el.value) / f;
          if (el.value.trim() === "" || !Number.isFinite(v) || v < lo || v > hi) { el.value = String(Math.round(s[key] * f * 1000) / 1000); return; }
          (s[key] as number) = v;
          this.changed();
        },
      });
      return field(label, inp);
    };
    const j = s.junction;
    const controls: HTMLElement[] = [
      field(T.junction, select<JunctionType>(j, JUNCTION_TYPES.map((t) => [t, T.junctions[t]]), (v) => { s.junction = v; }, true)),
      h("p", { class: "muted small" }, T.junctionHints[j]),
      field(T.wall, consSelect(WALLS(), s.wall, (v) => { s.wall = v; })),
    ];
    if (j === "roof") controls.push(field(T.roof, consSelect(ROOFS(), s.roof, (v) => { s.roof = v; })));
    if (j === "slab" || j === "balcony") controls.push(field(T.floor, consSelect(FLOORS(), s.floor, (v) => { s.floor = v; })));
    if (j === "ground") controls.push(field(T.groundFloor, consSelect(GROUND_FLOORS(), s.groundFloor, (v) => { s.groundFloor = v; })));
    controls.push(
      field(T.insulation, select(s.insulation, [["eps", T.insulations.eps], ["xps", T.insulations.xps]], (v) => { s.insulation = v; })),
      number("wallInsulation", T.wallInsulation, true),
    );
    if (j === "slab" || j === "roof") controls.push(number("edgeInsulation", T.edgeInsulation, true));
    if (j === "roof") controls.push(number("parapet", T.parapet, false, 0.1));
    if (j === "window") {
      controls.push(field(T.lintel, select<Lintel>(s.lintel, (["concrete", "steel", "none"] as Lintel[]).map((l) => [l, T.lintels[l]]), (v) => { s.lintel = v; }, true)));
      if (s.lintel === "concrete") controls.push(number("lintelHeight", T.lintelHeight));
      controls.push(number("windowSetback", T.windowSetback, true));
    }
    if (j === "balcony") {
      controls.push(number("balconyDepth", T.balconyDepth, false, 0.1));
      controls.push(h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: s.thermalBreak, onchange: (e: Event) => { s.thermalBreak = (e.target as HTMLInputElement).checked; this.changed(); } }), h("span", {}, T.thermalBreak)));
    }
    if (j === "ground") controls.push(number("floorWidth", T.floorWidth, false, 0.5), number("groundLambda", T.groundLambda, false, 0.1));
    const building = [
      h("h3", {}, T.buildingTitle),
      number("length", T.length, false, 1),
      number("wallArea", T.wallArea, false, 1),
      field(T.dims, select(s.dims, [["external", T.dimsExternal], ["internal", T.dimsInternal]], (v) => { s.dims = v; })),
      field(T.humidity, select(String(s.humidityClass), T.humidityClasses.map((t, i) => [String(i + 1), t] as [string, string]), (v) => { s.humidityClass = Number(v) as HumidityClass; })),
      h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: s.cooled, onchange: (e: Event) => { s.cooled = (e.target as HTMLInputElement).checked; this.changed(); } }), h("span", {}, T.cooled)),
    ];
    this.resultsEl = h("div", { class: "bridges-results", role: "status", "aria-live": "polite" });
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, T.intro),
      ...controls,
      ...building,
      h("h3", {}, T.results),
      this.resultsEl,
      h("h3", {}, T.methodTitle),
      h("p", { class: "muted small" }, T.method),
      h("h3", {}, T.limitsTitle),
      h("ul", { class: "muted small", style: "margin:4px 0;padding-inline-start:20px" }, ...T.limits.map((t) => h("li", {}, t))),
    );
    if (recompute || !this.last) void this.compute();
    else this.show();
  }

  private climate(): Promise<ClimateRh> {
    const key = this.deps.climateKey?.() ?? "";
    if (key !== this.climateFor) { this.climateP = null; this.climateFor = key; }
    return (this.climateP ??= this.deps.climate());
  }

  private async compute() {
    const el = this.resultsEl;
    if (!el || this.disposed) return;
    const my = ++this.run;
    const T = bstr();
    clear(el);
    el.append(h("p", { class: "muted" }, T.computing));
    this.busy = true;
    try {
      const job: BridgeJob = { input: junctionInput(this.s) };
      const run = this.deps.compute ? this.deps.compute(job) : (this.client ??= new BridgeClient()).run(job);
      // The requirement comes from the site's climate; a climate failure does not stop psi.
      const reqP = this.climate().then(
        (c) => ({ req: requiredFRsi(monthlyClimate(c.dryBulb, c.rh), { humidityClass: this.s.humidityClass, coolTo: this.s.cooled ? 24 : null }), label: c.label }),
        (e: unknown) => { this.climateP = null; this.climateFor = null; return { req: e instanceof Error ? e : new Error(String(e)), label: undefined }; });
      const [result, rq] = await Promise.all([run, reqP]);
      if (my !== this.run || this.disposed) return;
      this.busy = false;
      this.last = { result, req: rq.req, label: rq.label };
      this.show();
    } catch (e) {
      if (my !== this.run || this.disposed) return;
      this.busy = false;
      if (e instanceof CancelledError) return;
      clear(el);
      el.append(h("p", { class: "warn", role: "alert" }, fill(T.failed, { why: e instanceof Error ? e.message : String(e) })));
    }
  }

  private show() {
    const el = this.resultsEl;
    if (!el || !this.last) return;
    const T = bstr();
    const { result: r, req, label } = this.last;
    const s = this.s;
    clear(el);
    const para = (l: Line) => h("p", { class: l.kind === "warn" ? "warn" : l.kind === "ok" ? "ok" : "muted", role: "note" }, l.text);
    if (label) el.append(h("p", { class: "muted small", "data-role": "weather-file" }, fill(T.weatherFile, { label: iso(label) })));
    for (const l of psiLines(r, T)) el.append(para(l));
    const rows = flankRows(r, T);
    el.append(
      h("h3", {}, T.flankTitle),
      h("table", { class: "bridges-table" },
        h("thead", {}, h("tr", {}, ...[T.colElement, T.colU, T.colLExt, T.colLInt].map((t) => h("th", { scope: "col" }, t)))),
        h("tbody", {}, ...rows.map((w) => h("tr", {}, h("th", { scope: "row" }, w.name), h("td", {}, w.U), h("td", {}, w.lExt), h("td", {}, w.lInt))))),
    );
    for (const l of fRsiLines(r, req, T)) el.append(para(l));
    el.append(h("h3", {}, T.htbTitle));
    for (const l of htbLines(r, s.dims, s.length, s.wallArea, T)) el.append(para(l));
    const box = h("div", { class: "bridges-picture" });
    box.innerHTML = sectionSvg(r.plot, r.fRsiAt, T); // generated here from numbers and escaped strings
    el.append(
      h("h3", {}, T.pictureTitle),
      box,
      h("p", { class: "muted small" }, `${T.legendTemp}. ${T.legendIsotherm}. ○ ${T.legendMin}.`),
    );
    const note = r.type === "ground" ? T.groundNote : r.type === "window" ? T.windowNote : r.type === "balcony" && s.thermalBreak ? T.balconyNote : null;
    if (note) el.append(h("p", { class: "muted small", role: "note" }, note));
    for (const l of meshLine(r, T)) el.append(h("p", { class: l.kind === "warn" ? "warn small" : "muted small" }, l.text));
  }
}
