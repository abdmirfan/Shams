/**
 * Thermal-bridge panel (architect tools): junction type, constructions and dimensions on top,
 * then psi in both dimension systems, the flanking elements, f_Rsi against the site's
 * requirement, the effect on the wall's heat loss, the picture of the section and the notes.
 * The section is solved in a Web Worker (client.ts); the wording and the SVG are in format.ts.
 *
 * Two independent results: the section (psi, f_Rsi, picture), solved again only when the solver
 * input changes; and the site's requirement f_Rsi,min, worked out again only when the site's
 * climate, the humidity class or the cooling setting changes. Each is shown as soon as it is
 * ready, and a failure of the requirement never hides psi.
 */
import { keepScroll } from "../keepscroll";
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import { climateLabelFor } from "../../climate/epw";
import type { Construction } from "../../materials/types";
import { monthlyClimate } from "../condensation/construction";
import type { ClimateRh } from "../condensation/panel";
import type { BridgeJob, BridgeResult } from "./compute";
import type { JunctionInput } from "./junctions";
import { BridgeClient, CancelledError } from "./client";
import { requiredFRsi, type Required } from "./criterion";
import { CONDENSATION_KEYS, phiSiCr } from "../codepacks/wire";
import { refsBlock } from "../codepacks/refs";
import { errorText, flankRows, fRsiLines, htbLines, iso, meshLine, psiLines, sectionSvg, type Line } from "./format";
import type { Climate12 } from "../condensation/glaser";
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
  /** The section for the solver input `key`: being solved, solved, or failed. */
  private section: { key: string; state: "running" } | { key: string; state: "done"; result: BridgeResult } | { key: string; state: "error"; error: unknown } | null = null;
  /** The requirement for `key` (climate key, humidity class, cooling): undefined while it is being worked out. */
  private req: { key: string; value: Required | null | undefined | Error; label?: string } | null = null;
  private reqRun = 0;
  /** Monthly climate of the site with climate key `key` (read once per site). */
  private monthly: { key: string; p: Promise<{ climate: Climate12; label?: string }> } | null = null;
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => { if (!this.disposed && this.root) this.build(false); };

  constructor(private deps: BridgeDeps) {}

  getSettings(): BridgeSettings { return { ...this.s }; }
  applySettings(s: unknown) { this.s = normalizeSettings(s); if (this.root) this.build(); }
  /** A section is being solved or the site's requirement is being worked out. */
  isRunning() { return this.busy || (this.req != null && this.req.value === undefined); }

  /**
   * The model or the site may have changed. The section does not depend on the model, so it is
   * solved again only if its input changed (it does not, unless the library did); the requirement
   * is worked out again only if the site's climate key changed. Nothing else happens.
   */
  refresh() { if (this.root && !this.disposed) this.update(false); }

  setActive(on: boolean) { if (on) this.refresh(); }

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
    else this.update(true);
  }

  private build(recompute = true) {
    keepScroll(this.root, () => this.rebuild(recompute));
  }

  private rebuild(recompute = true) {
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
    if (recompute) {
      // Opening the panel again retries a requirement that failed (the weather file may be back).
      if (this.req?.value instanceof Error) this.req = null;
      this.update(true);
    } else this.show();
  }

  /**
   * Brings both results up to date with the settings and the site, solving or working out only
   * what changed. `render`: draw the results even when nothing changed.
   */
  private update(render: boolean) {
    if (!this.resultsEl || this.disposed) return;
    let changed = this.ensureRequirement();
    let input: JunctionInput | null = null, key = "";
    try {
      input = junctionInput(this.s);
      key = JSON.stringify(input);
    } catch (e) {
      // Bad settings (an unknown construction): nothing to solve.
      this.run++;
      this.busy = false;
      this.section = { key: "", state: "error", error: e };
      changed = true;
    }
    // Same input: keep the result (or the running solve). A failed solve is tried again only on a
    // user action (render), never on a model edit.
    if (input && !(this.section && this.section.key === key && (this.section.state !== "error" || !render))) {
      void this.solve(key, input);
      return; // solve() draws
    }
    if (changed || render) this.show();
  }

  private async solve(key: string, input: JunctionInput) {
    const my = ++this.run;
    this.section = { key, state: "running" };
    this.busy = true;
    this.show();
    try {
      const job: BridgeJob = { input };
      const result = await (this.deps.compute ? this.deps.compute(job) : (this.client ??= new BridgeClient()).run(job));
      if (my !== this.run || this.disposed) return;
      this.section = { key, state: "done", result };
    } catch (e) {
      if (my !== this.run || this.disposed || e instanceof CancelledError) return;
      this.section = { key, state: "error", error: e };
    }
    this.busy = false;
    this.show();
  }

  /** The site's monthly climate, read once per climate key; a failed read is tried again next time. */
  private monthlyClimate(ck: string): Promise<{ climate: Climate12; label?: string }> {
    if (this.monthly?.key === ck) return this.monthly.p;
    const p = this.deps.climate().then((c: ClimateRh) => ({ climate: monthlyClimate(c.dryBulb, c.rh), label: c.label }));
    this.monthly = { key: ck, p };
    p.catch(() => { if (this.monthly?.p === p) this.monthly = null; });
    return p;
  }

  /** Starts working out the requirement if its inputs changed; true when it did (the results need drawing). */
  private ensureRequirement(): boolean {
    const ck = this.deps.climateKey?.() ?? "";
    // phi_si,cr from the active code packs (Noor's 0.8 unless a verified row says otherwise), as the condensation check uses.
    const rules = { humidityClass: this.s.humidityClass, coolTo: this.s.cooled ? 24 : null, phiSiCr: phiSiCr() };
    const key = `${ck}|${rules.humidityClass}|${rules.coolTo}|${rules.phiSiCr}`;
    if (this.req?.key === key) return false;
    const my = ++this.reqRun;
    this.req = { key, value: undefined };
    const err = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));
    void this.monthlyClimate(ck)
      .then(
        (m) => {
          // A climate the criterion cannot use (no heated month data, bad values) fails here, not psi.
          try { return { value: requiredFRsi(m.climate, rules), label: m.label }; } catch (e) { return { value: err(e), label: m.label }; }
        },
        (e: unknown) => ({ value: err(e), label: undefined }),
      )
      .then((r) => {
        if (my !== this.reqRun || this.disposed) return;
        this.req = { key, ...r };
        this.show();
      });
    return true;
  }

  private show() {
    const el = this.resultsEl;
    if (!el || this.disposed) return;
    const T = bstr();
    clear(el);
    const sec = this.section;
    if (!sec || sec.state === "running") { el.append(h("p", { class: "muted" }, T.computing)); return; }
    if (sec.state === "error") { el.append(h("p", { class: "warn", role: "alert" }, fill(T.failed, { why: errorText(sec.error, T) }))); return; }
    const r = sec.result;
    const req = this.req?.value, label = this.req?.label;
    const s = this.s;
    const para = (l: Line) => h("p", { class: l.kind === "warn" ? "warn" : l.kind === "ok" ? "ok" : "muted", role: "note" }, l.text);
    if (label) el.append(h("p", { class: "muted small", "data-role": "weather-file" }, fill(T.weatherFile, { label: iso(climateLabelFor(label, lang())) })));
    el.append(refsBlock(CONDENSATION_KEYS));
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
