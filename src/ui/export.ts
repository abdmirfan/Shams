/**
 * Export tool: the panel on the "Export" rail item.
 * PNG / JPEG of the current view at any size, the PDF studio sheet, and the
 * Sun Hours results as CSV. The work is done in src/export/.
 */
import * as THREE from "three";
import { fmt, lang, t } from "../i18n";
import type { Site } from "../site";
import type { Moment } from "../solar/time";
import { toModelAxes } from "../solar/time";
import type { Viewport } from "../viewport/viewport";
import type { Display } from "../viewport/display";
import type { SunHoursTool } from "./sunhours";
import { safeFileName } from "../project/format";
import { buildCsv, csvBytes, SUN_HOURS_COLUMNS, sunHoursRows, type Cell } from "../export/csv";
import { APP_VERSION, ERA5_CITATION, ERA5_CREDIT } from "../export/credits";
import { ARCTIC_GRADIENT, iso, LIGHT_GRADIENT, parseCssGradient, type GradientStops, type LegendSpec } from "../export/draw2d";
import { exportImage } from "../export/image";
import { DPIS, estimateBytes, formatBytes, PAPERS, resolveSize, sizeProblem, type ExportFormat, type Orientation, type Paper } from "../export/paper";
import { nextTask, type RenderEnv } from "../export/render";
import { pickSaveTarget } from "../export/save";
import { exportSheet, mapCamera } from "../export/sheet";
import { sheetLayout } from "../export/layout";
import { paperMm } from "../export/paper";
import { displayUnit, len } from "./lengths";
import { clear, h } from "./dom";

export interface ExportHost {
  vp: Viewport;
  display: Display;
  sunPath: THREE.Object3D;
  sunHours: SunHoursTool;
  projectName(): string;
  /** Imported model (file name, import shift) or null. */
  model(): { root: THREE.Object3D; report: { fileName: string; shift: [number, number, number]; sourceOrigin?: [number, number, number] } } | null;
  site(): Site;
  north(): number;
  moment(): Moment;
  /** "21 Dec · 12:00" in the time bar's clock and time base. */
  momentLabel(): string;
  /** True when the exported results use the climate file (ERA5 credit). Sun hours is geometric: false. */
  climateUsed(): boolean;
  rerenderPanel(): void;
}

type PresetId = "screen1" | "screen2" | "screen4" | "print" | "custom";

interface Settings {
  format: ExportFormat;
  preset: PresetId;
  paper: Paper;
  dpi: number;
  orientation: Orientation;
  customW: number;
  customH: number;
  transparent: boolean;
  jpegBg: "viewport" | "white";
  grid: boolean;
  sunPath: boolean;
  legend: boolean;
  /** PDF sheet: its own paper settings (default A3 landscape, 300 DPI). */
  pdfPaper: Paper;
  pdfDpi: number;
  pdfOrientation: Orientation;
}

const DEFAULTS: Settings = {
  format: "png", preset: "screen2", paper: "A3", dpi: 300, orientation: "landscape", customW: 3000, customH: 2000,
  transparent: true, jpegBg: "viewport", grid: true, sunPath: true, legend: true,
  pdfPaper: "A3", pdfDpi: 300, pdfOrientation: "landscape",
};
const KEY = "shams.export";

function loadSettings(): Settings {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}

export class ExportTool {
  private s = loadSettings();
  private running: AbortController | null = null;
  private progress = 0;
  private message: { kind: "ok" | "error" | "muted"; text: string } | null = null;
  private busyEl: HTMLElement;
  private lastTiming = "";

  constructor(private host: ExportHost) {
    this.busyEl = h("div", { class: "export-busy", hidden: true, role: "status" });
    host.vp.container.parentElement?.append(this.busyEl);
  }

  private save() {
    localStorage.setItem(KEY, JSON.stringify(this.s));
  }
  private set(patch: Partial<Settings>) {
    Object.assign(this.s, patch);
    this.save();
    this.message = null;
    this.host.rerenderPanel();
  }

  /** Output size in pixels for the current choices. */
  size(): { w: number; h: number } {
    const s = this.s;
    if (s.format === "pdf") return resolveSize({ kind: "print", paper: s.pdfPaper, dpi: s.pdfDpi, orientation: s.pdfOrientation }, { w: 1, h: 1 });
    const c = this.host.vp.container;
    const css = { w: Math.max(1, c.clientWidth), h: Math.max(1, c.clientHeight) };
    const p = s.preset;
    if (p === "print") return resolveSize({ kind: "print", paper: s.paper, dpi: s.dpi, orientation: s.orientation }, css);
    if (p === "custom") return resolveSize({ kind: "custom", w: s.customW, h: s.customH }, css);
    return resolveSize({ kind: "screen", factor: p === "screen1" ? 1 : p === "screen2" ? 2 : 4 }, css, window.devicePixelRatio || 1);
  }

  // ---------------------------------------------------------------- panel

  renderPanel(el: HTMLElement) {
    const T = t().export;
    const s = this.s;
    const busy = !!this.running;
    const results = this.host.sunHours.exportData;
    const seg = <V extends string>(value: V, choices: [V, string][], f: (v: V) => void) =>
      h("div", { class: "seg" }, ...choices.map(([v, label]) => h("button", { class: v === value ? "on" : "", disabled: busy, onclick: () => f(v) }, label)));
    const select = <V extends string | number>(value: V, choices: [V, string][], f: (v: V) => void) =>
      h("select", { disabled: busy, onchange: (e: Event) => { const raw = (e.target as HTMLSelectElement).value; f((typeof value === "number" ? Number(raw) : raw) as V); } },
        ...choices.map(([v, label]) => h("option", { value: String(v), selected: v === value }, label)));
    const paperSel = (v: Paper, f: (p: Paper) => void) => select(v, PAPERS.map((p) => [p, p] as [Paper, string]), f);
    const dpiSel = (v: number, f: (d: number) => void) => select(v, DPIS.map((d) => [d, fmt(T.dpiN, { n: d })] as [number, string]), f);
    const orientSeg = (v: Orientation, f: (o: Orientation) => void) => seg(v, [["portrait", T.portrait], ["landscape", T.landscape]], f);

    el.append(
      h("div", { class: "field" }, h("span", {}, T.format),
        seg(s.format, [["png", T.png], ["jpeg", T.jpeg], ["pdf", T.pdf], ["csv", T.csv]], (v) => this.set({ format: v }))),
    );

    if (s.format === "png" || s.format === "jpeg") {
      el.append(h("label", { class: "field" }, T.size, select(s.preset, [
        ["screen1", T.screen], ["screen2", T.x2], ["screen4", T.x4], ["print", T.print], ["custom", T.custom],
      ], (v) => this.set({ preset: v }))));
      if (s.preset === "print") {
        el.append(
          h("label", { class: "field" }, T.paper, paperSel(s.paper, (v) => this.set({ paper: v }))),
          h("label", { class: "field" }, T.dpi, dpiSel(s.dpi, (v) => this.set({ dpi: v }))),
          h("div", { class: "field" }, h("span", {}, T.orientation), orientSeg(s.orientation, (v) => this.set({ orientation: v }))),
        );
      } else if (s.preset === "custom") {
        const num = (key: "customW" | "customH", label: string) => h("label", { class: "field" }, label, h("input", {
          type: "number", min: "16", max: "32000", step: "1", value: String(s[key]), disabled: busy,
          onchange: (e: Event) => {
            const v = Math.round(Number((e.target as HTMLInputElement).value));
            if (Number.isFinite(v) && v > 0) this.set({ [key]: v } as Partial<Settings>);
          },
        }));
        el.append(num("customW", T.width), num("customH", T.height));
      }
      if (s.format === "png") {
        el.append(toggle(T.transparent, s.transparent, (v) => this.set({ transparent: v }), busy));
        if (s.transparent) el.append(h("p", { class: "muted small" }, T.transparentNote));
      }
      if (s.format === "jpeg" || !s.transparent) {
        el.append(h("label", { class: "field" }, T.background, select(s.jpegBg, [["viewport", T.bgViewport], ["white", T.bgWhite]], (v) => this.set({ jpegBg: v }))));
      }
    } else if (s.format === "pdf") {
      el.append(
        h("label", { class: "field" }, T.paper, paperSel(s.pdfPaper, (v) => this.set({ pdfPaper: v }))),
        h("label", { class: "field" }, T.dpi, dpiSel(s.pdfDpi, (v) => this.set({ pdfDpi: v }))),
        h("div", { class: "field" }, h("span", {}, T.orientation), orientSeg(s.pdfOrientation, (v) => this.set({ pdfOrientation: v }))),
        h("p", { class: "muted small" }, T.pdfNote),
      );
    } else {
      el.append(h("p", { class: "muted small" }, results ? T.csvNote : T.needResults));
    }

    if (s.format !== "csv") {
      el.append(
        toggle(T.grid, s.grid, (v) => this.set({ grid: v }), busy),
        toggle(T.sunPath, s.sunPath, (v) => this.set({ sunPath: v }), busy),
      );
      if (s.format !== "pdf") {
        el.append(toggle(T.legend, s.legend, (v) => this.set({ legend: v }), busy || !results));
        if (!results) el.append(h("p", { class: "muted small" }, T.legendNote));
      }
    }

    // Resulting size and an estimate of the file size.
    let problem: string | null = null;
    if (s.format === "csv") {
      const cells = results ? results.grids.reduce((n, g) => n + g.count, 0) : 0;
      if (results) el.append(h("p", { class: "export-size" }, h("bdi", {}, `${fmt(T.rows, { n: cells.toLocaleString("en-US") })} · ${fmt(T.approx, { s: formatBytes(estimateBytes("csv", 0, 0, { cells })) })}`)));
      else problem = "";
    } else {
      const { w, h: hh } = this.size();
      const p = sizeProblem(s.format, w, hh);
      if (p) problem = p === "tooLarge" ? T.tooLarge : T.tooSmall;
      const est = estimateBytes(s.format, w, hh, { transparent: s.format === "png" && s.transparent });
      el.append(h("p", { class: "export-size" }, h("bdi", { dir: "ltr" }, `${fmt(T.pixels, { w: w.toLocaleString("en-US"), h: hh.toLocaleString("en-US") })}`), " · ", h("bdi", {}, fmt(T.approx, { s: formatBytes(est) }))));
    }
    if (problem) el.append(h("p", { class: "warn" }, problem));

    if (busy) {
      el.append(
        h("div", { class: "progress" }, h("div", { class: "bar export-bar", style: `width:${Math.round(this.progress * 100)}%` })),
        h("button", { class: "btn wide", onclick: () => this.running?.abort() }, T.cancel),
      );
    } else {
      const label = { png: "PNG", jpeg: "JPEG", pdf: "PDF", csv: "CSV" }[s.format];
      el.append(h("button", { class: "btn primary wide", disabled: problem != null, onclick: () => void this.run() }, fmt(T.exportBtn, { f: label })));
    }
    if (this.message) el.append(h("p", { class: this.message.kind === "error" ? "error" : this.message.kind === "ok" ? "export-done" : "muted" }, h("bdi", {}, this.message.text)));
  }

  // ---------------------------------------------------------------- run

  private env(): RenderEnv {
    const mode = this.host.display.mode;
    return { vp: this.host.vp, usesComposer: mode === "rendered" || mode === "arctic", sunPath: this.host.sunPath };
  }

  /** The viewport's backdrop in its light look (exports never use the dark theme). */
  private viewportGradient(): GradientStops {
    const mode = this.host.display.mode;
    if (mode === "arctic") return ARCTIC_GRADIENT;
    if (mode === "rendered") return parseCssGradient(this.host.vp.container.style.background) ?? LIGHT_GRADIENT;
    return LIGHT_GRADIENT;
  }

  private periodShort(): string {
    const r = this.host.sunHours.exportData;
    if (r) return r.period;
    const m = this.host.moment();
    return `${m.day} ${t().months[m.month - 1]}`;
  }

  private fileName(ext: string): string {
    const T = t().export;
    const r = this.host.sunHours.exportData;
    const what = this.s.format === "csv" || r ? `${T.fileSunHours} ${this.periodShort()}` : this.s.format === "pdf" ? `${T.fileSheet} ${this.periodShort()}` : `${T.fileView} ${this.periodShort()}`;
    return `${safeFileName(`${this.host.projectName()} – ${what}`)}.${ext}`;
  }

  /** "Noor · House · Baghdad · 21 Dec · 4 per hour" (+ climate release when climate data is used). */
  private headerLine(): string {
    const T = t();
    const site = this.host.site();
    const r = this.host.sunHours.exportData;
    const parts = [T.appName, iso(this.host.projectName()), site.name[lang()], r ? `${T.sunHours.legendTitle} · ${iso(r.label)}` : iso(this.host.momentLabel())];
    if (this.host.climateUsed() && site.climateRelease) parts.push(`ERA5 ${site.climateRelease}`);
    return parts.join(" · ");
  }

  private legendSpec(): LegendSpec | null {
    const r = this.host.sunHours.exportData;
    if (!r) return null;
    const T = t().sunHours;
    return { legend: r.legend, title: T.legendTitle, sub: iso(r.label), zeroLabel: T.zero };
  }

  private northDir() {
    const n = toModelAxes([0, 1, 0], this.host.north());
    return new THREE.Vector3(n[0], n[1], 0);
  }

  private setProgress(f: number) {
    this.progress = f;
    const pct = Math.round(f * 100);
    document.querySelectorAll<HTMLElement>(".export-bar").forEach((b) => (b.style.width = `${pct}%`));
    const txt = this.busyEl.querySelector(".export-busy-text");
    if (txt) txt.textContent = `${t().export.busy} ${pct}%`;
  }

  private showBusy(on: boolean) {
    const T = t().export;
    clear(this.busyEl);
    this.busyEl.hidden = !on;
    if (!on) return;
    this.busyEl.append(h("div", { class: "export-busy-card" },
      h("div", { class: "export-busy-text" }, `${T.busy} 0%`),
      h("div", { class: "progress" }, h("div", { class: "bar export-bar", style: "width:0%" })),
      h("button", { class: "btn", onclick: () => this.running?.abort() }, T.cancel),
    ));
  }

  async run() {
    if (this.running) return;
    const T = t().export;
    const s = this.s;
    const ext = { png: "png", jpeg: "jpg", pdf: "pdf", csv: "csv" }[s.format];
    const filterName = { png: "PNG image", jpeg: "JPEG image", pdf: "PDF", csv: "CSV" }[s.format];
    const target = await pickSaveTarget(this.fileName(ext), { name: filterName, ext }, T.dialogTitle);
    if (!target) return;
    const ctrl = new AbortController();
    this.running = ctrl;
    this.message = null;
    this.progress = 0;
    this.host.rerenderPanel();
    const big = s.format !== "csv";
    if (big) this.showBusy(true);
    const t0 = performance.now();
    try {
      let blob: Blob;
      if (s.format === "csv") blob = await this.buildCsv(ctrl.signal);
      else if (s.format === "pdf") blob = await this.buildPdf(ctrl.signal);
      else blob = await this.buildImage(ctrl.signal);
      if (ctrl.signal.aborted) throw new DOMException("cancelled", "AbortError");
      this.setProgress(1);
      const bt = document.querySelector(".export-busy-text");
      if (bt) bt.textContent = T.saving;
      await target.write(blob);
      this.lastTiming = `${((performance.now() - t0) / 1000).toFixed(1)} s, ${formatBytes(blob.size)}`;
      this.message = { kind: "ok", text: `${fmt(T.done, { name: target.label })} (${this.lastTiming})` };
    } catch (e) {
      if ((e as Error)?.name === "AbortError") this.message = { kind: "muted", text: T.cancelled };
      else {
        console.error(e);
        this.message = { kind: "error", text: fmt(T.failed, { e: (e as Error)?.message ?? String(e) }) };
      }
    } finally {
      this.running = null;
      this.showBusy(false);
      this.host.vp.requestRender();
      this.host.rerenderPanel();
    }
  }

  private async buildImage(signal: AbortSignal): Promise<Blob> {
    const s = this.s;
    const { w, h: hh } = this.size();
    const r = this.host.sunHours.exportData;
    const vp = this.host.vp;
    return exportImage(this.env(), {
      format: s.format as "png" | "jpeg", width: w, height: hh,
      transparent: s.transparent,
      background: s.jpegBg === "white" ? "white" : this.viewportGradient(),
      showGrid: s.grid, showSunPath: s.sunPath,
      results: r ? { root: r.root, visible: r.shown } : null,
      legend: s.legend && r?.shown ? this.legendSpec() : null,
      header: this.headerLine(),
      northDir: this.northDir(), target: vp.nav.target.clone(), arrowLength: vp.sceneRadius * 0.25,
      rtl: lang() === "ar",
      signal, onProgress: (f) => this.setProgress(f),
    });
  }

  private async buildPdf(signal: AbortSignal): Promise<Blob> {
    const s = this.s;
    const L = t();
    const T = L.export.sheet;
    const host = this.host;
    const vp = host.vp;
    const site = host.site();
    const r = host.sunHours.exportData;
    const model = host.model();
    const now = new Date();
    const date = `${now.getDate()} ${L.months[now.getMonth()]} ${now.getFullYear()}`;
    const climate = host.climateUsed() && site.climateRelease ? ` · ERA5 ${site.climateRelease}` : "";
    const siteLine = `${site.name[lang()]} · ${iso(`${site.lat.toFixed(4)}°, ${site.lon.toFixed(4)}° · UTC+${site.tz}`)} · ${fmt(T.north, { n: host.north() })}${climate}`;
    const period = iso(r ? r.label : host.momentLabel());
    const SH = L.sunHours;
    const stats: [string, string][] = r ? [
      [SH.mean, `${r.stats.mean.toFixed(1)} h`],
      ...(r.stats.surfaceMean != null && r.stats.groundMean != null ? [[SH.meanSurface, `${r.stats.surfaceMean.toFixed(1)} h`], [SH.meanGround, `${r.stats.groundMean.toFixed(1)} h`]] as [string, string][] : []),
      [SH.min, `${r.stats.min.toFixed(1)} h`],
      [SH.max, `${r.stats.max.toFixed(1)} h`],
      [SH.cells, `${r.stats.cells.toLocaleString("en-US")} · ${len(r.stats.size)}`],
    ] : [];
    const credits: { text: string; rtl: boolean }[] = [{ text: fmt(T.madeWith, { v: APP_VERSION }), rtl: lang() === "ar" }];
    if (host.climateUsed()) {
      if (T.era5Ar) credits.push({ text: T.era5Ar, rtl: true });
      credits.push({ text: ERA5_CREDIT, rtl: false }, { text: ERA5_CITATION, rtl: false });
    }
    let map = null;
    if (r) {
      const box = new THREE.Box3();
      for (const g of r.grids) {
        const c = g.centroids;
        for (let i = 0; i < c.length; i += 3) box.expandByPoint(new THREE.Vector3(c[i], c[i + 1], c[i + 2]));
      }
      if (model) box.union(new THREE.Box3().setFromObject(model.root));
      const mm = paperMm(s.pdfPaper, s.pdfOrientation);
      const lay = sheetLayout(mm.w, mm.h, true);
      // Keep the legend's corner free: it is about 32 design units wide.
      const cam = mapCamera(box, this.northDir(), lay.map!.w / lay.map!.h, Math.min(0.4, (32 * lay.u) / lay.map!.w), lang() === "ar");
      const centre = box.getCenter(new THREE.Vector3());
      map = {
        camera: cam, results: { root: r.root, visible: true }, legend: this.legendSpec()!,
        northDir: this.northDir(), target: centre, arrowLength: Math.max(box.getSize(new THREE.Vector3()).length() * 0.1, 1),
      };
    }
    return exportSheet(this.env(), {
      paper: s.pdfPaper, orientation: s.pdfOrientation, dpi: s.pdfDpi, rtl: lang() === "ar", lang: lang(),
      producer: `Noor ${APP_VERSION}`,
      text: {
        sheetTitle: T.title, projectName: iso(host.projectName()), topRight: `${site.name[lang()]} · ${date}`,
        viewCaption: T.view, mapCaption: T.map,
        titleBlock: [
          [T.project, iso(host.projectName())],
          [T.model, iso(model?.report.fileName ?? "—")],
          [T.site, siteLine],
          [T.date, date],
          [T.period, period],
          [T.units, fmt(T.unitsValue, { u: displayUnit() })],
        ],
        statsTitle: T.stats, stats,
        methodTitle: T.method,
        method: r ? fmt(T.methodSunHours, { n: r.timestep, s: iso(len(r.stats.size)) }) : T.methodView,
        creditsTitle: T.credits, credits, north: "N",
      },
      main: {
        showGrid: s.grid, showSunPath: s.sunPath, results: r ? { root: r.root, visible: r.shown } : null,
        background: this.viewportGradient(),
        northDir: this.northDir(), target: vp.nav.target.clone(), arrowLength: vp.sceneRadius * 0.25,
      },
      map,
      signal, onProgress: (f) => this.setProgress(f),
    });
  }

  private async buildCsv(signal: AbortSignal): Promise<Blob> {
    const r = this.host.sunHours.exportData;
    if (!r) throw new Error(t().export.needResults);
    const host = this.host;
    const site = host.site();
    const model = host.model();
    // Layer of each analysis geometry, in the order the run collected them
    // (same traversal and filter as SunHoursTool.run; results reset on any role change).
    const layers: (string | undefined)[] = [];
    model?.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry?.getAttribute("position") || m.userData.role === "context") return;
      layers.push(m.userData.layer != null ? String(m.userData.layer) : undefined);
    });
    const shift = model?.report.shift ?? [0, 0, 0];
    const fx = (v: number) => Number(v.toFixed(3));
    const comments = [
      `Noor ${APP_VERSION} - direct sun hours, one row per grid cell`,
      `Project: ${host.projectName()}`,
      `Model file: ${model?.report.fileName ?? "-"}`,
      `Site: ${site.name.en}${site.name.ar !== site.name.en ? ` / ${site.name.ar}` : ""}, lat ${site.lat.toFixed(4)}, lon ${site.lon.toFixed(4)}, UTC+${site.tz}, north angle ${host.north()} deg`,
      `Period: ${r.period}`,
      `Timestep: ${r.timestep} per hour (each sample = ${fx(1 / r.timestep)} h)`,
      `Cell size: ${fx(r.stats.size)} m${r.stats.coarsened ? " (raised to stay within the cell limit)" : ""}; cells: ${r.stats.cells}`,
      `Coordinates: metres, Noor model axes (x east, y north before the north angle, z up); the model was moved by (${shift.map(fx).join("; ")}) m for viewing`,
      `Normals: unit vectors; surface cells count sun on both sides, ground cells on the upper side`,
      `Exported: ${new Date().toISOString()}`,
    ];
    if (host.climateUsed()) comments.push(ERA5_CREDIT, ERA5_CITATION);
    // Rows in batches, yielding so a 200k-cell file never blocks the UI for long.
    const rows: Cell[][] = [];
    const total = r.stats.cells;
    let i = 0;
    for (const row of sunHoursRows(r.grids, r.values, layers)) {
      rows.push(row);
      if (++i % 20000 === 0) {
        if (signal.aborted) throw new DOMException("cancelled", "AbortError");
        this.setProgress(0.9 * (i / total));
        await nextTask();
      }
    }
    const text = buildCsv(comments, SUN_HOURS_COLUMNS, rows);
    return new Blob([csvBytes(text) as BlobPart], { type: "text/csv;charset=utf-8" });
  }
}

function toggle(label: string, value: boolean, set: (v: boolean) => void, disabled: boolean) {
  return h("label", { class: "toggle" },
    h("input", { type: "checkbox", checked: value, disabled, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }),
    label);
}
