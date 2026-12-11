/**
 * Future climate panel (architect tools): scenario, horizon and model set on top, then the
 * monthly table, chart, year summary, notes and attribution. Numbers are in compute.ts, wording
 * and SVG in format.ts. The base file text and the delta file come in through deps.
 */
import { keepScroll } from "../keepscroll";
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import type { FutureResult } from "./compute";
import { CancelledError, FutureClient, FutureWorkerError } from "./client";
import { CMIP6_CREDITS } from "./credits";
import type { FutureJob, FutureOutcome } from "./run";
import type { FutureClimateInfo } from "../../project/futureclimate";
import { chartSvg, describe, iso, monthRows, summaryRows } from "./format";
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
  /** The project's future climate, if any (host service futureClimate). */
  projectFuture?(): FutureClimateInfo | null;
  /** Makes these settings the project's climate (null = back to today's); rejects and changes nothing on failure. */
  useFuture?(settings: FutureSettings | null): Promise<FutureClimateInfo | null>;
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
  /** How to draw the results area for the last finished job (re-run on a language switch, not the job). */
  private view: ((el: HTMLElement) => void) | null = null;
  private readonly langFn = () => { if (!this.disposed && this.root) this.build(false); };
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

  /** Draw the panel; rerun = false (language switch) redraws the last result without a new job. */
  private build(rerun = true) {
    keepScroll(this.root, () => this.rebuild(rerun));
  }

  private rebuild(rerun = true) {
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
      this.credits(T),
      this.resultsEl,
    );
    if (rerun || (!this.view && !this.busy)) void this.compute();
    else if (this.busy) this.resultsEl.append(h("p", { class: "muted" }, T.loading));
    else this.view?.(this.resultsEl);
  }

  /** CMIP6 credit, shown before any run: licence links, changes, and the full citation list. */
  private credits(T: ReturnType<typeof fstr>): HTMLElement {
    const c = CMIP6_CREDITS;
    return h("div", { class: "future-credits" },
      h("h3", {}, T.creditTitle),
      h("p", { class: "muted small" }, fill(T.creditIntro, { by: iso(c.licenceUrls["CC BY 4.0"]), cc0: iso(c.licenceUrls["CC0 1.0"]) })),
      h("details", {}, h("summary", { class: "small" }, T.creditFull),
        h("pre", { class: "small", dir: "ltr", style: "white-space:pre-wrap;overflow-wrap:anywhere;max-height:320px;overflow:auto" }, c.text)));
  }

  /** Remember how to draw a finished job's outcome, and draw it into the current results area. */
  private setView(v: (el: HTMLElement) => void) {
    this.view = v;
    const el = this.resultsEl;
    if (el) { clear(el); v(el); }
  }

  private async compute() {
    if (!this.resultsEl || this.disposed) return;
    const my = ++this.run;
    this.busy = true;
    this.view = null;
    clear(this.resultsEl);
    this.resultsEl.append(h("p", { class: "muted" }, fstr().loading));
    try {
      const site = this.deps.site();
      const key = this.deps.climateKey?.() ?? "";
      const baseText = await this.deps.baseText();
      if (my !== this.run || this.disposed) return;
      const job: FutureJob = { baseText, siteId: site.id, settings: { ...this.s } };
      const out = await (this.deps.compute ? this.deps.compute(job) : (this.client ??= new FutureClient()).run(job));
      if (my !== this.run || this.disposed) return;
      this.busy = false;
      if (out.status !== "ok") {
        const status = out.status;
        this.setView((el) => {
          const T = fstr();
          el.append(h("p", { class: "warn", role: "alert" }, status === "unknownCity" ? fill(T.unknownCity, { site: this.deps.site().name }) : T.noBase));
        });
        return;
      }
      const r = out.result;
      this.lastKey = key;
      this.setView((el) => this.show(el, r));
    } catch (e) {
      if (e instanceof CancelledError || my !== this.run || this.disposed) return;
      this.busy = false;
      this.setView((el) => {
        const T = fstr();
        el.append(h("p", { class: "warn", role: "alert" }, e instanceof FutureWorkerError ? T.workerFailed : fill(T.failed, { why: e instanceof Error ? e.message : String(e) })));
      });
    } finally {
      if (my === this.run) this.busy = false;
    }
  }

  private show(el: HTMLElement, r: FutureResult) {
    const T = fstr();
    const u = "°C";
    const box = h("div", { class: "future-chart" });
    box.innerHTML = chartSvg(r, T); // generated here from numbers and escaped strings
    const key = (color: string, dash: boolean, label: string) => h("span", { style: "display:inline-flex;align-items:center;gap:4px;margin-inline-end:10px" },
      h("span", { style: `display:inline-block;width:16px;border-top:2px ${dash ? "dashed" : "solid"} ${color}` }), label);
    el.append(
      h("p", { class: "muted small" }, describe(r, T)),
      h("p", { class: "muted small" }, fill(T.modelsCount, { n: iso(String(r.models.length)) })),
      h("details", {}, h("summary", {}, T.modelsList), h("p", { class: "small", dir: "ltr" }, r.models.join(", "))),
      h("h3", {}, T.summaryTitle),
      h("dl", { class: "future-summary small" }, ...summaryRows(r, T).flatMap((s) => [h("dt", {}, s.label),
        h("dd", { style: "margin:0 0 4px" }, s.value, ...(s.note ? [h("br"), h("span", { class: "muted" }, s.note)] : []))])),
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
    if (this.deps.useFuture) el.append(this.projectUse(T));
    el.append(
      h("h3", {}, T.notesTitle), h("ul", { class: "muted small", style: "padding-inline-start:20px" }, ...T.notes.map((n) => h("li", {}, n))),
      h("h3", {}, T.creditRun), h("p", { class: "muted small", dir: "ltr" }, r.attribution),
    );
  }

  /** "Use for this project" / "Back to today's climate", with the project's current state. */
  private projectUse(T: FStrings): HTMLElement {
    const box = h("div", { class: "future-project", style: "margin:8px 0" });
    // Only the latest request of this box redraws it; an older one was replaced by it.
    let latest = 0;
    const draw = (info: FutureClimateInfo | null, msg?: string) => {
      clear(box);
      const same = !!info && info.recipe.scenario === this.s.scenario && info.recipe.horizon === this.s.horizon && info.recipe.ensemble === this.s.ensemble;
      const label = info ? `\u2066${info.label}\u2069` : "";
      if (info) box.append(h("p", { class: "small", role: "status" }, same
        ? fill(T.inUse, { label, status: T.status[info.status] }) + (info.error ? ` (${info.error})` : "")
        : fill(T.otherInUse, { label })));
      const busy = (p: Promise<FutureClimateInfo | null>) => {
        const mine = ++latest;
        for (const b of box.querySelectorAll("button")) (b as HTMLButtonElement).disabled = true;
        p.then((i) => { if (mine === latest && !this.disposed) draw(i); }, (e) => {
          if (mine !== latest || this.disposed) return;
          // Cancelled (another call, e.g. from elsewhere in the app, replaced this one): redraw from
          // the project's current state so the buttons are enabled again; no error is shown.
          if (e instanceof CancelledError || (e as Error)?.name === "CancelledError") { draw(this.deps.projectFuture?.() ?? null); return; }
          draw(this.deps.projectFuture?.() ?? null, fill(T.failed, { why: e instanceof Error ? e.message : String(e) }));
        });
      };
      if (!same || info!.status === "retry") box.append(h("button", { type: "button", onclick: () => busy(this.deps.useFuture!({ ...this.s })) }, T.useForProject));
      if (info) box.append(" ", h("button", { type: "button", onclick: () => busy(this.deps.useFuture!(null)) }, T.backToToday));
      if (msg) box.append(h("p", { class: "error small", role: "alert" }, msg));
    };
    draw(this.deps.projectFuture?.() ?? null);
    return box;
  }
}
