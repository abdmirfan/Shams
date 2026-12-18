/**
 * Application shell: top bar, left analysis rail, right context panel,
 * viewport overlays and the shared date/time bar. Plain DOM, no framework.
 */
import { spaceIsForControl } from "./keys";
import * as THREE from "three";
import { fmt, lang, onLang, setLang, t } from "../i18n";
import { engineErrorText } from "../engines/errors";
import { RoomStore } from "../energy/room-store";
import type { RoomIssue } from "../energy/rooms";
import iconDark from "../assets/brand/icon-dark.svg";
import { onTheme, setCaptureLight, setThemePref, themePref, type ThemePref } from "../theme";
import { lenNum, ltr, setDisplayUnit, unitSymbol } from "./lengths";
import { ACCEPT, applyPlacement, applyProjectRoles, disposeSources, groundLevelMetres, ImportError, importDisk, importFile, overrideCounts, setGroundLevel, type ImportedModel, type ImportReport, type ParseOptions, type Role, type Units } from "../import/importer";
import { DEFAULT_MAX_CELLS } from "../analysis/grid";
import { modelGroundZ } from "../analysis/prepare";
import { glassLayerList, implausibleSize, offsetFromFileOrigin, RECENTRED_NOTE_M, shellNotes, warningText } from "./importnotes";
import { AssignTool } from "../viewport/assign";
import { materialPicker, materialsSection, materialTip } from "./materials";
import { askOpenAnyway } from "./memoryask";
import { applyProjectMaterials, projectMaterialsState } from "../materials/scene";
import { mt } from "../materials/strings";
import { applyProjectGlass, applyProjectGroups, glassSummary, objectCountsForProject, setGlassTransmits } from "../import/objectroles";
import { DEFAULT_SITE, newProjectSite, SITES, type Site } from "../site";
import { builtinRelease, builtinReleases, hasBuiltinClimate } from "../climate/builtin";
import { pickRelease } from "../project/climaterelease";
import { releaseAnalysisPool } from "../analysis/pool";
import { cityPicker } from "./citypicker";
import { sunTimes } from "../solar/noaa";
import { dayOfYear, fromDayOfYear, hhmm, hhmm12, REF_YEAR, solarOffsetMinutes, sunAt, toModelAxes, type Moment, type SunState } from "../solar/time";
import type { NavScheme } from "../viewport/navigation";
import { Display, DISPLAY_MODES, type DisplayMode } from "../viewport/display";
import { onSunPathsHidden, SunPath, sunPathsHidden } from "../viewport/sunpath";
import { SiteOverlays } from "./siteoverlays";
import { ResultProbe, type ProbeReading } from "../viewport/probe";
import { Viewport, type ViewName } from "../viewport/viewport";
import { clear, h } from "./dom";
import { methodsLink } from "./methods";
import { guideButtonLabel, showGuide } from "./guide";
import { SunHoursTool } from "./sunhours";
import { RadiationTool } from "./radiation";
import { sunHoursExport, type ResultExport } from "./results";
import { AnalysisPanels, isAnalysisRail, railId, type AnalysisRailId } from "./analyses/panels";
import { MODULE_ICONS, renderRibbon, ribbonIcon, viewIcon, type RibbonItem, type RibbonTab } from "./ribbon";
import { makeServices } from "./analyses/services";
import { ProjectFutureClimate } from "../project/futureclimate";
import { ClimateTool } from "./climate";
import { ExportTool } from "./export";
import { classifyGpu, gpuAdapters, shortGpuName, videoMemory } from "./gpu";
import type { BlobFile, ProjectState, RadiationSettings, SunHoursSettings } from "../project/format";
import { SUN_PATH_SCALE_MAX, SUN_PATH_SCALE_MIN } from "../project/format";
import { ProjectController, type KeptModel, type PreparedModel, type ProjectHost } from "./project";
import { setTaskHost, startTask } from "./progress";
import { LinkController, type LinkCarry, type LinkHost } from "../link/controller";
import { linkAvailable } from "../link/client";
import { linkSection } from "../link/ui";
import { applySettings, captureSettings, placementDelta, type CarriedSettings } from "../link/carry";
import { diskFile, isCached, toBlob, type DiskFile, type ModelBytes } from "../native/modelcache";
import { isTauri } from "../project/storage";
import { FORMATS } from "../import/pipeline";
import type { ProgressPhase } from "../import/types";

/** Files opened together with a model: .mtl for .obj colours, .bin and textures for .gltf. */
const COMPANION_EXTS = ["mtl", "bin", "png", "jpg", "jpeg", "webp", "tga", "bmp"];
const COMPANION = new RegExp(`\\.(${COMPANION_EXTS.join("|")})$`, "i");
const isDisk = (f: File | DiskFile): f is DiskFile => !(f instanceof File) && ("path" in f || "cached" in f);

type RailId = "model" | "site" | "sun" | "sunHours" | "radiation" | "climate" | "export";
/** Core tools in the top ribbon (ribbon.ts); the analysis modules join them under their own tabs. */
const RAIL: { id: RailId; icon: string; tab: RibbonTab }[] = [
  { id: "model", icon: "layers", tab: "model" },
  { id: "site", icon: "pin", tab: "model" },
  { id: "sun", icon: "sunpath", tab: "sun" },
  { id: "sunHours", icon: "sunclock", tab: "sun" },
  { id: "radiation", icon: "radiation", tab: "sun" },
  { id: "climate", icon: "psychro", tab: "climate" },
  { id: "export", icon: "export", tab: "reports" },
];

/** A panel message: fixed text, or a function that writes it in the current language. */
const msgText = (m: string | (() => string)) => (typeof m === "function" ? m() : m);

interface State {
  site: Site;
  north: number;
  moment: Moment;
  rail: RailId | AnalysisRailId;
  showSunPath: boolean;
  /** Sun-path dome and compass size, as a multiple of the size that just encloses the model. */
  sunPathScale: number;
  showShadows: boolean;
  playing: boolean;
  model: ImportedModel | null;
  busy: string | null;
  /** The message under the model panel; a function is read again on every draw, so it follows a language switch. */
  error: string | (() => string) | null;
  /** Time-bar options, remembered between sessions. */
  timeOpts: TimeOptions;
  timeOptsOpen: boolean;
}

interface TimeOptions {
  clock: "24" | "12";
  base: "local" | "solar";
  step: number; // slider step, minutes
  speed: number; // simulated minutes per real second while playing
}
const DEFAULT_TIME_OPTS: TimeOptions = { clock: "24", base: "local", step: 5, speed: 60 };
function loadTimeOpts(): TimeOptions {
  try {
    return { ...DEFAULT_TIME_OPTS, ...JSON.parse(localStorage.getItem("shams.timeOpts") || "{}") };
  } catch {
    return { ...DEFAULT_TIME_OPTS };
  }
}

export class App implements ProjectHost {
  private s: State = {
    site: DEFAULT_SITE,
    north: Number(localStorage.getItem("shams.north") ?? 0) || 0,
    moment: todayNoon(DEFAULT_SITE.tz), // spec: opens on Baghdad, today, 12:00
    rail: "sun",
    showSunPath: true,
    sunPathScale: 1,
    showShadows: true,
    playing: false,
    model: null,
    busy: null,
    error: null,
    timeOpts: loadTimeOpts(),
    timeOptsOpen: false,
  };
  private vp: Viewport;
  private display: Display;
  private sunHours!: SunHoursTool;
  private radiation!: RadiationTool;
  /** Panel settings of a fresh start: a project saved before settings were stored (or a new project) gets these, not the last project's. */
  private defaultSettings!: { sun: SunHoursSettings; rad: RadiationSettings };
  /** Which analysis's results are on screen (and exported): the last of Sun Hours / Radiation opened. */
  private activeResult: "sunHours" | "radiation" | AnalysisRailId = "sunHours";
  /** V2 analysis panels (src/ui/analyses), made on first open. */
  private analyses!: AnalysisPanels;
  private assign!: AssignTool;
  /** What the next import reads (IFC furniture and services); remembered, and saved in projects. */
  private parseOpts: ParseOptions = { ifcIncludeServices: localStorage.getItem("shams.ifcServices") === "1" };
  /** Cancels the running model import (the worker is terminated). */
  private importAbort: AbortController | null = null;
  private climate!: ClimateTool;
  /** The project's future weather file, when it uses one instead of the present-day file. */
  private future!: ProjectFutureClimate;
  /** The one room store (energy, cross-ventilation, reports); see src/energy/room-store.ts. */
  private rooms!: RoomStore;
  /** Ground level for room making, world metres (null: the lowest floor). Saved in the project. */
  private roomGroundZ: number | null = null;
  /** Rooms made for the Model panel's summary: null until asked for, or out of date. */
  private roomSummary: { rooms: number; issues: RoomIssue[] } | null = null;
  private roomsBusy = false;
  private exporter!: ExportTool;
  private lastPanelUpdate = 0;
  private playToken = 0;
  private sunPath: SunPath;
  /** Wind rose on the ground and climate dots on the sun path (Sun & Shadows panel). */
  private overlays!: SiteOverlays;
  /** Click-to-read values on the result maps (viewport/probe.ts). */
  private probe!: ResultProbe;
  /** Radius of the model's footprint around the scene centre (m), for the wind rose's calm circle. */
  private planR = 0;
  private sun!: SunState;
  private els: Record<string, HTMLElement> = {};
  private gpu = "";
  /** File name and bytes of the last imported model, stored inside saved projects. */
  lastModel: KeptModel | null = null;
  private project: ProjectController;
  /** Live link with Rhino / Revit (desktop app only; src/link). */
  private link: LinkController | null = null;
  private thumbWaiters: (() => void)[] = [];
  /**
   * Climate release of the open project (project/climaterelease.ts): the saved one when installed,
   * else the default; `missing` = the saved release that is not installed (Site panel note).
   */
  private climatePin: { site: string; release: string | null; missing: string | null } | null = null;

  /** Release of the built-in climate file the project uses (null if the site has none). */
  climateRelease(): string | null {
    const id = this.s.site.id;
    return this.climatePin && this.climatePin.site === id ? this.climatePin.release : builtinRelease(id);
  }

  constructor(root: HTMLElement) {
    root.classList.add("app");
    const viewHost = h("div", { class: "viewport" });
    this.els.view = h("main", { class: "view" }, viewHost);
    this.els.top = h("header", { class: "topbar" });
    this.els.rail = h("div", { class: "ribbon-main" });
    this.els.viewbar = h("div", { class: "viewbar", role: "toolbar" });
    this.els.ribbon = h("nav", { class: "ribbon" }, this.els.rail, this.els.viewbar);
    this.els.panel = h("aside", { class: "panel" });
    this.els.time = h("footer", { class: "timebar" });
    root.append(this.els.top, this.els.ribbon, this.els.view, this.els.panel, this.els.time);

    this.vp = new Viewport(viewHost);
    this.display = new Display(this.vp);
    this.assign = new AssignTool(this.vp, {
      model: () => this.s.model,
      tip: (info) => {
        const T = t();
        const role = info.role === "context" ? T.report.context : T.report.analysis;
        const glass = info.glass === "all" ? ` · ${T.glass.tipAll}` : info.glass === "some" ? ` · ${T.glass.tipSome}` : "";
        const mat = this.assign.target === "material" && this.s.model ? ` · ${materialTip(this.s.model.root, info.layer, info.index)}` : "";
        return fmt(T.assign.tip, { name: info.name || fmt(T.assign.object, { n: info.index + 1 }), role: role + glass }) + mat;
      },
      changed: () => {
        if (this.s.rail === "model") this.renderPanel();
      },
      undoKeyActive: () => this.s.rail === "model",
    });
    this.sunHours = new SunHoursTool(
      this.vp,
      () => this.s.model?.root ?? null,
      () => ({ site: this.s.site, north: this.s.north }),
      () => {
        if (this.s.rail !== "sunHours") return;
        this.renderPanel();
        this.renderHeader();
      },
    );
    this.radiation = new RadiationTool(
      this.vp,
      () => this.s.model?.root ?? null,
      () => ({ site: this.s.site, north: this.s.north, release: this.climateRelease() }),
      () => {
        if (this.s.rail !== "radiation") return;
        this.renderPanel();
        this.renderHeader();
      },
    );
    this.radiation.setSuppressed(true);
    this.defaultSettings = { sun: this.sunHours.getSettings(), rad: this.radiation.getSettings() };
    this.sunPath = new SunPath({ ...this.siteOpts(), labels: t().compass });
    this.vp.overlayRoot.add(this.sunPath.group);
    // Rooms: analysis objects marked all glass are windows, other analysis objects are rooms (open
    // ones are reported, not guessed), context objects shade. Glass marks and roles fire "rolechange",
    // which the store listens to; north and the ground level are read when rooms are made.
    this.rooms = new RoomStore(
      (o) => (o.role === "context" ? "context" : o.glass === "all" ? "glass" : o.glass === "some" ? "room+glass" : "room"),
      () => this.s.north,
      () => (this.roomGroundZ == null ? {} : { groundZ: this.roomGroundZ }),
    );
    this.rooms.subscribe((snap) => {
      this.roomSummary = snap ? { rooms: snap.rooms.length, issues: snap.issues } : null;
      if (this.s.rail === "model") this.renderPanel();
    });
    this.future = new ProjectFutureClimate({
      siteId: () => this.s.site.id,
      release: () => this.climateRelease(),
      changed: () => this.climateFileChanged(),
      built: () => { if (this.s.rail === "site") this.renderPanel(); this.renderHeader(); },
    });
    this.exporter = new ExportTool({
      vp: this.vp, display: this.display, sunPath: this.sunPath.group,
      extras: () => (this.overlays ? [this.overlays.rose.group] : []),
      sunPathLegend: () => this.overlays?.exportLegend() ?? null,
      results: () => this.activeResults(),
      projectName: () => this.project.displayName,
      model: () => this.s.model,
      site: () => this.s.site,
      north: () => this.s.north,
      moment: () => this.s.moment,
      momentLabel: () => `${this.s.moment.day} ${t().months[this.s.moment.month - 1]} · ${this.fmtTime(this.s.moment.minutes / 60)}${this.s.timeOpts.base === "solar" ? ` (${t().time.solar})` : ""}`,
      // Sun hours and shadows are geometric; radiation uses the climate file. Chart exports turn the ERA5 credit on themselves.
      climateUsed: () => this.activeResults()?.climateUsed ?? false,
      climateRelease: () => this.climateRelease(),
      futureClimate: () => this.future.applied(),
      climate: () => this.climate,
      rerenderPanel: () => { if (this.s.rail === "export" || this.s.rail === "climate") this.renderPanel(); },
    });
    this.analyses = new AnalysisPanels({
      viewport: this.vp,
      model: () => this.s.model?.root ?? null,
      site: () => ({ site: this.s.site, north: this.s.north, release: this.climateRelease() }),
      startTask,
      rerenderPanel: () => { if (isAnalysisRail(this.s.rail)) { this.renderPanel(); this.renderHeader(); } },
      requestRender: () => this.vp.requestRender(),
      // The project's poll notices the change through getProjectState (analyses settings).
      markDirty: () => this.vp.requestRender(),
      services: makeServices({
        rooms: this.rooms,
        replaceModel: (file, o) => this.replaceModel(file, o?.keepView ?? false),
        clearModel: () => this.clearModel(),
        projectName: () => this.project?.displayName ?? "",
        renderEnv: () => ({ vp: this.vp, usesComposer: this.display.mode === "rendered" || this.display.mode === "arctic", sunPath: this.sunPath.group }),
        modelSha: () => {
          const rep = this.s.model?.report as Record<string, unknown> | undefined;
          const sha = rep?.sha256Combined ?? rep?.sha256;
          return typeof sha === "string" ? sha : null;
        },
        vp: this.vp,
        model: () => this.s.model?.root ?? null,
        siteId: () => this.s.site.id,
        release: () => this.climateRelease(),
        future: this.future,
        hint: (text) => {
          this.els.hint.hidden = text == null;
          this.els.hint.textContent = text ?? "";
        },
        pickHint: () => t().services.pickGlass,
        notGlass: () => t().services.notGlass,
        saveTitle: () => t().services.saveTitle,
      }),
    });
    this.gpu = this.vp.gpuName();

    // Overlays inside the viewport.
    this.els.north = h("div", { class: "north-arrow", title: "N" });
    this.els.north.innerHTML = `<svg viewBox="0 0 40 40" width="40" height="40"><circle cx="20" cy="20" r="18" class="na-ring"/><path d="M20 5 L26 24 L20 20 L14 24 Z" class="na-ink"/><text x="20" y="35" text-anchor="middle" font-size="9" font-weight="700" class="na-ink">N</text></svg>`;
    this.els.banner = h("div", { class: "banner", hidden: true });
    this.els.hint = h("div", { class: "banner view-hint", role: "status", hidden: true });
    this.els.header = h("div", { class: "result-header" });
    this.els.drop = h("div", { class: "dropzone", hidden: true });
    // Large models are drawn as chunks over a few frames (viewport/chunks.ts); a GPU reset redraws them.
    this.els.displayNote = h("div", { class: "banner view-hint display-note", role: "status", hidden: true });
    let gpuLost = false;
    const note = (text: string | null) => {
      this.els.displayNote.hidden = text == null;
      this.els.displayNote.textContent = text ?? "";
    };
    this.vp.onDisplayProgress = (p) => {
      if (!gpuLost) note(p ? fmt(t().bigView.preparing, { p: Math.floor((100 * p.done) / Math.max(p.total, 1)) }) : null);
    };
    this.vp.onGpuState = (s) => {
      gpuLost = s === "lost";
      note(gpuLost ? t().bigView.gpuLost : null);
    };
    this.els.view.append(this.els.north, this.els.banner, this.els.hint, this.els.displayNote, this.els.header, this.els.drop);
    setTaskHost(this.els.view); // progress cards of long tasks (progress.ts)
    // The view bar grows (e.g. the context-colour dropdown in Rendered mode) and wraps on small screens:
    // when it would run into the result header, the header drops below it.
    new ResizeObserver(() => this.placeHeader()).observe(this.els.view);
    new ResizeObserver(() => this.placeHeader()).observe(this.els.viewbar);
    new ResizeObserver(() => this.placeHeader()).observe(this.els.header);
    // Climate charts: overlay over the view while the "climate" rail item is active.
    this.climate = new ClimateTool(this.els.view, () => this.s.site.id, () => { if (this.s.rail === "climate") this.renderPanel(); }, () => this.climateRelease());
    this.overlays = new SiteOverlays({
      vp: this.vp, sunPathGroup: this.sunPath.group,
      climate: () => this.climate.source(),
      site: () => this.siteOpts(),
      north: () => this.s.north,
      domeRadius: () => this.domeRadius(),
      baseRadius: () => Math.max(this.vp.domeFitRadius * 1.1, 8),
      planRadius: () => this.planR,
      sunPathOn: () => this.s.showSunPath,
      domesShown: () => sunPathsHidden(),
      fitChanged: () => this.updateFitExtra(),
      rerenderPanel: () => { if (this.s.rail === "sun") this.renderPanel(); },
    });
    onSunPathsHidden(() => this.overlays.domesChanged());
    this.probe = new ResultProbe(this.vp, {
      // Only on the result tools that keep per-cell values, and never while another tool owns left clicks.
      enabled: () => PROBE_RAILS.includes(this.s.rail) && !this.assign.active && !this.vp.container.classList.contains("picking"),
      model: () => this.s.model?.root ?? null,
    }, renderProbe);
    this.els.fileInput = h("input", { type: "file", accept: ACCEPT, multiple: true, hidden: true, onchange: (e: Event) => this.onFile(e) });
    root.append(this.els.fileInput);

    this.vp.onRender(() => this.updateNorthArrow());
    // Thumbnails are copied right after a frame is drawn (the canvas does not keep its pixels).
    this.vp.onRender(() => this.thumbWaiters.splice(0).forEach((f) => f()));
    this.project = new ProjectController(this, root);
    if (linkAvailable()) this.link = new LinkController(this.linkHost());
    this.bindDrop();
    this.bindKeys();
    onTheme(() => {
      this.renderTop(); // brand icon follows the theme
      this.sunPath.build(this.vp.sceneCentre, this.domeRadius()); // label sprites are canvas text: redraw in the new colours
      this.overlays.refreshText();
      this.vp.requestRender();
    });
    onLang(() => {
      this.sunPath.build(this.vp.sceneCentre, this.domeRadius(), { labels: t().compass });
      this.overlays.refreshText();
      this.probe.hide();
      this.renderChrome();
      this.sunHours.renderLegend();
      this.radiation.renderLegend();
      this.vp.requestRender();
    });

    this.rebuildSunPath();
    this.updateSun();
    this.renderChrome();
    this.checkGpu();
    void this.project.start();
  }

  // ---------------------------------------------------------------- state helpers

  private siteOpts() {
    return { lat: this.s.site.lat, lon: this.s.site.lon, tz: this.s.site.tz };
  }

  private domeRadius() {
    return Math.max(this.vp.domeFitRadius * 1.1, 8) * this.s.sunPathScale;
  }

  /** Slider for the dome and compass size: 100 % just encloses the model (with 10 % room). */
  private sunPathSizeRow(): HTMLElement {
    const T = t();
    const pct = (v: number) => `${Math.round(v * 100)} %`;
    const out = h("span", { class: "small" }, pct(this.s.sunPathScale));
    let frame = 0;
    const apply = (v: number) => {
      this.s.sunPathScale = v;
      out.textContent = pct(v);
      if (frame) return; // one rebuild per frame while dragging
      frame = requestAnimationFrame(() => {
        frame = 0;
        this.rebuildSunPath();
        this.vp.requestRender();
      });
    };
    const slider = h("input", {
      type: "range", min: String(SUN_PATH_SCALE_MIN), max: String(SUN_PATH_SCALE_MAX), step: "0.05",
      value: String(this.s.sunPathScale), class: "slider", "aria-label": T.sunpath.size,
      oninput: (e: Event) => apply(Number((e.target as HTMLInputElement).value)),
    }) as HTMLInputElement;
    const fit = h("button", { class: "btn", title: T.sunpath.fitHint, onclick: () => { slider.value = "1"; apply(1); } }, T.sunpath.fit);
    return h("div", { class: "field" }, h("label", {}, T.sunpath.size, " ", out), h("div", { class: "row-buttons" }, slider, fit));
  }

  /** Zoom-extents margin: the sun path's dome and the site wind rose, whichever reaches further. */
  private updateFitExtra() {
    this.vp.fitExtra = Math.max(this.s.showSunPath ? this.domeRadius() * 1.3 : 0, this.overlays?.extent() ?? 0);
  }

  private rebuildSunPath() {
    this.sunPath.build(this.vp.sceneCentre, this.domeRadius(), { ...this.siteOpts(), labels: t().compass });
    this.sunPath.setNorth(this.s.north);
    this.sunPath.setVisible(this.s.showSunPath);
    this.updateFitExtra();
    // Sun path is a reference, not part of the shadow scene.
    this.sunPath.group.traverse((o) => (o.castShadow = false));
    this.overlays?.rebuild(); // dots sit on the dome; the rose follows the model and the site
  }

  private updateSun() {
    const { lat, lon, tz } = this.s.site;
    this.sun = sunAt(this.s.moment, lat, lon, tz);
    this.sunPath.setSun(this.sun.altitude, this.sun.azimuth);
    const v = toModelAxes(this.sun.vector, this.s.north);
    this.vp.setSunDirection(this.sun.up ? new THREE.Vector3(...v) : null);
    this.display.setSunAltitude(this.sun.altitude);
    this.renderTimeReadout();
    this.renderHeader();
    // While playing, refresh the side panel at most 4 times a second.
    const now = performance.now();
    if (this.s.rail === "sun" && (!this.s.playing || now - this.lastPanelUpdate > 250)) {
      this.lastPanelUpdate = now;
      this.renderPanel();
    }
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
    const themeSel = h("select", { onchange: (e: Event) => setThemePref((e.target as HTMLSelectElement).value as ThemePref), title: T.theme.title });
    for (const id of ["system", "light", "dark"] as ThemePref[]) {
      themeSel.append(h("option", { value: id, selected: themePref() === id }, T.theme[id]));
    }
    el.append(
      h("div", { class: "brand" }, h("img", { class: "brand-icon", src: iconDark, alt: "", width: 22, height: 22 }), h("b", {}, T.appName), h("span", { class: "brand-ar" }, lang() === "ar" ? "Noor" : "نور")),
      h("button", { class: "btn primary", onclick: () => void this.openModel() }, T.open),
      ...this.project.topBarItems(),
      // Export stays on screen whatever ribbon tab is open (Irfan, 2026-12-18).
      h("button", { class: "btn export-btn", title: T.rail.export, "data-tool": "export-top", onclick: () => this.openTool("export") }, ribbonIcon("export", 16), T.rail.export),
      h("div", { class: "spacer" }),
      h("label", { class: "inline" }, T.nav.scheme, scheme),
      h("label", { class: "inline" }, T.theme.title, themeSel),
      h("button", { class: "btn", onclick: () => setLang(lang() === "ar" ? "en" : "ar") }, T.lang),
    );
  }

  /** Ribbon tab on show; follows the open tool whenever the app opens one by itself. */
  private ribbonTab: RibbonTab = "sun";
  private ribbonRail: string | null = null;

  /** Opens a tool's panel (ribbon button, or the Export button in the top bar). */
  private openTool(r: RailId | AnalysisRailId) {
    this.s.rail = r;
    if (r === "sunHours" || r === "radiation" || isAnalysisRail(r)) this.showResultsOf(r);
    else if (r === "sun") this.analyses.hideAllResults(); // the domes would hide the sun path and the shadows
    this.renderRail();
    this.renderPanel();
    this.renderHeader();
  }

  private renderRail() {
    const T = t();
    const items: RibbonItem[] = [];
    for (const r of RAIL) {
      // Analysis modules sit before Export, so Export stays last in its tab.
      if (r.id === "export") for (const m of this.analyses.modules) items.push({ id: railId(m.id), tab: m.tab, icon: MODULE_ICONS[m.id] ?? "grid4", label: m.shortTitle?.() ?? m.title(), tip: m.title() });
      items.push({ id: r.id, tab: r.tab, icon: r.icon, label: T.rail[r.id] });
    }
    if (this.ribbonRail !== this.s.rail) {
      this.ribbonRail = this.s.rail;
      this.ribbonTab = items.find((i) => i.id === this.s.rail)?.tab ?? this.ribbonTab;
    }
    renderRibbon(this.els.rail, {
      items,
      active: this.s.rail,
      tab: this.ribbonTab,
      tabLabel: (tab) => T.ribbon[tab],
      selectTab: (tab) => { this.ribbonTab = tab; this.renderRail(); },
      open: (id) => this.openTool(id as RailId | AnalysisRailId),
    });
  }

  private renderViewbar() {
    const T = t();
    const el = this.els.viewbar;
    clear(el);
    // Icon buttons; the name (and shortcut key) is the tooltip and the accessible name.
    const b = (label: string, icon: SVGSVGElement, f: () => void, key?: string) => {
      const tip = key ? `${label} (${key})` : label;
      return h("button", { class: "vbtn", onclick: f, title: tip, "aria-label": tip }, icon);
    };
    const C = T.compass;
    const v = (name: ViewName, label: string, key: string, letter = "") => b(label, viewIcon(name, letter), () => this.vp.setView(name, this.s.north), key);
    // Rendered mode only: context layers in plain white (default) or in the file's own colours.
    const ctxSel = h("select", {
      class: "display-select", title: T.display.contextTitle, hidden: this.display.mode !== "rendered",
      onchange: (e: Event) => this.display.setContextColours((e.target as HTMLSelectElement).value as "white" | "file"),
    },
      h("option", { value: "white", selected: this.display.contextColours === "white" }, T.display.contextWhite),
      h("option", { value: "file", selected: this.display.contextColours === "file" }, T.display.contextFile),
    ) as HTMLSelectElement;
    el.append(
      v("top", T.views.top, "1"),
      v("north", T.views.north, "2", C.N),
      v("east", T.views.east, "3", C.E),
      v("south", T.views.south, "4", C.S),
      v("west", T.views.west, "5", C.W),
      v("isoSW", `${T.views.iso} ${C.S}${C.W}`, "6"),
      v("isoSE", `${T.views.iso} ${C.S}${C.E}`, "7"),
      v("isoNE", `${T.views.iso} ${C.N}${C.E}`, "8"),
      v("isoNW", `${T.views.iso} ${C.N}${C.W}`, "9"),
      v("persp", T.views.persp, "0"),
      h("span", { class: "sep" }),
      b(T.views.ortho, ribbonIcon("vParallel", 22), () => this.vp.setProjection(!this.vp.isOrtho), "P"),
      b(T.views.fit, ribbonIcon("vFit", 22), () => this.vp.fit(), "F"),
      b(T.views.fromSun, ribbonIcon("eyeSun", 22), () => this.viewFromSun(), "S"),
      h("span", { class: "sep" }),
      h("select", {
        class: "display-select", title: T.display.title,
        onchange: (e: Event) => {
          this.display.set((e.target as HTMLSelectElement).value as DisplayMode);
          ctxSel.hidden = this.display.mode !== "rendered";
        },
      }, ...DISPLAY_MODES.map((m) => h("option", { value: m, selected: this.display.mode === m }, T.display[m]))),
      ctxSel,
    );
  }

  /** Sets the north angle (Site panel, or true north from a live link). */
  setNorth(v: number) {
    this.s.north = v;
    this.rooms?.invalidate(); // room orientations were for the old north angle
    this.sunHours.reset(); // results were for the old north angle
    this.radiation.reset();
    this.analyses.modelChanged();
    localStorage.setItem("shams.north", String(v));
    this.sunPath.setNorth(v);
    this.overlays.setNorth(v);
    this.updateSun();
  }

  private viewFromSun() {
    if (!this.sun.up) return;
    this.vp.lookFrom(new THREE.Vector3(...toModelAxes(this.sun.vector, this.s.north)), true);
  }

  /** Result header: what the viewport shows, for which place and time. */
  private placeHeader() {
    const hd = this.els.header, vb = this.els.viewbar.getBoundingClientRect();
    hd.style.insetBlockStart = "";
    const r = hd.getBoundingClientRect();
    const overlap = r.left < vb.right + 8 && r.right > vb.left - 8 && r.top < vb.bottom;
    if (overlap) hd.style.insetBlockStart = `${Math.round(vb.bottom - this.els.view.getBoundingClientRect().top + 6)}px`;
  }

  /**
   * The project's climate file changed (a future weather file applied, removed or failed to
   * rebuild): every climate-based result is reset, like after a change of city.
   */
  private climateFileChanged() {
    this.radiation?.reset();
    this.analyses?.modelChanged();
    this.climate?.reset();
    this.overlays?.rebuild(); // the overlays read the project's climate file
    this.renderPanel();
    this.renderHeader();
  }

  private renderHeader() {
    const T = t();
    const m = this.s.moment;
    const name = this.s.site.name[lang()];
    clear(this.els.header);
    // Sun Hours and Radiation results are for their own period, not the time bar's moment.
    // An analysis panel with a result on screen shows its own period (UI-7/EXP-9).
    const resultLabel = this.s.rail === "sunHours" ? this.sunHours?.resultLabel : this.s.rail === "radiation" ? this.radiation?.resultLabel : isAnalysisRail(this.s.rail) ? this.analyses?.headerLabel(this.s.rail) : null;
    if (resultLabel) {
      this.els.header.append(h("b", {}, this.railTitle()), ` · ${name} · ${resultLabel}`);
      return;
    }
    this.els.header.append(
      h("b", {}, this.railTitle()),
      ` · ${name} · ${m.day} ${T.months[m.month - 1]} · ${this.fmtTime(m.minutes / 60)}${this.s.timeOpts.base === "solar" ? ` (${T.time.solar})` : ""}`,
    );
  }

  /** Name of the open rail item in the current language. */
  private railTitle(): string {
    const r = this.s.rail;
    return isAnalysisRail(r) ? this.analyses.module(r)?.title() ?? r : t().rail[r];
  }

  private renderPanel() {
    const el = this.els.panel;
    clear(el);
    const T = t();
    el.append(h("h2", {}, this.railTitle()));
    if (!isAnalysisRail(this.s.rail)) this.analyses?.leavePanels(); // a panel left open in the background must not repaint this one
    this.climate?.setActive(this.s.rail === "climate");
    if (this.s.rail !== "model") this.assign?.setActive(false); // clicking assigns roles only while the Model panel is open
    if (this.s.rail === "model") this.panelModel(el);
    else if (this.s.rail === "site") this.panelSite(el);
    else if (this.s.rail === "sun") this.panelSun(el);
    else if (this.s.rail === "sunHours") this.sunHours.renderPanel(el);
    else if (this.s.rail === "radiation") this.radiation.renderPanel(el);
    else if (this.s.rail === "climate") {
      this.climate.renderPanel(el);
      this.exporter.renderChartPanel(el);
    }
    else if (this.s.rail === "export") this.exporter.renderPanel(el);
    else if (isAnalysisRail(this.s.rail)) this.analyses.render(this.s.rail, el);
    else el.append(h("p", { class: "muted" }, T.comingSoon));
  }

  private panelModel(el: HTMLElement) {
    const T = t();
    el.append(h("button", { class: "btn primary wide", onclick: () => void this.openModel() }, T.open));
    el.append(h("button", { class: "btn wide", onclick: () => showGuide() }, guideButtonLabel()));
    if (this.link) el.append(linkSection(this.link));
    if (this.s.busy) {
      el.append(h("p", { class: "muted", role: "status" }, this.s.busy));
      if (this.importAbort) el.append(h("button", { class: "btn", onclick: () => this.importAbort?.abort() }, T.report.cancelImport));
    }
    if (this.s.error) el.append(h("p", { class: "error" }, msgText(this.s.error)));
    const m = this.s.model;
    if (!m) {
      el.append(h("p", { class: "muted" }, T.openHint));
      return;
    }
    const r = m.report;
    const rows: [string, string][] = [
      [T.report.size, r.size.map(lenNum).join(" × ") + ` ${unitSymbol()}`],
      [T.report.triangles, r.triangles.toLocaleString()],
      [T.report.layers, String(r.layers.length)],
    ];
    const shells = shellNotes(r);
    if (shells) rows.push([T.report.closedSolids, shells.row]);
    el.append(h("h3", {}, T.report.title), h("p", { class: "file" }, h("bdi", {}, r.fileName)), table(rows));

    const units = h("select", {
      onchange: (e: Event) => {
        r.units = (e.target as HTMLSelectElement).value as Units;
        r.unitsGuessed = false;
        setDisplayUnit(r.units);
        this.replaceModelPlacement();
      },
    });
    for (const u of ["mm", "cm", "m", "in", "ft"] as Units[]) units.append(h("option", { value: u, selected: r.units === u }, u));
    const up = h("select", {
      onchange: (e: Event) => {
        r.upAxis = (e.target as HTMLSelectElement).value as "y" | "z";
        r.upAxisGuessed = false;
        this.replaceModelPlacement();
      },
    });
    for (const a of ["y", "z"]) up.append(h("option", { value: a, selected: r.upAxis === a }, a.toUpperCase()));
    const guessed = (on: boolean) => (on ? h("span", { class: "muted small" }, ` (${T.report.guessed})`) : null);
    el.append(
      h("label", { class: "field" }, T.units, units, guessed(r.unitsGuessed)),
      h("label", { class: "field" }, T.upAxis, up, guessed(r.upAxisGuessed)),
    );
    el.append(...this.groundSection(r));

    const warn: string[] = [];
    if (r.size[2] > 300 || (r.size[2] > 0 && r.size[2] < 1.5)) warn.push(fmt(T.report.unitWarn, { h: r.size[2].toFixed(1) }));
    else if (r.unitsGuessed && implausibleSize(r)) warn.push(fmt(T.report.sizeWarn, { x: r.size[0].toFixed(1), y: r.size[1].toFixed(1), z: r.size[2].toFixed(1), n: r.triangles.toLocaleString() }));
    if (r.northFromFile) warn.push(fmt(r.northFromFile.source === "trueNorth" ? T.report.northTrue : T.report.northMap, { a: String(r.northFromFile.angle) }));
    if (r.layers.length === 1 && r.format !== "ifc") {
      warn.push(T.report.singleLayer);
      if (r.triangles > DEFAULT_MAX_CELLS) warn.push(fmt(T.report.singleLayerBig, { n: r.triangles.toLocaleString(), max: DEFAULT_MAX_CELLS.toLocaleString() }));
    }
    if (r.unitsGuessed) warn.push(fmt(T.report.unitsGuessed, { u: r.units }));
    const axisText = r.warnings.includes("axisBySize") ? T.report.axisBySize : r.warnings.includes("axisAmbiguous") ? T.report.axisAmbiguous : T.report.axisGuessed;
    if (r.upAxisGuessed) warn.push(fmt(axisText, { a: r.upAxis.toUpperCase() }));
    if (r.skippedNoMesh) warn.push(fmt(T.report.noMesh, { n: r.skippedNoMesh }));
    if (r.skippedOther) warn.push(fmt(T.report.skippedOther, { n: r.skippedOther }));
    if (r.degenerateRemoved) warn.push(`${T.report.meshesFixed}: ${r.degenerateRemoved.toLocaleString()}`);
    if (r.nonFiniteRemoved) warn.push(`${T.report.nonFinite}: ${r.nonFiniteRemoved.toLocaleString()}`);
    if (r.normalsFixed) warn.push(fmt(T.report.normalsFixed, { n: r.normalsFixed.toLocaleString() }));
    if (r.excluded && Object.keys(r.excluded).length) {
      const list = Object.entries(r.excluded).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n.toLocaleString()}`).join(", ");
      warn.push(fmt(T.report.excluded, { list }));
    }
    if (r.edgesOff) warn.push(T.report.edgesOff);
    if (shells?.open) warn.push(shells.open);
    for (const w of r.warnings) if (w !== "axisAmbiguous" && w !== "axisBySize") warn.push(warningText(w));
    const away = offsetFromFileOrigin(r);
    if (away > RECENTRED_NOTE_M) warn.push(fmt(T.report.recentred, { d: (away / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 }) }));
    for (const w of warn) el.append(h("p", { class: "warn" }, w));
    if (r.format === "ifc") {
      // Envelope filter: one switch; re-reads the open file when changed.
      el.append(
        toggle(T.report.ifcServices, !!this.parseOpts.ifcIncludeServices, (v) => {
          this.parseOpts = { ...this.parseOpts, ifcIncludeServices: v };
          localStorage.setItem("shams.ifcServices", v ? "1" : "0");
          this.renderPanel();
        }),
        h("p", { class: "muted small" }, T.report.ifcServicesHint),
      );
      if (!!this.parseOpts.ifcIncludeServices !== !!r.options?.ifcIncludeServices && this.lastModel) {
        const lm = this.lastModel;
        el.append(h("button", { class: "btn", onclick: () => void this.reimport(lm) }, T.report.reimport));
      }
    }

    // Layers: analysis (gets results) or context (only casts shadows).
    if (r.layers.length) {
      el.append(h("h3", {}, T.report.roles), h("p", { class: "muted small" }, T.report.contextHint));
      const list = h("div", { class: "layer-roles" });
      for (const layer of r.layers) {
        const role: Role = r.layerRoles?.[layer] === "context" ? "context" : "analysis";
        const set = (v: Role) => {
          if (v === role) return;
          this.assign.setLayerRole(layer, v); // undoable; also drops the layer's clicked objects
          this.renderPanel();
        };
        const tris = r.layerTriangles?.[layer];
        const counts = overrideCounts(m.root, layer);
        const clicked = (n: number, one: string, many: string, lots: string) => (n ? [fmt(n === 1 ? one : n > 10 ? lots : many, { n })] : []);
        const clickedText = [
          ...clicked(counts.context, T.assign.contextOne, T.assign.contextMany, T.assign.contextLots),
          ...clicked(counts.analysis, T.assign.analysisOne, T.assign.analysisMany, T.assign.analysisLots),
        ];
        list.append(
          h("div", { class: "field" },
            h("span", { title: layer }, layer, tris != null ? h("span", { class: "muted small" }, ` · ${tris.toLocaleString()}`) : null),
            h("div", { class: "seg" },
              h("button", { class: role === "analysis" ? "on" : "", onclick: () => set("analysis") }, T.report.analysis),
              h("button", { class: role === "context" ? "on" : "", onclick: () => set("context") }, T.report.context),
            ),
          ),
          ...(clickedText.length
            ? [h("p", { class: "muted small assign-count" }, clickedText.join(" · "), " · ",
                h("button", { class: "linklike", onclick: () => { this.assign.clearLayer(layer); this.renderPanel(); } }, T.assign.reset))]
            : []),
        );
      }
      el.append(list);

      // Assign single objects by clicking them (single-layer files).
      el.append(
        h("h3", {}, T.assign.title),
        h("p", { class: "muted small" }, T.assign.hint),
        toggle(T.assign.toggle, this.assign.active, (v) => this.assign.setActive(v)),
      );
      if (this.assign.active) {
        el.append(
          h("div", { class: "seg assign-seg" },
            h("button", { class: this.assign.target === "context" ? "on" : "", onclick: () => this.assign.setTarget("context") }, T.assign.markContext),
            h("button", { class: this.assign.target === "analysis" ? "on" : "", onclick: () => this.assign.setTarget("analysis") }, T.assign.markAnalysis),
            h("button", { class: this.assign.target === "glass" ? "on" : "", onclick: () => this.assign.setTarget("glass") }, T.glass.mark),
            h("button", { class: this.assign.target === "material" ? "on" : "", onclick: () => this.assign.setTarget("material") }, mt().target),
            h("button", { class: this.assign.target === "select" ? "on" : "", onclick: () => this.assign.setTarget("select") }, T.assign.select),
          ),
          h("div", { class: "seg assign-seg" },
            h("button", { class: this.assign.shape === "box" ? "on" : "", onclick: () => this.assign.setShape("box") }, T.assign.shapeBox),
            h("button", { class: this.assign.shape === "lasso" ? "on" : "", onclick: () => this.assign.setShape("lasso") }, T.assign.shapeLasso),
          ),
          this.assign.target === "material" ? materialPicker(this.assign)
            : h("p", { class: "muted small" }, this.assign.target === "select" ? T.assign.selectHelp : this.assign.target === "glass" ? T.glass.help : T.assign.help),
        );
        if (this.assign.target === "select") {
          // Actions on the selection: one building, or back to separate pieces.
          const n = this.assign.selection.length;
          const grouped = this.assign.selectionGrouped;
          el.append(
            h("p", { class: "muted small" }, n ? fmt(n === 1 ? T.assign.selectedOne : n > 10 ? T.assign.selectedLots : T.assign.selectedMany, { n }) : T.assign.selectedNone),
            h("div", { class: "row-buttons" },
              h("button", { class: "btn", disabled: n < 2, onclick: () => this.assign.groupSelection() }, T.assign.group),
              h("button", { class: "btn", disabled: !grouped, onclick: () => this.assign.splitSelection() }, T.assign.split),
              h("button", { class: "btn", disabled: !n, onclick: () => this.assign.clearSelection() }, T.assign.clearSelection),
            ),
          );
        }
      }
      // Glass: what was found, the clicked marks, and whether glass lets sunlight through.
      {
        const gs = glassSummary(m.root);
        el.append(
          h("h3", {}, T.glass.title),
          h("p", { class: "muted small" }, gs.objects ? fmt(gs.objects === 1 ? T.glass.foundOne : gs.objects > 10 ? T.glass.foundLots : T.glass.foundMany, { n: gs.objects }) : T.glass.foundNone),
        );
        const gl = glassLayerList(gs.byLayer);
        if (gl) {
          const parts: (string | HTMLElement)[] = [];
          gl.items.forEach(([layer, k], i) => parts.push(i ? " · " : "", h("bdi", {}, layer), ` ${k.toLocaleString()}`));
          if (gl.more) parts.push(" · ", fmt(T.glass.moreLayers, { n: gl.more }));
          el.append(h("p", { class: "muted small glass-layers" }, T.glass.byLayer, " ", ...parts));
        }
        if (gs.marked || gs.unmarked) {
          el.append(h("p", { class: "muted small" }, fmt(T.glass.marks, { a: gs.marked, b: gs.unmarked }), " · ",
            h("button", { class: "linklike", onclick: () => { this.assign.clearGlassMarks(); this.renderPanel(); } }, T.assign.reset)));
        }
        el.append(
          toggle(T.glass.transmits, !!r.glassTransmits, (v) => { setGlassTransmits(m.root, v); this.renderPanel(); }),
          h("p", { class: "muted small" }, T.glass.transmitsHint),
        );
      }
      // Materials: in use, per layer, clicked (the Material target above).
      el.append(materialsSection(m.root, r, this.assign, () => this.renderPanel()));
      // Suggestion only: stacked objects that look like the floors of one building (never applied by itself).
      const stacks = r.format !== "ifc" ? this.assign.stackedSuggestion() : [];
      if (stacks.length) {
        el.append(h("div", { class: "hint-card" },
          h("p", { class: "small" }, fmt(T.assign.stackHint, { n: stacks.length, m: stacks.reduce((k, c) => k + c.length, 0) })),
          h("div", { class: "row-buttons" },
            h("button", { class: "btn", onclick: () => this.assign.acceptSuggestion() }, T.assign.stackAccept),
            h("button", { class: "btn", onclick: () => this.assign.dismissSuggestion() }, T.assign.stackDismiss),
          ),
        ));
      }
      // Undo also covers layer role changes and Reset, so it shows with the tool off too.
      if (this.assign.canUndo) el.append(h("button", { class: "btn", onclick: () => this.assign.undo() }, T.assign.undo));
    }
    el.append(...this.roomsSection());
  }

  /**
   * Model panel: where the ground is (z = 0) and a field to correct it (review IMP-2). The level is
   * in the file's own heights, in metres; it is saved with the project (importReport.groundUser).
   */
  private groundSection(r: ImportReport): HTMLElement[] {
    const T = t().report;
    const auto = r.groundAuto;
    const status = r.groundUser != null ? T.groundUser : auto ? fmt(T.groundStorey, { s: auto.storey ?? "" }) : T.groundLowest;
    const level = groundLevelMetres(r);
    const lowest = level - (r.belowGround ?? 0), highest = lowest + r.size[2];
    const input = h("input", {
      type: "number", step: "0.05", class: "num", "aria-label": T.groundLevel,
      value: String(Math.round(level * 1000) / 1000),
      onchange: (e: Event) => {
        const raw = (e.target as HTMLInputElement).value.trim();
        const v = raw === "" ? null : Number(raw);
        if (v != null && !Number.isFinite(v)) return;
        setGroundLevel(r, v == null ? null : Math.min(highest, Math.max(lowest, v)));
        // After the event: "change" fires on blur, and the panel is rebuilt (the input removed) by this.
        setTimeout(() => this.replaceModelPlacement(), 0);
      },
    });
    const out: HTMLElement[] = [
      h("label", { class: "field" }, T.groundLevel, input),
      h("p", { class: "muted small" }, status),
    ];
    if ((r.belowGround ?? 0) > 0.005) out.push(h("p", { class: "muted small" }, fmt(T.groundBelow, { d: (r.belowGround ?? 0).toFixed(2) })));
    if (r.groundUser != null) {
      out.push(h("p", { class: "muted small" }, h("button", { class: "linklike", onclick: () => { setGroundLevel(r, null); this.replaceModelPlacement(); } }, T.groundReset)));
    }
    out.push(h("p", { class: "muted small" }, T.groundHint));
    return out;
  }

  /** Model panel: make the rooms on request, show their count and issues once, and the ground level. */
  private roomsSection(): HTMLElement[] {
    const T = t().rooms;
    const out: HTMLElement[] = [h("h3", {}, T.title)];
    const ground = h("input", {
      type: "number", step: "0.1", class: "num", "aria-label": T.ground,
      value: this.roomGroundZ == null ? "" : String(this.roomGroundZ), placeholder: T.groundAuto,
      onchange: (e: Event) => {
        const raw = (e.target as HTMLInputElement).value.trim();
        const v = raw === "" ? null : Number(raw);
        if (v != null && !Number.isFinite(v)) return;
        this.roomGroundZ = v;
        this.rooms.invalidate();
        this.vp.requestRender(); // the project's poll notices the change through getProjectState
      },
    });
    out.push(h("label", { class: "row" }, h("span", {}, T.ground), ground), h("p", { class: "muted small" }, T.groundHint));
    if (this.roomsBusy) out.push(h("p", { class: "muted", role: "status" }, T.making));
    else if (!this.roomSummary) {
      out.push(h("button", { class: "btn", onclick: () => void this.makeRoomsNow() }, T.make));
    } else {
      out.push(h("p", {}, fmt(T.count, { n: this.roomSummary.rooms })));
      const ar = lang() === "ar";
      const issues = this.roomSummary.issues;
      if (issues.length) {
        const list = h("ul", { class: "warn small" });
        for (const i of issues.slice(0, 50)) list.append(h("li", {}, ar ? i.ar : i.en));
        out.push(list);
        if (issues.length > 50) out.push(h("p", { class: "muted small" }, fmt(T.more, { n: issues.length - 50 })));
      }
    }
    return out;
  }

  private async makeRoomsNow() {
    this.roomsBusy = true;
    this.renderPanel();
    try {
      await this.rooms.rooms();
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      this.s.error = () => fmt(t().rooms.failed, { why: engineErrorText(why, lang() === "ar") });
    } finally {
      this.roomsBusy = false;
      if (this.s.rail === "model") this.renderPanel();
    }
  }

  private panelSite(el: HTMLElement) {
    const T = t();
    const city = cityPicker(this.s.site.id, (id) => {
        this.s.site = SITES.find((x) => x.id === id) ?? DEFAULT_SITE;
        // Another city uses its default release; the open project's pin is kept for its own city,
        // so choosing that city again gets the project's release back (climateRelease()).
        this.sunHours.reset(); // results were for the old city
        this.radiation.reset(); // and for its climate file
        this.analyses.modelChanged();
        this.climate.reset(); // charts load the new city's climate file
        this.future.ensure(); // back on the future file's own city: build it
        this.rebuildSunPath();
        this.updateSun();
        this.renderPanel();
    });
    const north = h("input", {
      type: "number", step: "1", min: "-360", max: "360", value: String(this.s.north),
      oninput: (e: Event) => {
        const v = Number((e.target as HTMLInputElement).value);
        if (Number.isFinite(v)) this.setNorth(v);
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
        [T.site.climate, hasBuiltinClimate(s.id) ? `ERA5 ${this.climateRelease()}${this.future.applied() ? ` · ${this.future.applied()!.label}` : ""}` : "—"],
      ]),
      ...this.futureNote(),
      ...(this.climatePin?.site === s.id && this.climatePin.missing && this.climatePin.release
        ? [h("p", { class: "warn small", role: "note" }, fmt(T.site.releaseFallback, { old: this.climatePin.missing, now: this.climatePin.release }))]
        : []),
      ...(hasBuiltinClimate(s.id) ? [] : [h("p", { class: "muted small" }, fmt(T.site.climateMissing, { c: s.name[lang()] }))]),
    );
  }

  /** Site panel: the project's future weather file, if it has one, and the way back to the present-day file. */
  private futureNote(): HTMLElement[] {
    const f = this.future.info();
    if (!f) return [];
    const T = t().site;
    const site = SITES.find((x) => x.id === f.recipe.site);
    const text =
      f.status === "applied" ? fmt(T.futureApplied, { f: f.label })
      : f.status === "building" ? fmt(T.futureBuilding, { f: f.label })
      : f.status === "notApplied" ? fmt(T.futureNotApplied, { f: f.label, c: site ? site.name[lang()] : f.recipe.site, r: f.recipe.baseRelease })
      : f.status === "retry" ? fmt(T.futureRetry, { f: f.label, why: f.error ?? "" })
      : fmt(T.futureFailed, { f: f.label, why: f.error ?? "" });
    const off = h("button", { class: "btn", onclick: () => void this.future.use(null) }, T.futureOff);
    const again = f.status === "retry" ? h("button", { class: "btn", onclick: () => this.future.retry() }, T.futureTryAgain) : null;
    return [h("p", { class: f.status === "applied" || f.status === "building" ? "small" : "warn small", role: "note" }, text), h("div", { class: "row-buttons" }, again, off)];
  }

  private panelSun(el: HTMLElement) {
    const T = t();
    const st = sunTimes(REF_YEAR, this.s.moment.month, this.s.moment.day, this.s.site.lat, this.s.site.lon, this.s.site.tz);
    el.append(
      toggle(T.sunpath.show, this.s.showSunPath, (v) => {
        this.s.showSunPath = v;
        this.sunPath.setVisible(v);
        this.updateFitExtra();
        this.overlays.rebuild(); // the rose drops its own compass while the sun path's is shown
        this.vp.requestRender();
        this.renderPanel();
      }),
      this.sunPathSizeRow(),
      toggle(T.sunpath.shadows, this.s.showShadows, (v) => {
        this.s.showShadows = v;
        this.vp.setShadows(v);
      }),
      table([
        [T.time.alt, `${this.sun.altitude.toFixed(1)}°`],
        [T.time.az, `${this.sun.azimuth.toFixed(1)}°`],
        [T.time.sunrise, this.fmtTime(st.sunrise)],
        [T.time.noon, this.fmtTime(st.solarNoon)],
        [T.time.sunset, this.fmtTime(st.sunset)],
      ]),
      h("button", { class: "btn wide", disabled: !this.sun.up, onclick: () => this.viewFromSun() }, T.views.fromSun),
      methodsLink("sun"),
    );
    this.overlays.renderPanel(el);
  }

  // ---------------------------------------------------------------- time bar

  /** Clock minutes <-> minutes shown on the bar (solar time if chosen). */
  private shownOffset() {
    return this.s.timeOpts.base === "solar" ? solarOffsetMinutes(this.s.moment, this.s.site.lon, this.s.site.tz) : 0;
  }
  /** Formats a local clock time (hours) in the chosen clock and time base. */
  private fmtTime(clockHours: number) {
    const hrs = clockHours + this.shownOffset() / 60;
    return this.s.timeOpts.clock === "12" ? hhmm12(hrs, lang() === "ar") : hhmm(((hrs % 24) + 24) % 24);
  }
  private setShownMinutes(shown: number) {
    const clock = Math.round(shown - this.shownOffset());
    this.setMoment({ minutes: Math.min(1439, Math.max(0, clock)) });
  }
  private saveTimeOpts() {
    localStorage.setItem("shams.timeOpts", JSON.stringify(this.s.timeOpts));
  }

  private renderTimebar() {
    const T = t();
    const el = this.els.time;
    clear(el);
    const m = this.s.moment;
    const o = this.s.timeOpts;

    // Date: slider + exact day/month fields + key dates.
    const date = h("input", {
      type: "range", min: "0", max: "364", step: "1", value: String(dayOfYear(m)), class: "slider", "aria-label": T.time.date,
      oninput: (e: Event) => this.setMoment(fromDayOfYear(Number((e.target as HTMLInputElement).value))),
    });
    const months = h("div", { class: "month-ticks" }, ...T.monthsShort.map((x) => h("span", {}, x)));
    const dayIn = h("input", {
      type: "number", min: "1", max: "31", value: String(m.day), class: "num day", "aria-label": T.time.date,
      onchange: (e: Event) => {
        const d = Math.round(Number((e.target as HTMLInputElement).value));
        const max = new Date(Date.UTC(REF_YEAR, m.month, 0)).getUTCDate();
        if (Number.isFinite(d)) this.setMoment({ day: Math.min(Math.max(d, 1), max) });
      },
    });
    const monthSel = h("select", {
      class: "month", "aria-label": T.time.date,
      onchange: (e: Event) => {
        const mo = Number((e.target as HTMLSelectElement).value);
        const max = new Date(Date.UTC(REF_YEAR, mo, 0)).getUTCDate();
        this.setMoment({ month: mo, day: Math.min(m.day, max) });
      },
    }, ...T.months.map((name, i) => h("option", { value: String(i + 1), selected: m.month === i + 1 }, name)));
    const keyDates = h("select", {
      class: "preset", title: T.time.keyDates,
      onchange: (e: Event) => {
        const v = (e.target as HTMLSelectElement).value;
        (e.target as HTMLSelectElement).value = "";
        if (v === "today") {
          this.setMoment(todayNoon(this.s.site.tz, this.s.moment.minutes));
        } else if (v) {
          const [mo, d] = v.split("-").map(Number);
          this.setMoment({ month: mo, day: d });
        }
      },
    },
      h("option", { value: "" }, T.time.keyDates),
      h("option", { value: "3-21" }, T.time.eqMar),
      h("option", { value: "6-21" }, T.time.solJun),
      h("option", { value: "9-23" }, T.time.eqSep),
      h("option", { value: "12-21" }, T.time.solDec),
      h("option", { value: "today" }, T.time.today),
    );

    // Time: slider (in the shown time base) + exact time field + quick times.
    const shownMin = Math.round(m.minutes + this.shownOffset());
    const time = h("input", {
      type: "range", min: "0", max: String(1440 - o.step), step: String(o.step), value: String(shownMin), class: "slider", "aria-label": T.time.time,
      oninput: (e: Event) => this.setShownMinutes(Number((e.target as HTMLInputElement).value)),
    });
    const timeIn = h("input", {
      type: "time", step: "60", class: "time-in", "aria-label": T.time.time,
      onchange: (e: Event) => {
        const [hh, mm] = (e.target as HTMLInputElement).value.split(":").map(Number);
        if (Number.isFinite(hh) && Number.isFinite(mm)) this.setShownMinutes(hh * 60 + mm);
      },
    });
    const st = () => sunTimes(REF_YEAR, this.s.moment.month, this.s.moment.day, this.s.site.lat, this.s.site.lon, this.s.site.tz);
    const quick = h("select", {
      class: "preset", title: T.time.quickTimes,
      onchange: (e: Event) => {
        const v = (e.target as HTMLSelectElement).value;
        (e.target as HTMLSelectElement).value = "";
        const s = st();
        const clock = v === "sunrise" ? s.sunrise * 60 + 10 : v === "noon" ? s.solarNoon * 60 : v === "sunset" ? s.sunset * 60 - 10 : null;
        if (clock != null && Number.isFinite(clock)) this.setMoment({ minutes: Math.round(clock) });
        else if (v) this.setShownMinutes(Number(v) * 60);
      },
    },
      h("option", { value: "" }, T.time.quickTimes),
      h("option", { value: "sunrise" }, `${T.time.sunrise} +${fmt(T.time.min, { n: 10 })}`),
      h("option", { value: "9" }, this.s.timeOpts.clock === "12" ? hhmm12(9, lang() === "ar") : "09:00"),
      h("option", { value: "noon" }, T.time.noon),
      h("option", { value: "15" }, this.s.timeOpts.clock === "12" ? hhmm12(15, lang() === "ar") : "15:00"),
      h("option", { value: "sunset" }, `${T.time.sunset} −${fmt(T.time.min, { n: 10 })}`),
    );

    this.els.sunTimes = h("div", { class: "sun-times" });
    this.els.dateSlider = date;
    this.els.timeSlider = time;
    this.els.dayIn = dayIn;
    this.els.monthSel = monthSel;
    this.els.timeIn = timeIn;
    this.els.timeLabel = h("output", { class: "readout" });
    const play = h("button", { class: "btn play", onclick: () => this.togglePlay() }, this.s.playing ? T.time.pause : T.time.play);
    this.els.play = play;
    const optsBtn = h("button", {
      class: `btn icon${this.s.timeOptsOpen ? " on" : ""}`, title: T.time.options, "aria-expanded": String(this.s.timeOptsOpen),
      onclick: () => { this.s.timeOptsOpen = !this.s.timeOptsOpen; this.renderTimebar(); },
    }, "⚙");

    // Sliders stay left-to-right in Arabic too (time runs left to right on the dome
    // labels and in Ladybug); to be confirmed in student tests (spec open item 7).
    el.append(
      h("div", { class: "tb-group date", dir: "ltr" }, dayIn, monthSel, h("div", { class: "slider-wrap" }, date, months), keyDates),
      h("div", { class: "tb-group time", dir: "ltr" }, play, timeIn, this.els.timeLabel, time, quick, optsBtn),
      this.els.sunTimes,
    );
    if (this.s.timeOptsOpen) el.append(this.timeOptionsPanel());
    this.renderTimeReadout();
  }

  private timeOptionsPanel() {
    const T = t();
    const o = this.s.timeOpts;
    const set = (patch: Partial<TimeOptions>) => {
      Object.assign(o, patch);
      this.saveTimeOpts();
      this.renderTimebar();
      this.renderPanel();
      this.renderHeader();
    };
    const seg = <V extends string | number>(value: V, choices: [V, string][], f: (v: V) => void) =>
      h("div", { class: "seg" }, ...choices.map(([v, label]) => h("button", { class: v === value ? "on" : "", onclick: () => f(v) }, label)));
    return h("div", { class: "time-options" },
      h("div", { class: "opt" }, h("span", {}, T.time.clock), seg(o.clock, [["24", T.time.h24], ["12", T.time.h12]], (v) => set({ clock: v }))),
      h("div", { class: "opt" }, h("span", {}, T.time.base), seg(o.base, [["local", T.time.local], ["solar", T.time.solar]], (v) => set({ base: v }))),
      h("div", { class: "opt" }, h("span", {}, T.time.step), seg(o.step, [[1, fmt(T.time.min, { n: 1 })], [5, fmt(T.time.min, { n: 5 })], [15, fmt(T.time.min, { n: 15 })], [60, fmt(T.time.hour, { n: 1 })]], (v) => set({ step: v }))),
      h("div", { class: "opt" }, h("span", {}, T.time.speed), seg(o.speed, [[15, fmt(T.time.perSec, { n: fmt(T.time.min, { n: 15 }) })], [60, fmt(T.time.perSec, { n: fmt(T.time.hour, { n: 1 }) })], [180, fmt(T.time.perSec, { n: fmt(T.time.hour, { n: 3 }) })]], (v) => set({ speed: v }))),
      o.base === "solar" ? h("div", { class: "muted small" }, T.time.solarNote) : null,
    );
  }

  private renderTimeReadout() {
    if (!this.els.timeSlider) return;
    const T = t();
    const m = this.s.moment;
    const shown = Math.round(m.minutes + this.shownOffset());
    const wrapped = ((shown % 1440) + 1440) % 1440;
    (this.els.dateSlider as HTMLInputElement).value = String(dayOfYear(m));
    (this.els.timeSlider as HTMLInputElement).value = String(wrapped);
    (this.els.dayIn as HTMLInputElement).value = String(m.day);
    (this.els.monthSel as HTMLSelectElement).value = String(m.month);
    const ti = this.els.timeIn as HTMLInputElement;
    if (document.activeElement !== ti) ti.value = `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
    // The time field is always 24-hour; the readout follows the chosen clock (and says "solar").
    this.els.timeLabel.textContent = this.s.timeOpts.clock === "12" || this.s.timeOpts.base === "solar"
      ? `${this.fmtTime(m.minutes / 60)}${this.s.timeOpts.base === "solar" ? ` (${T.time.solar})` : ""}` : "";
    const st = sunTimes(REF_YEAR, m.month, m.day, this.s.site.lat, this.s.site.lon, this.s.site.tz);
    this.els.sunTimes.textContent = `${T.time.sunrise} ${this.fmtTime(st.sunrise)} · ${T.time.noon} ${this.fmtTime(st.solarNoon)} · ${T.time.sunset} ${this.fmtTime(st.sunset)} · ${T.time.alt} ${ltr(`${this.sun.altitude.toFixed(1)}°`)} · ${T.time.az} ${ltr(`${this.sun.azimuth.toFixed(1)}°`)}`;
  }

  private togglePlay() {
    this.s.playing = !this.s.playing;
    this.els.play.textContent = this.s.playing ? t().time.pause : t().time.play;
    const token = ++this.playToken; // a quick Pause/Play must not start a second loop
    let last = performance.now();
    let carry = 0;
    const step = (now: number) => {
      if (!this.s.playing || token !== this.playToken) return;
      // Advance by the chosen speed (simulated minutes per real second), snapped to 1 min.
      carry += ((now - last) / 1000) * this.s.timeOpts.speed;
      last = now;
      const whole = Math.floor(carry);
      if (whole >= 1) {
        carry -= whole;
        this.setMoment({ minutes: (this.s.moment.minutes + whole) % 1440 });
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

  private vram: Promise<number | null> | null = null;

  /**
   * Once a model is drawn: warns when its geometry takes most of the graphics card's memory
   * (the driver may then reset the card). A hint only; nothing is simplified.
   */
  private async checkVideoMemory(root: THREE.Object3D) {
    await this.vp.displayReady();
    this.vram ??= gpuAdapters().then((a) => videoMemory(a, this.gpu));
    const vram = await this.vram;
    if (!vram || this.s.model?.root !== root) return;
    const need = this.vp.displayBytes();
    if (need < 0.6 * vram) return;
    const gb = (b: number) => (b / 2 ** 30).toFixed(1);
    clear(this.els.banner);
    this.els.banner.append(
      h("span", {}, fmt(t().bigView.vram, { need: gb(need), have: gb(vram) })),
      h("button", { class: "btn small-btn", onclick: () => (this.els.banner.hidden = true) }, t().gpu.dismissOnce),
    );
    this.els.banner.hidden = false;
  }

  private checkGpu() {
    const cls = classifyGpu(this.gpu);
    const T = t();
    // Only a hint: integrated-only laptops are supported. Dismissable for good.
    this.els.banner.hidden = cls === "discrete" || cls === "unknown" || localStorage.getItem("shams.gpuHintOff") === "1";
    clear(this.els.banner);
    this.els.banner.append(
      h("span", {}, `${cls === "software" ? T.gpu.softwareWarn : T.gpu.integratedWarn} (${shortGpuName(this.gpu)})`),
      h("button", { class: "btn small-btn", onclick: () => { localStorage.setItem("shams.gpuHintOff", "1"); this.els.banner.hidden = true; } }, T.gpu.dismiss),
    );
    this.els.top.title = `${T.gpu.using}: ${shortGpuName(this.gpu)}`;
  }

  // ---------------------------------------------------------------- import

  private async onFile(e: Event) {
    const input = e.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = "";
    await this.loadFiles(files);
  }

  /**
   * Opens files picked or dropped together: the model plus its companions
   * (.mtl for .obj colours, .bin/textures for .gltf). The first file that is
   * not a companion type is the model.
   */
  async loadFiles(files: File[]) {
    if (!files.length) return;
    const main = files.find((f) => !COMPANION.test(f.name)) ?? files[0];
    await this.load(main, files.filter((f) => f !== main));
  }

  /** Opens files the user picked or dropped in the desktop app, by path (importDisk). */
  async loadPaths(paths: string[]) {
    const files = paths.map(diskFile);
    if (!files.length) return;
    const main = files.find((f) => !COMPANION.test(f.name)) ?? files[0];
    await this.load(main, files.filter((f) => f !== main));
  }

  /** The Open button: the system dialog in the desktop app (paths), the browser's file picker otherwise. */
  async openModel() {
    if (!isTauri()) return this.els.fileInput.click();
    const { open } = await import("@tauri-apps/plugin-dialog");
    const exts = [...Object.keys(FORMATS), ...COMPANION_EXTS];
    const picked = await open({ multiple: true, directory: false, title: t().open, filters: [{ name: t().open, extensions: [...exts, ...exts.map((e) => e.toUpperCase())] }] });
    if (picked) await this.loadPaths(Array.isArray(picked) ? picked : [picked]);
  }

  /** Re-reads the open model (the IFC services switch): from its in-memory copy or its cache copy. */
  private async reimport(lm: KeptModel) {
    const data = await toBlob(lm.data);
    const companions = await Promise.all((lm.companions ?? []).map(async (c) => ({ name: c.name, data: await toBlob(c.data) })));
    // What the user set on the model stays (review IMP-8): layer roles and materials by layer name,
    // clicked roles, glass and groups by object id (link/carry.ts, as for live-link updates), the
    // ground level they entered, and the north angle (not reset to the file's true north).
    // (The ground level is carried by importStaged's commit with any carry.)
    let captured: CarriedSettings | null = null;
    const carry: LinkCarry = {
      capture: (root) => { captured = captureSettings(root); },
      apply: (root) => { if (captured) applySettings(root, captured); },
    };
    const r = await this.importStaged(new File([data as BlobPart], lm.name), companions.map((c) => new File([c.data as BlobPart], c.name)), this.parseOpts, { carry, keepNorth: true });
    if (r.ok) r.commit();
    else this.s.error = r.errorText ?? r.error;
    this.renderPanel();
    this.renderHeader();
  }

  /**
   * Imports a model. Optional companions are files opened together with it,
   * e.g. the .mtl of an .obj (its colours).
   */
  async load(file: File | DiskFile, companions: (File | DiskFile)[] = [], parse: ParseOptions = this.parseOpts) {
    const r = await this.importStaged(file, companions, parse);
    if (r.ok) r.commit();
    else this.s.error = r.errorText ?? r.error;
    this.renderPanel();
    this.renderHeader();
  }

  /**
   * Imports a model without touching the scene: the current model, settings and project stay as
   * they are until `commit()` puts the new model in. A cancelled or failed import changes nothing
   * (project open relies on this, re-review R2).
   */
  async importStaged(file: File | DiskFile, companions: (File | DiskFile)[] = [], parse: ParseOptions = this.parseOpts, opts: StageOptions = {}): Promise<PreparedModel> {
    const T = t();
    const phaseLabel = { read: T.report.reading, parse: T.report.parsing, mesh: T.report.meshing, edges: T.report.edges, split: T.report.splitting, bvh: T.report.picking };
    this.importAbort?.abort();
    const abort = (this.importAbort = new AbortController());
    let lastRender = 0;
    this.s.busy = `${file.name}…`;
    this.s.error = null;
    if (!opts.quiet) {
      this.s.rail = "model";
      this.renderRail();
    }
    this.renderPanel();
    const task = startTask(`${T.tasks.importModel} · ${file.name}`, { onCancel: () => abort.abort() });
    task.update(T.report.reading, null);
    try {
      const onProgress = (phase: ProgressPhase, fraction?: number) => {
        this.s.busy = `${file.name} · ${phaseLabel[phase]}${fraction != null ? ` ${Math.round(fraction * 100)}%` : ""}…`;
        task.update(phaseLabel[phase], fraction ?? null);
        const now = performance.now();
        if (now - lastRender > 120 && this.s.rail === "model") {
          lastRender = now;
          this.renderPanel();
        }
      };
      const run = (openAnyway: boolean, again?: ImportError["retry"]) => {
        const io = { signal: abort.signal, parse, onProgress, ...(openAnyway ? { openAnyway } : {}) };
        if (again) return importDisk(again.model, again.companions, io);
        return isDisk(file)
          ? importDisk(file, companions.filter(isDisk), io)
          : importFile(file, { ...io, companions: companions.filter((c): c is File => !isDisk(c)) });
      };
      let model: ImportedModel;
      try {
        model = await run(false);
      } catch (e) {
        // More memory than the core uses without asking, but within its hard cap: the user decides.
        if (!(e instanceof ImportError && e.code === "needsMemoryOk") || abort.signal.aborted) throw e;
        task.update(T.memoryAsk.title, null);
        if (!(await askOpenAnyway(e.params, abort.signal)) || abort.signal.aborted) throw new ImportError("aborted");
        task.update(T.report.reading, null);
        // From disk: the cache copies the first try made, not the user's file copied again.
        model = await run(true, isDisk(file) ? e.retry : undefined);
      }
      // The copy the import read and hashed, in memory or in the model cache (never the user's
      // disk-backed File, which cannot be read once the user changes, moves or deletes the file,
      // and whose bytes might no longer match report.sha256). Every import path returns one; if
      // one ever does not, refuse (review N-g).
      const src = model.source;
      if (!src) {
        console.error("import returned no in-memory copy of the model");
        throw new ImportError("badFile");
      }
      return {
        ok: true,
        commit: () => {
          this.lastModel = { name: file.name, data: src.model, companions: src.companions };
          const prev = this.s.model;
          // Live link: the old model's settings are taken before it goes, the view is kept.
          if (prev) opts.carry?.capture(prev.root);
          // The ground level the user entered goes with the carried settings (live link, reimport;
          // review IMP-2): it is in the file's own heights, so it holds for the new version too.
          const carriedGround = prev && opts.carry ? prev.report.groundUser : undefined;
          if (carriedGround != null) { model.report.groundUser = carriedGround; applyPlacement(model.root, model.report); }
          const cam = opts.keepView && prev ? this.vp.getCameraState() : null;
          const delta = prev && cam ? placementDelta(prev.report, model.report) : null;
          if (prev) disposeModel(prev.root);
          this.vp.modelRoot.clear();
          this.vp.modelRoot.add(model.root);
          this.s.model = model;
          opts.carry?.apply(model.root);
          setDisplayUnit(opts.displayUnit ?? model.report.units);
          this.afterModelChange();
          // True north stored in the file (IFC TrueNorth / IfcMapConversion, review IMP-3); a project
          // that opens this model sets its own saved angle afterwards.
          const fileNorth = model.report.northFromFile;
          if (fileNorth && !opts.keepNorth && !(prev && opts.carry) && fileNorth.angle !== this.s.north) this.setNorth(fileNorth.angle);
          if (cam && delta) {
            for (let k = 0; k < 3; k++) { cam.position[k] += delta[k]; cam.target[k] += delta[k]; }
            this.vp.setCameraState(cam);
          } else this.vp.setView("persp");
          void this.checkVideoMemory(model.root);
        },
      };
    } catch (err) {
      let errorText: () => string;
      if (err instanceof ImportError && err.code in T.importErr) {
        const code = err.code as keyof typeof T.importErr, params = err.params;
        errorText = () => fmt(t().importErr[code], params);
        if (err.params.detail) console.warn(err.params.detail);
      } else { const m = err instanceof Error ? err.message : String(err); errorText = () => m; }
      console.error(err);
      return { ok: false, cancelled: (err instanceof ImportError && err.code === "aborted") || abort.signal.aborted, error: errorText(), errorText };
    } finally {
      task.done();
      if (this.importAbort === abort) this.importAbort = null;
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

  /** Show one analysis's results and legend, hide the other's (they would overlap on the same surfaces). */
  private showResultsOf(kind: "sunHours" | "radiation" | AnalysisRailId) {
    this.activeResult = kind;
    this.sunHours.setSuppressed(kind !== "sunHours");
    this.radiation.setSuppressed(kind !== "radiation");
    // An analysis panel's results stay on screen (for Export, Site...) until another result tool takes over.
    this.analyses.show(kind);
  }

  /** The results on screen, for Export (null if that analysis has none). */
  private activeResults(): ResultExport | null {
    const size = (m: number) => `${lenNum(m)} ${unitSymbol()}`;
    if (isAnalysisRail(this.activeResult)) return this.analyses.exportData();
    return this.activeResult === "radiation" ? this.radiation.exportData(size) : sunHoursExport(this.sunHours.exportData, size);
  }

  private afterModelChange() {
    this.rooms.setRoot(this.s.model?.root ?? null);
    this.sunHours?.reset();
    this.radiation?.reset();
    this.analyses?.modelChanged();
    // The workers' copies of the old shadow geometry (hundreds of MB each at millions of
    // triangles) and the kept draw grids go now, not at the next run (review S3).
    void releaseAnalysisPool();
    this.assign?.reset();
    const root = this.s.model?.root;
    if (root && !root.userData.roleHooked) {
      root.userData.roleHooked = true;
      root.addEventListener("rolechange" as never, () => {
        // Results were computed for the old split; never leave them on a context layer.
        this.sunHours?.reset();
        this.radiation?.reset();
        this.analyses?.modelChanged();
        this.renderHeader();
        this.display.refresh();
        this.vp.invalidateShadows();
      });
    }
    this.display.refresh();
    const box = new THREE.Box3().setFromObject(this.vp.modelRoot);
    this.vp.setBounds(box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-10, -10, 0), new THREE.Vector3(10, 10, 6)) : box, modelGroundZ(root));
    const c = this.vp.sceneCentre;
    this.planR = box.isEmpty() ? 0 : Math.hypot(Math.max(c.x - box.min.x, box.max.x - c.x), Math.max(c.y - box.min.y, box.max.y - c.y));
    this.rebuildSunPath();
    this.updateSun();
  }

  // ---------------------------------------------------------------- project file

  getProjectState(): ProjectState {
    const s = this.s;
    const rep = s.model?.report as (Record<string, any> & { layerRoles?: Record<string, "analysis" | "context"> }) | undefined;
    return {
      name: "", created: "", modified: "",
      site: { id: s.site.id, lat: s.site.lat, lon: s.site.lon, tz: s.site.tz, elevation: s.site.elevation },
      north: s.north,
      moment: { ...s.moment },
      timeOptions: { ...s.timeOpts },
      display: this.display.mode,
      showSunPath: s.showSunPath,
      ...(s.sunPathScale !== 1 ? { sunPathScale: s.sunPathScale } : {}),
      ...(this.overlays ? { siteOverlays: this.overlays.getSettings() } : {}),
      showShadows: s.showShadows,
      camera: this.vp.getCameraState(),
      layerRoles: rep?.layerRoles ? { ...rep.layerRoles } : undefined,
      objectRoles: rep?.objectRoles && Object.keys(rep.objectRoles).length
        ? Object.fromEntries(Object.entries(rep.objectRoles as Record<string, Record<string, "analysis" | "context">>).map(([l, m]) => [l, { ...m }]))
        : undefined,
      objectCounts: s.model ? objectCountsForProject(s.model.root) : undefined,
      ...(rep?.objectGroups?.length ? { objectGroups: rep.objectGroups.map((g: [string, number][]) => g.map(([l, i]) => [l, i] as [string, number])) } : {}),
      ...(rep?.groupHintDismissed ? { groupHintDismissed: true } : {}),
      ...(rep?.objectGlass && Object.keys(rep.objectGlass).length ? { objectGlass: JSON.parse(JSON.stringify(rep.objectGlass)) } : {}),
      ...(rep?.glassTransmits ? { glassTransmits: true } : {}),
      materials: projectMaterialsState(s.model?.root ?? null),
      importReport: rep
        ? { fileName: rep.fileName, format: rep.format, units: rep.units, upAxis: rep.upAxis, triangles: rep.triangles, objects: rep.objects, layers: rep.layers, size: rep.size, ...(typeof rep.groundUser === "number" ? { groundUser: rep.groundUser } : {}) }
        : undefined,
      ...(this.climateRelease() ? { climateRelease: this.climateRelease()! } : {}),
      // A saved release not installed here is kept, so the project gets it back where it is installed.
      ...(this.climatePin?.site === s.site.id && this.climatePin.missing ? { climateReleaseRequested: this.climatePin.missing } : {}),
      ...(this.future?.toSaved() ? { futureClimate: this.future.toSaved() } : {}),
      ...(this.roomGroundZ != null ? { roomGroundZ: this.roomGroundZ } : {}),
      ...(rep?.sha256 ? { modelSha256: rep.sha256 } : {}),
      ...(rep?.sha256Combined ? { modelSha256Combined: rep.sha256Combined } : {}),
      ...(this.radiation ? { radiationSettings: this.radiation.getSettings() } : {}),
      ...(this.sunHours ? { sunHoursSettings: this.sunHours.getSettings() } : {}),
      ...(rep?.options && Object.keys(rep.options).length ? { importOptions: { ...rep.options } } : {}),
      ...(this.analyses?.settings() ? { analyses: this.analyses.settings() } : {}),
    };
  }

  applyProjectState(p: ProjectState) {
    const s = this.s;
    s.site = SITES.find((x) => x.id === p.site.id) ?? { id: p.site.id, name: { en: p.site.id, ar: p.site.id }, lat: p.site.lat, lon: p.site.lon, tz: p.site.tz, elevation: p.site.elevation };
    s.north = p.north;
    localStorage.setItem("shams.north", String(p.north));
    this.climatePin = { site: s.site.id, ...pickRelease(p.climateReleaseRequested ?? p.climateRelease, builtinReleases(s.site.id), builtinRelease(s.site.id)) };
    this.future.open(p.futureClimate); // after the pin: it applies only to its own city and release
    this.roomGroundZ = p.roomGroundZ ?? null;
    this.rooms.invalidate();
    Object.assign(s.moment, p.moment);
    Object.assign(s.timeOpts, p.timeOptions);
    this.saveTimeOpts();
    s.showSunPath = p.showSunPath;
    s.sunPathScale = p.sunPathScale ?? 1;
    this.overlays.apply(p.siteOverlays);
    s.showShadows = p.showShadows;
    this.vp.setShadows(p.showShadows);
    if (DISPLAY_MODES.includes(p.display as DisplayMode)) this.display.set(p.display as DisplayMode);
    // Units / up axis the user may have corrected after import.
    const rep = s.model?.report as Record<string, any> | undefined;
    const saved = p.importReport;
    const savedGround = typeof saved?.groundUser === "number" && Number.isFinite(saved.groundUser) ? saved.groundUser : undefined;
    if (rep && saved && ((saved.units && rep.units !== saved.units) || (saved.upAxis && rep.upAxis !== saved.upAxis) || savedGround !== rep.groundUser)) {
      if (saved.units) { rep.units = saved.units; rep.unitsGuessed = false; setDisplayUnit(rep.units); }
      if (saved.upAxis) { rep.upAxis = saved.upAxis; rep.upAxisGuessed = false; }
      if (savedGround != null) rep.groundUser = savedGround; // the ground level the user set (review IMP-2)
      else delete rep.groundUser;
      applyPlacement(s.model!.root, s.model!.report);
      this.afterModelChange();
    }
    // Context / analysis split.
    // (layer roles, then the objects set by clicking; applyProjectRoles fires "rolechange")
    const dropped = rep && s.model ? applyProjectRoles(s.model.root, p.layerRoles, p.objectRoles, p.objectCounts) : [];
    if (rep && s.model) applyProjectGroups(s.model.root, p.objectGroups, p.objectCounts, p.groupHintDismissed);
    if (rep && s.model) applyProjectGlass(s.model.root, p.objectGlass, p.objectCounts, p.glassTransmits);
    if (dropped.length) this.s.error = () => fmt(t().assign.dropped, { layers: dropped.join(", ") });
    const mats = applyProjectMaterials(s.model?.root ?? null, p.materials); // also loads the project's custom materials
    if (mats.dropped.length) this.s.error = () => fmt(mt().dropped, { layers: mats.dropped.join(", ") });
    else if (mats.unknown.length) this.s.error = () => fmt(mt().unknownIds, { ids: mats.unknown.join(", ") });
    this.climate?.reset(); // a project may use another city: its own climate file
    // Older project files have no panel settings: they open with the defaults, not with the previous project's.
    this.radiation?.applySettings(p.radiationSettings ?? this.defaultSettings.rad);
    this.sunHours?.applySettings(p.sunHoursSettings ?? this.defaultSettings.sun);
    this.analyses?.apply(p.analyses);
    this.radiation?.reset();
    this.rebuildSunPath();
    this.updateSun();
    this.renderChrome();
    this.vp.setCameraState(p.camera);
    this.vp.invalidateShadows();
  }

  /** Back to an empty scene with default settings (New project, and before opening a project). */
  resetProject() {
    const s = this.s;
    s.playing = false;
    if (s.model) disposeModel(s.model.root);
    this.vp.modelRoot.clear();
    s.model = null;
    this.rooms?.setRoot(null);
    this.roomGroundZ = null;
    setDisplayUnit("m");
    s.error = null;
    this.lastModel = null;
    applyProjectMaterials(null, undefined); // no custom materials from the previous project
    s.site = newProjectSite();
    this.climatePin = null; // a new project uses (and records) the default release (data/epw/releases.json)
    this.future?.open(undefined);
    this.climate?.reset();
    this.sunHours?.reset();
    this.radiation?.reset();
    void releaseAnalysisPool(); // the closed model's geometry leaves the workers
    this.sunHours?.applySettings(this.defaultSettings.sun);
    this.radiation?.applySettings(this.defaultSettings.rad);
    this.analyses?.apply(undefined);
    s.north = 0;
    localStorage.setItem("shams.north", "0");
    s.moment = todayNoon(s.site.tz);
    s.showSunPath = true;
    s.sunPathScale = 1;
    this.overlays?.apply(undefined);
    s.showShadows = true;
    this.vp.setShadows(true);
    this.afterModelChange();
    this.vp.setView("persp");
    this.renderChrome();
  }

  pickModelFile() {
    void this.openModel();
  }

  /** Imports model bytes the same way as a dropped file. Returns an error message, or null. */
  async loadModel(name: string, data: Blob | Uint8Array, companions: BlobFile[] = [], parse?: ParseOptions): Promise<string | null> {
    await this.load(new File([data as BlobPart], name), companions.map((c) => new File([c.data as BlobPart], c.name)), parse ?? this.parseOpts);
    return this.s.error === null ? null : msgText(this.s.error);
  }

  /** Sun hours, radiation or an analysis panel is running. */
  private analysisRunning(): boolean {
    return !!this.sunHours?.isRunning || !!this.radiation?.isRunning || !!this.analyses?.running();
  }

  /**
   * An analysis panel's own model (the massing editor) becomes the project model: imported as a
   * live-link update is (quiet, held while an analysis runs). Settings are carried only when the
   * model on screen came from a file of the same name, i.e. an earlier version of the same model.
   */
  private async replaceModel(file: File, keepView: boolean): Promise<{ ok: boolean; held?: boolean; cancelled?: boolean; error?: string }> {
    if (this.analysisRunning()) return { ok: false, held: true };
    if (this.s.busy || this.importAbort) return { ok: false, error: t().modelBusy };
    const prev = this.s.model;
    let captured: CarriedSettings | null = null;
    const carry: LinkCarry | null = prev && prev.report.fileName === file.name
      ? { capture: (root) => { captured = captureSettings(root); }, apply: (root) => { if (captured) applySettings(root, captured); } }
      : null;
    const r = await this.importStaged(file, [], this.parseOpts, { quiet: true, carry, keepView: keepView && !!prev });
    if (r.ok && this.analysisRunning()) return { ok: false, held: true };
    if (r.ok) r.commit();
    this.renderPanel();
    this.renderHeader();
    return r.ok ? { ok: true } : { ok: false, cancelled: r.cancelled, error: r.error };
  }

  /** Empties the scene (project settings stay). Refused while an analysis or an import runs. */
  private clearModel(): boolean {
    const s = this.s;
    if (!s.model) return true;
    if (this.analysisRunning() || s.busy || this.importAbort) return false;
    disposeModel(s.model.root);
    this.vp.modelRoot.clear();
    s.model = null;
    this.lastModel = null;
    this.vp.setBounds(new THREE.Box3());
    this.afterModelChange();
    this.rebuildSunPath();
    this.renderPanel();
    this.renderHeader();
    return true;
  }

  /** What the live link needs from the app (src/link/controller.ts). */
  private linkHost(): LinkHost {
    return {
      importLinked: async (file, o) => {
        const display = this.link?.status.units || undefined;
        const r = await this.importStaged(file, [], this.parseOpts, { quiet: true, carry: o.carry, keepView: o.keepView, displayUnit: display });
        // An analysis started while the update was read: keep its model; the update waits (review S3).
        if (r.ok && this.analysisRunning()) return { ok: false, held: true };
        if (r.ok) r.commit();
        this.renderPanel();
        this.renderHeader();
        return r.ok ? { ok: true } : { ok: false, cancelled: r.cancelled, error: r.error };
      },
      busy: () => !!this.s.busy || this.importAbort !== null,
      analysisRunning: () => this.analysisRunning(),
      model: () => this.s.model,
      north: () => this.s.north,
      setNorth: (v) => { this.setNorth(v); this.renderPanel(); },
      changed: () => { if (this.s.rail === "model") this.renderPanel(); },
    };
  }

  /** Imports a project's model without touching the scene (ProjectHost; see importStaged). */
  prepareModel(name: string, data: ModelBytes | Uint8Array, companions: { name: string; data: ModelBytes | Uint8Array }[] = [], parse?: ParseOptions): Promise<PreparedModel> {
    // A project opened by the core: the model and companions are cache files the importer reads by path.
    const file = (n: string, d: ModelBytes | Uint8Array): File | DiskFile => (isCached(d) ? { cached: d, name: n } : new File([d as BlobPart], n));
    return this.importStaged(file(name, data), companions.map((c) => file(c.name, c.data)), parse ?? this.parseOpts);
  }

  /**
   * 512 x 320 PNG of the viewport: renders one frame and copies it in the same frame. Always the
   * full view, as exports: a Save or autosave during a drag on a slow machine would otherwise
   * catch the simplified view while moving (no edges, no AO; review NS5).
   */
  captureThumbnail(): Promise<Uint8Array | null> {
    const canvas = this.vp.renderer.domElement;
    this.vp.motion.settle();
    return new Promise((resolve) => {
      const timeout = setTimeout(() => { setCaptureLight(false); resolve(null); }, 2000);
      setCaptureLight(true); // thumbnails keep a light backdrop: draw lines and shadows for it
      this.thumbWaiters.push(() => {
        clearTimeout(timeout);
        setCaptureLight(false);
        const W = 512, H = 320;
        const out = document.createElement("canvas");
        out.width = W;
        out.height = H;
        const ctx = out.getContext("2d")!;
        const g = ctx.createLinearGradient(0, 0, 0, H);
        if (this.display.mode === "arctic") { g.addColorStop(0, "#e9ecf0"); g.addColorStop(1, "#ffffff"); }
        else { g.addColorStop(0, "#c9ced6"); g.addColorStop(0.55, "#e9ebee"); g.addColorStop(1, "#f4f5f6"); }
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        ditherCanvas(ctx, W, H);
        // Cover-fit the viewport into the thumbnail.
        const scale = Math.max(W / canvas.width, H / canvas.height);
        const sw = W / scale, sh = H / scale;
        ctx.drawImage(canvas, (canvas.width - sw) / 2, (canvas.height - sh) / 2, sw, sh, 0, 0, W, H);
        out.toBlob(async (b) => resolve(b ? new Uint8Array(await b.arrayBuffer()) : null), "image/png");
      });
      this.vp.requestRender();
    });
  }

  private bindDrop() {
    const v = this.els.view;
    if (isTauri()) {
      // The desktop window takes drops itself (Tauri's drag-drop handler; the page sees no
      // files) and gives their paths, which the shell has put in the fs scope (lib.rs).
      void import("@tauri-apps/api/webview").then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent((e) => {
          const p = e.payload;
          if (p.type === "enter" || p.type === "over") {
            this.els.drop.hidden = false;
            this.els.drop.textContent = t().openHint;
          } else if (p.type === "leave") this.els.drop.hidden = true;
          else if (p.type === "drop") {
            this.els.drop.hidden = true;
            void this.loadPaths(p.paths);
          }
        }),
      ).catch((err) => console.warn("[Noor] drag and drop unavailable", err));
      return;
    }
    v.addEventListener("dragover", (e) => {
      e.preventDefault();
      this.els.drop.hidden = false;
      this.els.drop.textContent = t().openHint;
    });
    v.addEventListener("dragleave", () => (this.els.drop.hidden = true));
    v.addEventListener("drop", (e) => {
      e.preventDefault();
      this.els.drop.hidden = true;
      void this.loadFiles([...(e.dataTransfer?.files ?? [])]);
    });
  }

  /** Shortcuts use physical keys (event.code), so they work on Arabic keyboards too. */
  private bindKeys() {
    const views: Record<string, ViewName> = {
      Digit1: "top", Numpad1: "top", Digit2: "north", Digit3: "east", Digit4: "south", Digit5: "west",
      Digit6: "isoSW", Digit7: "isoSE", Digit8: "isoNE", Digit9: "isoNW", Digit0: "persp", Numpad0: "persp",
    };
    const ORBIT = THREE.MathUtils.degToRad(15), TILT = THREE.MathUtils.degToRad(10);
    const arrows: Record<string, [number, number]> = { ArrowLeft: [ORBIT, 0], ArrowRight: [-ORBIT, 0], ArrowUp: [0, TILT], ArrowDown: [0, -TILT] };
    // Clicking or scrolling in the 3D view takes the keyboard back from a panel field, so the
    // view keys then turn the view instead of typing into (or scrolling to) that field.
    const release = () => {
      const a = document.activeElement as HTMLElement | null;
      if (a && a !== document.body && !this.els.view.contains(a)) a.blur();
    };
    this.els.view.addEventListener("pointerdown", release, true);
    this.els.view.addEventListener("wheel", release, { capture: true, passive: true });
    window.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      const field = tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA" || !!el?.isContentEditable;
      // Tick boxes, radio buttons and sliders take no typing: number keys still change the view there.
      const typing = field && !(tag === "INPUT" && ["checkbox", "radio", "range", "button", "color"].includes((el as HTMLInputElement).type));
      if (typing || (field && arrows[e.code])) return;
      if (arrows[e.code] && document.querySelector("dialog[open], .home:not([hidden])")) return;
      if (views[e.code]) this.vp.setView(views[e.code], this.s.north);
      else if (arrows[e.code]) this.vp.nav.orbit(...arrows[e.code]);
      else if (e.code === "KeyF" || e.code === "KeyZ") this.vp.fit();
      else if (e.code === "KeyP") this.vp.setProjection(!this.vp.isOrtho);
      else if (e.code === "KeyS") this.viewFromSun();
      else if (e.code === "Space") {
        if (spaceIsForControl(e.target as HTMLElement | null)) return; // Space presses the focused button; a dialog keeps its own keys
        e.preventDefault();
        this.togglePlay();
      } else if (e.code === "BracketRight") this.setMoment({ minutes: Math.min(this.s.moment.minutes + Math.max(this.s.timeOpts.step, 5), 1439) });
      else if (e.code === "BracketLeft") this.setMoment({ minutes: Math.max(this.s.moment.minutes - Math.max(this.s.timeOpts.step, 5), 0) });
      else return;
      e.preventDefault();
    });
  }
}

/** How importStaged runs: quietly (no panel switch) and, for a live-link update, keeping settings and view. */
interface StageOptions {
  quiet?: boolean;
  carry?: LinkCarry | null;
  /** Keep the north angle (re-reading the same model): the file's true north is not applied. */
  keepNorth?: boolean;
  keepView?: boolean;
  /** Display unit to show instead of the model's (a linked model is metres; its source may draw in mm). */
  displayUnit?: Units;
}

function todayNoon(tz: number, minutes = 12 * 60): Moment {
  const now = new Date(Date.now() + tz * 3600000);
  const month = now.getUTCMonth() + 1;
  const day = month === 2 ? Math.min(now.getUTCDate(), 28) : now.getUTCDate(); // REF_YEAR has no 29 Feb
  return { month, day, minutes };
}

/** Rails whose result maps the value probe reads. */
const PROBE_RAILS: string[] = ["sunHours", "radiation", "a:pv", "a:sky"];

/** The probe's tooltip: what, the value, extra lines; numbers and units isolated so Arabic text does not reorder them. */
function renderProbe(tip: HTMLElement, r: ProbeReading) {
  clear(tip);
  tip.append(
    h("div", { class: "probe-title" }, r.title),
    h("div", { class: "probe-value" }, h("bdi", {}, r.value)),
  );
  if (r.rows?.length) {
    tip.append(h("table", { class: "probe-rows" }, ...r.rows.map(([k, v]) => h("tr", {}, k ? h("th", {}, k) : null, h("td", { colSpan: k ? 1 : 2 }, h("bdi", {}, v))))));
  }
  if (r.note) tip.append(h("div", { class: "probe-note" }, r.note));
  tip.append(h("div", { class: "probe-hint" }, t().probe.close));
}

function table(rows: [string, string][]) {
  // Values are numbers with units: isolate them left-to-right so Arabic does not reverse "11 × 74 × 9 m".
  return h("table", { class: "kv" }, ...rows.map(([k, v]) => h("tr", {}, h("th", {}, k), h("td", {}, h("bdi", { dir: "ltr" }, v)))));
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
  disposeSources(o);
}

/** +-1 step of noise on a canvas gradient so it shows no 8-bit bands. */
function ditherCanvas(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = Math.random() + Math.random() - 1;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}
