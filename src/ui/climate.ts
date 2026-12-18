/**
 * Climate charts tool (rail item "climate"): an overlay over the 3D view with
 * chart tabs and the chart canvas, and the chart's filters in the right
 * panel. The 3D viewport keeps running underneath and the time bar keeps
 * working; leaving the tool removes the overlay.
 */
import { fmt, lang, onLang, t } from "../i18n";
import { climateLabelFor } from "../climate/epw";
import { onTheme, theme } from "../theme";
import {
  ALL_HOURS, CHART_KINDS, DEFAULT_PMV, GIVONI_ZONES, PERIODS, ZONE_STYLE,
  climateKey, drawChart, ClimateMissingError, loadBuiltinClimate, pmvAshrae55, psychroHours, STILL_AIR, sensationIndex, zoneRgb,
  type ChartKind, type ChartOptions, type ClimateSource, type ColorBy, type GivoniZoneId, type HourFilter, type PeriodId, type PmvInput,
} from "../climate";
import { rgbToHex } from "../analysis/colors";
import { clear, h } from "./dom";
import { methodsLink } from "./methods";

const KEY = "shams.climate";

export class ClimateTool {
  private active = false;
  private tab: ChartKind = "windrose";
  private filter: HourFilter = { ...ALL_HOURS };
  private sectors = 16;
  private colorBy: ColorBy = "month";
  private zones = new Set<GivoniZoneId>(GIVONI_ZONES);
  private pmvIn: PmvInput = { ...DEFAULT_PMV };
  private acc: 80 | 90 = 80;
  private src: ClimateSource | null = null;
  /** Site the loaded data belongs to. */
  private srcSite: string | null = null;
  private loading = false;
  private error: string | null = null;
  private overlay: HTMLElement;
  private tabsEl: HTMLElement;
  private canvas: HTMLCanvasElement;
  private msg: HTMLElement;
  private ro: ResizeObserver | null = null;
  private pmvOut: HTMLElement | null = null;
  private raf = 0;

  constructor(
    host: HTMLElement,
    private getSiteId: () => string,
    private rerenderPanel: () => void,
    /** Climate release of the open project (null/undefined = the newest installed). */
    private getRelease: () => string | null | undefined = () => undefined,
  ) {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || "{}");
      if (CHART_KINDS.includes(s.tab)) this.tab = s.tab;
    } catch { /* defaults */ }
    this.tabsEl = h("div", { class: "climate-tabs", role: "tablist" });
    this.canvas = h("canvas", { class: "climate-canvas" });
    this.msg = h("div", { class: "climate-msg", hidden: true });
    this.overlay = h("section", { class: "climate-view", hidden: true }, this.tabsEl, h("div", { class: "climate-chart" }, this.canvas, this.msg));
    host.append(this.overlay);
    onTheme(() => this.active && this.draw());
    onLang(() => {
      if (!this.active) return;
      this.renderTabs();
      this.draw();
    });
  }

  /** Release name of the data on screen (for the result header). */
  get sourceLabel(): string | null {
    return this.src?.label ?? null;
  }

  setActive(on: boolean) {
    if (on === this.active) return;
    this.active = on;
    this.overlay.hidden = !on;
    if (on) {
      this.renderTabs();
      this.ro ??= new ResizeObserver(() => this.schedule());
      this.ro.observe(this.overlay);
      void this.ensureData();
      this.schedule();
    } else this.ro?.disconnect();
  }

  /** Which file the charts need now: site and release. */
  private wantKey(): string {
    // Includes the project's future weather file, if any: switching it reloads the charts.
    return climateKey(this.getSiteId(), this.getRelease() ?? undefined);
  }

  private async ensureData() {
    if (this.src || this.loading) return;
    const site = this.getSiteId();
    const key = this.wantKey();
    this.loading = true;
    this.error = null;
    this.schedule();
    try {
      const src = await loadBuiltinClimate(site, this.getRelease() ?? undefined);
      // The site (or release) changed while loading: that file is no longer wanted.
      if (key === this.wantKey()) {
        this.src = src;
        this.srcSite = key;
      }
    } catch (e) {
      if (key === this.wantKey()) {
        this.error = (e as Error)?.message ?? String(e);
        this.errorIsMissing = e instanceof ClimateMissingError;
      }
    } finally {
      this.loading = false;
      if (!this.src && !this.error && this.active) void this.ensureData();
      this.rerenderPanel();
      this.schedule();
    }
  }

  private errorIsMissing = false;
  /** "Climate data for X is not installed yet." as it is; other failures get the "could not be loaded" prefix. */
  private errorText(): string {
    return this.errorIsMissing ? this.error ?? "" : fmt(t().climate.loadFailed, { e: this.error ?? "" });
  }

  /** The site or the climate file changed: drop the data (and load the new file). Nothing happens if the file is the same. */
  reset() {
    if (this.src && this.srcSite === this.wantKey()) return;
    this.src = null;
    this.srcSite = null;
    this.error = null;
    if (this.active) {
      void this.ensureData();
      this.rerenderPanel();
      this.schedule();
    }
  }

  /** Climate data for an export: loads the file of the current site if needed. */
  async source(): Promise<ClimateSource> {
    if (this.src && this.srcSite === this.wantKey()) return this.src;
    const site = this.getSiteId();
    const key = this.wantKey();
    const src = await loadBuiltinClimate(site, this.getRelease() ?? undefined);
    if (key === this.wantKey()) {
      this.src = src;
      this.srcSite = key;
    }
    return src;
  }

  /** Size of the chart on screen, CSS pixels (export "Screen" presets). */
  viewSize(): { w: number; h: number } {
    const box = this.canvas.parentElement!.getBoundingClientRect();
    if (box.width >= 16 && box.height >= 16) return { w: Math.floor(box.width), h: Math.floor(box.height) };
    return { w: 1100, h: 760 };
  }

  /** Current chart settings, as passed to renderChart (Export can reuse them). */
  options(): ChartOptions {
    return {
      source: this.src ?? undefined, filter: { ...this.filter }, sectors: this.sectors, colorBy: this.colorBy,
      zones: GIVONI_ZONES.filter((z) => this.zones.has(z)), pmv: { ...this.pmvIn }, acceptability: this.acc, lang: lang(),
    };
  }
  get kind(): ChartKind {
    return this.tab;
  }

  private renderTabs() {
    const T = t().climate;
    clear(this.tabsEl);
    for (const k of CHART_KINDS) {
      this.tabsEl.append(h("button", {
        class: `climate-tab${k === this.tab ? " active" : ""}`, role: "tab", "aria-selected": String(k === this.tab),
        onclick: () => {
          this.tab = k;
          localStorage.setItem(KEY, JSON.stringify({ tab: k }));
          this.renderTabs();
          this.rerenderPanel();
          this.schedule();
        },
      }, T.tabs[k]));
    }
  }

  private schedule() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => {
      this.raf = 0;
      this.draw();
    });
  }

  private draw() {
    if (!this.active) return;
    const T = t().climate;
    const box = this.canvas.parentElement!.getBoundingClientRect();
    const W = Math.max(1, Math.floor(box.width)), H = Math.max(1, Math.floor(box.height));
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(W * dpr);
    this.canvas.height = Math.round(H * dpr);
    this.canvas.style.width = `${W}px`;
    this.canvas.style.height = `${H}px`;
    const g = this.canvas.getContext("2d")!;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.msg.hidden = true;
    if (!this.src) {
      this.msg.hidden = false;
      this.msg.textContent = this.error ? this.errorText() : T.loading;
      return;
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawChart(g, this.tab, this.options(), W, H, theme());
    this.canvas.setAttribute("aria-label", `${T.tabs[this.tab]} · ${this.src.label}`);
  }

  // ---------------------------------------------------------------- panel

  renderPanel(el: HTMLElement) {
    const S = t(), T = S.climate;
    this.pmvOut = null;
    const outer = el;
    el = h("div", { class: "climate-panel" });
    outer.append(el);
    el.append(
      h("label", { class: "field" }, T.chart, h("select", {
        onchange: (e: Event) => {
          this.tab = (e.target as HTMLSelectElement).value as ChartKind;
          localStorage.setItem(KEY, JSON.stringify({ tab: this.tab }));
          this.renderTabs();
          this.rerenderPanel();
          this.schedule();
        },
      }, ...CHART_KINDS.map((k) => h("option", { value: k, selected: k === this.tab }, T.tabs[k])))),
    );
    if (this.error) el.append(h("p", { class: "error" }, this.errorText()));
    else if (!this.src) el.append(h("p", { class: "muted" }, T.loading));
    else el.append(h("p", { class: "muted small" }, `${T.data}: `, h("bdi", { dir: "ltr" }, climateLabelFor(this.src.label, lang()))));

    if (this.tab === "windrose" || this.tab === "psychro") this.filterFields(el);
    if (this.tab === "windrose") {
      el.append(h("label", { class: "field" }, T.wind.sectors, h("select", {
        onchange: (e: Event) => { this.sectors = Number((e.target as HTMLSelectElement).value); this.schedule(); },
      }, ...[8, 16, 36].map((n) => h("option", { value: String(n), selected: this.sectors === n }, String(n))))));
    }
    if (this.tab === "psychro") this.psychroFields(el);
    if (this.tab === "comfort") this.comfortFields(el);
    el.append(h("p", { class: "muted small" }, T.exportNote), methodsLink(this.tab));
  }

  private filterFields(el: HTMLElement) {
    const S = t(), T = S.climate;
    const f = this.filter;
    const label = (p: PeriodId) => (p.startsWith("m") ? S.months[Number(p.slice(1)) - 1] : T.periods[p as keyof typeof T.periods]);
    const hourSel = (key: "startHour" | "endHour") => h("select", {
      class: "num", onchange: (e: Event) => { f[key] = Number((e.target as HTMLSelectElement).value); this.rerenderPanel(); this.schedule(); },
    }, ...Array.from({ length: 24 }, (_, i) => h("option", { value: String(i), selected: f[key] === i }, String(i).padStart(2, "0"))));
    el.append(
      h("label", { class: "field" }, T.period, h("select", {
        onchange: (e: Event) => { f.period = (e.target as HTMLSelectElement).value as PeriodId; this.rerenderPanel(); this.schedule(); },
      }, ...PERIODS.map((p) => h("option", { value: p, selected: f.period === p }, label(p))))),
      h("div", { class: "field" }, h("span", {}, T.hours), h("span", { class: "pair", dir: "ltr" }, hourSel("startHour"), "–", hourSel("endHour"))),
      h("p", { class: "muted small" }, T.hourNote),
    );
  }

  private psychroFields(el: HTMLElement) {
    const T = t().climate.psy;
    el.append(h("label", { class: "field stack" }, T.colorBy, h("select", {
      onchange: (e: Event) => { this.colorBy = (e.target as HTMLSelectElement).value as ColorBy; this.schedule(); },
    }, ...(["month", "hour", "rh", "ghi", "windSpeed", "none"] as ColorBy[]).map((k) => h("option", { value: k, selected: this.colorBy === k }, T.by[k])))));
    el.append(h("h3", {}, T.zones), h("p", { class: "muted small" }, T.zonesSub));
    const hrs = this.src ? psychroHours(this.src, this.options()) : null;
    const dark = theme() === "dark";
    for (const z of GIVONI_ZONES) {
      const n = hrs ? (z === "comfort" ? hrs.comfort : hrs.strategy[z]) : null;
      const color = rgbToHex(zoneRgb(z, dark));
      el.append(h("label", { class: "toggle zone-toggle" },
        h("input", {
          type: "checkbox", checked: this.zones.has(z),
          onchange: (e: Event) => {
            if ((e.target as HTMLInputElement).checked) this.zones.add(z); else this.zones.delete(z);
            this.rerenderPanel();
            this.schedule();
          },
        }),
        h("span", { class: "zone-swatch", style: `border-color:${color};${ZONE_STYLE[z].dash ? "border-style:dashed;" : ""}` }, String(GIVONI_ZONES.indexOf(z) + 1)),
        h("span", { class: "zone-name" }, T.zone[z]),
        n == null ? null : h("bdi", { class: "zone-hours", dir: "ltr" }, n.toLocaleString("en-US")),
      ));
    }
    if (hrs) {
      el.append(h("table", { class: "kv" },
        row(T.covered, `${hrs.covered.toLocaleString("en-US")} / ${hrs.total.toLocaleString("en-US")}`),
        row(T.outside.heating, hrs.outside.heating.toLocaleString("en-US")),
        row(T.outside.cooling, hrs.outside.cooling.toLocaleString("en-US")),
        row(T.outside.dry, hrs.outside.dry.toLocaleString("en-US")),
      ));
    }
    el.append(h("p", { class: "muted small" }, T.note));
  }

  private comfortFields(el: HTMLElement) {
    const T = t().climate.comfort;
    const p = this.pmvIn;
    const num = (label: string, key: keyof PmvInput, min: number, max: number, step: number, hint?: string) => h("label", { class: "field" }, label,
      h("input", {
        type: "number", class: "num", min: String(min), max: String(max), step: String(step), value: String(p[key]), title: hint ?? "",
        oninput: (e: Event) => {
          const v = Number((e.target as HTMLInputElement).value);
          if (Number.isFinite(v)) { p[key] = Math.min(max, Math.max(min, v)); this.updatePmv(); this.schedule(); }
        },
      }));
    const preset = (label: string, key: "met" | "clo", table: Record<string, string>) => {
      const cur = Object.keys(table).find((k) => Math.abs(Number(k) - p[key]) < 1e-6);
      return h("label", { class: "field stack" }, label, h("select", {
        onchange: (e: Event) => { p[key] = Number((e.target as HTMLSelectElement).value); this.updatePmv(); this.schedule(); },
      }, ...Object.entries(table).map(([v, name]) => h("option", { value: v, selected: v === cur }, `${name} · ${v} ${key}`))));
    };
    el.append(
      h("h3", {}, T.pmvTitle),
      num(T.ta, "ta", 0, 50, 0.5),
      num(T.tr, "tr", 0, 60, 0.5, T.trHint),
      num(T.vel, "vel", 0, 2, 0.05),
      num(T.rh, "rh", 0, 100, 5),
      preset(T.met, "met", T.mets),
      preset(T.clo, "clo", T.clos),
    );
    this.pmvOut = h("div", { class: "pmv-out" });
    el.append(this.pmvOut);
    this.updatePmv();
    el.append(
      h("h3", {}, T.adaptiveTitle),
      h("label", { class: "field" }, T.accept, h("select", {
        onchange: (e: Event) => { this.acc = Number((e.target as HTMLSelectElement).value) as 80 | 90; this.schedule(); },
      }, h("option", { value: "80", selected: this.acc === 80 }, T.a80), h("option", { value: "90", selected: this.acc === 90 }, T.a90))),
      h("p", { class: "muted small" }, T.adaptiveNote),
    );
  }

  private updatePmv() {
    const el = this.pmvOut;
    if (!el) return;
    const T = t().climate.comfort;
    const r = pmvAshrae55(this.pmvIn);
    clear(el);
    el.append(
      h("table", { class: "kv" },
        row(T.pmv, `${r.pmv >= 0 ? "+" : ""}${r.pmv.toFixed(2)}`),
        row(T.ppd, `${r.ppd.toFixed(0)} %`),
        ...(this.pmvIn.vel > STILL_AIR ? [row(T.ce, `${r.ce.toFixed(1)} K`)] : []),
      ),
      h("p", { class: "small" }, `${T.sensation[sensationIndex(r.pmv) + 3]}. ${T.goal}`),
    );
    if (this.pmvIn.vel > STILL_AIR) el.append(h("p", { class: "muted small" }, T.ceNote));
    if (!r.inRange) el.append(h("p", { class: "warn" }, this.pmvIn.vel > STILL_AIR ? T.outOfRange55 : T.outOfRange));
  }
}

function row(k: string, v: string) {
  return h("tr", {}, h("th", {}, k), h("td", {}, h("bdi", { dir: "ltr" }, v)));
}
