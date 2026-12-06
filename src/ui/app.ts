/**
 * Application shell: top bar, left analysis rail, right context panel,
 * viewport overlays and the shared date/time bar. Plain DOM, no framework.
 */
import * as THREE from "three";
import { fmt, lang, onLang, setLang, t } from "../i18n";
import { applyPlacement, importFile, type ImportedModel, type Units } from "../import/importer";
import { DEFAULT_SITE, SITES, type Site } from "../site";
import { sunTimes } from "../solar/noaa";
import { dayOfYear, fromDayOfYear, hhmm, REF_YEAR, sunAt, toModelAxes, type Moment, type SunState } from "../solar/time";
import type { NavScheme } from "../viewport/navigation";
import { SunPath } from "../viewport/sunpath";
import { Viewport, type ViewName } from "../viewport/viewport";
import { clear, h } from "./dom";
import { classifyGpu, shortGpuName } from "./gpu";

type RailId = "model" | "site" | "sun" | "sunHours" | "radiation" | "daylight" | "climate" | "ventilation" | "export";
const RAIL: { id: RailId; icon: string; ready: boolean }[] = [
  { id: "model", icon: "▦", ready: true },
  { id: "site", icon: "⌖", ready: true },
  { id: "sun", icon: "☀", ready: true },
  { id: "sunHours", icon: "◷", ready: false },
  { id: "radiation", icon: "▤", ready: false },
  { id: "daylight", icon: "◐", ready: false },
  { id: "climate", icon: "◎", ready: false },
  { id: "ventilation", icon: "≋", ready: false },
  { id: "export", icon: "⇩", ready: false },
];

interface State {
  site: Site;
  north: number;
  moment: Moment;
  rail: RailId;
  showSunPath: boolean;
  showShadows: boolean;
  playing: boolean;
  model: ImportedModel | null;
  busy: string | null;
  error: string | null;
}

export class App {
  private s: State = {
    site: DEFAULT_SITE,
    north: Number(localStorage.getItem("shams.north") ?? 0) || 0,
    moment: { month: 6, day: 21, minutes: 10 * 60 },
    rail: "sun",
    showSunPath: true,
    showShadows: true,
    playing: false,
    model: null,
    busy: null,
    error: null,
  };
  private vp: Viewport;
  private sunPath: SunPath;
  private sun!: SunState;
  private els: Record<string, HTMLElement> = {};
  private gpu = "";

  constructor(root: HTMLElement) {
    root.classList.add("app");
    const viewHost = h("div", { class: "viewport" });
    this.els.view = h("main", { class: "view" }, viewHost);
    this.els.top = h("header", { class: "topbar" });
    this.els.rail = h("nav", { class: "rail" });
    this.els.panel = h("aside", { class: "panel" });
    this.els.time = h("footer", { class: "timebar" });
    root.append(this.els.top, this.els.rail, this.els.view, this.els.panel, this.els.time);

    this.vp = new Viewport(viewHost);
    this.sunPath = new SunPath({ ...this.siteOpts(), labels: t().compass });
    this.vp.overlayRoot.add(this.sunPath.group);
    this.gpu = this.vp.gpuName();

    // Overlays inside the viewport.
    this.els.viewbar = h("div", { class: "viewbar" });
    this.els.north = h("div", { class: "north-arrow", title: "N" });
    this.els.north.innerHTML = `<svg viewBox="0 0 40 40" width="40" height="40"><circle cx="20" cy="20" r="18" fill="rgba(255,255,255,.85)" stroke="#3b4250"/><path d="M20 5 L26 24 L20 20 L14 24 Z" fill="#1d2430"/><text x="20" y="35" text-anchor="middle" font-size="9" font-weight="700" fill="#1d2430">N</text></svg>`;
    this.els.banner = h("div", { class: "banner", hidden: true });
    this.els.header = h("div", { class: "result-header" });
    this.els.drop = h("div", { class: "dropzone", hidden: true });
    this.els.view.append(this.els.viewbar, this.els.north, this.els.banner, this.els.header, this.els.drop);
    this.els.fileInput = h("input", { type: "file", accept: ".obj,.3dm", hidden: true, onchange: (e: Event) => this.onFile(e) });
    root.append(this.els.fileInput);

    this.vp.onRender(() => this.updateNorthArrow());
    this.bindDrop();
    this.bindKeys();
    onLang(() => {
      this.sunPath.build(this.vp.sceneCentre, this.domeRadius(), { labels: t().compass });
      this.renderChrome();
      this.vp.requestRender();
    });

    this.rebuildSunPath();
    this.updateSun();
    this.renderChrome();
    this.checkGpu();
  }

  // ---------------------------------------------------------------- state helpers

  private siteOpts() {
    return { lat: this.s.site.lat, lon: this.s.site.lon, tz: this.s.site.tz };
  }

  private domeRadius() {
    return Math.max(this.vp.sceneRadius * 1.15, 8);
  }

  private rebuildSunPath() {
    this.sunPath.build(this.vp.sceneCentre, this.domeRadius(), { ...this.siteOpts(), labels: t().compass });
    this.sunPath.setNorth(this.s.north);
    this.sunPath.setVisible(this.s.showSunPath);
    this.vp.fitExtra = this.s.showSunPath ? this.domeRadius() * 1.3 : 0;
    // Sun path is a reference, not part of the shadow scene.
    this.sunPath.group.traverse((o) => (o.castShadow = false));
  }

  private updateSun() {
    const { lat, lon, tz } = this.s.site;
    this.sun = sunAt(this.s.moment, lat, lon, tz);
    this.sunPath.setSun(this.sun.altitude, this.sun.azimuth);
    const v = toModelAxes(this.sun.vector, this.s.north);
    this.vp.setSunDirection(this.sun.up ? new THREE.Vector3(...v) : null);
    this.renderTimeReadout();
    this.renderHeader();
    if (this.s.rail === "sun") this.renderPanel();
  }

  private setMoment(m: Partial<Moment>) {
    Object.assign(this.s.moment, m);
    this.updateSun();
  }

  // ---------------------------------------------------------------- chrome

  private renderChrome() {
    this.renderTop();
    this.renderRail();
    this.renderPanel();
    this.renderTimebar();
    this.renderViewbar();
    this.renderHeader();
    this.checkGpu();
  }

  private renderTop() {
    const T = t();
    const el = this.els.top;
    clear(el);
    const scheme = h("select", { onchange: (e: Event) => this.vp.setScheme((e.target as HTMLSelectElement).value as NavScheme), title: T.nav.scheme });
    for (const id of ["rhino", "sketchup", "revit"] as NavScheme[]) {
      scheme.append(h("option", { value: id, selected: this.vp.nav.currentScheme === id }, T.nav[id]));
    }
    el.append(
      h("div", { class: "brand" }, h("span", { class: "logo" }, "☀"), h("b", {}, T.appName), h("span", { class: "brand-ar" }, lang() === "ar" ? "Shams" : "شمس")),
      h("button", { class: "btn primary", onclick: () => this.els.fileInput.click() }, T.open),
      h("div", { class: "spacer" }),
      h("label", { class: "inline" }, T.nav.scheme, scheme),
      h("button", { class: "btn", onclick: () => setLang(lang() === "ar" ? "en" : "ar") }, T.lang),
    );
  }

  private renderRail() {
    const T = t();
    const el = this.els.rail;
    clear(el);
    for (const r of RAIL) {
      el.append(
        h(
          "button",
          {
            class: `rail-btn${this.s.rail === r.id ? " active" : ""}${r.ready ? "" : " later"}`,
            onclick: () => {
              this.s.rail = r.id;
              this.renderRail();
              this.renderPanel();
              this.renderHeader();
            },
            title: T.rail[r.id],
          },
          h("span", { class: "rail-icon" }, r.icon),
          h("span", { class: "rail-label" }, T.rail[r.id]),
        ),
      );
    }
  }

  private renderViewbar() {
    const T = t();
    const el = this.els.viewbar;
    clear(el);
    const b = (label: string, f: () => void, key?: string) => h("button", { class: "vbtn", onclick: f, title: key ? `${label} (${key})` : label }, label);
    const view = (name: ViewName) => () => this.vp.setView(name);
    el.append(
      b(T.views.top, view("top"), "1"),
      b(T.views.north, view("north"), "2"),
      b(T.views.east, view("east"), "3"),
      b(T.views.south, view("south"), "4"),
      b(T.views.west, view("west"), "5"),
      b(T.views.iso, view("isoSW"), "6"),
      b(T.views.persp, view("persp"), "0"),
      h("span", { class: "sep" }),
      b(T.views.ortho, () => this.vp.setProjection(!this.vp.isOrtho), "P"),
      b(T.views.fit, () => this.vp.fit(), "F"),
      b(T.views.fromSun, () => this.viewFromSun(), "S"),
    );
  }

  private viewFromSun() {
    if (!this.sun.up) return;
    this.vp.lookFrom(new THREE.Vector3(...toModelAxes(this.sun.vector, this.s.north)), true);
  }

  /** Result header: what the viewport shows, for which place and time. */
  private renderHeader() {
    const T = t();
    const m = this.s.moment;
    const name = this.s.site.name[lang()];
    clear(this.els.header);
    this.els.header.append(
      h("b", {}, T.rail[this.s.rail]),
      ` · ${name} · ${m.day} ${T.months[m.month - 1]} · ${hhmm(m.minutes / 60)}`,
    );
  }

  private renderPanel() {
    const el = this.els.panel;
    clear(el);
    const T = t();
    el.append(h("h2", {}, T.rail[this.s.rail]));
    if (this.s.rail === "model") this.panelModel(el);
    else if (this.s.rail === "site") this.panelSite(el);
    else if (this.s.rail === "sun") this.panelSun(el);
    else el.append(h("p", { class: "muted" }, T.comingSoon));
  }

  private panelModel(el: HTMLElement) {
    const T = t();
    el.append(h("button", { class: "btn primary wide", onclick: () => this.els.fileInput.click() }, T.open));
    if (this.s.busy) el.append(h("p", { class: "muted" }, this.s.busy));
    if (this.s.error) el.append(h("p", { class: "error" }, this.s.error));
    const m = this.s.model;
    if (!m) {
      el.append(h("p", { class: "muted" }, T.openHint));
      return;
    }
    const r = m.report;
    const rows: [string, string][] = [
      [T.report.size, r.size.map((v) => v.toFixed(v < 10 ? 2 : 1)).join(" × ") + " m"],
      [T.report.triangles, r.triangles.toLocaleString()],
      [T.report.layers, String(r.layers.length)],
    ];
    el.append(h("h3", {}, T.report.title), h("p", { class: "file" }, r.fileName), table(rows));

    const units = h("select", {
      onchange: (e: Event) => {
        r.units = (e.target as HTMLSelectElement).value as Units;
        r.unitsGuessed = false;
        this.replaceModelPlacement();
      },
    });
    for (const u of ["mm", "cm", "m", "in", "ft"] as Units[]) units.append(h("option", { value: u, selected: r.units === u }, u));
    const up = h("select", {
      onchange: (e: Event) => {
        r.upAxis = (e.target as HTMLSelectElement).value as "y" | "z";
        this.replaceModelPlacement();
      },
    });
    for (const a of ["y", "z"]) up.append(h("option", { value: a, selected: r.upAxis === a }, a.toUpperCase()));
    el.append(h("label", { class: "field" }, T.units, units), h("label", { class: "field" }, T.upAxis, up));

    const warn: string[] = [];
    if (r.size[2] > 300 || (r.size[2] > 0 && r.size[2] < 1.5)) warn.push(fmt(T.report.unitWarn, { h: r.size[2].toFixed(1) }));
    if (r.skippedNoMesh) warn.push(fmt(T.report.noMesh, { n: r.skippedNoMesh }));
    for (const w of r.warnings) {
      if (w.startsWith("degenerate:")) warn.push(`${T.report.meshesFixed}: ${w.split(":")[1]}`);
      else if (w !== "edgesOff") warn.push(w);
    }
    if (Math.hypot(...r.shift) > 1) warn.push(T.report.recentred);
    for (const w of warn) el.append(h("p", { class: "warn" }, w));
  }

  private panelSite(el: HTMLElement) {
    const T = t();
    const city = h("select", {
      onchange: (e: Event) => {
        this.s.site = SITES.find((x) => x.id === (e.target as HTMLSelectElement).value) ?? DEFAULT_SITE;
        this.rebuildSunPath();
        this.updateSun();
        this.renderPanel();
      },
    });
    for (const s of SITES) city.append(h("option", { value: s.id, selected: s.id === this.s.site.id }, s.name[lang()]));
    const north = h("input", {
      type: "number", step: "1", min: "-360", max: "360", value: String(this.s.north),
      oninput: (e: Event) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (!Number.isFinite(v)) return;
        this.s.north = v;
        localStorage.setItem("shams.north", String(v));
        this.sunPath.setNorth(v);
        this.updateSun();
      },
    });
    const s = this.s.site;
    el.append(
      h("label", { class: "field" }, T.site.city, city),
      h("label", { class: "field" }, T.site.north, north),
      table([
        [T.site.lat, `${s.lat.toFixed(4)}°`],
        [T.site.lon, `${s.lon.toFixed(4)}°`],
        [T.site.tz, `UTC+${s.tz}`],
        [T.site.climate, s.climateRelease ? `ERA5 ${s.climateRelease}` : "—"],
      ]),
    );
  }

  private panelSun(el: HTMLElement) {
    const T = t();
    const st = sunTimes(REF_YEAR, this.s.moment.month, this.s.moment.day, this.s.site.lat, this.s.site.lon, this.s.site.tz);
    el.append(
      toggle(T.sunpath.show, this.s.showSunPath, (v) => {
        this.s.showSunPath = v;
        this.sunPath.setVisible(v);
        this.vp.fitExtra = v ? this.domeRadius() * 1.3 : 0;
        this.vp.requestRender();
      }),
      toggle(T.sunpath.shadows, this.s.showShadows, (v) => {
        this.s.showShadows = v;
        this.vp.setShadows(v);
      }),
      table([
        [T.time.alt, `${this.sun.altitude.toFixed(1)}°`],
        [T.time.az, `${this.sun.azimuth.toFixed(1)}°`],
        [T.time.sunrise, hhmm(st.sunrise)],
        [T.time.noon, hhmm(st.solarNoon)],
        [T.time.sunset, hhmm(st.sunset)],
      ]),
      h("button", { class: "btn wide", disabled: !this.sun.up, onclick: () => this.viewFromSun() }, T.views.fromSun),
    );
  }

  private renderTimebar() {
    const T = t();
    const el = this.els.time;
    clear(el);
    const m = this.s.moment;
    const date = h("input", {
      type: "range", min: "0", max: "364", step: "1", value: String(dayOfYear(m)), class: "slider",
      oninput: (e: Event) => this.setMoment(fromDayOfYear(Number((e.target as HTMLInputElement).value))),
    });
    const time = h("input", {
      type: "range", min: "0", max: "1435", step: "5", value: String(m.minutes), class: "slider",
      oninput: (e: Event) => this.setMoment({ minutes: Number((e.target as HTMLInputElement).value) }),
    });
    const months = h("div", { class: "month-ticks" }, ...T.monthsShort.map((x) => h("span", {}, x)));
    this.els.dateLabel = h("output", { class: "readout" });
    this.els.timeLabel = h("output", { class: "readout" });
    this.els.sunTimes = h("div", { class: "sun-times" });
    this.els.dateSlider = date;
    this.els.timeSlider = time;
    const play = h("button", { class: "btn play", onclick: () => this.togglePlay() }, this.s.playing ? T.time.pause : T.time.play);
    this.els.play = play;
    // Sliders stay left-to-right in Arabic too (time runs left to right on the dome
    // labels and in Ladybug); to be confirmed in student tests (spec open item 7).
    el.append(
      h("div", { class: "tb-group date", dir: "ltr" }, h("span", { class: "tb-label" }, T.time.date), this.els.dateLabel, h("div", { class: "slider-wrap" }, date, months)),
      h("div", { class: "tb-group time", dir: "ltr" }, play, h("span", { class: "tb-label" }, T.time.time), this.els.timeLabel, time),
      this.els.sunTimes,
    );
    this.renderTimeReadout();
  }

  private renderTimeReadout() {
    if (!this.els.dateLabel) return;
    const T = t();
    const m = this.s.moment;
    this.els.dateLabel.textContent = `${m.day} ${T.months[m.month - 1]}`;
    this.els.timeLabel.textContent = hhmm(m.minutes / 60);
    (this.els.dateSlider as HTMLInputElement).value = String(dayOfYear(m));
    (this.els.timeSlider as HTMLInputElement).value = String(m.minutes);
    const st = sunTimes(REF_YEAR, m.month, m.day, this.s.site.lat, this.s.site.lon, this.s.site.tz);
    this.els.sunTimes.textContent = `${T.time.sunrise} ${hhmm(st.sunrise)} · ${T.time.noon} ${hhmm(st.solarNoon)} · ${T.time.sunset} ${hhmm(st.sunset)} · ${T.time.alt} ${this.sun.altitude.toFixed(1)}° · ${T.time.az} ${this.sun.azimuth.toFixed(1)}°`;
  }

  private togglePlay() {
    this.s.playing = !this.s.playing;
    this.els.play.textContent = this.s.playing ? t().time.pause : t().time.play;
    let last = performance.now();
    const step = (now: number) => {
      if (!this.s.playing) return;
      // About one simulated hour per real second.
      if (now - last > 40) {
        last = now;
        this.setMoment({ minutes: (this.s.moment.minutes + 5) % 1440 });
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ---------------------------------------------------------------- viewport overlays

  private updateNorthArrow() {
    // Screen direction of true north at the orbit target.
    const target = this.vp.nav.target.clone();
    const n = toModelAxes([0, 1, 0], this.s.north);
    const r = this.vp.sceneRadius * 0.25;
    const a = this.vp.toScreen(target);
    const b = this.vp.toScreen(target.clone().add(new THREE.Vector3(n[0] * r, n[1] * r, 0)));
    const dx = b.x - a.x, dy = b.y - a.y;
    const visible = Math.hypot(dx, dy) > 3;
    this.els.north.style.opacity = visible ? "1" : "0.25";
    if (visible) (this.els.north.firstChild as SVGElement).style.transform = `rotate(${Math.atan2(dx, -dy)}rad)`;
  }

  private checkGpu() {
    const cls = classifyGpu(this.gpu);
    const T = t();
    this.els.banner.hidden = cls === "discrete" || cls === "unknown";
    this.els.banner.textContent = `${T.gpu.integratedWarn} (${shortGpuName(this.gpu)})`;
    this.els.top.title = `${T.gpu.using}: ${shortGpuName(this.gpu)}`;
  }

  // ---------------------------------------------------------------- import

  private async onFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = "";
    if (f) await this.load(f);
  }

  async load(file: File) {
    this.s.busy = `${file.name}…`;
    this.s.error = null;
    this.s.rail = "model";
    this.renderRail();
    this.renderPanel();
    try {
      const model = await importFile(file);
      if (this.s.model) disposeModel(this.s.model.root);
      this.vp.modelRoot.clear();
      this.vp.modelRoot.add(model.root);
      this.s.model = model;
      this.afterModelChange();
      this.vp.setView("persp");
    } catch (err) {
      this.s.error = err instanceof Error ? err.message : String(err);
      console.error(err);
    } finally {
      this.s.busy = null;
      this.renderPanel();
      this.renderHeader();
    }
  }

  private replaceModelPlacement() {
    if (!this.s.model) return;
    applyPlacement(this.s.model.root, this.s.model.report);
    this.afterModelChange();
    this.vp.fit();
    this.renderPanel();
  }

  private afterModelChange() {
    const box = new THREE.Box3().setFromObject(this.vp.modelRoot);
    this.vp.setBounds(box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-10, -10, 0), new THREE.Vector3(10, 10, 6)) : box);
    this.rebuildSunPath();
    this.updateSun();
  }

  private bindDrop() {
    const v = this.els.view;
    v.addEventListener("dragover", (e) => {
      e.preventDefault();
      this.els.drop.hidden = false;
      this.els.drop.textContent = t().openHint;
    });
    v.addEventListener("dragleave", () => (this.els.drop.hidden = true));
    v.addEventListener("drop", (e) => {
      e.preventDefault();
      this.els.drop.hidden = true;
      const f = e.dataTransfer?.files?.[0];
      if (f) void this.load(f);
    });
  }

  /** Shortcuts use physical keys (event.code), so they work on Arabic keyboards too. */
  private bindKeys() {
    const views: Record<string, ViewName> = {
      Digit1: "top", Numpad1: "top", Digit2: "north", Digit3: "east", Digit4: "south", Digit5: "west",
      Digit6: "isoSW", Digit7: "isoSE", Digit8: "isoNE", Digit9: "isoNW", Digit0: "persp", Numpad0: "persp",
    };
    window.addEventListener("keydown", (e) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (views[e.code]) this.vp.setView(views[e.code]);
      else if (e.code === "KeyF") this.vp.fit();
      else if (e.code === "KeyP") this.vp.setProjection(!this.vp.isOrtho);
      else if (e.code === "KeyS") this.viewFromSun();
      else if (e.code === "Space") {
        e.preventDefault();
        this.togglePlay();
      } else if (e.code === "BracketRight") this.setMoment({ minutes: Math.min(this.s.moment.minutes + 15, 1435) });
      else if (e.code === "BracketLeft") this.setMoment({ minutes: Math.max(this.s.moment.minutes - 15, 0) });
      else return;
      e.preventDefault();
    });
  }
}

function table(rows: [string, string][]) {
  return h("table", { class: "kv" }, ...rows.map(([k, v]) => h("tr", {}, h("th", {}, k), h("td", {}, v))));
}

function toggle(label: string, value: boolean, set: (v: boolean) => void) {
  return h(
    "label",
    { class: "toggle" },
    h("input", { type: "checkbox", checked: value, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }),
    label,
  );
}

function disposeModel(o: THREE.Object3D) {
  o.traverse((c) => (c as THREE.Mesh).geometry?.dispose());
}
