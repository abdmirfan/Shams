/**
 * Future climate panel (architect tools): scenario, horizon and model set on top, then the
 * monthly table, chart, year summary, notes and attribution. Numbers are in compute.ts, wording
 * and SVG in format.ts. The base file text and the delta file come in through deps.
 */
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import type { FutureResult } from "./compute";
import { CancelledError, FutureClient } from "./client";
import type { FutureJob, FutureOutcome } from "./run";
import { chartSvg, iso, monthRows, summaryRows } from "./format";
import { defaultSettings, normalizeSettings, type FutureSettings } from "./settings";
import { AR, EN, fill, type FStrings } from "./strings";

export const fstr = (): FStrings => (lang() === "ar" ? AR : EN);

export interface FutureDeps {
  /** Runs the morphing off the UI thread (default: a FutureClient worker). */
  compute?(job: FutureJob): Promise<FutureOutcome>;
  /** Text of the project's base EPW, or null when the app cannot give it. */
  baseText(): Promise<string | null>;
  /** Site id and a key that changes with the site or climate release. */
  site(): { id: string; name: string };
  climateKey?(): string;
  /** Save the future file; absent when the host cannot save .epw files. Returns where it went, or null if cancelled. */
  saveEpw?(fileName: string, text: string): Promise<string | null>;
  onEdit?(): void;
}

export class FuturePanel {
  private s: FutureSettings = defaultSettings();
  private root: HTMLElement | null = null;
  private resultsEl: HTMLElement | null = null;
  private run = 0;
  private busy = false;
  private lastKey: string | null = null;
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => { if (!this.disposed && this.root) this.build(); };
  private disposed = false;
  private client: FutureClient | null = null;

  constructor(private deps: FutureDeps) {}

  getSettings(): FutureSettings { return { ...this.s }; }
  applySettings(s: unknown) { this.s = normalizeSettings(s); if (this.root) this.build(); }
  isRunning() { return this.busy; }
  refresh() { void this.compute(); }
  setActive(on: boolean) {
    if (on && this.root && this.lastKey !== null && this.lastKey !== (this.deps.climateKey?.() ?? "")) this.refresh();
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
    this.client?.dispose();
    this.client = null;
    this.langSet?.delete(this.langFn);
    this.langSet = null;
  }

  private changed() { this.deps.onEdit?.(); void this.compute(); }

  private build() {
    const root = this.root;
    if (!root) return;
    const T = fstr();
    clear(root);
    const sel = <K extends keyof FutureSettings>(label: string, key: K, opts: [string, string][]) =>
      h("label", { class: "field stack", style: "flex-direction:column;align-items:stretch;gap:4px" }, h("span", {}, label),
        h("select", { style: "width:100%;min-width:0", onchange: (e: Event) => { (this.s as any)[key] = (e.target as HTMLSelectElement).value; this.changed(); } },
          ...opts.map(([v, text]) => h("option", { value: v, selected: v === this.s[key] }, text))));
    this.resultsEl = h("div", { class: "future-results", role: "status", "aria-live": "polite" });
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, T.intro),
      h("p", { class: "muted small" }, fill(T.site, { site: this.deps.site().name })),
      sel(T.scenario, "scenario", [["ssp245", T.scenarios.ssp245], ["ssp585", T.scenarios.ssp585]]),
      sel(T.horizon, "horizon", [["2050", T.horizons["2050"]], ["2080", T.horizons["2080"]]]),
      sel(T.ensemble, "ensemble", [["screened", T.ensembles.screened], ["all", T.ensembles.all]]),
      this.resultsEl,
    );
    void this.compute();
  }

  private async compute() {
    const el = this.resultsEl;
    if (!el || this.disposed) return;
    const my = ++this.run;
    const T = fstr();
    this.busy = true;
    clear(el);
    el.append(h("p", { class: "muted" }, T.loading));
    try {
      const site = this.deps.site();
      const key = this.deps.climateKey?.() ?? "";
      const baseText = await this.deps.baseText();
      if (my !== this.run || this.disposed) return;
      const job: FutureJob = { baseText, siteId: site.id, settings: { ...this.s } };
      const out = await (this.deps.compute ? this.deps.compute(job) : (this.client ??= new FutureClient()).run(job));
      if (my !== this.run || this.disposed) return;
      if (out.status !== "ok") {
        clear(el);
        el.append(h("p", { class: "warn", role: "alert" }, out.status === "unknownCity" ? fill(T.unknownCity, { site: site.name }) : T.noBase));
        return;
      }
      const r = out.result;
      this.lastKey = key;
      this.show(el, r);
    } catch (e) {
      if (e instanceof CancelledError || my !== this.run || this.disposed) return;
      clear(el);
      el.append(h("p", { class: "warn", role: "alert" }, fill(T.failed, { why: e instanceof Error ? e.message : String(e) })));
    } finally {
      if (my === this.run) this.busy = false;
    }
  }

  private show(el: HTMLElement, r: FutureResult) {
    const T = fstr();
    clear(el);
    const u = "°C";
    const box = h("div", { class: "future-chart" });
    box.innerHTML = chartSvg(r, T); // generated here from numbers and escaped strings
    const key = (color: string, dash: boolean, label: string) => h("span", { style: "display:inline-flex;align-items:center;gap:4px;margin-inline-end:10px" },
      h("span", { style: `display:inline-block;width:16px;border-top:2px ${dash ? "dashed" : "solid"} ${color}` }), label);
    el.append(
      h("p", { class: "muted small" }, r.description),
      h("p", { class: "muted small" }, fill(T.modelsCount, { n: iso(String(r.models.length)) })),
      h("details", {}, h("summary", {}, T.modelsList), h("p", { class: "small", dir: "ltr" }, r.models.join(", "))),
      h("h3", {}, T.summaryTitle),
      h("dl", { class: "future-summary small" }, ...summaryRows(r, T).flatMap((s) => [h("dt", {}, s.label), h("dd", { style: "margin:0 0 4px" }, s.value)])),
      h("h3", {}, T.chartTitle), box,
      h("div", { class: "small", style: "margin:4px 0" }, key("#6b7785", true, T.legendBase), key("#d9822b", false, T.legendFuture)),
      h("details", {}, h("summary", {}, T.tableTitle),
        h("table", { class: "future-table" },
          h("thead", {}, h("tr", {}, ...[T.colMonth, fill(T.colBase, { u }), fill(T.colFuture, { u }), fill(T.colChange, { u: "K" })].map((t) => h("th", { scope: "col" }, t)))),
          h("tbody", {}, ...monthRows(r, T).map((w) => h("tr", {}, h("th", { scope: "row" }, w.month), h("td", {}, w.base), h("td", {}, w.future), h("td", {}, w.change)))))),
    );
    if (this.deps.saveEpw) {
      const status = h("p", { class: "muted small", role: "status" });
      el.append(h("button", { type: "button", onclick: async () => {
        try {
          const where = await this.deps.saveEpw!(r.fileName, r.text);
          if (where) status.textContent = fill(T.saved, { where });
        } catch (e) { status.textContent = fill(T.failed, { why: e instanceof Error ? e.message : String(e) }); }
      } }, T.save), status);
    }
    el.append(
      h("h3", {}, T.notesTitle), h("ul", { class: "muted small", style: "padding-inline-start:20px" }, ...T.notes.map((n) => h("li", {}, n))),
      h("h3", {}, T.attributionTitle), h("p", { class: "muted small", dir: "ltr" }, r.attribution),
    );
  }
}
