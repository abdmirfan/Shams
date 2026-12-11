/**
 * Overheating check panel (tab "reports"): thresholds and options on top, then the
 * site's TM52/TM59 applicability from the project climate, then one row per room
 * (fixed-threshold exposure) and each room's TM52/TM59 block. The maths is in
 * criteria.ts and report.ts, the wording in format.ts; this file draws and wires.
 *
 * Until the energy engine produces results in the app, the room data come from an
 * injected source (module.ts setOverheatingSource); without one, the panel lists what
 * it needs and still shows the site's running-mean numbers.
 */
import { keepScroll } from "../keepscroll";
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import { runningMeanFor, validateInput, type OverheatingInput } from "./adapter";
import { buildReport, type OverheatingReport } from "./report";
import { OVERHEATING_KEYS, tm52Limits, tm59bLimits } from "../codepacks/wire";
import { refsBlock } from "../codepacks/refs";
import { adaptiveLines, exposureLines, hourlyCsvChunked, iso, siteLines, summaryCsv, tm59bLine, type Line } from "./format";
import { AR, EN, fill, type OStrings } from "./strings";
import { defaultSettings, normalizeSettings, parseThresholds, type OverheatingSettings } from "./settings";
import { siteApplicability } from "./criteria";

export const ostr = (): OStrings => (lang() === "ar" ? AR : EN);

export interface OverheatingDeps {
  /** Hourly dry-bulb of the project's site and climate release. */
  climate(): Promise<{ dryBulb: ArrayLike<number>; label: string }>;
  climateKey?(): string;
  /** The energy result to check (null until one exists). */
  source(): Promise<OverheatingInput | null> | OverheatingInput | null;
  /** Saves a text file; returns the label shown to the user, or null when cancelled. */
  save?(fileName: string, text: string): Promise<string | null>;
  onEdit?(): void;
}

const FOOTER = "Pre-design check computed by Noor from the published criteria (CIBSE TM52:2013, CIBSE TM59:2017, EN 16798-1:2019 Annex B.2.2). Not a compliance submission.";

export class OverheatingPanel {
  private s: OverheatingSettings = defaultSettings();
  private root: HTMLElement | null = null;
  private out: HTMLElement | null = null;
  private climateP: Promise<{ dryBulb: ArrayLike<number>; label: string }> | null = null;
  private climateFor: string | null = null;
  private run = 0;
  private disposed = false;
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => { if (!this.disposed && this.root) this.build(); };
  /** Last report and its input, for the CSV buttons. */
  last: { rep: OverheatingReport; input: OverheatingInput; trm: ArrayLike<number> } | null = null;

  constructor(private deps: OverheatingDeps) {}

  getSettings(): OverheatingSettings { return { ...this.s, thresholds: [...this.s.thresholds] }; }
  applySettings(s: unknown) { this.s = normalizeSettings(s); if (this.root) this.build(); }
  refresh() { this.climateP = null; void this.compute(); }
  setActive(on: boolean) {
    if (on && this.root && this.climateFor !== null && this.climateFor !== (this.deps.climateKey?.() ?? "")) this.refresh();
    else if (on && this.root) void this.compute();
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
    this.langSet?.delete(this.langFn);
    this.langSet = null;
  }

  private changed() { this.deps.onEdit?.(); void this.compute(); }

  private build() {
    keepScroll(this.root, () => this.rebuild());
  }

  private rebuild() {
    const root = this.root;
    if (!root) return;
    const T = ostr();
    clear(root);
    const sel = <V extends string>(label: string, value: V, opts: [V, string][], set: (v: V) => void) =>
      h("label", { class: "field stack", style: "flex-direction:column;align-items:stretch;gap:4px" }, h("span", {}, label),
        h("select", { style: "width:100%;min-width:0", onchange: (e: Event) => { set((e.target as HTMLSelectElement).value as V); this.changed(); } },
          ...opts.map(([v, t]) => h("option", { value: v, selected: v === value }, t))));
    const th = h("input", { type: "text", value: this.s.thresholds.join(", "), "aria-label": T.thresholds, style: "width:100%",
      onchange: (e: Event) => { const v = parseThresholds((e.target as HTMLInputElement).value); if (v) { this.s.thresholds = v; this.changed(); } else (e.target as HTMLInputElement).value = this.s.thresholds.join(", "); } });
    this.out = h("div", { class: "overheating-results", role: "status", "aria-live": "polite" });
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, T.intro),
      h("label", { class: "field stack", style: "flex-direction:column;align-items:stretch;gap:4px" }, h("span", {}, T.thresholds), th, h("span", { class: "muted small" }, T.thresholdsHint)),
      sel(T.hours, this.s.hours, [["occupied", T.hoursOccupied], ["all", T.hoursAll]], (v) => { this.s.hours = v; }),
      sel(T.period, this.s.period, [["year", T.periodYear], ["mayToSep", T.periodSummer]], (v) => { this.s.period = v; }),
      sel(T.category, this.s.category, [["I", T.categories.I], ["II", T.categories.II], ["III", T.categories.III]], (v) => { this.s.category = v; }),
      this.out,
      h("h3", {}, T.methodTitle),
      h("ul", { class: "muted small", style: "padding-inline-start:18px" }, ...T.method.map((m) => h("li", {}, m))),
    );
    void this.compute();
  }

  private lines(el: HTMLElement, lines: Line[]) {
    for (const l of lines) el.append(h("p", { class: l.kind === "ok" ? "ok" : l.kind === "info" ? "muted small" : "warn", role: "note" }, l.text));
  }

  async compute() {
    const el = this.out;
    if (!el || this.disposed) return;
    const my = ++this.run;
    const T = ostr();
    clear(el);
    el.append(h("p", { class: "muted" }, T.loading));
    try {
      const key = this.deps.climateKey?.() ?? "";
      if (key !== this.climateFor) { this.climateP = null; this.climateFor = key; }
      const [climate, input] = await Promise.all([(this.climateP ??= this.deps.climate()), Promise.resolve(this.deps.source())]);
      if (my !== this.run || this.disposed) return;
      clear(el);
      if (!input) {
        el.append(h("p", { class: "warn", "data-role": "waiting" }, T.waiting), h("h3", {}, T.needsTitle), h("ul", { class: "small" }, ...T.needs.map((n) => h("li", {}, n))));
        const rm = runningMeanFor({ zones: [], source: "", freeRunning: true }, climate.dryBulb);
        if (rm) { el.append(h("h3", {}, T.siteTitle)); this.lines(el, siteLines(siteApplicability(rm.trm), "climate", iso(climate.label), T)); }
        this.last = null;
        return;
      }
      const problems = validateInput(input);
      if (problems.length) throw new Error(fill(T.badInput, { why: problems.map((p) => `${p.zone} ${p.problem}`).join(T.listSep) }));
      const rep = buildReport(input, this.s, climate.dryBulb, { tm52: tm52Limits(), tm59b: tm59bLimits() });
      const trm = runningMeanFor(input, climate.dryBulb)!.trm;
      this.last = { rep, input, trm };
      this.show(el, rep, climate.label);
    } catch (e) {
      if (my !== this.run || this.disposed) return;
      this.climateP = null;
      this.climateFor = null;
      clear(el);
      el.append(h("p", { class: "warn", role: "alert" }, fill(T.failed, { why: e instanceof Error ? e.message : String(e) })));
    }
  }

  private show(el: HTMLElement, rep: OverheatingReport, label: string) {
    const T = ostr();
    el.append(h("p", { class: "muted small", "data-role": "source" }, fill(T.source, { source: iso(rep.source) })), refsBlock(OVERHEATING_KEYS));
    if (!rep.freeRunning) el.append(h("p", { class: "warn" }, fill(T.notFreeRunning, { mode: rep.source })));
    el.append(h("h3", {}, T.siteTitle));
    this.lines(el, siteLines(rep.site, rep.trmFrom, iso(label), T));
    el.append(h("h3", {}, T.roomsTitle));
    const th = rep.settings.thresholds;
    el.append(h("table", { class: "overheating-table" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, T.colRoom), h("th", { scope: "col" }, T.colRole), ...th.map((t) => h("th", { scope: "col" }, fill(T.colHours, { t }))))),
      h("tbody", {}, ...rep.zones.map((z) => h("tr", { "data-light": z.light },
        h("th", { scope: "row", title: T.lights[z.light] }, `${z.light === "red" ? "● " : z.light === "amber" ? "◐ " : z.light === "green" ? "○ " : ""}${z.name}`),
        h("td", {}, T.roles[z.role]),
        ...z.exposure.rows.map((r) => h("td", {}, String(r.hours))))))));
    for (const z of rep.zones) {
      const box = h("details", { class: "overheating-room" }, h("summary", {}, `${z.name}: ${T.lights[z.light]}`));
      this.lines(box, exposureLines(z, T));
      box.append(h("h4", {}, z.role === "nonDomestic" ? T.tm52Title : T.tm59aTitle));
      this.lines(box, adaptiveLines(z, T, rep.freeRunning));
      const b = tm59bLine(z, T);
      if (b) { box.append(h("h4", {}, T.tm59bTitle)); this.lines(box, [b]); }
      el.append(box);
    }
    const save = this.deps.save;
    if (save) {
      const msg = h("p", { class: "muted small", role: "status" });
      const footer = [FOOTER, `Temperatures: ${rep.source}`, `Climate: ${label}`];
      el.append(
        h("button", { type: "button", onclick: async () => { const l = await save("overheating-summary.csv", summaryCsv(rep, footer)); if (l) msg.textContent = fill(T.saved, { label: l }); } }, T.saveSummary),
        h("button", { type: "button", onclick: async () => { const x = this.last; if (!x) return; const l = await save("overheating-hourly.csv", await hourlyCsvChunked(x.input, x.trm, x.rep, footer)); if (l) msg.textContent = fill(T.saved, { label: l }); } }, T.saveHourly),
        msg);
    }
  }
}
