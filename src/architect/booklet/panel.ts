/**
 * Site-analysis booklet panel (Reports): title block, paper, language and resolution, one
 * "Make booklet" button. Numbers are computed in the booklet worker (client.ts); pages are drawn
 * and compressed by build.ts in short steps with a progress card and Cancel. Needs no 3D model.
 */
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import { buildBooklet, bookletFileName, AbortedError } from "./build";
import { BookletClient, BookletWorkerError, CancelledError } from "./client";
import type { BookletData } from "./compute";
import { guidelineText, iso, langFor, nf, num, pct } from "./format";
import { defaultSettings, normalizeSettings, type BookletSettings } from "./settings";
import { fill, AR, EN, type BStrings } from "./strings";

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
}

export class BookletPanel {
  private s: BookletSettings = defaultSettings();
  private root: HTMLElement | null = null;
  private busy = false;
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
   * False even while building: the booklet never reads the model on screen, so a live-link
   * update need not wait for it (review N10).
   */
  isRunning() { return false; }
  /** True while a booklet is being made. */
  isBuilding() { return this.busy; }
  setActive(on: boolean) { if (on && this.root) this.build(); }
  /** The booklet does not use the model; a site or climate change only drops the shown summary. */
  refresh() { if (this.last && this.last.key !== this.deps.climateKey()) { this.last = null; if (this.root) this.build(); } }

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
    const field = "display:flex;flex-direction:column;align-items:stretch;gap:4px;margin:6px 0";
    const text = (label: string, key: "project" | "author" | "university" | "date", placeholder = "") =>
      h("label", { style: field }, h("span", { class: "small" }, label),
        h("input", { type: "text", value: this.s[key], placeholder, maxLength: 200, style: "width:100%;min-width:0", oninput: (e: Event) => this.set(key, (e.target as HTMLInputElement).value) }));
    const sel = (label: string, opts: [string, string][], value: string, on: (v: string) => void) =>
      h("label", { style: field }, h("span", { class: "small" }, label),
        h("select", { style: "width:100%;min-width:0", onchange: (e: Event) => on((e.target as HTMLSelectElement).value) },
          ...opts.map(([v, t]) => h("option", { value: v, selected: v === value }, t))));
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, T.intro),
      h("p", { class: "muted small" }, T.noModelNeeded),
      h("h3", {}, T.titleBlock),
      text(T.project, "project", this.defaultProject()),
      text(T.author, "author"),
      text(T.university, "university"),
      text(T.date, "date", today()),
      sel(T.paper, [["A4", T.papers.A4], ["A3", T.papers.A3]], this.s.paper, (v) => this.set("paper", v as "A4" | "A3")),
      sel(T.language, [["ui", T.languages.ui], ["en", T.languages.en], ["ar", T.languages.ar]], this.s.lang, (v) => this.set("lang", v as BookletSettings["lang"])),
      sel(T.quality, [["150", T.qualities["150"]], ["300", T.qualities["300"]]], String(this.s.dpi), (v) => this.set("dpi", Number(v) as 150 | 300)),
      h("button", { type: "button", class: "btn primary", disabled: this.busy, onclick: () => void this.make() }, this.busy ? T.building : T.build),
      h("p", { class: "muted small", role: "status", "aria-live": "polite" }, this.status),
      h("h3", {}, T.contents),
      h("ol", { class: "small", style: "padding-inline-start:20px" }, ...[
        T.title, T.tempTitle, T.windTitle, T.radTitle, T.psyTitle, T.mahTitle, T.guideTitle, T.creditsTitle,
      ].map((t) => h("li", {}, t))),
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
      const out = await buildBooklet({
        text, paper: s.paper, dpi: s.dpi, lang: bookLang, signal: ctrl.signal,
        client: (this.client ??= new BookletClient()),
        meta: { project: s.project.trim() || this.deps.projectName?.() || "", author: s.author, university: s.university, date: s.date || today(), city: siteName, future: this.deps.future() },
        onProgress: (stage, f) => task?.update(stage, f),
      });
      this.last = { key, data: out.data };
      task?.done();
      const where = await this.deps.save(bookletFileName(site.id, s.paper, bookLang), out.blob);
      this.status = where == null ? T.notSaved : fill(T.saved, { where });
    } catch (e) {
      if (e instanceof AbortedError || e instanceof CancelledError || (e as Error)?.name === "AbortError") this.status = T.cancelled;
      else if (e instanceof BookletWorkerError) this.status = T.workerFailed;
      else this.status = fill(T.failed, { why: e instanceof Error ? e.message : String(e) });
    } finally {
      task?.done();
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
