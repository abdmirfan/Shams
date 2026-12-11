/**
 * Condensation check panel (architect tools): construction, humidity class and
 * the summer-cooling toggle on top, then the verdicts, the 12-month table, the
 * critical-month diagram and the method note. The maths is in glaser.ts and
 * construction.ts; the wording and the SVG are in format.ts. This file only
 * draws and wires them.
 */
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import { AIR_GAP, constructionUValue } from "../../materials/uvalue";
import { CONSTRUCTIONS, getConstruction, getMaterial, prop } from "../../materials/library";
import type { Construction } from "../../materials/types";
import { checkConstruction, monthlyClimate, vapourLayers, type ConstructionCheck } from "./construction";
import { fill, AR, EN, type CStrings } from "./strings";
import { chartSvg, criticalMonth, interfaceLabels, monthRows, verdictLines } from "./format";
import { defaultSettings, normalizeSettings, type CondensationSettings, type HumidityClass } from "./settings";

export const cstr = (): CStrings => (lang() === "ar" ? AR : EN);

export interface ClimateRh { dryBulb: ArrayLike<number>; rh: ArrayLike<number>; label?: string }

export interface CondensationDeps {
  /** Hourly dry-bulb temperature and relative humidity of the project's site. */
  climate(): Promise<ClimateRh>;
  onEdit?(): void;
}

const vapourTight = (id: string) => getMaterial(id)?.category === "metal";

export class CondensationPanel {
  private s: CondensationSettings = defaultSettings();
  private root: HTMLElement | null = null;
  private resultsEl: HTMLElement | null = null;
  private climateP: Promise<ClimateRh> | null = null;
  private run = 0;
  private hooked = false;
  private disposed = false;

  constructor(private deps: CondensationDeps) {}

  getSettings(): CondensationSettings { return { ...this.s }; }

  applySettings(s: unknown) {
    this.s = normalizeSettings(s);
    if (this.root) this.build();
  }

  /** The site or climate changed. */
  refresh() {
    this.climateP = null;
    void this.compute();
  }

  renderPanel(el: HTMLElement) {
    this.root = el;
    this.disposed = false;
    if (!this.hooked) {
      this.hooked = true;
      onLang(() => { if (!this.disposed && this.root) this.build(); });
    }
    this.build();
  }

  dispose() {
    this.disposed = true;
    this.run++;
  }

  private changed() {
    this.deps.onEdit?.();
    void this.compute();
  }

  private build() {
    const root = this.root;
    if (!root) return;
    const T = cstr();
    const ar = lang() === "ar";
    clear(root);
    const cons = h("select", { style: "width:100%;min-width:0", onchange: (e: Event) => { this.s.construction = (e.target as HTMLSelectElement).value; this.changed(); } },
      ...CONSTRUCTIONS.map((c) => h("option", { value: c.id, selected: c.id === this.s.construction }, ar ? c.names.ar : c.names.en)));
    const hum = h("select", { style: "width:100%;min-width:0", onchange: (e: Event) => { this.s.humidityClass = Number((e.target as HTMLSelectElement).value) as HumidityClass; this.changed(); } },
      ...T.humidityClasses.map((text, i) => h("option", { value: String(i + 1), selected: i + 1 === this.s.humidityClass }, text)));
    this.resultsEl = h("div", { class: "condensation-results", role: "status", "aria-live": "polite" });
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, T.intro),
      h("label", { class: "field stack", style: "flex-direction:column;align-items:stretch;gap:4px" }, h("span", {}, T.construction), cons),
      h("label", { class: "field stack", style: "flex-direction:column;align-items:stretch;gap:4px" }, h("span", {}, T.humidity), hum),
      h("label", { class: "toggle" },
        h("input", { type: "checkbox", checked: this.s.cooled, onchange: (e: Event) => { this.s.cooled = (e.target as HTMLInputElement).checked; this.changed(); } }),
        h("span", {}, T.cooled)),
      h("p", { class: "muted small" }, T.cooledHint),
      h("h3", {}, T.results),
      this.resultsEl,
      h("h3", {}, T.methodTitle),
      h("p", { class: "muted small" }, T.method),
    );
    void this.compute();
  }

  private async compute() {
    const el = this.resultsEl;
    if (!el || this.disposed) return;
    const my = ++this.run;
    const T = cstr();
    clear(el);
    el.append(h("p", { class: "muted" }, T.loading));
    const c = getConstruction(this.s.construction);
    try {
      if (!c) throw new RangeError(this.s.construction);
      const climate = await (this.climateP ??= this.deps.climate());
      if (my !== this.run || this.disposed) return;
      const check = checkConstruction(
        c, prop, monthlyClimate(climate.dryBulb, climate.rh),
        { humidityClass: this.s.humidityClass, coolTo: this.s.cooled ? 24 : null }, vapourTight);
      this.show(el, c, check);
    } catch (e) {
      if (my !== this.run || this.disposed) return;
      this.climateP = null;
      clear(el);
      el.append(h("p", { class: "warn", role: "alert" }, fill(T.failed, { why: e instanceof Error ? e.message : String(e) })));
    }
  }

  private show(el: HTMLElement, c: Construction, check: ConstructionCheck) {
    const T = cstr();
    const ar = lang() === "ar";
    const name = (id: string) => (id === AIR_GAP ? T.airCavity : getMaterial(id) ? (ar ? getMaterial(id)!.names.ar : getMaterial(id)!.names.en) : id);
    clear(el);
    for (const l of verdictLines(check, interfaceLabels(c, name, T), name, T)) el.append(h("p", { class: l.kind === "warn" ? "warn" : l.kind === "ok" ? "ok" : "muted", role: "note" }, l.text));
    const r = check.result;
    if (!r) return;
    const rows = monthRows(r, T);
    el.append(
      h("h3", {}, T.tableTitle),
      h("table", { class: "condensation-table" },
        h("thead", {}, h("tr", {}, ...[T.colMonth, T.colMode, T.colInside, T.colOutside, T.colWater].map((t) => h("th", { scope: "col" }, t)))),
        h("tbody", {}, ...rows.map((w) => h("tr", {}, h("th", { scope: "row" }, w.month), h("td", {}, w.mode), h("td", {}, w.ti), h("td", {}, w.te), h("td", {}, w.water))))));
    const cm = criticalMonth(r);
    const u = constructionUValue(c.kind, c.layers, (id) => prop(id, "conductivity"), c.exposure ?? "exterior");
    const layers = vapourLayers(c, u.layerR, prop, vapourTight).layers.reverse();
    const chart = chartSvg(r.months[cm], layers, name, T, cm);
    const box = h("div", { class: "condensation-chart" });
    box.innerHTML = chart.svg; // generated here from numbers and escaped strings
    const key = (color: string, dash: boolean, label: string) => h("span", { style: "display:inline-flex;align-items:center;gap:4px;margin-inline-end:10px" },
      h("span", { style: `display:inline-block;width:16px;border-top:2px ${dash ? "dashed" : "solid"} ${color}` }), label);
    const keys = h("div", { class: "small", style: "margin:4px 0" }, key("#1f6fb5", false, T.legendP), key("#c0392b", true, T.legendPsat), key("#d9822b", false, T.legendT));
    el.append(h("h3", {}, fill(r.maxAccum > 0 ? T.chartTitle : T.chartTitleNear, { month: T.months[cm] })), box, keys, h("ol", { class: "muted small", style: "margin:6px 0;padding-inline-start:20px" }, ...chart.legend.map((t) => h("li", {}, t.replace(/^\d+\.\s*/, "")))));
  }
}
