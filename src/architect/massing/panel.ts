/**
 * Massing editor panel: block list and fields, add / duplicate / delete, undo / redo, the
 * live radiation (worker, debounced: scheduler.ts) and the massing's link to the project's
 * model. The 3D editing itself is editor.ts. No heavy work here: geometry of a few boxes,
 * radiation in the massing worker, the model import in the app's import worker.
 *
 * The massing becomes the project's model through deps.replaceModel (host service
 * replaceModel, always as Massing.noorlink, keeping the view); deleting every block takes it
 * out again (clearModel). The blocks themselves are saved in the project with the panel
 * settings, so they stay editable. Without the service the editor still works on its own
 * drawing and offers to save the massing as a .noorlink model file.
 */
import { clear, h } from "../../ui/dom";
import { lang, onLang } from "../../i18n";
import { paletteCss } from "../../analysis/colors";
import { emptyModel, heightOf, modelKey, parseMassing, serializeModel, type Block, type MassingModel } from "./model";
import { addBlock, blockById, deleteBlock, duplicateBlock, freeSpot, History, overlapsPlan, setBlock } from "./ops";
import { blockStats, massingSnapshot, MASSING_FILE } from "./mesh";
import { summarize, type MassPeriod, type SolarResult } from "./solar";
import { LiveScheduler } from "./scheduler";
import type { MassRequest } from "./client";
import type { Vec3 } from "./placement";
import { AR, EN, fill, iso, type MStrings } from "./strings";

export const mstr = (): MStrings => (lang() === "ar" ? AR : EN);

export interface ReplaceResult { ok: boolean; held?: boolean; cancelled?: boolean; error?: string }

export interface ModelInfo {
  /** File name of the project's model, null when there is none. */
  fileName: string | null;
  /** The model is the massing (Massing.noorlink). */
  isMassing: boolean;
  /** Massing coordinates -> world (placement.ts). */
  offset: Vec3;
}

/** What the 3D editor offers the panel (editor.ts; absent in tests). */
export interface EditorLike {
  setActive(on: boolean): void;
  /** Draw the blocks (no handles, no editing) while the panel is not active. */
  setPassive?(on: boolean): void;
  setResult(r: SolarResult | null, colourBy: boolean): void;
  sync(): void;
  dispose(): void;
  readonly dragging: boolean;
  readonly max: number;
}

export interface MassingDeps {
  modelInfo(): ModelInfo;
  /** North angle, degrees counter-clockwise from +Y to true north. */
  north(): number;
  /** Changes with the site, release or future climate. */
  climateKey(): string;
  climateText(): Promise<string | null>;
  /** Radiation of a massing (MassClient.compute in the app). */
  compute(req: MassRequest, text: () => Promise<string | null>): Promise<SolarResult>;
  /** Puts the massing into the scene as the project's model (host service; absent: not offered). */
  replaceModel?(file: File): Promise<ReplaceResult>;
  /** Takes the model out of the scene (host service); false while an analysis or import runs. */
  clearModel?(): boolean;
  /** Stops a running radiation job at once (MassClient.abort). */
  abortCompute?(): void;
  /** Saves the massing as a model file through the save dialog; returns the label or null. */
  saveModelFile?(name: string, data: Uint8Array): Promise<string | null>;
  /** Hides (true) or shows the massing layers of the model while the editor draws its own. */
  hideModelLayers(hide: boolean): void;
  /** Point at the middle of the view (where a new block goes), massing coordinates. */
  viewCentre(): [number, number];
  /** Frames the view (no model yet: the massing sets the bounds of shadows and grid). */
  setBounds?(blocks: Block[], fit: boolean): void;
  confirm(message: string): boolean;
  markDirty(): void;
  makeEditor?(host: import("./editor").EditorHost): EditorLike;
}

export interface MassingSettings {
  v: 1;
  model: MassingModel;
  period: MassPeriod;
  colour: boolean;
  /** Key (model.ts modelKey) of the massing last put into the scene as the model. */
  committed: string | null;
}

const PERIODS: MassPeriod[] = ["year", "summer", "winter"];
/** Edits pause this long before the model in the scene is replaced (an import each time). */
export const COMMIT_DELAY = 1200;
/** Edits pause this long before the radiation is recomputed. */
export const LIVE_DELAY = 200;

export function normalizeSettings(s: unknown): MassingSettings {
  const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
  return {
    v: 1,
    model: parseMassing(o.model),
    period: PERIODS.includes(o.period as MassPeriod) ? (o.period as MassPeriod) : "year",
    colour: o.colour !== false,
    committed: typeof o.committed === "string" ? o.committed : null,
  };
}

export class MassingPanel {
  private history = new History(emptyModel());
  private draft: MassingModel | null = null;
  private sel: number | null = null;
  private period: MassPeriod = "year";
  private colour = true;
  private committed: string | null = null;
  private result: SolarResult | null = null;
  private radStatus = "";
  private modelStatus = "";
  private updating = false;
  private commitTimer: ReturnType<typeof setTimeout> | null = null;
  private active = false;
  private root: HTMLElement | null = null;
  private editor: EditorLike | null = null;
  private scheduler: LiveScheduler<MassRequest, SolarResult>;
  private renderQueued = false;
  private langSet: Set<() => void> | null = null;
  private readonly langFn = () => this.render();

  constructor(private deps: MassingDeps) {
    this.scheduler = new LiveScheduler<MassRequest, SolarResult>(
      (req) => deps.compute(req, () => deps.climateText()),
      (r) => {
        this.result = r;
        const cells = r.faces.reduce((n, f) => n + f.values.length, 0);
        const ar = lang() === "ar";
        this.radStatus = fill(mstr().computed, { cells: iso(ar, cells), cell: iso(ar, fmt(r.cell, 2)), ms: iso(ar, Math.round(r.ms)) });
        this.editor?.setResult(r, this.colour);
        this.queueRender();
      },
      (e) => {
        this.result = null;
        this.radStatus = e instanceof Error && e.message === "no climate file" ? mstr().noClimate : String(e instanceof Error ? e.message : e);
        this.editor?.setResult(null, this.colour);
        this.queueRender();
      },
      LIVE_DELAY,
      undefined,
      deps.abortCompute ? { abort: () => deps.abortCompute!(), after: 300 } : null,
    );
  }

  /** The model on screen: the drag preview while dragging, else the history's. */
  model(): MassingModel { return this.draft ?? this.history.model; }
  get selected() { return this.sel; }
  get canUndo() { return this.history.canUndo; }
  get canRedo() { return this.history.canRedo; }
  /** The panel never holds the app's model hostage: its work is in its own worker. */
  isRunning() { return false; }

  getSettings(): MassingSettings {
    return { v: 1, model: serializeModel(this.history.model), period: this.period, colour: this.colour, committed: this.committed };
  }

  applySettings(s: unknown) {
    const n = normalizeSettings(s);
    this.history.reset(n.model);
    this.draft = null;
    this.sel = null;
    this.period = n.period;
    this.colour = n.colour;
    this.committed = n.committed;
    this.result = null;
    this.editor?.setResult(null, this.colour); // old colours must not show on these blocks
    this.cancelCommit();
    this.refresh();
  }

  // ---------------------------------------------------------------- lifecycle

  renderPanel(el: HTMLElement) {
    this.root = el;
    if (!this.langSet) this.langSet = onLang(this.langFn) as unknown as Set<() => void>;
    this.ensureEditor();
    this.render();
  }

  /** Another tool's panel is on screen: late model changes or results must not repaint it with the massing panel (UI-1). */
  leavePanel() {
    this.root = null;
  }

  setActive(on: boolean) {
    this.active = on;
    this.ensureEditor();
    const info = this.deps.modelInfo();
    this.deps.hideModelLayers(on && info.isMassing);
    this.editor?.setActive(on);
    if (on) this.refresh();
    else this.flushCommit();
    this.updatePassive();
  }

  /**
   * While another tool is open, the editor still draws the blocks when the scene's model is not
   * (yet) this massing and nothing else is there: they do not vanish while a commit waits.
   */
  private updatePassive() {
    const info = this.deps.modelInfo();
    const inScene = info.isMassing && modelKey(this.history.model) === this.committed;
    this.editor?.setPassive?.(!this.active && !inScene && (info.isMassing || info.fileName == null));
  }

  /** The model, its roles, the site or north changed. */
  onModelChange() {
    const info = this.deps.modelInfo();
    if (!info.isMassing) this.committed = null;
    if (this.active) this.deps.hideModelLayers(info.isMassing);
    this.refresh();
    this.updatePassive();
  }

  dispose() {
    this.cancelCommit();
    this.scheduler.dispose();
    this.deps.hideModelLayers(false);
    this.editor?.dispose();
    this.editor = null;
    this.langSet?.delete(this.langFn);
    this.langSet = null;
    this.root = null;
  }

  private ensureEditor() {
    if (this.editor || !this.deps.makeEditor) return;
    this.editor = this.deps.makeEditor({
      model: () => this.model(),
      selected: () => this.sel,
      select: (id) => { this.sel = id; this.editor?.sync(); this.render(); },
      preview: (m) => this.preview(m),
      commit: (m) => this.change(m),
      remove: (id) => this.remove(id),
      undo: () => this.undo(),
      redo: () => this.redo(),
      offset: () => this.deps.modelInfo().offset,
    });
  }

  /** Editor drawing, radiation and the panel follow the current model. */
  private refresh() {
    this.editor?.sync();
    this.scheduleRadiation();
    this.render();
  }

  // ---------------------------------------------------------------- edits

  /** A finished edit: one history step, then everything follows. */
  change(m: MassingModel) {
    this.draft = null;
    const changed = this.history.push(m);
    if (this.sel != null && !blockById(this.history.model, this.sel)) this.sel = null;
    this.editor?.sync();
    this.scheduleRadiation();
    this.render();
    if (changed) {
      this.deps.markDirty();
      this.scheduleCommit();
      if (!this.deps.modelInfo().fileName) this.deps.setBounds?.(this.history.model.blocks, false);
    }
  }

  /** During a drag: shown and computed, not a history step. */
  preview(m: MassingModel) {
    this.draft = m;
    this.editor?.sync();
    this.scheduleRadiation();
    this.queueRender();
  }

  add() {
    const [cx, cy] = this.deps.viewCentre();
    const m = this.history.model;
    const [x, y] = freeSpot(m, cx, cy);
    const r = addBlock(m, { x, y });
    if (r.id < 0) return;
    this.sel = r.id;
    this.change(r.model);
    // The first blocks of an empty scene: frame them (later adds keep the view the user chose).
    if (!this.deps.modelInfo().fileName && r.model.blocks.length <= 3) this.deps.setBounds?.(r.model.blocks, true);
  }

  duplicate() {
    if (this.sel == null) return;
    const r = duplicateBlock(this.history.model, this.sel);
    if (r.id < 0) return;
    this.sel = r.id;
    this.change(r.model);
  }

  /** Deletes a block; the next block in the list (else the previous one) becomes selected. */
  remove(id: number) {
    const m = this.history.model;
    const i = m.blocks.findIndex((b) => b.id === id);
    if (i < 0) return;
    const next = m.blocks[i + 1] ?? m.blocks[i - 1] ?? null;
    if (this.sel === id) this.sel = next ? next.id : null;
    this.change(deleteBlock(m, id));
  }

  /** Deletes every block in one undo step. */
  removeAll() {
    const m = this.history.model;
    if (!m.blocks.length) return;
    this.sel = null;
    // Nothing is left to collide with, so numbering starts again (new blocks are B1, B2, ...).
    this.change({ ...m, blocks: [], next: 1 });
  }

  undo() {
    if (this.history.undo()) this.afterHistory();
  }

  redo() {
    if (this.history.redo()) this.afterHistory();
  }

  private afterHistory() {
    this.draft = null;
    if (this.sel != null && !blockById(this.history.model, this.sel)) this.sel = null;
    this.deps.markDirty();
    this.refresh();
    this.scheduleCommit();
  }

  /** Field edits of the selected block. */
  set(patch: Partial<Omit<Block, "id">>) {
    if (this.sel == null) return;
    this.change(setBlock(this.history.model, this.sel, patch));
  }

  setPeriod(p: MassPeriod) {
    this.period = p;
    this.result = null;
    this.editor?.setResult(null, this.colour);
    this.deps.markDirty();
    this.scheduleRadiation(0);
    this.render();
  }

  setColour(on: boolean) {
    this.colour = on;
    this.deps.markDirty();
    this.editor?.setResult(this.result, on);
    this.render();
  }

  // ---------------------------------------------------------------- radiation

  private scheduleRadiation(delay?: number) {
    const blocks = this.model().blocks;
    if (!blocks.some((b) => b.role === "analysis")) {
      this.scheduler.cancel();
      this.result = null;
      this.radStatus = "";
      this.editor?.setResult(null, this.colour);
      return;
    }
    this.radStatus = mstr().computing;
    this.scheduler.schedule({ climateKey: this.deps.climateKey(), period: this.period, north: this.deps.north(), blocks, cell: 2 }, delay);
  }

  // ---------------------------------------------------------------- the project's model

  /** The massing may replace the model on its own: the model is the massing, or there is none. */
  private ownsModel(): boolean {
    const info = this.deps.modelInfo();
    return info.isMassing || info.fileName == null;
  }

  private scheduleCommit() {
    if (!this.deps.replaceModel || !this.ownsModel()) return;
    this.cancelCommit();
    this.commitTimer = setTimeout(() => {
      this.commitTimer = null;
      if (this.editor?.dragging) return this.scheduleCommit();
      void this.commitModel(false);
    }, COMMIT_DELAY);
  }

  private cancelCommit() {
    if (this.commitTimer != null) clearTimeout(this.commitTimer);
    this.commitTimer = null;
  }

  /** Leaving the panel: the model in the scene catches up now. */
  private flushCommit() {
    if (this.commitTimer == null) return;
    this.cancelCommit();
    void this.commitModel(false);
  }

  /** Imports the massing as the project's model (asks first when it would replace another model). */
  async commitModel(replaceOther: boolean): Promise<void> {
    const replace = this.deps.replaceModel;
    if (!replace || this.updating) return;
    const m = this.history.model;
    const key = modelKey(m);
    const info = this.deps.modelInfo();
    if (!m.blocks.length) {
      // Every block deleted: take the massing model out of the scene (an empty massing has no geometry).
      if (!info.isMassing || !this.deps.clearModel) return;
      if (this.deps.clearModel()) {
        this.committed = null;
        this.modelStatus = mstr().cleared;
        this.deps.markDirty();
      } else {
        this.modelStatus = mstr().held;
        this.scheduleCommit(); // busy: try again
      }
      this.render();
      return;
    }
    if (info.isMassing && key === this.committed) return;
    if (!info.isMassing && info.fileName != null) {
      if (!replaceOther || !this.deps.confirm(fill(mstr().replaceAsk, { file: info.fileName }))) return;
    }
    this.updating = true;
    // Routine catch-up of the massing model stays quiet (the "is the model" line holds steady);
    // the first import, or replacing another model, says what it is doing.
    if (!info.isMassing) this.modelStatus = mstr().updating;
    this.render();
    try {
      const r = await replace(new File([massingSnapshot(m) as BlobPart], MASSING_FILE));
      if (r.ok) {
        this.committed = key;
        this.modelStatus = "";
        this.deps.markDirty();
      } else if (r.held) {
        this.modelStatus = mstr().held;
        this.scheduleCommit();
      } else if (!r.cancelled) this.modelStatus = fill(mstr().failed, { error: r.error ?? "" });
    } catch (e) {
      this.modelStatus = fill(mstr().failed, { error: e instanceof Error ? e.message : String(e) });
    } finally {
      this.updating = false;
      // Edits made while the import ran: another round.
      if (modelKey(this.history.model) !== this.committed && this.ownsModel() && this.deps.modelInfo().isMassing) this.scheduleCommit();
      this.updatePassive();
      this.render();
    }
  }

  private async saveFile() {
    if (!this.deps.saveModelFile || !this.history.model.blocks.length) return;
    const label = await this.deps.saveModelFile(MASSING_FILE, massingSnapshot(this.history.model));
    if (label) { this.modelStatus = fill(mstr().savedTo, { file: label }); this.render(); }
  }

  // ---------------------------------------------------------------- drawing the panel

  private queueRender() {
    if (this.renderQueued) return;
    this.renderQueued = true;
    const run = () => { this.renderQueued = false; this.render(); };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 0);
  }

  render() {
    const root = this.root;
    if (!root) return;
    // Never rebuild under the user's typing: a focused field keeps its value until it commits.
    const focused = root.contains(document.activeElement) && (document.activeElement as HTMLElement).tagName === "INPUT";
    if (focused) return;
    const T = mstr();
    const m = this.model();
    clear(root);
    const btn = (label: string, on: () => void, disabled = false, primary = false) =>
      h("button", { type: "button", class: primary ? "btn primary" : "btn", disabled, onclick: on }, label);
    root.append(
      h("h2", {}, T.title),
      h("p", { class: "muted small" }, T.intro),
      h("div", { style: "display:flex;flex-wrap:wrap;gap:6px;margin:6px 0" },
        btn(T.add, () => this.add(), false, true),
        btn(T.duplicate, () => this.duplicate(), this.sel == null),
        btn(T.remove, () => this.sel != null && this.remove(this.sel), this.sel == null),
        btn(T.removeAll, () => this.removeAll(), !m.blocks.length),
        btn(T.undo, () => this.undo(), !this.history.canUndo),
        btn(T.redo, () => this.redo(), !this.history.canRedo)),
      h("p", { class: "muted small" }, T.help),
    );
    // The selected block's fields come first and the list (in its own scroll box) after them,
    // so adding a block never moves a field the user is typing in.
    const b = blockById(m, this.sel);
    if (b) root.append(this.blockFields(b));
    root.append(this.blockList(m), this.modelSection(), this.resultsSection(m));
  }

  private blockList(m: MassingModel): HTMLElement {
    const T = mstr();
    if (!m.blocks.length) return h("p", { class: "muted small" }, T.noBlocks);
    return h("div", {},
      h("h3", {}, T.blocks),
      h("ul", { class: "small", style: "list-style:none;padding:0;margin:0;max-height:12em;overflow-y:auto" }, ...m.blocks.map((b) =>
        h("li", {},
          h("button", {
            type: "button", class: "btn", "aria-pressed": String(b.id === this.sel),
            style: `width:100%;text-align:start;margin:2px 0;${b.id === this.sel ? "font-weight:600" : ""}`,
            // Clicking the selected block keeps it selected (Esc or a click on empty ground deselects).
            onclick: () => { this.sel = b.id; this.editor?.sync(); this.render(); },
          }, blockLabel(b, T, lang() === "ar"))))));
  }

  private blockFields(b: Block): HTMLElement {
    const T = mstr();
    const row = "display:grid;grid-template-columns:1fr 7em;gap:6px;align-items:center;margin:4px 0";
    const numField = (label: string, value: number, unit: string, on: (v: number) => void, step = 0.5, min?: number) =>
      h("label", { style: row }, h("span", { class: "small" }, `${label} (${unit})`),
        h("input", { type: "number", dir: "ltr", value: String(value), step: String(step), ...(min != null ? { min: String(min) } : {}), style: "width:100%;min-width:0",
          onchange: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) { (e.target as HTMLInputElement).blur(); on(v); } } }));
    return h("div", {},
      h("h3", {}, T.block),
      h("label", { style: row }, h("span", { class: "small" }, T.name),
        h("input", { type: "text", value: b.name, maxLength: 80, style: "width:100%;min-width:0", onchange: (e: Event) => { (e.target as HTMLInputElement).blur(); this.set({ name: (e.target as HTMLInputElement).value }); } })),
      numField(T.width, b.w, T.units.m, (v) => this.set({ w: v })),
      numField(T.depth, b.d, T.units.m, (v) => this.set({ d: v })),
      numField(T.floors, b.floors, "#", (v) => this.set({ floors: v }), 1, 1),
      numField(T.floorHeight, b.floorHeight, T.units.m, (v) => this.set({ floorHeight: v }), 0.1),
      h("p", { class: "small", style: "margin:2px 0" }, `${T.height}: ${qty(lang() === "ar", heightOf(b), 2, T.units.m)}`),
      numField(T.rotation, b.rot, T.units.deg, (v) => this.set({ rot: v }), 5),
      numField(T.base, b.base, T.units.m, (v) => this.set({ base: v }), 0.5, 0),
      numField(T.x, b.x, T.units.m, (v) => this.set({ x: v })),
      numField(T.y, b.y, T.units.m, (v) => this.set({ y: v })),
      h("label", { style: row }, h("span", { class: "small" }, T.role),
        h("select", { style: "width:100%;min-width:0", onchange: (e: Event) => this.set({ role: (e.target as HTMLSelectElement).value as Block["role"] }) },
          h("option", { value: "analysis", selected: b.role === "analysis" }, T.roles.analysis),
          h("option", { value: "context", selected: b.role === "context" }, T.roles.context))),
    );
  }

  private modelSection(): HTMLElement {
    const T = mstr();
    const info = this.deps.modelInfo();
    const has = this.history.model.blocks.length > 0;
    const out = h("div", {}, h("h3", {}, T.modelTitle));
    if (!this.deps.replaceModel) {
      out.append(h("p", { class: "muted small" }, T.noHook));
      if (this.deps.saveModelFile) out.append(h("button", { type: "button", class: "btn", disabled: !has, onclick: () => void this.saveFile() }, T.saveFile));
    } else if (info.isMassing) {
      // An edit waiting for its automatic catch-up (or being imported now) still counts as the
      // model: the line must not flip to "not the model" and back after every edit (laptop round 3).
      const pending = this.commitTimer != null || this.updating;
      const current = pending || modelKey(this.history.model) === this.committed;
      out.append(h("p", { class: "muted small" }, current ? T.isModel : T.notModel));
      if (!current) out.append(h("button", { type: "button", class: "btn", disabled: !has || this.updating, onclick: () => void this.commitModel(false) }, T.update));
    } else if (info.fileName) {
      out.append(h("p", { class: "muted small" }, fill(T.otherModel, { file: info.fileName })),
        h("button", { type: "button", class: "btn", disabled: !has || this.updating, onclick: () => void this.commitModel(true) }, T.replace));
    } else {
      out.append(h("p", { class: "muted small" }, T.notModel),
        h("button", { type: "button", class: "btn", disabled: !has || this.updating, onclick: () => void this.commitModel(false) }, T.update));
    }
    if (this.deps.replaceModel && (info.isMassing || info.fileName == null)) out.append(h("p", { class: "muted small" }, T.liveLink));
    if (this.modelStatus) out.append(h("p", { class: "small", role: "status", "aria-live": "polite" }, this.modelStatus));
    return out;
  }

  private overlapMemo: { key: string; v: boolean } | null = null;

  /** Analysis blocks overlapping in plan and in height (memoised per model). */
  private overlaps(m: MassingModel): boolean {
    const key = modelKey(m);
    if (this.overlapMemo?.key !== key) this.overlapMemo = { key, v: analysisOverlap(m.blocks) };
    return this.overlapMemo.v;
  }

  private resultsSection(m: MassingModel): HTMLElement {
    const T = mstr();
    const ar = lang() === "ar";
    const an = m.blocks.filter((b) => b.role === "analysis");
    const tot = an.reduce((s, b) => {
      const x = blockStats(b);
      return { fp: s.fp + x.footprint, gfa: s.gfa + x.gfa, vol: s.vol + x.volume, env: s.env + x.envelope };
    }, { fp: 0, gfa: 0, vol: 0, env: 0 });
    const rows = this.result ? summarize(this.result) : null;
    // Exposed envelope (radiation cells outside other blocks): the compactness then leaves out party walls.
    const exposed = rows ? rows.reduce((a, r) => a + r.area, 0) : null;
    const buried = rows ? rows.reduce((a, r) => a + r.buried, 0) : 0;
    const env = exposed ?? tot.env;
    const kv = (k: string, v: string) => [h("dt", {}, k), h("dd", { style: "margin:0 0 4px" }, v)];
    const out = h("div", {},
      h("h3", {}, T.results),
      h("h4", { style: "margin:4px 0" }, T.totals),
      h("dl", { class: "small" },
        ...kv(T.footprint, qty(ar, tot.fp, 0, T.units.m2)),
        ...kv(T.gfa, qty(ar, tot.gfa, 0, T.units.m2)),
        ...kv(T.volume, qty(ar, tot.vol, 0, T.units.m3)),
        ...kv(T.envelope, qty(ar, tot.env, 0, T.units.m2)),
        ...(exposed != null ? kv(T.exposed, qty(ar, exposed, 0, T.units.m2)) : []),
        ...(buried > 0.5 ? kv(T.partyWall, qty(ar, buried, 0, T.units.m2)) : []),
        ...kv(T.compactness, tot.vol > 0 ? qty(ar, env / tot.vol, 3, T.units.perM) : "–")),
    );
    if (this.overlaps(m)) out.append(h("p", { class: "small", role: "note" }, T.overlap));
    out.append(
      h("h4", { style: "margin:4px 0" }, T.radiation),
      h("label", { style: "display:flex;flex-direction:column;gap:4px;margin:4px 0" }, h("span", { class: "small" }, T.period),
        h("select", { style: "width:100%;min-width:0", onchange: (e: Event) => this.setPeriod((e.target as HTMLSelectElement).value as MassPeriod) },
          ...PERIODS.map((p) => h("option", { value: p, selected: p === this.period }, T.periods[p])))),
      h("label", { class: "small", style: "display:flex;gap:6px;align-items:center;margin:4px 0" },
        h("input", { type: "checkbox", checked: this.colour, onchange: (e: Event) => this.setColour((e.target as HTMLInputElement).checked) }), T.colour),
    );
    if (this.result && this.colour) {
      out.append(h("div", { class: "small", style: "margin:4px 0" },
        h("div", { style: `height:10px;border-radius:3px;background:${paletteCss("original", ar ? "to left" : "to right")}` }),
        h("div", { style: "display:flex;justify-content:space-between" }, h("span", {}, iso(ar, "0")), h("span", {}, qty(ar, this.editor?.max ?? this.result.max, 0, T.units.kwh)))));
    }
    if (rows) {
      out.append(h("table", { class: "small", style: "width:100%;border-collapse:collapse" },
        h("thead", {}, h("tr", {}, ...[T.orientation, `${T.area} (${T.units.m2})`, `${T.mean} (${T.units.kwh})`, T.shaded].map((c) => h("th", { style: "text-align:start;font-weight:600" }, c)))),
        h("tbody", {}, ...rows.filter((r) => r.area > 0).map((r) => h("tr", {},
          h("td", {}, T.compass[r.compass]), h("td", {}, iso(ar, fmt(r.area, 0))), h("td", {}, iso(ar, fmt(r.mean, 0))), h("td", {}, iso(ar, `${fmt(100 * r.shaded, 0)}\u00a0%`)))))));
    }
    if (this.radStatus) out.append(h("p", { class: "muted small", role: "status", "aria-live": "polite" }, this.radStatus));
    out.append(h("p", { class: "muted small" }, T.method));
    return out;
  }
}

/** A number with its unit; in Arabic the number is isolated (the unit follows in reading order). */
export function qty(ar: boolean, v: number, digits: number, unit: string): string {
  return `${iso(ar, fmt(v, digits))}\u00a0${unit}`;
}

/** The block list label: name · floors × floor height, role when context. Names may be Latin ("B1"): isolated in Arabic. */
export function blockLabel(b: Block, T: MStrings, ar: boolean): string {
  const ctx = b.role === "context" ? ` · ${T.roles.context.split(" (")[0]}` : "";
  return `${ar ? `\u2068${b.name}\u2069` : b.name} · ${iso(ar, `${b.floors} × ${fmt(b.floorHeight, 2)}`)}\u00a0${T.units.m}${ctx}`;
}

/** Two analysis blocks overlap in plan and their height ranges overlap (their sums count it twice). */
export function analysisOverlap(blocks: Block[]): boolean {
  const an = blocks.filter((b) => b.role === "analysis");
  for (let i = 0; i < an.length; i++) {
    const a = an[i], az = [a.base, a.base + heightOf(a)];
    for (let j = i + 1; j < an.length; j++) {
      const b = an[j], bz = [b.base, b.base + heightOf(b)];
      if (az[1] <= bz[0] + 1e-9 || bz[1] <= az[0] + 1e-9) continue;
      // Cheap reject on the bounding circles before the separating-axis test.
      if (Math.hypot(a.x - b.x, a.y - b.y) >= (Math.hypot(a.w, a.d) + Math.hypot(b.w, b.d)) / 2) continue;
      if (overlapsPlan(a, b)) return true;
    }
  }
  return false;
}

/** Western digits, fixed decimals without trailing zeros noise for whole numbers. */
export function fmt(v: number, digits: number): string {
  if (!Number.isFinite(v)) return "–";
  const r = v.toFixed(digits);
  return digits > 0 ? r.replace(/\.?0+$/, "") || "0" : r;
}
