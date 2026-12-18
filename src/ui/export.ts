/**
 * Export tool: the panel on the "Export" rail item.
 * PNG / JPEG of the current view at any size, the PDF studio sheet, and the
 * results on screen (Sun Hours or Radiation) as CSV. The work is done in src/export/.
 */
import * as THREE from "three";
import { fmt, lang, t } from "../i18n";
import type { Site } from "../site";
import type { Moment } from "../solar/time";
import { toModelAxes } from "../solar/time";
import type { Viewport } from "../viewport/viewport";
import type { Display } from "../viewport/display";
import type { ResultExport } from "./results";
import { csvReproComments, shortHash, type ReproInfo } from "./repro";
import { materialsStamp } from "../materials/scene";
import { LIBRARY_VERSION } from "../materials/library";
import { mt } from "../materials/strings";
import type { ClimateTool } from "./climate";
import { drawChartBand, type ChartOptions } from "../climate";
import { flateRgb, PngSink } from "../export/encoder";
import { buildPdfChunks, type PdfImage } from "../export/pdf";
import { paperPt } from "../export/paper";
import { safeFileName } from "../project/format";
import { csvParts, resultCsvBlob } from "../export/csv";
import { APP_VERSION, CMIP6_ACKNOWLEDGEMENT, CMIP6_CREDIT, ERA5_CITATION, ERA5_CREDIT, SARAH_CREDIT, satelliteRelease } from "../export/credits";
import type { FutureClimateInfo } from "../project/futureclimate";
import { ARCTIC_GRADIENT, iso, legendSize, savedLine, LIGHT_GRADIENT, parseCssGradient, type GradientStops, type LegendSpec } from "../export/draw2d";
import { exportImage } from "../export/image";
import { DPIS, estimateBytes, limitRememberedSize, formatBytes, PAPERS, resolveSize, sizeProblem, type ExportFormat, type Orientation, type Paper } from "../export/paper";
import { nextTask, type RenderEnv } from "../export/render";
import { pickSaveTarget } from "../export/save";
import { exportSheet, mapCamera } from "../export/sheet";
import { sheetLayout } from "../export/layout";
import { paperMm } from "../export/paper";
import { displayUnit, lenNum } from "./lengths";
import { h } from "./dom";
import { startTask, type TaskHandle } from "./progress";
import iconDark from "../assets/brand/icon-dark.svg";
import { gridKey } from "../export/grid-setting";

/** Noor's dark app icon as an image for the PDF title bar (null if it cannot be decoded). */
async function loadBrandIcon(): Promise<HTMLImageElement | null> {
  try {
    const img = new Image();
    img.src = iconDark;
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

export interface ExportHost {
  vp: Viewport;
  display: Display;
  sunPath: THREE.Object3D;
  /** Other reference drawings to export with sharp labels and print line weights (the site wind rose). */
  extras?(): THREE.Object3D[];
  /** Legend of what is coloured on the sun path (site overlays), when it is on screen; used when no result legend is. */
  sunPathLegend?(): LegendSpec | null;
  /** Results on screen (Sun Hours or Radiation), in the common export form; null if none. */
  results(): ResultExport | null;
  projectName(): string;
  /** Imported model (file name, import shift) or null. */
  model(): { root: THREE.Object3D; report: { fileName: string; shift: [number, number, number]; sourceOrigin?: [number, number, number]; sha256?: string; sha256Combined?: string; companionFiles?: string[]; glassTransmits?: boolean } } | null;
  site(): Site;
  north(): number;
  moment(): Moment;
  /** "21 Dec · 12:00" in the time bar's clock and time base. */
  momentLabel(): string;
  /** True when the exported results use the climate file (ERA5 credit): radiation yes, sun hours (geometric) no. */
  climateUsed(): boolean;
  /** Release of the built-in climate file for the current site (builtinRelease), null if none; not a copy stored on the site. */
  climateRelease(): string | null;
  /** The future weather file the project's climate results use (null: the present-day file). */
  futureClimate?(): FutureClimateInfo | null;
  /** The climate charts tool (chart exports use its current chart and settings). */
  climate(): ClimateTool;
  rerenderPanel(): void;
}

type PresetId = "screen1" | "screen2" | "screen4" | "print" | "custom";
type Source = "view" | "chart";
type ChartFormat = "png" | "jpeg" | "pdf";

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
  /** Grid in a transparent PNG of the view: off by default (a board image wants no floor grid). */
  gridTransparent: boolean;
  /** Leave the context buildings and site out of images and the PDF sheet's view. */
  hideContext: boolean;
  sunPath: boolean;
  legend: boolean;
  /** PDF sheet: its own paper settings (default A3 landscape, 300 DPI). */
  pdfPaper: Paper;
  pdfDpi: number;
  pdfOrientation: Orientation;
  /** What the Export panel exports: the 3D view (and sheet, CSV) or the current climate chart. */
  source: Source;
  chartFormat: ChartFormat;
}

const DEFAULTS: Settings = {
  format: "png", preset: "screen2", paper: "A3", dpi: 300, orientation: "landscape", customW: 3000, customH: 2000,
  transparent: true, jpegBg: "viewport", grid: true, gridTransparent: false, hideContext: false, sunPath: true, legend: true,
  pdfPaper: "A3", pdfDpi: 300, pdfOrientation: "landscape",
  source: "view", chartFormat: "png",
};
const KEY = "shams.export";

function loadSettings(): Settings {
  try {
    const s: Settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || "{}") };
    if (s.source !== "view" && s.source !== "chart") s.source = "view";
    if (!["png", "jpeg", "pdf"].includes(s.chartFormat)) s.chartFormat = "png";
    return limitRememberedSize(s, DEFAULTS);
  } catch {
    return { ...DEFAULTS };
  }
}

export class ExportTool {
  private s = loadSettings();
  private running: AbortController | null = null;
  private progress = 0;
  private message: { kind: "ok" | "error" | "muted"; text: string; src?: Source } | null = null;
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

  /** What is exported: the climate chart when asked from the Climate charts panel or chosen here. */
  private sourceFor(forceChart: boolean): Source {
    return forceChart ? "chart" : this.s.source;
  }

  /** Format for a source: charts are PNG, JPEG or a PDF page. */
  private formatFor(src: Source): ExportFormat {
    return src === "chart" ? this.s.chartFormat : this.s.format;
  }

  /** Output size in pixels for the current choices. */
  size(src: Source = this.s.source): { w: number; h: number } {
    const s = this.s;
    const format = this.formatFor(src);
    if (format === "pdf") return resolveSize({ kind: "print", paper: s.pdfPaper, dpi: s.pdfDpi, orientation: s.pdfOrientation }, { w: 1, h: 1 });
    let css: { w: number; h: number };
    if (src === "chart") css = this.host.climate().viewSize();
    else {
      const c = this.host.vp.container;
      css = { w: Math.max(1, c.clientWidth), h: Math.max(1, c.clientHeight) };
    }
    const p = s.preset;
    if (p === "print") return resolveSize({ kind: "print", paper: s.paper, dpi: s.dpi, orientation: s.orientation }, css);
    if (p === "custom") return resolveSize({ kind: "custom", w: s.customW, h: s.customH }, css);
    return resolveSize({ kind: "screen", factor: p === "screen1" ? 1 : p === "screen2" ? 2 : 4 }, css, window.devicePixelRatio || 1);
  }

  // ---------------------------------------------------------------- panel

  /** Climate charts rail: an "Export this chart" block under the chart settings. */
  renderChartPanel(el: HTMLElement) {
    const box = h("div", { class: "chart-export" }, h("h3", {}, t().export.chartTitle));
    el.append(box);
    this.renderPanel(box, true);
  }

  renderPanel(el: HTMLElement, forceChart = false) {
    const T = t().export;
    const s = this.s;
    const busy = !!this.running;
    const src = this.sourceFor(forceChart);
    const format = this.formatFor(src);
    const results = this.host.results();
    const seg = <V extends string>(value: V, choices: [V, string][], f: (v: V) => void) =>
      h("div", { class: "seg" }, ...choices.map(([v, label]) => h("button", { class: v === value ? "on" : "", disabled: busy, onclick: () => f(v) }, label)));
    const select = <V extends string | number>(value: V, choices: [V, string][], f: (v: V) => void) =>
      h("select", { disabled: busy, onchange: (e: Event) => { const raw = (e.target as HTMLSelectElement).value; f((typeof value === "number" ? Number(raw) : raw) as V); } },
        ...choices.map(([v, label]) => h("option", { value: String(v), selected: v === value }, label)));
    const paperSel = (v: Paper, f: (p: Paper) => void) => select(v, PAPERS.map((p) => [p, p] as [Paper, string]), f);
    const dpiSel = (v: number, f: (d: number) => void) => select(v, DPIS.map((d) => [d, fmt(T.dpiN, { n: d })] as [number, string]), f);
    const orientSeg = (v: Orientation, f: (o: Orientation) => void) => seg(v, [["portrait", T.portrait], ["landscape", T.landscape]], f);

    if (!forceChart) {
      el.append(h("div", { class: "field" }, h("span", {}, T.source),
        seg(s.source, [["view", T.srcView], ["chart", T.srcChart]], (v) => this.set({ source: v }))));
    }
    if (src === "chart") {
      el.append(h("div", { class: "field" }, h("span", {}, T.format),
        seg(s.chartFormat, [["png", T.png], ["jpeg", T.jpeg], ["pdf", T.pdfPage]], (v) => this.set({ chartFormat: v }))));
      if (!forceChart) {
        const kind = this.host.climate().kind;
        el.append(h("p", { class: "muted small" }, fmt(T.chartNote, { c: t().climate.tabs[kind] })));
      }
    } else {
      el.append(h("div", { class: "field" }, h("span", {}, T.format),
        seg(s.format, [["png", T.png], ["jpeg", T.jpeg], ["pdf", T.pdf], ["csv", T.csv]], (v) => this.set({ format: v }))));
    }

    if (format === "png" || format === "jpeg") {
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
      if (format === "png") {
        el.append(toggle(T.transparent, s.transparent, (v) => this.set({ transparent: v }), busy));
        if (s.transparent) el.append(h("p", { class: "muted small" }, src === "chart" ? T.transparentChartNote : T.transparentNote));
      }
      if (src === "view" && (format === "jpeg" || !s.transparent)) {
        el.append(h("label", { class: "field" }, T.background, select(s.jpegBg, [["viewport", T.bgViewport], ["white", T.bgWhite]], (v) => this.set({ jpegBg: v }))));
      }
    } else if (format === "pdf") {
      el.append(
        h("label", { class: "field" }, T.paper, paperSel(s.pdfPaper, (v) => this.set({ pdfPaper: v }))),
        h("label", { class: "field" }, T.dpi, dpiSel(s.pdfDpi, (v) => this.set({ pdfDpi: v }))),
        h("div", { class: "field" }, h("span", {}, T.orientation), orientSeg(s.pdfOrientation, (v) => this.set({ pdfOrientation: v }))),
        h("p", { class: "muted small" }, src === "chart" ? T.pdfChartNote : T.pdfNote),
      );
    } else {
      el.append(h("p", { class: "muted small" }, results ? T.csvNote : T.needResults));
    }

    if (src === "view" && format !== "csv") {
      el.append(
        toggle(T.grid, s[gridKey(s)], (v) => this.set({ [gridKey(s)]: v } as Partial<Settings>), busy),
        toggle(T.hideContext, s.hideContext, (v) => this.set({ hideContext: v }), busy),
        ...(s.hideContext ? [h("p", { class: "muted small" }, T.hideContextNote)] : []),
        toggle(T.sunPath, s.sunPath, (v) => this.set({ sunPath: v }), busy),
      );
      if (format !== "pdf") {
        const dots = !results && s.sunPath && !!this.host.sunPathLegend?.();
        el.append(toggle(T.legend, s.legend, (v) => this.set({ legend: v }), busy || (!results && !dots)));
        if (!results && !dots) el.append(h("p", { class: "muted small" }, T.legendNote));
      }
    }

    // Resulting size and an estimate of the file size.
    let problem: string | null = null;
    if (format === "csv") {
      const cells = results ? results.csv.table?.length ?? results.grids.reduce((n, g) => n + g.count, 0) : 0;
      if (results) el.append(h("p", { class: "export-size" }, h("bdi", {}, `${fmt(T.rows, { n: cells.toLocaleString("en-US") })} · ${fmt(T.approx, { s: formatBytes(estimateBytes("csv", 0, 0, { cells })) })}`)));
      else problem = "";
    } else {
      const { w, h: hh } = this.size(src);
      const p = sizeProblem(format, w, hh);
      if (p) problem = p === "tooLarge" ? T.tooLarge : T.tooSmall;
      // Charts are flat colour and text: they compress far better than rendered views.
      const est = estimateBytes(format, w, hh, { transparent: format === "png" && s.transparent }) * (src === "chart" ? 0.25 : 1);
      el.append(h("p", { class: "export-size" }, h("bdi", { dir: "ltr" }, `${fmt(T.pixels, { w: w.toLocaleString("en-US"), h: hh.toLocaleString("en-US") })}`), " · ", h("bdi", {}, fmt(T.approx, { s: formatBytes(est) }))));
    }
    if (problem) el.append(h("p", { class: "warn" }, problem));

    if (busy) {
      el.append(
        h("div", { class: "progress" }, h("div", { class: "bar export-bar", style: `width:${Math.round(this.progress * 100)}%` })),
        h("button", { class: "btn wide", onclick: () => this.running?.abort() }, T.cancel),
      );
    } else {
      const label = { png: "PNG", jpeg: "JPEG", pdf: "PDF", csv: "CSV" }[format];
      el.append(h("button", { class: "btn primary wide", disabled: problem != null, onclick: () => void this.run(src) }, fmt(T.exportBtn, { f: label })));
    }
    if (this.message && (this.message.src ?? src) === src) el.append(h("p", { class: this.message.kind === "error" ? "error" : this.message.kind === "ok" ? "export-done" : "muted" }, h("bdi", {}, this.message.text)));
  }

  // ---------------------------------------------------------------- run

  private env(): RenderEnv {
    const mode = this.host.display.mode;
    return { vp: this.host.vp, usesComposer: mode === "rendered" || mode === "arctic", sunPath: this.host.sunPath, extras: this.host.extras?.() };
  }

  /** The viewport's backdrop in its light look (exports never use the dark theme). */
  private viewportGradient(): GradientStops {
    const mode = this.host.display.mode;
    if (mode === "arctic") return ARCTIC_GRADIENT;
    if (mode === "rendered") return parseCssGradient(this.host.vp.container.style.background) ?? LIGHT_GRADIENT;
    return LIGHT_GRADIENT;
  }

  private periodShort(): string {
    const r = this.host.results();
    if (r) return r.period;
    const m = this.host.moment();
    return `${m.day} ${t().months[m.month - 1]}`;
  }

  private fileName(ext: string): string {
    const T = t().export;
    const r = this.host.results();
    const what = this.s.format === "csv" || r ? `${r?.fileWord ?? T.fileSunHours} ${this.periodShort()}` : this.s.format === "pdf" ? `${T.fileSheet} ${this.periodShort()}` : `${T.fileView} ${this.periodShort()}`;
    return `${safeFileName(`${this.host.projectName()} – ${what}`)}.${ext}`;
  }

  /** The legend with the climate file's credit (ERA5 release, future file) added to its subtitle. */
  private withClimateCredit(spec: LegendSpec | null): LegendSpec | null {
    const release = this.host.climateRelease();
    if (!spec || !this.host.climateUsed() || !release) return spec;
    const credit = `ERA5 ${release}${this.futureTag()}`;
    return { ...spec, sub: spec.sub ? `${spec.sub} · ${credit}` : credit };
  }

  /** The future weather file in use (only once built: results are made with it). */
  private future(): FutureClimateInfo | null {
    return this.host.futureClimate?.() ?? null;
  }

  /** " · SSP2-4.5 2050s" while a future weather file is in use. */
  private futureTag(): string {
    const f = this.future();
    return f ? ` · ${f.label}` : "";
  }

  /** CSV: the future file's recipe, enough to rebuild the same file. */
  private futureComments(): string[] {
    const f = this.future();
    if (!f) return [];
    const r = f.recipe;
    return [
      `Future climate: ${f.description ?? f.label} (a projection, not a forecast)`,
      `Future climate recipe: ${r.kind} ${r.method}, ${r.scenario} ${r.horizon}, ensemble ${r.ensemble}, base ${r.site} ERA5 ${r.baseRelease}, deltas ${r.deltaVersion}, models ${r.models.join(" ")}`,
    ];
  }

  private legendSpec(): LegendSpec | null {
    const r = this.host.results();
    if (!r) return null;
    const main: LegendSpec = { legend: r.legend, title: r.legendTitle, sub: iso(r.label), zeroLabel: r.legend.zeroColor ? r.zeroLabel : undefined };
    // Two scales on screen (sky dome and radiation dome): the sky dome's first, as on screen, sharing the subtitle.
    if (r.skyLegend) return { legend: r.skyLegend.legend, title: r.skyLegend.title, sub: main.sub, also: { ...main, sub: undefined } };
    return main;
  }

  private northDir() {
    const n = toModelAxes([0, 1, 0], this.host.north());
    return new THREE.Vector3(n[0], n[1], 0);
  }

  private setProgress(f: number) {
    this.progress = f;
    const pct = Math.round(f * 100);
    document.querySelectorAll<HTMLElement>(".export-bar").forEach((b) => (b.style.width = `${pct}%`));
    this.task?.update(t().export.busy, f);
  }

  private task: TaskHandle | null = null;

  /**
   * While an image or PDF renders, the 3D canvas draws the export's tiles, so it is covered
   * (plain backdrop) and the shared progress card (progress.ts) shows the stage, percent,
   * time left and Cancel. CSV and chart exports leave the view uncovered.
   */
  private showBusy(on: boolean, gpu = true) {
    this.busyEl.hidden = !(on && gpu);
    if (on && !this.task) {
      this.task = startTask(t().tasks.exportFile, { onCancel: () => this.running?.abort() });
      this.task.update(t().export.busy, 0);
    } else if (!on) {
      this.task?.done();
      this.task = null;
    }
  }

  async run(src: Source = this.s.source) {
    if (this.running) return;
    const T = t().export;
    const format = this.formatFor(src);
    const ext = { png: "png", jpeg: "jpg", pdf: "pdf", csv: "csv" }[format];
    const filterName = { png: "PNG image", jpeg: "JPEG image", pdf: "PDF", csv: "CSV" }[format];
    const target = await pickSaveTarget(src === "chart" ? this.chartFileName(ext) : this.fileName(ext), { name: filterName, ext }, T.dialogTitle);
    if (!target) return;
    const ctrl = new AbortController();
    this.running = ctrl;
    this.message = null;
    this.progress = 0;
    this.host.rerenderPanel();
    this.showBusy(true, format !== "csv" && src !== "chart");
    const t0 = performance.now();
    try {
      let blob: Blob;
      if (src === "chart") blob = await this.buildChart(format as ChartFormat, ctrl.signal);
      else if (format === "csv") blob = await this.buildCsv(ctrl.signal);
      else if (format === "pdf") blob = await this.buildPdf(ctrl.signal);
      else blob = await this.buildImage(ctrl.signal);
      if (ctrl.signal.aborted) throw new DOMException("cancelled", "AbortError");
      this.setProgress(1);
      this.task?.update(T.saving, null);
      await target.write(blob);
      this.lastTiming = `${((performance.now() - t0) / 1000).toFixed(1)} s, ${formatBytes(blob.size)}`;
      this.message = { kind: "ok", text: savedLine(T.done, target.label, this.lastTiming), src };
    } catch (e) {
      if ((e as Error)?.name === "AbortError") this.message = { kind: "muted", text: T.cancelled, src };
      else {
        console.error(e);
        this.message = { kind: "error", text: fmt(T.failed, { e: (e as Error)?.message ?? String(e) }), src };
      }
    } finally {
      this.running = null;
      this.showBusy(false);
      this.host.vp.requestRender();
      this.host.rerenderPanel();
    }
  }

  private chartFileName(ext: string): string {
    const kind = this.host.climate().kind;
    return `${safeFileName(`${this.host.projectName()} – ${t().climate.tabs[kind]}`)}.${ext}`;
  }

  /**
   * The current climate chart as PNG (transparent if chosen), JPEG or a PDF
   * page, drawn by renderChart's own code in bands (no canvas ever holds a
   * whole print-size page). Light colours whatever the UI theme, and the full
   * ERA5 CC-BY credit in the footer.
   */
  private async buildChart(format: ChartFormat, signal: AbortSignal): Promise<Blob> {
    const s = this.s;
    const climate = this.host.climate();
    const kind = climate.kind;
    const data = await climate.source();
    const transparent = format === "png" && s.transparent;
    const opts: ChartOptions = {
      ...climate.options(), source: data, lang: lang(), transparent,
      // Every export that uses climate data carries the full credit (spec, "Climate data").
      // The CMIP6 credit goes by the data drawn (data.future), not by the project's current setting.
      credit: data.credit ? `${ERA5_CREDIT} ${ERA5_CITATION}${data.satellite ? ` ${SARAH_CREDIT}` : ""}${data.future ? ` ${CMIP6_CREDIT}` : ""}` : "",
    };
    const { w: W, h: H } = this.size("chart");
    const bandH = Math.max(16, Math.min(H, Math.floor(4e6 / W)));
    const bands = async (each: (c: HTMLCanvasElement, top: number, h: number) => Promise<void> | void) => {
      for (let top = 0; top < H; top += bandH) {
        if (signal.aborted) throw abortErr();
        const bh = Math.min(bandH, H - top);
        const c = document.createElement("canvas");
        c.width = W;
        c.height = bh;
        drawChartBand(c, top, kind, opts, W, H, "light");
        await each(c, top, bh);
        c.width = c.height = 0;
        this.setProgress(0.95 * Math.min(1, (top + bh) / H));
        await nextTask();
      }
    };
    if (format === "png") {
      const png = new PngSink(W, H, transparent); // compressed in a worker
      try {
        await bands((c, _top, bh) => png.addRows(c.getContext("2d")!.getImageData(0, 0, W, bh).data, bh));
      } catch (e) {
        png.drop();
        throw e;
      }
      return new Blob((await png.finish()) as BlobPart[], { type: "image/png" });
    }
    if (format === "jpeg") {
      const out = document.createElement("canvas");
      out.width = W;
      out.height = H;
      const octx = out.getContext("2d")!;
      await bands((c, top) => { octx.drawImage(c, 0, top); });
      const blob = await new Promise<Blob | null>((res) => out.toBlob(res, "image/jpeg", 0.92));
      out.width = out.height = 0;
      if (!blob) throw new Error("JPEG encoding failed (image too large for this graphics memory).");
      return blob;
    }
    // PDF: one page at the paper size, the chart as lossless bands (sharp text and lines).
    const pt = paperPt(s.pdfPaper, s.pdfOrientation);
    const images: PdfImage[] = [];
    await bands(async (c, top, bh) => {
      const data = await flateRgb(c.getContext("2d")!.getImageData(0, 0, W, bh).data); // compressed in a worker
      images.push({ x: 0, y: (top / H) * pt.h, w: pt.w, h: (bh / H) * pt.h, width: W, height: bh, kind: "rgb-flate", data });
    });
    const chunks = buildPdfChunks({
      width: pt.w, height: pt.h, images, lang: lang(), producer: `Noor ${APP_VERSION}`,
      title: `${this.host.projectName()} – ${t().climate.tabs[kind]}`,
    });
    return new Blob(chunks as BlobPart[], { type: "application/pdf" });
  }

  private async buildImage(signal: AbortSignal): Promise<Blob> {
    const s = this.s;
    const { w, h: hh } = this.size();
    const r = this.host.results();
    const vp = this.host.vp;
    return exportImage(this.env(), {
      format: s.format as "png" | "jpeg", width: w, height: hh,
      transparent: s.transparent,
      background: s.jpegBg === "white" ? "white" : this.viewportGradient(),
      showGrid: s[gridKey(s)], showSunPath: s.sunPath, hideContext: s.hideContext,
      results: r ? { root: r.root, visible: r.shown } : null,
      legend: !s.legend ? null : r?.shown ? this.withClimateCredit(this.legendSpec()) : !r && s.sunPath ? this.host.sunPathLegend?.() ?? null : null,
      // No header box on images (Irfan, 2026-12-18): the climate credit moves into the legend's subtitle.
      header: "",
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
    const r = host.results();
    const model = host.model();
    const now = new Date();
    const date = `${now.getDate()} ${L.months[now.getMonth()]} ${now.getFullYear()}`;
    const climate = host.climateUsed() && host.climateRelease() ? ` · ERA5 ${host.climateRelease()}${this.futureTag()}` : "";
    const siteLine = `${site.name[lang()]} · ${iso(`${site.lat.toFixed(4)}°, ${site.lon.toFixed(4)}° · UTC+${site.tz}`)} · ${fmt(T.north, { n: iso(`${host.north()}°`) })}${climate}`;
    const period = iso(r ? r.label : host.momentLabel());
    const SH = L.sunHours;
    const hrs = (v: number) => `${iso(v.toLocaleString("en-US", { minimumFractionDigits: r?.decimals ?? 1, maximumFractionDigits: r?.decimals ?? 1 }))} ${r?.unit ?? T.hUnit}`;
    const stats: [string, string][] = r ? [
      ...(r.headline ?? []).map(([k, v]) => [k, iso(v)] as [string, string]),
      ...(r.noGenericStats ? [] : [
        [SH.mean, hrs(r.stats.mean)],
        ...(r.stats.surfaceMean != null && r.stats.groundMean != null ? [[SH.meanSurface, hrs(r.stats.surfaceMean)], [SH.meanGround, hrs(r.stats.groundMean)]] as [string, string][] : []),
        [SH.min, hrs(r.stats.min)],
        [SH.max, hrs(r.stats.max)],
      ] as [string, string][]),
      ...(r.csv.table || r.noGenericStats ? [] : [[SH.cells, `${r.stats.cells.toLocaleString("en-US")} · ${lenL(r.stats.size)}`]] as [string, string][]),
    ] : [];
    const credits: { text: string; rtl: boolean }[] = [{ text: fmt(T.madeWith, { v: APP_VERSION }), rtl: lang() === "ar" }];
    if (r) {
      const rp = this.repro(r);
      credits.push({
        text: fmt(T.repro, {
          h: rp.sha256 ? iso(shortHash(rp.sha256)) : T.noHash,
          f: rp.sunFormula === "noaa" ? T.sunNoaa : T.sunRadiance,
          c: iso(rp.colourSet),
          g: rp.materialsUsed ? T.glassOwn : rp.glassTransmits ? T.glassOn : T.glassOff,
        }),
        rtl: lang() === "ar",
      });
      credits.push({ text: fmt(mt().pdfStamp, { v: LIBRARY_VERSION }), rtl: lang() === "ar" });
    }
    if (host.climateUsed()) {
      if (T.era5Ar) credits.push({ text: T.era5Ar, rtl: true });
      credits.push({ text: ERA5_CREDIT, rtl: false }, { text: ERA5_CITATION, rtl: false });
      if (satelliteRelease(host.climateRelease())) credits.push({ text: SARAH_CREDIT, rtl: false });
      const f = this.future();
      if (f) {
        // The sheet carries the CC BY credit; the per-model list and the WCRP acknowledgement are in the CSV and on the Methods page.
        credits.push({ text: `Future climate: ${f.description ?? f.label}; a projection, not a forecast.`, rtl: false }, { text: CMIP6_CREDIT, rtl: false });
      }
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
      // Keep the legend's corner free: measure the legend as the sheet will draw it (same scale as exportSheet's overlay).
      const spec = this.legendSpec()!;
      const kk = 10, probe = document.createElement("canvas").getContext("2d")!;
      const legendMm = legendSize(probe, spec, (2.4 * lay.u * kk) / 11.5).w / kk + 2 * 3 * lay.u;
      const cam = mapCamera(box, this.northDir(), lay.map!.w / lay.map!.h, Math.min(0.45, (legendMm * 1.05) / lay.map!.w), lang() === "ar");
      const centre = box.getCenter(new THREE.Vector3());
      map = {
        camera: cam, results: { root: r.root, visible: true }, legend: this.legendSpec()!,
        northDir: this.northDir(), target: centre, arrowLength: Math.max(box.getSize(new THREE.Vector3()).length() * 0.1, 1),
      };
    }
    return exportSheet(this.env(), {
      paper: s.pdfPaper, orientation: s.pdfOrientation, dpi: s.pdfDpi, rtl: lang() === "ar", lang: lang(),
      producer: `Noor ${APP_VERSION}`,
      brandIcon: await loadBrandIcon(),
      text: {
        sheetTitle: r?.sheet.title ?? T.title, projectName: iso(host.projectName()), topRight: `${site.name[lang()]} · ${date}`,
        viewCaption: T.view, mapCaption: r?.sheet.map ?? T.map,
        titleBlock: [
          [T.project, iso(host.projectName())],
          [T.model, iso(model?.report.fileName ?? "—")],
          [T.site, siteLine],
          [T.date, date],
          [T.period, period],
          [T.units, fmt(r?.sheet.unitsValue ?? T.unitsValue, { u: unitName() })],
        ],
        statsTitle: r?.sheet.stats ?? T.stats, stats,
        methodTitle: T.method,
        method: r ? r.sheet.method : T.methodView,
        creditsTitle: T.credits, credits, north: "N",
      },
      main: {
        showGrid: s.grid, showSunPath: s.sunPath, hideContext: s.hideContext, results: r ? { root: r.root, visible: r.shown } : null,
        background: this.viewportGradient(),
        northDir: this.northDir(), target: vp.nav.target.clone(), arrowLength: vp.sceneRadius * 0.25,
      },
      map,
      signal, onProgress: (f) => this.setProgress(f),
    });
  }

  /** Model hash, sun formula, colour set and glass setting of the results on screen. */
  private repro(r: ResultExport): ReproInfo {
    const rep = this.host.model()?.report;
    return {
      sha256: rep?.sha256, sha256Combined: rep?.sha256Combined, companionFiles: rep?.companionFiles, sunFormula: r.sunFormula, colourSet: r.colourSet, glassTransmits: !!rep?.glassTransmits, materialsUsed: !!r.materialsUsed,
      materials: materialsStamp(this.host.model()?.root ?? null),
    };
  }

  private async buildCsv(signal: AbortSignal): Promise<Blob> {
    const r = this.host.results();
    if (!r) throw new Error(t().export.needResults);
    const host = this.host;
    const site = host.site();
    const model = host.model();
    // Layer of each analysis geometry, in the order the run collected them
    // (same traversal and filter as the Sun Hours and Radiation runs; results reset on any role change).
    const layers: (string | undefined)[] = [];
    model?.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry?.getAttribute("position") || m.userData.role === "context") return;
      layers.push(m.userData.layer != null ? String(m.userData.layer) : undefined);
    });
    const shift = model?.report.shift ?? [0, 0, 0];
    const fx = (v: number) => Number(v.toFixed(3));
    const comments = [
      `Noor ${APP_VERSION} - ${r.csv.title}`,
      `Project: ${host.projectName()}`,
      `Model file: ${model?.report.fileName ?? "-"}`,
      ...csvReproComments(this.repro(r)),
      ...(host.climateUsed() && host.climateRelease() ? [`Climate release: ERA5 ${host.climateRelease()}`] : []),
      ...(host.climateUsed() ? this.futureComments() : []),
      `Site: ${site.name.en}${site.name.ar !== site.name.en ? ` / ${site.name.ar}` : ""}, lat ${site.lat.toFixed(4)}, lon ${site.lon.toFixed(4)}, UTC+${site.tz}, north angle ${host.north()} deg`,
      ...r.csv.comments,
      ...(r.csv.table ? [] : [
        `Cell size: ${fx(r.stats.size)} m${r.stats.coarsened ? " (raised to stay within the cell limit)" : ""}; cells: ${r.stats.cells}`,
        `Coordinates: metres, Noor model axes (x east, y north before the north angle, z up); the model was moved by (${shift.map(fx).join("; ")}) m for viewing`,
        r.csv.normals,
      ]),
      `Exported: ${new Date().toISOString()}`,
    ];
    if (host.climateUsed()) comments.push(ERA5_CREDIT, ERA5_CITATION);
    if (host.climateUsed() && satelliteRelease(host.climateRelease())) comments.push(SARAH_CREDIT);
    if (host.climateUsed() && this.future()) comments.push(this.future()!.attribution ?? CMIP6_CREDIT, CMIP6_ACKNOWLEDGEMENT);
    // Rows in batches straight to text, appended to the Blob as they come, yielding so a
    // 5M-cell file never blocks the UI (csv.ts resultCsvBlob).
    if (r.csv.table) {
      const parts = await csvParts(comments, r.csv.columns, r.csv.table, async () => { if (signal.aborted) throw new DOMException("cancelled", "AbortError"); await nextTask(); });
      return new Blob(parts as BlobPart[], { type: "text/csv;charset=utf-8" });
    }
    const total = r.stats.cells;
    return resultCsvBlob(comments, r.csv.columns, r.grids, r.values, layers, r.csv.digits, async (done) => {
      if (signal.aborted) throw new DOMException("cancelled", "AbortError");
      this.setProgress(0.95 * (done / Math.max(1, total)));
      await nextTask();
    });
  }
}

function toggle(label: string, value: boolean, set: (v: boolean) => void, disabled: boolean) {
  return h("label", { class: "toggle" },
    h("input", { type: "checkbox", checked: value, disabled, onchange: (e: Event) => set((e.target as HTMLInputElement).checked) }),
    label);
}

/** Unit symbol in the UI language ("m" / "م"); in and ft stay as they are. */
function unitName(): string {
  const u = displayUnit();
  const T = t() as unknown as Record<string, unknown>;
  return typeof T[u] === "string" ? (T[u] as string) : u;
}
/** A length with its unit in the UI language, e.g. "0.50 m" / "0.50 م". */
const lenL = (m: number) => `${lenNum(m)} ${unitName()}`;

const abortErr = () => new DOMException("Export cancelled", "AbortError");
