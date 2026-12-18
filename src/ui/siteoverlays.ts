/**
 * Site overlays of the Sun & Shadows panel: the climate file's wind rose
 * drawn on the ground around the model (viewport/windrose3d.ts), and the sun
 * path's hourly sun positions coloured by a climate value
 * (viewport/sundata.ts). Both are off by default; their settings are
 * remembered on this computer (not in the project file).
 */
import type * as THREE from "three";
import { legendRampCss, niceRange, type Legend } from "../analysis/colors";
import { bandColor, roseFor, roseLayout } from "../climate/charts/windrose";
import { PERIODS, type PeriodId } from "../climate/stats";
import type { ClimateSource } from "../climate/builtin";
import { fmt, t } from "../i18n";
import { SiteWindRose } from "../viewport/windrose3d";
import { monthRange, SUN_DATA_VARS, SunDataOverlay, sunDataHours, type SunDataHour, type SunDataVar } from "../viewport/sundata";
import type { Viewport } from "../viewport/viewport";
import { clear, h } from "./dom";
import { methodsLink } from "./methods";

const KEY = "shams.siteOverlays";

export const WIND_SCALE_MIN = 0.8, WIND_SCALE_MAX = 5, WIND_SCALE_DEFAULT = 2;

interface Settings {
  wind: boolean;
  windPeriod: PeriodId;
  windSectors: 8 | 16 | 36;
  windScale: number;
  sun: boolean;
  sunVar: SunDataVar;
  sunPeriod: "year" | "hot" | "custom";
  sunFrom: number;
  sunTo: number;
  hotT: number;
}
const DEFAULTS: Settings = {
  wind: false, windPeriod: "year", windSectors: 16, windScale: WIND_SCALE_DEFAULT,
  sun: false, sunVar: "dryBulb", sunPeriod: "year", sunFrom: 5, sunTo: 9, hotT: 28,
};

function load(): Settings {
  try {
    const s = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") } as Settings;
    if (!PERIODS.includes(s.windPeriod)) s.windPeriod = "year";
    if (![8, 16, 36].includes(s.windSectors)) s.windSectors = 16;
    if (!SUN_DATA_VARS.includes(s.sunVar)) s.sunVar = "dryBulb";
    if (!["year", "hot", "custom"].includes(s.sunPeriod)) s.sunPeriod = "year";
    s.windScale = Math.min(WIND_SCALE_MAX, Math.max(WIND_SCALE_MIN, Number(s.windScale) || WIND_SCALE_DEFAULT));
    s.sunFrom = Math.min(12, Math.max(1, Math.round(s.sunFrom) || 5));
    s.sunTo = Math.min(12, Math.max(1, Math.round(s.sunTo) || 9));
    if (!Number.isFinite(s.hotT)) s.hotT = 28;
    return s;
  } catch {
    return { ...DEFAULTS };
  }
}

export interface SiteOverlaysHost {
  vp: Viewport;
  /** The sun path's group (site centre, turned by the north angle): the data dots go in it. */
  sunPathGroup: THREE.Group;
  /** Climate file of the project's site (throws when there is none). */
  climate(): Promise<ClimateSource>;
  site(): { lat: number; lon: number; tz: number };
  north(): number;
  /** Sun-path dome radius now (the data dots sit on it). */
  domeRadius(): number;
  /** Dome radius at 100 %: the size that just encloses the model. */
  baseRadius(): number;
  /** Radius of the model's footprint around the site centre (m). */
  planRadius(): number;
  sunPathShown(): boolean;
  rerenderPanel(): void;
}

export class SiteOverlays {
  private s = load();
  readonly rose = new SiteWindRose();
  readonly dots = new SunDataOverlay();
  private legendEl: HTMLElement;
  private src: ClimateSource | null = null;
  private error: string | null = null;
  private loading = false;
  private token = 0;
  /** What the panel shows about the rose and the dots (filled by rebuild). */
  private roseInfo: { layout: ReturnType<typeof roseLayout>; rose: ReturnType<typeof roseFor> } | null = null;
  private dotInfo: { hours: SunDataHour[]; shown: number; hot: number; legend: Legend & { ticks: number[] } } | null = null;

  constructor(private host: SiteOverlaysHost) {
    host.vp.overlayRoot.add(this.rose.group);
    host.sunPathGroup.add(this.dots.group);
    this.legendEl = h("div", { class: "legend sundata-legend", hidden: true });
    host.vp.container.parentElement?.append(this.legendEl);
  }

  private save() {
    localStorage.setItem(KEY, JSON.stringify(this.s));
  }

  /** The site, the climate file, the model, the north angle, the language or the theme changed: draw again. */
  rebuild() {
    void this.rebuildNow();
  }

  private async rebuildNow() {
    const token = ++this.token;
    if (!this.s.wind && !this.s.sun) {
      this.rose.clear();
      this.dots.clear();
      this.roseInfo = null;
      this.dotInfo = null;
      this.syncVisibility();
      return;
    }
    // The climate tool keeps the file of the current site and release: this is quick after the first load.
    const first = !this.src && !this.error;
    if (first) {
      this.loading = true;
      this.refreshPanel();
    }
    try {
      const src = await this.host.climate();
      if (token !== this.token) return;
      this.src = src;
      this.error = null;
    } catch (e) {
      if (token !== this.token) return;
      this.src = null;
      this.error = (e as Error)?.message || t().siteOverlays.noClimate;
    } finally {
      if (token === this.token) this.loading = false;
    }
    const src = this.src;
    if (!src) {
      this.rose.clear();
      this.dots.clear();
      this.syncVisibility();
      this.refreshPanel();
      return;
    }
    this.drawRose(src);
    this.drawDots(src);
    this.syncVisibility();
    this.refreshPanel();
  }

  /** What the panel shows that a rebuild can change; the panel is redrawn only when it differs (never mid-drag of a slider). */
  private panelKey(): string {
    const r = this.roseInfo;
    return [this.loading, this.error, this.src?.label, r ? `${r.rose.sectors}|${r.rose.total}|${r.layout.calmPct}|${r.rose.prevailing}` : ""].join("|");
  }
  private shownKey = "";
  /** "More options" kept open across panel redraws (the panel is redrawn as the time changes). */
  private open = { wind: false, sun: false };
  private refreshPanel() {
    if (this.panelKey() !== this.shownKey) this.host.rerenderPanel();
  }

  private drawRose(src: ClimateSource) {
    if (!this.s.wind) { this.rose.clear(); this.roseInfo = null; return; }
    const rose = roseFor(src.data, { period: this.s.windPeriod, startHour: 0, endHour: 23 }, this.s.windSectors);
    const layout = roseLayout(rose);
    const R = this.windRadius();
    const r0 = Math.min(0.4 * R, Math.max(0.12 * R, this.host.planRadius()));
    const T = t().siteOverlays;
    this.rose.build(this.host.vp.sceneCentre, 0, R, r0, rose, layout, { dirs: t().climate.wind.dirs, calm: fmt(T.calm, { p: layout.calmPct.toFixed(1) }) });
    this.rose.setNorth(this.host.north());
    this.roseInfo = { rose, layout };
  }

  private windRadius() {
    return this.host.baseRadius() * this.s.windScale;
  }

  private months(): number[] {
    return this.s.sunPeriod === "year" ? monthRange(1, 12) : this.s.sunPeriod === "hot" ? monthRange(5, 9) : monthRange(this.s.sunFrom, this.s.sunTo);
  }

  private drawDots(src: ClimateSource) {
    if (!this.s.sun) { this.dots.clear(); this.dotInfo = null; return; }
    const { lat, lon, tz } = this.host.site();
    const hours = sunDataHours(this.months(), lat, lon, tz);
    const values = src.data[this.s.sunVar];
    let min = Infinity, max = -Infinity, shown = 0, hot = 0;
    const isTemp = this.s.sunVar === "dryBulb";
    for (const hr of hours) {
      const v = values[hr.record];
      if (!Number.isFinite(v)) continue;
      shown++;
      if (v < min) min = v;
      if (v > max) max = v;
      if (isTemp && v > this.s.hotT) hot++;
    }
    if (!shown) { min = 0; max = 1; }
    const nr = niceRange(min, max > min ? max : min + 1, 6);
    const legend = { min: nr.min, max: nr.max, ticks: nr.ticks, palette: "original" as const, zeroColor: null };
    this.dots.build(hours, values, legend, this.host.domeRadius(), isTemp ? (v) => v > this.s.hotT : undefined);
    this.dotInfo = { hours, shown, hot, legend };
  }

  setNorth(v: number) {
    this.rose.setNorth(v); // the dots turn with the sun path's group
  }

  /** Visibility after a toggle of the sun path or of an overlay; also widens zoom extents for a large rose. */
  syncVisibility() {
    const wind = this.s.wind && !!this.roseInfo;
    this.rose.setVisible(wind);
    const dots = this.s.sun && !!this.dotInfo && this.host.sunPathShown();
    this.dots.setVisible(dots);
    if (wind) this.host.vp.fitExtra = Math.max(this.host.vp.fitExtra, this.windRadius() * 1.2);
    this.renderLegend(dots);
    this.host.vp.requestRender();
  }

  private renderLegend(show: boolean) {
    const el = this.legendEl;
    clear(el);
    const d = this.dotInfo;
    el.hidden = !show || !d;
    if (!show || !d) return;
    const T = t().siteOverlays;
    const L = d.legend;
    const ticks = [...L.ticks].reverse();
    el.append(
      h("div", { class: "legend-title" }, T.vars[this.s.sunVar]),
      h("div", { class: "legend-sub" }, `${this.periodText()} · `, h("bdi", {}, fmt(T.dots, { n: d.shown.toLocaleString("en-US") }))),
      h("div", { class: "legend-body", dir: "ltr" },
        h("div", { class: "legend-ramp", style: `background:${legendRampCss(L)}` }),
        h("div", { class: "legend-ticks" }, ...ticks.map((v) => h("span", {}, Number.isInteger(v) ? String(v) : v.toFixed(1)))),
      ),
    );
    if (this.s.sunVar === "dryBulb") {
      el.append(h("div", { class: "legend-zero" }, h("span", { class: "swatch hot-dot" }),
        h("bdi", {}, fmt(T.hotCount, { t: String(this.s.hotT), n: d.hot.toLocaleString("en-US"), p: d.shown ? ((100 * d.hot) / d.shown).toFixed(0) : "0" }))));
    }
  }

  private periodText() {
    const T = t().siteOverlays, S = t();
    if (this.s.sunPeriod !== "custom") return T.sunPeriods[this.s.sunPeriod];
    return `${S.months[this.s.sunFrom - 1]}–${S.months[this.s.sunTo - 1]}`;
  }

  /** Language or theme changed: labels are canvas text. */
  refreshText() {
    this.rebuild();
  }

  // ---------------------------------------------------------------- panel

  renderPanel(el: HTMLElement) {
    const S = t(), T = S.siteOverlays;
    this.shownKey = this.panelKey();
    const set = (patch: Partial<Settings>) => {
      Object.assign(this.s, patch);
      this.save();
      this.rebuild();
      this.host.rerenderPanel();
    };
    const status = () =>
      this.loading ? h("p", { class: "muted small" }, T.loading) : this.error ? h("p", { class: "warn small" }, this.error) : null;

    // Wind rose
    const wind = h("section", { class: "site-overlay" }, h("h3", {}, T.windTitle),
      toggle(T.windShow, this.s.wind, (v) => set({ wind: v })));
    if (this.s.wind) {
      const label = (p: PeriodId) => (p.startsWith("m") ? S.months[Number(p.slice(1)) - 1] : S.climate.periods[p as keyof typeof S.climate.periods]);
      wind.append(
        h("label", { class: "field" }, T.period, h("select", {
          onchange: (e: Event) => set({ windPeriod: (e.target as HTMLSelectElement).value as PeriodId }),
        }, ...PERIODS.map((p) => h("option", { value: p, selected: this.s.windPeriod === p }, label(p))))),
        this.sizeRow(),
      );
      const st = status();
      if (st) wind.append(st);
      const info = this.roseInfo;
      if (info) {
        const { rose, layout } = info;
        const nb = rose.limits.length - 1, lim = rose.limits;
        const rows: HTMLElement[] = [];
        for (let b = nb - 1; b >= 0; b--) {
          const range = lim[b + 1] === Infinity ? `≥ ${lim[b]}` : `${lim[b]}–${lim[b + 1]}`;
          rows.push(h("tr", {}, h("th", {}, h("span", { class: "band-swatch", style: `background:${bandColor(b, nb, false)}` }), h("bdi", { dir: "ltr" }, range), ` ${S.climate.wind.ms}`),
            h("td", {}, h("bdi", { dir: "ltr" }, `${layout.bandTotalPct[b].toFixed(1)} %`))));
        }
        rows.push(h("tr", {}, h("th", {}, h("span", { class: "band-swatch calm" }), fmt(S.climate.wind.calmBelow, { v: rose.calmThreshold.toFixed(1) })),
          h("td", {}, h("bdi", { dir: "ltr" }, `${layout.calmPct.toFixed(1)} %`))));
        const dirs = S.climate.wind.dirs;
        const prevDeg = (rose.prevailing * 360) / rose.sectors;
        wind.append(
          h("table", { class: "kv wind-bands" }, ...rows),
          h("p", { class: "small" }, fmt(T.prevailing, { d: `${dirs[Math.round((prevDeg / 360) * 16) % 16]} (${prevDeg.toFixed(0)}°)` }), " · ",
            h("bdi", {}, fmt(T.hours, { n: rose.total.toLocaleString("en-US") }))),
        );
      }
      wind.append(h("details", { open: this.open.wind, ontoggle: (e: Event) => (this.open.wind = (e.target as HTMLDetailsElement).open) }, h("summary", {}, T.more),
        h("label", { class: "field" }, T.sectors, h("select", {
          onchange: (e: Event) => set({ windSectors: Number((e.target as HTMLSelectElement).value) as 8 | 16 | 36 }),
        }, ...[8, 16, 36].map((n) => h("option", { value: String(n), selected: this.s.windSectors === n }, String(n))))),
        h("p", { class: "muted small" }, T.windNote),
      ), methodsLink("siteWindRose"));
    }
    el.append(wind);

    // Climate on the sun path
    const sun = h("section", { class: "site-overlay" }, h("h3", {}, T.sunTitle),
      toggle(T.sunShow, this.s.sun, (v) => set({ sun: v })));
    if (this.s.sun) {
      sun.append(
        h("label", { class: "field stack" }, T.variable, h("select", {
          onchange: (e: Event) => set({ sunVar: (e.target as HTMLSelectElement).value as SunDataVar }),
        }, ...SUN_DATA_VARS.map((v) => h("option", { value: v, selected: this.s.sunVar === v }, T.vars[v])))),
        h("label", { class: "field" }, T.period, h("select", {
          onchange: (e: Event) => set({ sunPeriod: (e.target as HTMLSelectElement).value as Settings["sunPeriod"] }),
        }, ...(["year", "hot", "custom"] as const).map((p) => h("option", { value: p, selected: this.s.sunPeriod === p }, T.sunPeriods[p])))),
      );
      if (this.s.sunPeriod === "custom") {
        const monthSel = (key: "sunFrom" | "sunTo") => h("select", {
          onchange: (e: Event) => set({ [key]: Number((e.target as HTMLSelectElement).value) } as Partial<Settings>),
        }, ...S.months.map((m, i) => h("option", { value: String(i + 1), selected: this.s[key] === i + 1 }, m)));
        sun.append(h("div", { class: "field" }, h("span", {}, T.from), monthSel("sunFrom")), h("div", { class: "field" }, h("span", {}, T.to), monthSel("sunTo")));
      }
      const st = status();
      if (st) sun.append(st);
      if (!this.host.sunPathShown()) sun.append(h("p", { class: "warn small" }, T.needSunPath));
      const adv = h("details", { open: this.open.sun, ontoggle: (e: Event) => (this.open.sun = (e.target as HTMLDetailsElement).open) }, h("summary", {}, T.more));
      if (this.s.sunVar === "dryBulb") {
        adv.append(h("label", { class: "field" }, `${T.hot} (°C)`, h("input", {
          type: "number", class: "num", step: "0.5", min: "0", max: "50", value: String(this.s.hotT), title: T.hotHint,
          onchange: (e: Event) => {
            const v = Number((e.target as HTMLInputElement).value);
            if (Number.isFinite(v)) set({ hotT: Math.min(50, Math.max(0, v)) });
          },
        })), h("p", { class: "muted small" }, T.hotHint));
      }
      adv.append(h("p", { class: "muted small" }, T.sunNote));
      sun.append(adv, methodsLink("sunData"));
    }
    el.append(sun);
  }

  private sizeRow(): HTMLElement {
    const T = t().siteOverlays;
    const pct = (v: number) => `${Math.round(v * 100)} %`;
    const out = h("span", { class: "small" }, pct(this.s.windScale / WIND_SCALE_DEFAULT));
    let frame = 0;
    const apply = (v: number) => {
      this.s.windScale = v;
      this.save();
      out.textContent = pct(v / WIND_SCALE_DEFAULT);
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (this.src) {
          this.drawRose(this.src);
          this.syncVisibility();
        }
      });
    };
    const slider = h("input", {
      type: "range", min: String(WIND_SCALE_MIN), max: String(WIND_SCALE_MAX), step: "0.05", value: String(this.s.windScale), class: "slider", "aria-label": T.size,
      oninput: (e: Event) => apply(Number((e.target as HTMLInputElement).value)),
    }) as HTMLInputElement;
    const fit = h("button", { class: "btn", title: T.fitHint, onclick: () => { slider.value = String(WIND_SCALE_DEFAULT); apply(WIND_SCALE_DEFAULT); } }, T.fit);
    return h("div", { class: "field" }, h("label", {}, T.size, " ", out), h("div", { class: "row-buttons" }, slider, fit));
  }
}

function toggle(label: string, value: boolean, set: (v: boolean) => void) {
  return h("label", { class: "toggle" }, h("input", { type: "checkbox", checked: value, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }), label);
}
