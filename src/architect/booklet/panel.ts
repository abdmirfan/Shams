/**
 * Site-analysis booklet panel (Reports): title block, paper, language and resolution, one
 * "Make booklet" button. Numbers are computed in the booklet worker (client.ts); pages are drawn
 * and compressed by build.ts in short steps with a progress card and Cancel. Without a 3D model it
 * makes the climate pages only.
 */
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import { buildBooklet, bookletFileName, AbortedError } from "./build";
import { BookletClient, BookletWorkerError, CancelledError, type BookletResult } from "./client";
import type { BookletData } from "./compute";
import { guidelineText, iso, langFor, nf, num, pct } from "./format";
import { defaultSettings, normalizeSettings, type BookletSettings } from "./settings";
import { fill, AR, EN, type BStrings } from "./strings";
import type { EpwData } from "../../climate/epw";
import { frontGuess, NoGeometryError, type BuildingStudy, type StudyStage } from "./building";
import { AR as BAR, EN as BEN, type BuildingStrings } from "./building-strings";
import { coverImageMm, mapImageMm, type BuildingPageData } from "./building-pages";
import type { StudyImages } from "./views";
import type { BookletEnergy } from "./energy";
import { AR as EAR, EN as EEN } from "./energy-strings";
import { AR as AAR, EN as AEN } from "../annual/strings";

const astrTitle = () => (lang() === "ar" ? EAR : EEN).title;
import { pageSize } from "./build";
import { boardFileName, boardImageMm, boardSize, buildBoard } from "./board";

export const bbstr = (): BuildingStrings => (lang() === "ar" ? BAR : BEN);

/** Largest side of a study picture, px (one render tile; about 270 DPI on an A3 map). */
export const MAX_IMAGE_PX = 2048;
/**
 * Largest side of a board picture, px. A board's pictures are much larger on paper (an A1 map is
 * ~200 mm wide, 2400 px at 300 DPI) and the renderer tiles, so the booklet's cap would soften them.
 */
export const BOARD_MAX_IMAGE_PX = 6144;
/** The board crops the cover to the building (the sun-path dome's margin goes), so it is rendered this much larger. */
const BOARD_COVER_OVERSCAN = 1.5;

/** What the booklet needs to analyse the model on screen (absent: climate pages only). */
export interface BookletBuildingDeps {
  hasModel(): boolean;
  run(weather: EpwData, o: { signal: AbortSignal; onProgress: (stage: StudyStage, f: number | null) => void }): Promise<BuildingStudy>;
  /** The pictures; null when the app cannot draw them (no 3D view). */
  render(study: BuildingStudy, size: { widthPx: number; cover: { w: number; h: number }; front?: number | null }, o: { signal: AbortSignal; onProgress: (done: number, total: number) => void }): Promise<StudyImages | null>;
  /** The energy page's study; absent while the full-year energy study is hidden (src/ui/analyses/hidden.ts): no energy page. */
  energy?(o: { signal: AbortSignal; onProgress: (stage: string, f: number | null) => void }): Promise<BookletEnergy>;
}

export const bstr = (): BStrings => (lang() === "ar" ? AR : EN);

export interface TaskLike { update(stage: string, fraction?: number | null): void; done(): void }

export interface BookletDeps {
  /** The project's climate file as every analysis uses it (future file when active); null if none. */
  climateText(): Promise<string | null>;
  site(): { id: string; name: { en: string; ar: string } };
  /** Key that changes with the site, release or climate transform. */
  climateKey(): string;
  /** The project's future weather file label when it is in use. */
  future(): string | null;
  /** Saves the finished PDF through the app's save dialog. The label shown to the user, or null when cancelled. */
  save(fileName: string, pdf: Blob): Promise<string | null>;
  /** The project's name ("" for an unsaved project): the default booklet title. */
  projectName?(): string;
  startTask?(title: string, opts: { onCancel?: () => void }): TaskLike;
  onEdit?(): void;
  building?: BookletBuildingDeps;
}

export class BookletPanel {
  private s: BookletSettings = defaultSettings();
  private root: HTMLElement | null = null;
  private busy = false;
  /** The building study is reading the model (the live link must wait). */
  private readingModel = false;
  private ctrl: AbortController | null = null;
  private client: BookletClient | null = null;
  private status = "";
  private last: { key: string; data: BookletData } | null = null;
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => { if (this.root) this.build(); };

  constructor(private deps: BookletDeps) {}

  getSettings(): BookletSettings { return { ...this.s }; }
  applySettings(s: unknown) { this.s = normalizeSettings(s); if (this.root) this.build(); }
  /**
   * True only while the building study reads the model on screen; the climate pages never read it,
   * so a live-link update need not wait for them (review N10).
   */
  isRunning() { return this.readingModel; }
  /** True while a booklet is being made. */
  isBuilding() { return this.busy; }
  setActive(on: boolean) { if (on && this.root) this.build(); }
  /** A model, site or climate change: the panel's text (model or not) and the shown summary. */
  refresh() {
    if (this.root && !this.busy) this.build(); if (this.last && this.last.key !== this.deps.climateKey()) { this.last = null; if (this.root) this.build(); } }

  renderPanel(el: HTMLElement) {
    this.root = el;
    if (!this.langSet) this.langSet = onLang(this.langFn) as unknown as Set<() => void>;
    this.build();
  }

  dispose() {
    this.ctrl?.abort();
    this.client?.dispose();
    this.client = null;
    this.langSet?.delete(this.langFn);
    this.langSet = null;
    this.root = null;
  }

  private set<K extends keyof BookletSettings>(k: K, v: BookletSettings[K]) {
    this.s = normalizeSettings({ ...this.s, [k]: v });
    this.deps.onEdit?.();
  }

  private build() {
    const root = this.root;
    if (!root) return;
    const T = bstr();
    clear(root);
    if (this.last && this.last.key !== this.deps.climateKey()) this.last = null;
    const board = this.s.format === "board";
    const field = "display:flex;flex-direction:column;align-items:stretch;gap:4px;margin:6px 0";
    const text = (label: string, key: "project" | "author" | "university" | "supervisors" | "stage" | "date", placeholder = "") =>
      h("label", { style: field }, h("span", { class: "small" }, label),
        h("input", { type: "text", value: this.s[key], placeholder, maxLength: 200, style: "width:100%;min-width:0", oninput: (e: Event) => this.set(key, (e.target as HTMLInputElement).value) }));
    const sel = (label: string, opts: [string, string][], value: string, on: (v: string) => void) =>
      h("label", { style: field }, h("span", { class: "small" }, label),
        h("select", { style: "width:100%;min-width:0", onchange: (e: Event) => on((e.target as HTMLSelectElement).value) },
          ...opts.map(([v, t]) => h("option", { value: v, selected: v === value }, t))));
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, this.useModel() ? T.introModel : T.intro),
      // The make button first: the settings below are already filled in from the project (no scrolling for it).
      h("button", { type: "button", class: "btn primary", disabled: this.busy, onclick: () => void this.make() }, this.busy ? T.building : board ? T.buildBoard : T.build),
      h("p", { class: "muted small", role: "status", "aria-live": "polite" }, this.status),
      ...this.modelControls(),
      ...(this.useModel() ? [sel(T.front, [["auto", T.frontAuto], ...[0, 45, 90, 135, 180, 225, 270, 315].map((b) => [String(b), T.frontDirs[b / 45]] as [string, string])], String(this.s.front), (v) => this.set("front", (v === "auto" ? "auto" : Number(v)) as BookletSettings["front"])),
        h("p", { class: "muted small" }, T.frontNote)] : []),
      sel(T.format, [["booklet", T.formats.booklet], ["board", T.formats.board]], this.s.format, (v) => { this.set("format", v as BookletSettings["format"]); this.build(); }),
      ...(board ? [h("p", { class: "muted small" }, T.boardIntro)] : []),
      h("h3", {}, T.titleBlock),
      h("label", { class: "toggle" },
        h("input", { type: "checkbox", checked: this.s.titleBlock, onchange: (e: Event) => { this.set("titleBlock", (e.target as HTMLInputElement).checked); this.build(); } }),
        T.includeTitleBlock),
      ...(this.s.titleBlock ? [
        text(T.author, "author"),
        text(T.project, "project", this.defaultProject()),
        text(T.university, "university"),
        text(T.supervisors, "supervisors"),
        text(T.stage, "stage", T.stagePlaceholder),
        text(T.date, "date", today()),
      ] : []),
      ...(board ? [
        sel(T.paper, (["A2", "A1", "B1"] as const).map((p) => [p, T.boardPapers[p]] as [string, string]), this.s.boardPaper, (v) => this.set("boardPaper", v as BookletSettings["boardPaper"])),
        sel(T.orientation, [["portrait", T.orientations.portrait], ["landscape", T.orientations.landscape]], this.s.boardOrientation, (v) => this.set("boardOrientation", v as BookletSettings["boardOrientation"])),
      ] : [sel(T.paper, [["A4", T.papers.A4], ["A3", T.papers.A3]], this.s.paper, (v) => this.set("paper", v as "A4" | "A3"))]),
      sel(T.language, [["ui", T.languages.ui], ["en", T.languages.en], ["ar", T.languages.ar]], this.s.lang, (v) => this.set("lang", v as BookletSettings["lang"])),
      board
        ? sel(T.quality, [["300", T.boardQualities["300"]], ["150", T.boardQualities["150"]]], String(this.s.boardDpi), (v) => this.set("boardDpi", Number(v) as 150 | 300))
        : sel(T.quality, [["150", T.qualities["150"]], ["300", T.qualities["300"]]], String(this.s.dpi), (v) => this.set("dpi", Number(v) as 150 | 300)),
      h("h3", {}, T.contents),
      h("ol", { class: "small", style: "padding-inline-start:20px" }, ...(this.useModel()
        ? [...bbstr().contentsBuilding, ...(this.deps.building?.energy ? [astrTitle()] : []), T.guideTitle, bbstr().contentsClimate, T.creditsTitle]
        : [T.title, T.tempTitle, T.windTitle, T.radTitle, T.psyTitle, T.mahTitle, T.guideTitle, T.creditsTitle]).map((t) => h("li", {}, t))),
    );
    if (this.last) root.append(this.summary(this.last.data));
  }

  /** Key numbers of the last booklet, in the UI language. */
  private summary(d: BookletData): HTMLElement {
    const L = langFor(lang() === "ar" ? "ar" : "en");
    const S = L.S, X = d.extremes;
    const giv = d.givoni, tot = Math.max(1, giv.total);
    const rows: [string, string][] = [
      [S.colHottest, num(L, X.hottest.t, 1)],
      [S.colH45, num(L, X.h45)],
      [S.cool04, iso(L, `${nf(X.cool04, 1)} °C`)],
      [S.amt, iso(L, `${nf(d.mahoney.amt, 1)} °C`)],
      [L.A.climate.psy.zone.comfort, pct(L, (100 * giv.comfort) / tot)],
    ];
    return h("div", {},
      h("h3", {}, S.summary),
      h("dl", { class: "small" }, ...rows.flatMap(([k, v]) => [h("dt", {}, k), h("dd", { style: "margin:0 0 4px" }, v)])),
      h("ul", { class: "small", style: "padding-inline-start:20px" }, ...d.guidelines.map((g) => h("li", {}, guidelineText(L, g).title))),
    );
  }

  /** The booklet will analyse the model: there is one, the app can run the study, and the option is on. */
  private useModel(): boolean {
    return !!this.deps.building?.hasModel() && this.s.model;
  }

  private modelControls(): HTMLElement[] {
    const B = bbstr(), T = bstr();
    if (!this.deps.building) return [h("p", { class: "muted small" }, T.noModelNeeded)];
    if (!this.deps.building.hasModel()) return [h("p", { class: "muted small" }, B.noModel)];
    return [
      h("label", { class: "toggle" },
        h("input", { type: "checkbox", checked: this.s.model, disabled: this.busy, onchange: (e: Event) => { this.set("model", (e.target as HTMLInputElement).checked); this.build(); } }),
        B.includeModel),
      h("p", { class: "muted small" }, B.includeModelNote),
    ];
  }

  /** Runs the building study, its pictures and the energy study for a booklet of this paper and resolution. */
  private async buildingPart(weather: EpwData, s: BookletSettings, signal: AbortSignal, task: TaskLike | undefined, guides?: number): Promise<{ bld?: BuildingPageData; energy?: BookletEnergy | null; note?: string }> {
    const dep = this.deps.building!;
    const B = bbstr();
    const P = (stage: string, f: number | null) => task?.update(stage, f);
    let study: BuildingStudy;
    this.readingModel = true;
    try {
      study = await dep.run(weather, { signal, onProgress: (st, f) => P(B.stages[st], f === null ? null : 0.3 * ({ grid: 0, radiation: 0, sun: 0.35, sky: 0.65, solar: 0.8 }[st] + (f ?? 0) * ({ grid: 0, radiation: 0.35, sun: 0.3, sky: 0.15, solar: 0.2 }[st]))) });
    } catch (e) {
      if (e instanceof NoGeometryError) return { note: B.skipped.noGeometry };
      throw e;
    } finally {
      this.readingModel = false;
    }
    const board = s.format === "board";
    const k = (board ? s.boardDpi : s.dpi) / 25.4;
    let map: { w: number; h: number }, cov: { w: number; h: number };
    if (board) {
      const { mm } = boardSize(s.boardPaper, s.boardOrientation);
      // The board's layout depends on what it holds: PV and the guidelines are known here, energy is not yet.
      ({ map, cover: cov } = boardImageMm(mm.w, mm.h, s.boardOrientation, { pv: !!study.pv, guides, ...(dep.energy ? {} : { energy: false }) }));
      cov = { w: cov.w * BOARD_COVER_OVERSCAN, h: cov.h * BOARD_COVER_OVERSCAN };
    } else {
      const { mm } = pageSize(s.paper);
      map = mapImageMm(mm.w, mm.h);
      cov = coverImageMm(mm.w, mm.h);
    }
    const maxPx = board ? BOARD_MAX_IMAGE_PX : MAX_IMAGE_PX;
    const cap = (w: number, h: number) => { const f = Math.min(1, maxPx / Math.max(w, h)); return { w: Math.round(w * f), h: Math.round(h * f) }; };
    let images: StudyImages | null = null;
    let note: string | undefined;
    try {
      const front = s.front === "auto" ? frontGuess(study) : s.front;
      images = await dep.render(study, { widthPx: cap(map.w * k, map.h * k).w, cover: cap(cov.w * k, cov.h * k), front }, {
        signal, onProgress: (n, total) => P(fill(B.stages.images, { n, total }), 0.3 + (0.15 * n) / total),
      });
      if (!images) note = B.skipped.noRender;
    } catch (e) {
      if ((e as Error)?.name === "AbortError") throw e;
      console.warn("booklet: pictures failed", e);
      note = B.skipped.noRender;
    }
    if (!dep.energy) return { bld: { study, images }, energy: null, note };
    P(B.stages.energy, null);
    const energy = await dep.energy({ signal, onProgress: (stage, f) => {
      const st = (lang() === "ar" ? AAR : AEN).stages as Record<string, string>;
      P(`${B.stages.energy} · ${st[stage] ?? stage}`, f === null ? null : 0.45 + 0.1 * f);
    } });
    return { bld: { study, images }, energy, note };
  }

  /** Shown in the empty title field: the project's name, else the site's. */
  private defaultProject(): string {
    return this.deps.projectName?.() || this.deps.site().name[lang() === "ar" ? "ar" : "en"];
  }

  private async make() {
    if (this.busy) return;
    const T = bstr();
    const s = { ...this.s };
    const bookLang: "en" | "ar" = s.lang === "ui" ? (lang() === "ar" ? "ar" : "en") : s.lang;
    const site = this.deps.site();
    this.busy = true;
    this.status = "";
    this.build();
    const ctrl = (this.ctrl = new AbortController());
    const task = this.deps.startTask?.(T.building, { onCancel: () => ctrl.abort() });
    const key = this.deps.climateKey();
    try {
      task?.update(T.stages.climate, null);
      const text = await this.deps.climateText();
      if (!text) throw new Error(T.noClimate);
      if (ctrl.signal.aborted) throw new AbortedError();
      const siteName = site.name[bookLang];
      const withModel = !!this.deps.building?.hasModel() && s.model;
      // With a model, the climate numbers first (worker): the study reads the same parsed file.
      const client = (this.client ??= new BookletClient());
      let result: BookletResult | undefined;
      if (withModel) {
        task?.update(T.stages.compute, null);
        const abort = () => client.cancel();
        ctrl.signal.addEventListener("abort", abort);
        try { result = await client.compute(text); } finally { ctrl.signal.removeEventListener("abort", abort); }
      }
      if (ctrl.signal.aborted) throw new AbortedError();
      const part = result ? await this.buildingPart(result.epw, s, ctrl.signal, task, result.data.guidelines.length) : null;
      if (ctrl.signal.aborted) throw new AbortedError();
      const base = part?.bld ? 0.55 : 0;
      const common = {
        text, dpi: s.format === "board" ? s.boardDpi : s.dpi, lang: bookLang, signal: ctrl.signal, bld: part?.bld, energy: part?.energy, result,
        client,
        meta: { project: s.project.trim() || this.deps.projectName?.() || "", author: s.author, university: s.university, supervisors: s.supervisors, stage: s.stage, titleBlock: s.titleBlock, date: s.date || today(), city: siteName, future: this.deps.future() },
        onProgress: (stage: string, f: number) => task?.update(stage, base + (1 - base) * f),
      };
      const board = s.format === "board";
      const out = board
        ? await buildBoard({ ...common, paper: s.boardPaper, orientation: s.boardOrientation })
        : await buildBooklet({ ...common, paper: s.paper });
      this.last = { key, data: out.data };
      task?.done();
      const proj = s.project.trim() || this.deps.projectName?.() || "";
      const name = board ? boardFileName(site.id, `${s.boardPaper}-${s.boardOrientation}`, bookLang, proj) : bookletFileName(site.id, s.paper, bookLang, proj);
      const where = await this.deps.save(name, out.blob);
      this.status = [where == null ? T.notSaved : fill(T.saved, { where }), part?.note].filter(Boolean).join(" ");
    } catch (e) {
      if (e instanceof AbortedError || e instanceof CancelledError || (e as Error)?.name === "AbortError") this.status = T.cancelled;
      else if (e instanceof BookletWorkerError) this.status = T.workerFailed;
      else this.status = fill(T.failed, { why: e instanceof Error ? e.message : String(e) });
    } finally {
      task?.done();
      this.readingModel = false;
      this.busy = false;
      this.ctrl = null;
      this.build();
    }
  }
}

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
