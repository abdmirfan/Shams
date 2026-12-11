/**
 * Trees panel (urban track U3): the only editor of the project's trees (src/urban/treestore.ts).
 *
 * Trees are parametric site objects, not model geometry. They are placed by clicking the ground (one
 * tree, or every N m along a street edge), selected by clicking a crown, edited, deleted and undone,
 * and drawn in the viewport by TreeView (instanced, in a scene group under the overlay root).
 * The Sun hours, Radiation, PV, Sky view and Ground temperature panels read the same store and drop their
 * results when its version changes, so every change here goes through setTreeState.
 *
 * Saved in the project: the trees, the leaf-off months, and the panel's options (tree type, spacing,
 * settings for new trees).
 */
import * as THREE from "three";
import { fmt, lang, t } from "../../i18n";
import { findTreeMeshes, candidateTree, type TreeSearch } from "../../urban/treeimport";
import {
  CUSTOM, DEFAULT_PRESET, DEFAULT_SPACING, MAX_LINE_TREES, MAX_TREES, MAX_SPACING, MIN_SPACING, cleanParams, cleanTreeState, lineTreePositions, newTree, polylineLength, presetById, presetParams,
  type TreeParams, type XY,
} from "../../urban/treeplace";
import { TREE_PRESETS, validateTree } from "../../urban/trees";
import { onTreesChanged, serializeTrees, setTreeState, treeState, type PlacedTree, type TreeState } from "../../urban/treestore";
import { h } from "../dom";
import { methodsLink } from "../methods";
import type { TaskHandle } from "../progress";
import { GroundPicker } from "./groundpick";
import type { AnalysisHost, AnalysisModule, AnalysisPanel } from "./index";
import { TreeView } from "./treeview";
import { fnum, modelMinZ, num, numberEl, selectEl, Slicer, toggle } from "./urbancommon";

// ------------------------------------------------------------------ settings

export interface TreesSettings extends TreeState {
  /** Tree type for new trees (a preset id, or "custom"). */
  preset: string;
  /** Spacing of "along a street edge", m. */
  spacing: number;
  /** Dimensions and τ of new trees. */
  template: TreeParams;
}

export function defaultTreesOptions(): Pick<TreesSettings, "preset" | "spacing" | "template"> {
  return { preset: DEFAULT_PRESET, spacing: DEFAULT_SPACING, template: presetParams(DEFAULT_PRESET) };
}

/** Saved settings (any version, any junk) to valid ones; `dropped` counts saved trees that were not usable. */
export function cleanTreesSettings(raw: unknown): { settings: TreesSettings; dropped: number } {
  const d = defaultTreesOptions();
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const { trees, leafOffMonths, dropped } = cleanTreeState(raw);
  const preset = typeof o.preset === "string" && (o.preset === CUSTOM || presetById(o.preset)) ? o.preset : d.preset;
  const fallback = preset === CUSTOM ? d.template : presetParams(preset);
  return { settings: { trees, leafOffMonths, preset, spacing: num(o.spacing, MIN_SPACING, MAX_SPACING, d.spacing), template: cleanParams(o.template, fallback) }, dropped };
}

// ------------------------------------------------------------------ the module

export const treesModule: AnalysisModule = {
  id: "trees",
  tab: "urban",
  title: () => t().trees.title,
  create: (host) => new TreesPanel(host),
};

type Mode = "none" | "one" | "line";
const CLICK_SLOP = 4; // px
const UNDO_LIMIT = 100;
const FIELD_LIMITS = { height: [0.1, 100], crownBase: [0, 99], crownRadius: [0.1, 50], trunkRadius: [0, 10] } as const;

export class TreesPanel implements AnalysisPanel {
  private o = defaultTreesOptions();
  private selected: number | null = null;
  private mode: Mode = "none";
  private linePts: XY[] = [];
  private undoStack: TreeState[] = [];
  private confirmClear = false;
  private found: TreeSearch | null = null;
  private finding: AbortController | null = null;
  private task: TaskHandle | null = null;
  private message: { ok: boolean; text: string } | null = null;
  private advancedOpen = false;
  private active = true;
  private idCounter = 0;
  private groundZ = 0;
  private groundKnown = false;
  private picker: GroundPicker | null = null;
  private down: { x: number; y: number } | null = null;
  private view: TreeView;
  private group: THREE.Group;
  private ownGroup = false;
  private off: () => void;
  private raycaster = new THREE.Raycaster();
  private disposed = false;

  constructor(private host: AnalysisHost) {
    const svc = host.services?.sceneGroup;
    if (svc) this.group = svc.call(host.services, "trees");
    else {
      this.group = new THREE.Group();
      this.group.name = "trees";
      host.viewport.overlayRoot.add(this.group);
      this.ownGroup = true;
    }
    this.view = new TreeView(this.group);
    this.idCounter = treeState().trees.reduce((m, x) => Math.max(m, x.id), 0);
    this.view.build(treeState().trees, null);
    this.off = onTreesChanged(() => this.storeChanged());
    const dom = host.viewport.renderer?.domElement;
    dom?.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("keydown", this.onKey);
  }

  // ---------------------------------------------------------------- AnalysisPanel

  /** A run is in progress on the model on screen (finding trees in the model reads it). */
  isRunning(): boolean { return this.finding !== null; }

  getSettings(): TreesSettings {
    return { ...serializeTrees(), preset: this.o.preset, spacing: this.o.spacing, template: { ...this.o.template } };
  }

  applySettings(raw: unknown) {
    const { settings, dropped } = cleanTreesSettings(raw);
    this.o = { preset: settings.preset, spacing: settings.spacing, template: settings.template };
    this.undoStack = [];
    this.selected = null;
    this.stopPicking();
    this.confirmClear = false;
    this.found = null;
    this.message = dropped ? { ok: false, text: fmt(t().trees.dropped, { n: dropped }) } : null;
    setTreeState({ trees: settings.trees, leafOffMonths: settings.leafOffMonths });
    this.idCounter = Math.max(this.idCounter, settings.trees.reduce((m, x) => Math.max(m, x.id), 0));
  }

  /** Trees are site objects, not model geometry: they stay. Only the cached ground level is dropped. */
  onModelChange() {
    this.finding?.abort();
    this.found = null;
    this.groundKnown = false;
    this.stopPicking();
  }

  setActive(on: boolean) {
    this.active = on;
    if (!on) this.stopPicking();
    this.host.requestRender();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.finding?.abort();
    this.task?.done();
    this.task = null;
    this.off();
    this.host.viewport.renderer?.domElement?.removeEventListener("pointerdown", this.onDown);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("keydown", this.onKey);
    this.picker?.dispose();
    this.picker = null;
    this.view.dispose();
    if (this.ownGroup) this.group.removeFromParent();
    this.undoStack = [];
  }

  // ---------------------------------------------------------------- changes

  /** The one way trees change: remembers the old state for Undo, bumps the store version, marks the project changed. */
  private commit(next: TreeState) {
    this.undoStack.push(serializeTrees());
    if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
    setTreeState(next);
    this.host.markDirty();
  }

  private storeChanged() {
    if (this.selected != null && !treeState().trees.some((x) => x.id === this.selected)) this.selected = null;
    this.view.build(treeState().trees, this.selected);
    this.host.requestRender();
    this.host.rerenderPanel();
  }

  private nextId() { return ++this.idCounter; }

  private say(ok: boolean, text: string) { this.message = { ok, text }; }

  /** Trees that can still be added under MAX_TREES (the file limit); says so when there is no room. */
  private room(): number {
    const room = MAX_TREES - treeState().trees.length;
    if (room <= 0) { this.say(false, fmt(t().trees.treesFull, { n: fnum(MAX_TREES) })); this.host.rerenderPanel(); }
    return Math.max(0, room);
  }

  /** Places one tree of the current type at a ground point (z is the ground level). */
  placeTree(x: number, y: number, z = this.groundZ): PlacedTree | null {
    if (validateTree({ ...this.o.template, x, y, z }) !== null) { this.say(false, this.problemText(this.o.template)); this.host.rerenderPanel(); return null; }
    if (!this.room()) return null;
    const tree = newTree(this.o.template, this.o.preset, x, y, z, this.nextId());
    const s = treeState();
    this.commit({ trees: [...s.trees, tree], leafOffMonths: s.leafOffMonths });
    this.selected = tree.id;
    this.say(true, t().trees.placedOne);
    this.storeChanged();
    return tree;
  }

  /** Places trees along a street edge, every `spacing` m, the first half a spacing in. Returns how many. */
  placeLine(pts: readonly XY[], z = this.groundZ): number {
    const T = t().trees;
    const len = polylineLength(pts);
    const pos = lineTreePositions(pts, this.o.spacing);
    if (!pos.length) { this.say(false, T.lineTooShort); this.host.rerenderPanel(); return 0; }
    if (validateTree({ ...this.o.template, x: 0, y: 0, z }) !== null) { this.say(false, this.problemText(this.o.template)); this.host.rerenderPanel(); return 0; }
    const room = this.room();
    if (!room) return 0;
    const s = treeState();
    const made = pos.slice(0, room).map(([x, y]) => newTree(this.o.template, this.o.preset, x, y, z, this.nextId()));
    this.commit({ trees: [...s.trees, ...made], leafOffMonths: s.leafOffMonths });
    this.selected = null;
    this.say(true, fmt(T.placedLine, { n: made.length, l: fnum(len, 0) })
      + (made.length < pos.length ? " " + fmt(T.treesFull, { n: fnum(MAX_TREES) }) : made.length >= MAX_LINE_TREES ? " " + fmt(T.lineCapped, { n: MAX_LINE_TREES }) : ""));
    this.storeChanged();
    return made.length;
  }

  selectTree(id: number | null) {
    this.selected = id != null && treeState().trees.some((x) => x.id === id) ? id : null;
    this.view.build(treeState().trees, this.selected);
    this.host.requestRender();
    this.host.rerenderPanel();
  }

  deleteSelected(): boolean {
    const id = this.selected;
    if (id == null) return false;
    const s = treeState();
    this.commit({ trees: s.trees.filter((x) => x.id !== id), leafOffMonths: s.leafOffMonths });
    this.selected = null;
    this.say(true, t().trees.deleted);
    this.storeChanged();
    return true;
  }

  undoLast(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) { this.say(false, t().trees.nothingToUndo); this.host.rerenderPanel(); return false; }
    setTreeState(prev);
    this.host.markDirty();
    this.say(true, t().trees.undone);
    this.storeChanged();
    return true;
  }

  clearAll(): number {
    const s = treeState();
    const n = s.trees.length;
    this.confirmClear = false;
    if (n) this.commit({ trees: [], leafOffMonths: s.leafOffMonths });
    this.selected = null;
    this.say(true, fmt(t().trees.cleared, { n }));
    this.storeChanged();
    return n;
  }

  setLeafOff(month: number, off: boolean) {
    const s = treeState();
    const set = new Set(s.leafOffMonths);
    if (off) set.add(month); else set.delete(month);
    this.commit({ trees: s.trees, leafOffMonths: [...set].sort((a, b) => a - b) });
    this.storeChanged();
  }

  /** The tree type: the selected tree takes the preset's dimensions and τ (it keeps its place); otherwise new trees do. */
  applyPreset(id: string) {
    const p = presetById(id);
    if (!p) return;
    const sel = this.selectedTree();
    if (sel) {
      const s = treeState();
      this.commit({ trees: s.trees.map((x) => (x.id === sel.id ? { ...x, ...presetParams(id), preset: id } : x)), leafOffMonths: s.leafOffMonths });
      this.storeChanged();
    } else {
      this.o.preset = id;
      this.o.template = presetParams(id);
      this.host.markDirty();
      this.host.rerenderPanel();
    }
  }

  /**
   * Edits dimensions or τ of the selected tree, or of new trees when none is selected. Changing τ or the deciduous
   * setting marks the tree Custom (its τ no longer comes from the preset). Returns the problem text, or null when applied.
   */
  editParam(patch: Partial<TreeParams>): string | null {
    const optical = "tauLeaf" in patch || "tauBare" in patch || "deciduous" in patch;
    const sel = this.selectedTree();
    const base = sel ?? { ...this.o.template, x: 0, y: 0, z: 0 };
    const next = { ...base, ...patch };
    if (validateTree(next) !== null) {
      const text = this.problemText(next);
      this.say(false, text);
      this.host.rerenderPanel();
      return text;
    }
    this.message = null;
    if (sel) {
      const s = treeState();
      this.commit({ trees: s.trees.map((x) => (x.id === sel.id ? { ...x, ...patch, preset: optical ? CUSTOM : x.preset } : x)), leafOffMonths: s.leafOffMonths });
      this.storeChanged();
    } else {
      this.o.template = { ...this.o.template, ...patch };
      if (optical) this.o.preset = CUSTOM;
      this.host.markDirty();
      this.host.rerenderPanel();
    }
    return null;
  }

  /** Localised reason a tree's values are not valid. */
  private problemText(p: TreeParams): string {
    const P = t().trees.problem;
    const x = { ...p, x: 0, y: 0, z: 0 };
    const err = validateTree(x);
    if (!err) return "";
    if (err.startsWith("non-finite")) return P.number;
    if (err.startsWith("height")) return P.height;
    if (err.startsWith("crown base")) return P.crownBase;
    if (err.startsWith("crown radius")) return P.crownRadius;
    if (err.startsWith("trunk")) return P.trunk;
    return P.tau;
  }

  private selectedTree(): PlacedTree | null {
    return this.selected == null ? null : treeState().trees.find((x) => x.id === this.selected) ?? null;
  }

  // ---------------------------------------------------------------- picking in the viewport

  private async ensureGroundZ() {
    if (this.groundKnown) return;
    const model = this.host.model();
    this.groundZ = model ? await modelMinZ(model, new Slicer()) : 0;
    this.groundKnown = true;
  }

  private stopPicking() {
    this.picker?.stop();
    this.mode = "none";
    this.linePts = [];
  }

  async startPlacing(mode: "one" | "line") {
    if (this.mode === mode) { this.stopPicking(); this.host.rerenderPanel(); return; }
    this.confirmClear = false;
    await this.ensureGroundZ();
    this.picker ??= new GroundPicker(this.host.viewport);
    this.begin(mode);
    this.host.rerenderPanel();
  }

  private begin(mode: "one" | "line") {
    this.mode = mode;
    this.linePts = [];
    this.picker!.start({
      mode: mode === "one" ? "point" : "polyline",
      z: () => this.groundZ,
      onChange: (pts) => { this.linePts = pts; if (mode === "line") this.host.rerenderPanel(); },
      onDone: (pts) => {
        if (mode === "one") { this.placeTree(pts[0][0], pts[0][1]); if (this.mode === "one") this.begin("one"); } // stays in the mode until Esc
        else { this.mode = "none"; this.linePts = []; this.placeLine(pts); }
      },
      onCancel: () => { this.mode = "none"; this.linePts = []; this.host.rerenderPanel(); },
    });
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0 || this.mode !== "none" || !this.active) return;
    this.down = { x: e.clientX, y: e.clientY };
  };

  private onUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    if (!d || e.button !== 0 || this.mode !== "none" || !this.active) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP) return; // a drag: orbit or pan
    const dom = this.host.viewport.renderer?.domElement;
    if (!dom || e.target !== dom) return;
    const r = dom.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.host.viewport.camera);
    this.selectByRay(this.raycaster.ray);
  };

  /** Selects the tree whose crown (or trunk) the ray hits first, or clears the selection. Only the trees' own meshes are tested. */
  selectByRay(ray: THREE.Ray): number | null {
    const id = this.view.pick(ray);
    this.selectTree(id);
    return id;
  }

  private onKey = (e: KeyboardEvent) => {
    if (!this.active || this.selected == null) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.key === "Delete" || e.code === "Delete") { e.preventDefault?.(); this.deleteSelected(); }
  };

  // ---------------------------------------------------------------- import helper

  async findInModel() {
    const model = this.host.model();
    if (!model || this.finding) return;
    const T = t().trees;
    const ac = new AbortController();
    this.finding = ac;
    this.task = this.host.startTask(T.importFinding, { onCancel: () => ac.abort() });
    this.host.rerenderPanel();
    try {
      this.found = await findTreeMeshes(model, ac.signal);
    } catch (e) {
      if ((e as Error).name !== "AbortError") this.say(false, (e as Error).message);
    } finally {
      this.finding = null;
      this.task?.done();
      this.task = null;
      this.host.rerenderPanel();
    }
  }

  /** Places a tree object at each found object that can be one tree. One undo step. Returns how many. */
  placeFound(): number {
    const f = this.found;
    if (!f) return 0;
    const room = this.room();
    if (!room) return 0;
    const made: PlacedTree[] = [];
    let skipped = 0;
    for (const c of f.candidates) {
      if (c.tooLarge) continue;
      if (made.length >= room) { skipped++; continue; }
      const tr = candidateTree(c, this.idCounter + made.length + 1);
      if (tr && validateTree(tr) === null) made.push(tr);
    }
    if (!made.length) return 0;
    this.idCounter += made.length;
    const s = treeState();
    this.commit({ trees: [...s.trees, ...made], leafOffMonths: s.leafOffMonths });
    this.found = null;
    this.say(true, fmt(t().trees.importPlaced, { n: made.length }) + (skipped ? " " + fmt(t().trees.treesFull, { n: fnum(MAX_TREES) }) : ""));
    this.storeChanged();
    return made.length;
  }

  // ---------------------------------------------------------------- panel

  private presetName(id: string): string {
    return id === CUSTOM ? t().trees.custom : presetById(id)?.names[lang()] ?? id;
  }

  render(el: HTMLElement) {
    const T = t().trees;
    const s = treeState();
    const sel = this.selectedTree();
    el.append(h("p", { class: "muted small" }, T.intro));
    el.append(this.typeEl(sel), this.dimensionsEl(sel));
    el.append(...this.placeEl(), ...this.selectionEl(sel), ...this.undoEl(s.trees.length), ...this.leafEl(), ...this.summaryEl(s.trees), this.advancedEl(sel), ...this.importEl());
    el.append(methodsLink("trees"));
    if (this.message) el.append(h("p", { class: this.message.ok ? "export-done" : "error", role: "status" }, h("bdi", {}, this.message.text)));
  }

  private current(sel: PlacedTree | null): { preset: string; p: TreeParams } {
    return sel ? { preset: sel.preset, p: sel } : { preset: this.o.preset, p: this.o.template };
  }

  private typeEl(sel: PlacedTree | null): HTMLElement {
    const T = t().trees;
    const { preset, p } = this.current(sel);
    const choices: [string, string][] = TREE_PRESETS.map((x) => [x.id, x.names[lang()]]);
    if (preset === CUSTOM) choices.push([CUSTOM, T.custom]);
    const pr = presetById(preset);
    const basis = pr ? (pr.tauBasis === "literature" ? T.basisLiterature : T.basisAssumed) : T.basisCustom;
    const tau = [fmt(T.tauLine, { leaf: fnum(p.tauLeaf, 2) })];
    if (p.deciduous) tau.push(fmt(T.tauBare, { bare: fnum(p.tauBare, 2) }));
    return h("div", { class: "trees-type" },
      h("p", { class: "small" }, h("b", {}, sel ? T.editingSelected.replace("{id}", String(sel.id)) : T.editingNew)),
      h("label", { class: "field" }, T.preset, selectEl(false, preset, choices, (v) => { if (v !== CUSTOM) this.applyPreset(v); }, () => {})),
      h("p", { class: "small" }, h("bdi", {}, `${tau.join(" · ")} (${basis})`)),
      ...(pr ? [h("p", { class: "muted small" }, pr.note)] : []),
    );
  }

  private dimensionsEl(sel: PlacedTree | null): HTMLElement {
    const T = t().trees;
    const { p } = this.current(sel);
    const field = (label: string, key: "height" | "crownBase" | "crownRadius" | "trunkRadius") => {
      const [min, max] = FIELD_LIMITS[key];
      return h("label", { class: "field" }, label, numberEl(false, p[key], { min, max, step: 0.1 }, (v) => { if (v != null) this.editParam({ [key]: v }); }, () => {}));
    };
    return h("div", { class: "trees-dims" },
      field(T.height, "height"), field(T.crownBase, "crownBase"), field(T.crownRadius, "crownRadius"),
      h("label", { class: "field" }, T.shape, selectEl(false, p.shape, [["ellipsoid", T.shapeEllipsoid], ["cone", T.shapeCone]] as ["ellipsoid" | "cone", string][], (v) => { this.editParam({ shape: v }); }, () => {})),
      field(T.trunkRadius, "trunkRadius"),
    );
  }

  private placeEl(): HTMLElement[] {
    const T = t().trees;
    const out: HTMLElement[] = [h("h3", {}, T.placeTitle)];
    out.push(
      h("button", { class: this.mode === "one" ? "btn primary wide" : "btn wide", onclick: () => void this.startPlacing("one") }, this.mode === "one" ? T.placeStop : T.placeOne),
      h("label", { class: "field" }, T.spacing, numberEl(false, this.o.spacing, { min: MIN_SPACING, max: MAX_SPACING, step: 0.5 }, (v) => { if (v != null) this.o.spacing = v; }, () => { this.host.markDirty(); this.host.rerenderPanel(); })),
      h("p", { class: "muted small" }, T.spacingHint),
      h("button", { class: this.mode === "line" ? "btn primary wide" : "btn wide", onclick: () => void this.startPlacing("line") }, this.mode === "line" ? T.placeStop : T.placeLine),
    );
    if (this.mode === "one") out.push(h("p", { class: "muted small" }, T.hintOne));
    if (this.mode === "line") {
      out.push(h("p", { class: "muted small" }, T.hintLine));
      if (this.linePts.length) out.push(h("p", { class: "small" }, fmt(T.lineStatus, { n: this.linePts.length, l: fnum(polylineLength(this.linePts), 1) })));
    }
    return out;
  }

  private selectionEl(sel: PlacedTree | null): HTMLElement[] {
    const T = t().trees;
    if (!sel) return [h("p", { class: "muted small" }, treeState().trees.length ? T.selectHint : T.placeFirst)];
    return [
      h("p", { class: "small" }, h("b", {}, fmt(T.selectedLabel, { id: sel.id, p: this.presetName(sel.preset) }))),
      h("button", { class: "btn wide", onclick: () => this.deleteSelected(), title: T.deleteKey }, `${T.deleteTree} (Del)`),
      h("button", { class: "btn wide", onclick: () => this.selectTree(null) }, T.deselect),
    ];
  }

  private undoEl(n: number): HTMLElement[] {
    const T = t().trees;
    const out: HTMLElement[] = [h("button", { class: "btn wide", disabled: !this.undoStack.length, onclick: () => this.undoLast() }, T.undo)];
    if (this.confirmClear) {
      out.push(
        h("p", { class: "warn", role: "alert" }, fmt(T.clearAsk, { n })),
        h("button", { class: "btn wide", onclick: () => this.clearAll() }, T.clearYes),
        h("button", { class: "btn wide", onclick: () => { this.confirmClear = false; this.host.rerenderPanel(); } }, T.clearNo),
      );
    } else out.push(h("button", { class: "btn wide", disabled: !n, onclick: () => { this.confirmClear = true; this.host.rerenderPanel(); } }, T.clearAll));
    return out;
  }

  private leafEl(): HTMLElement[] {
    const T = t().trees;
    const off = new Set(treeState().leafOffMonths);
    return [
      h("h3", {}, T.leafOffTitle),
      h("p", { class: "muted small" }, T.leafOffHint),
      h("div", { class: "trees-months" }, ...t().months.map((m, i) => toggle(m, off.has(i + 1), (v) => this.setLeafOff(i + 1, v), false))),
    ];
  }

  private summaryEl(list: readonly PlacedTree[]): HTMLElement[] {
    const T = t().trees;
    const out: HTMLElement[] = [h("h3", {}, T.summaryTitle)];
    if (!list.length) return [...out, h("p", { class: "muted small" }, T.summaryNone)];
    const by = new Map<string, number>();
    for (const x of list) by.set(x.preset, (by.get(x.preset) ?? 0) + 1);
    out.push(h("p", { class: "small" }, fmt(T.summaryTotal, { n: fnum(list.length) })));
    out.push(h("table", { class: "kv" }, ...[...by].map(([id, n]) => h("tr", {}, h("th", {}, this.presetName(id)), h("td", {}, h("bdi", { dir: "ltr" }, fnum(n)))))));
    const names = [...new Set([...by.keys()].filter((id) => presetById(id)?.tauBasis === "assumed").map((id) => T.short[id] ?? presetById(id)!.names[lang()]))];
    if (names.length) out.push(h("p", { class: "warn" }, fmt(T.assumedWarn, { names: names.length > 1 ? names.slice(0, -1).join(T.sep) + T.and + names[names.length - 1] : names[0] })));
    return out;
  }

  private advancedEl(sel: PlacedTree | null): HTMLElement {
    const T = t().trees;
    const { p } = this.current(sel);
    const d = h("details", { class: "pv-advanced" }, h("summary", {}, T.advanced));
    d.open = this.advancedOpen;
    d.addEventListener("toggle", () => { this.advancedOpen = d.open; });
    d.append(
      h("label", { class: "field" }, T.tauLeaf, numberEl(false, p.tauLeaf, { min: 0, max: 1, step: 0.01 }, (v) => { if (v != null) this.editParam({ tauLeaf: v }); }, () => {})),
      h("label", { class: "field" }, T.tauBareField, numberEl(false, p.tauBare, { min: 0, max: 1, step: 0.01 }, (v) => { if (v != null) this.editParam({ tauBare: v }); }, () => {})),
      toggle(T.deciduous, p.deciduous, (v) => { this.editParam({ deciduous: v }); }, false),
      h("p", { class: "muted small" }, T.tauNote),
    );
    return d;
  }

  private importEl(): HTMLElement[] {
    const T = t().trees;
    const out: HTMLElement[] = [h("h3", {}, T.importTitle), h("p", { class: "muted small" }, T.importIntro)];
    const model = this.host.model();
    if (!model) return [...out, h("p", { class: "muted small" }, T.needModel)];
    out.push(h("button", { class: "btn wide", disabled: !!this.finding, onclick: () => void this.findInModel() }, T.importFind));
    const f = this.found;
    if (!f) return out;
    if (!f.candidates.length) return [...out, h("p", { class: "muted small" }, T.importNone)];
    const usable = f.candidates.filter((c) => !c.tooLarge);
    const large = f.candidates.length - usable.length;
    out.push(h("p", { class: "small" }, fmt(T.importFound, { n: fnum(f.candidates.length), m: fnum(usable.length) })));
    if (large) out.push(h("p", { class: "warn" }, fmt(T.importLarge, { n: fnum(large), r: 12 })));
    if (f.truncated) out.push(h("p", { class: "warn" }, fmt(T.importTruncated, { n: fnum(f.candidates.length) })));
    out.push(h("ul", { class: "small trees-found" }, ...usable.slice(0, 12).map((c) => h("li", {}, h("bdi", {}, fmt(T.importItem, { name: c.name, h: fnum(c.height, 1), r: fnum(c.radius, 1) }))))));
    if (usable.length > 12) out.push(h("p", { class: "muted small" }, `+${fnum(usable.length - 12)}`));
    if (usable.length) out.push(h("button", { class: "btn primary wide", onclick: () => this.placeFound() }, fmt(T.importPlace, { n: fnum(usable.length) })));
    out.push(h("p", { class: "warn" }, T.importWarn));
    return out;
  }
}
