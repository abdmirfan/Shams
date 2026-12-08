/**
 * "Assign by clicking": mark single objects of the model as analysis or
 * context in the 3D view, select objects, and group them into buildings.
 *
 * While the mode is on, the object under the cursor is tinted (with the rest
 * of its group, if it is in one). What a click does depends on the target:
 *  - "context" / "analysis": the click flips the object's role (its whole group);
 *  - "glass": the click marks the object as glass, or unmarks it when it is
 *    glass already (automatic detection included); regions mark;
 *  - "material": the click gives the object the material chosen in the panel
 *    (or, with "Automatic" chosen, takes its clicked material away); one
 *    object at a time, groups are not widened (a building has many materials);
 *  - "select": the click selects the object (Shift+click adds or removes);
 *    the panel then offers "Group as one building" and "Split back".
 * Shift+drag a box or a lasso applies the target to the objects in it (or,
 * when selecting, adds them to the selection). Regions test the objects'
 * triangles, not their centres (objectsInRegion): a box dragged left to right
 * takes the objects entirely inside it (window), right to left every object
 * it touches (crossing), as in Rhino and AutoCAD; a lasso takes the objects
 * entirely inside it. Esc leaves the mode (or first clears the selection),
 * Ctrl+Z undoes the last step. A click is a press and release within a few
 * pixels; anything longer is a drag and left alone. The left mouse button is
 * free in every navigation scheme, so orbit, pan and zoom keep working.
 */
import * as THREE from "three";
import type { Viewport } from "./viewport";
import {
  clearObjectGlass, clearObjectRoles, disposeBorrowed, glassState, setObjectGlass, expandToGroups, groupedCount, groupMembers, groupObjects, layerWorldMatrix, objectGeometry, objectInfo,
  objectsInRegion, pickObject, prepareAssignable, restoreGroups, setObjectRoles, snapshotGroups, suggestStackedGroupsSliced, ungroupObjects,
  type GlassChange, type ObjectInfo, type ObjectRef, type RoleChange,
} from "../import/objectroles";
import { setLayerRole } from "../import/importer";
import { clearObjectMaterials, setLayerMaterial, setObjectMaterials, type MaterialChange } from "../materials/scene";
import type { ImportReport, Role } from "../import/types";

const CLICK_SLOP = 4; // px of movement that still counts as a click
export type AssignTarget = Role | "glass" | "material" | "select";
const TINT: Record<AssignTarget, number> = { context: 0xff8a3d, analysis: 0x1f9d8f, glass: 0x2fa8f5, material: 0xc08a3e, select: 0x3d7dff };
const SELECTED = 0x3d7dff;

interface UndoStep {
  layer: string;
  /** Per-object roles to put back (what setObjectRoles / clearObjectRoles returned). */
  changes: RoleChange[];
  /** The layer's own role before the step, when the step changed it. */
  layerRole?: Role;
}

export interface AssignHost {
  model(): { root: THREE.Object3D; report: ImportReport } | null;
  /** Text shown next to the cursor for the object under it. */
  tip(info: ObjectInfo): string;
  /** Something changed that the panel shows (mode, counts, undo). */
  changed(): void;
  /** Ctrl+Z undoes role changes only while this is true (the Model panel is open). */
  undoKeyActive(): boolean;
}

export class AssignTool {
  private on = false;
  private role: AssignTarget = "context";
  private undoStack: (() => void)[] = [];
  private down: { x: number; y: number; shift: boolean } | null = null;
  private last = { x: 0, y: 0 };
  private hovered: { layer: string; index: number } | null = null;
  private overlay: THREE.Group | null = null;
  private selOverlay: THREE.Group | null = null;
  private selected: ObjectRef[] = [];
  private raf = 0;
  private box: HTMLDivElement;
  private tipEl: HTMLDivElement;
  private lassoEl: { svg: SVGSVGElement; line: SVGPolylineElement } | null = null;
  private lassoPts: number[] = [];
  /** Shape of Shift+drag selections. */
  private shapeKind: "box" | "lasso" = "box";
  private raycaster = new THREE.Raycaster();
  private hints: ObjectRef[][] | null = null;
  /** Material given by the "material" target (null: back to automatic). */
  private materialId: string | null = null;

  constructor(private vp: Viewport, private host: AssignHost) {
    const dom = vp.renderer.domElement;
    this.box = document.createElement("div");
    this.box.className = "assign-box";
    this.box.hidden = true;
    this.tipEl = document.createElement("div");
    this.tipEl.className = "assign-tip";
    this.tipEl.hidden = true;
    vp.container.append(this.box, this.tipEl);
    dom.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    dom.addEventListener("pointerleave", () => this.setHover(null));
    dom.addEventListener("wheel", () => this.setHover(null), { passive: true }); // the view moves: the old pick is stale
    window.addEventListener("keydown", this.onKey);
  }

  get active() {
    return this.on;
  }
  get target() {
    return this.role;
  }
  get canUndo() {
    return this.undoStack.length > 0;
  }
  get shape() {
    return this.shapeKind;
  }
  setShape(k: "box" | "lasso") {
    this.shapeKind = k;
    this.host.changed();
  }
  /** Objects selected in "select" mode. */
  get selection(): readonly ObjectRef[] {
    return this.selected;
  }
  /** How many of the selected objects are in a group (for "Split back"). */
  get selectionGrouped(): number {
    const m = this.host.model();
    return m ? groupedCount(m.root, this.selected) : 0;
  }

  setActive(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.vp.container.classList.toggle("assigning", on);
    this.down = null;
    this.box.hidden = true;
    this.setHover(null);
    if (on) {
      const m = this.host.model();
      if (m) prepareAssignable(m.root); // splits one-object layers once, so the first hover is quick
    } else this.setSelection([]);
    this.host.changed();
  }

  /** Material the "material" target gives (null: "Automatic", which takes clicked materials away). */
  get material() {
    return this.materialId;
  }
  setMaterial(id: string | null) {
    this.materialId = id;
    this.host.changed();
  }

  /** Material of a whole layer from the layer list (null: automatic), undoable. */
  setLayerMaterial(layer: string, id: string | null) {
    const m = this.host.model();
    if (!m) return;
    const prev = setLayerMaterial(m.root, layer, id);
    if (prev !== id) this.push(() => { setLayerMaterial(m.root, layer, prev); });
    this.setHover(null);
    this.host.changed();
  }

  /** Clicked materials back to automatic (one layer or all), undoable. */
  clearMaterials(layer?: string) {
    const m = this.host.model();
    if (!m) return;
    const undo = clearObjectMaterials(m.root, layer);
    if (undo.length) this.push(() => { for (const u of undo) setObjectMaterials(m.root, u.layer, u.changes); });
    this.setHover(null);
    this.host.changed();
  }

  setTarget(role: AssignTarget) {
    this.role = role;
    if (role !== "select") this.setSelection([]);
    this.setHover(null); // the tint colour follows the choice
    this.host.changed();
  }

  /** New model or project: forget undo steps, the selection and the hover. */
  reset() {
    this.undoStack = [];
    this.hints = null;
    this.hintsWanted++;
    this.selected = [];
    this.drawSelection();
    this.setHover(null);
    const m = this.host.model();
    if (this.on && m) prepareAssignable(m.root); // the tool stayed on: get the new model ready before the first hover
    this.host.changed();
  }

  undo() {
    const step = this.undoStack.pop();
    if (!this.host.model() || !step) return;
    step();
    this.hints = null;
    this.hintsWanted++;
    this.setHover(null);
    this.drawSelection();
    this.host.changed();
  }

  /**
   * Sets a layer's role from the layer list. That also drops the objects of
   * the layer that were set by clicking, so it is one undo step: Ctrl+Z puts
   * back the old layer role and those objects.
   */
  setLayerRole(layer: string, role: Role) {
    const m = this.host.model();
    if (!m) return;
    const before = m.report.layerRoles[layer] === "context" ? "context" : "analysis";
    if (before === role) return;
    const cleared = Object.entries(m.report.objectRoles?.[layer] ?? {}).map(([i, r]) => [Number(i), r] as RoleChange);
    setLayerRole(m.root, layer, role);
    this.push(this.roleUndo([{ layer, changes: cleared, layerRole: before }]));
    this.setHover(null);
    this.host.changed();
  }

  /** "Reset" of one layer (or all): its objects go back to the layer's role, undoable. */
  clearLayer(layer?: string) {
    const m = this.host.model();
    if (!m) return;
    this.record(clearObjectRoles(m.root, layer));
    this.setHover(null);
    this.host.changed();
  }

  /** Clicked glass marks back to the automatic detection (all layers), undoable. */
  clearGlassMarks() {
    const m = this.host.model();
    if (!m) return;
    const undo = clearObjectGlass(m.root);
    if (undo.length) this.push(() => { for (const u of undo) setObjectGlass(m.root, u.layer, u.changes); });
    this.setHover(null);
    this.host.changed();
  }

  // ---------------------------------------------------------------- groups

  /** "Group as one building": the selected objects (and their groups) become one group. */
  groupSelection() {
    const m = this.host.model();
    if (!m) return;
    const before = groupObjects(m.root, this.selected);
    if (!before) return;
    this.push(() => {
      this.roleUndo(before.roles.map((r) => ({ layer: r.layer, changes: r.changes })))();
      restoreGroups(m.root, before.groups);
    });
    this.selected = expandToGroups(m.root, this.selected);
    this.afterGroups();
  }

  /** "Split back": the groups of the selected objects come apart again. */
  splitSelection() {
    const m = this.host.model();
    if (!m) return;
    const before = ungroupObjects(m.root, this.selected);
    if (!before) return;
    this.push(() => restoreGroups(m.root, before));
    this.afterGroups();
  }

  /**
   * Stacked objects that look like one building (never applied by itself;
   * the panel shows it as a dismissible hint). Cached until the groups change.
   */
  stackedSuggestion(): ObjectRef[][] {
    const m = this.host.model();
    if (!m || m.report.groupHintDismissed) return [];
    if (this.hints) return this.hints;
    // Worked out in slices (about 1 s on a 5M-triangle model); the panel is redrawn when it is ready.
    if (this.hintsFor !== m.root || this.hintsToken !== this.hintsWanted) {
      const token = ++this.hintsWanted;
      this.hintsToken = token;
      this.hintsFor = m.root;
      suggestStackedGroupsSliced(m.root).then((h) => {
        if (this.hintsToken !== token || this.host.model()?.root !== m.root) return; // the model or its groups changed meanwhile
        this.hints = h;
        if (h.length) this.host.changed();
      }, () => {});
    }
    return [];
  }
  private hintsFor: THREE.Object3D | null = null;
  private hintsToken = 0;
  private hintsWanted = 0;

  /** Applies the suggestion: every stack becomes one group, as one undo step. */
  acceptSuggestion() {
    const m = this.host.model();
    if (!m) return;
    const clusters = this.hints ?? []; // the hint (and its button) shows only once the sliced search is done
    if (!clusters.length) return;
    const groupsBefore = snapshotGroups(m.root);
    const roles: UndoStep[] = [];
    for (const c of clusters) {
      const r = groupObjects(m.root, c);
      if (r) roles.push(...r.roles.map((x) => ({ layer: x.layer, changes: x.changes })));
    }
    this.push(() => {
      this.roleUndo(roles)();
      restoreGroups(m.root, groupsBefore);
    });
    this.afterGroups();
  }

  dismissSuggestion() {
    const m = this.host.model();
    if (!m) return;
    m.report.groupHintDismissed = true;
    this.push(() => { m.report.groupHintDismissed = false; });
    this.host.changed();
  }

  private afterGroups() {
    this.hints = null;
    this.hintsWanted++;
    this.drawSelection();
    this.setHover(null);
    this.host.changed();
  }

  clearSelection() {
    this.setSelection([]);
    this.host.changed();
  }

  // ---------------------------------------------------------------- undo

  /** Records `changes` (what setObjectRoles returned) so Ctrl+Z can restore them. */
  private record(steps: UndoStep[]) {
    const real = steps.filter((s) => s.changes.length);
    if (!real.length) return;
    this.push(this.roleUndo(real));
  }

  private roleUndo(steps: UndoStep[]): () => void {
    return () => {
      const m = this.host.model();
      if (!m) return;
      for (const s of [...steps].reverse()) {
        if (s.layerRole) setLayerRole(m.root, s.layer, s.layerRole);
        if (s.changes.length) setObjectRoles(m.root, s.layer, s.changes);
      }
    };
  }

  private push(step: () => void) {
    this.undoStack.push(step);
    if (this.undoStack.length > 100) this.undoStack.shift();
  }

  // ---------------------------------------------------------------- events

  private onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (this.on && this.hovered && !e.ctrlKey && !e.metaKey && !/Shift|Control|Alt|Meta/.test(e.code)) this.setHover(null); // view shortcuts move the camera
    if (e.code === "Escape" && this.on) {
      if (this.selected.length) this.clearSelection();
      else this.setActive(false);
    } else if (
      e.code === "KeyZ" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && this.undoStack.length && this.host.undoKeyActive()
      && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && !(e.target as HTMLElement)?.closest?.("[aria-modal='true']")
    ) {
      e.preventDefault();
      this.undo();
    }
  };

  private onDown = (e: PointerEvent) => {
    if (!this.on || e.button !== 0) return;
    this.down = { x: e.clientX, y: e.clientY, shift: e.shiftKey };
    this.lassoPts = [];
    if (e.shiftKey && this.shapeKind === "lasso") this.addLassoPoint(e.clientX, e.clientY);
  };

  private onMove = (e: PointerEvent) => {
    if (!this.on) return;
    this.last = { x: e.clientX, y: e.clientY };
    const d = this.down;
    if (d) {
      if (d.shift && Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP) {
        if (this.shapeKind === "lasso") this.addLassoPoint(e.clientX, e.clientY);
        else this.drawBox(d.x, d.y, e.clientX, e.clientY);
      }
      if (!d.shift) this.setHover(null);
      return;
    }
    if (e.buttons !== 0 || e.target !== this.vp.renderer.domElement) {
      this.setHover(null); // orbiting or panning, or the cursor left the view
      return;
    }
    if (!this.raf) {
      this.raf = requestAnimationFrame(() => {
        this.raf = 0;
        this.hoverAt(this.last.x, this.last.y);
      });
    }
  };

  private onUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    this.box.hidden = true;
    if (this.lassoEl) this.lassoEl.svg.style.display = "none";
    if (!this.on || !d || e.button !== 0) return;
    const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
    if (moved <= CLICK_SLOP) this.click(e.clientX, e.clientY, e.shiftKey);
    else if (d.shift) {
      const r = this.vp.renderer.domElement.getBoundingClientRect();
      if (this.shapeKind === "lasso") {
        const pts = this.lassoPts.map((v, i) => v - (i % 2 ? r.top : r.left));
        if (pts.length >= 6) this.regionSelect(pts, "window");
      } else {
        const [xa, xb] = [Math.min(d.x, e.clientX) - r.left, Math.max(d.x, e.clientX) - r.left];
        const [ya, yb] = [Math.min(d.y, e.clientY) - r.top, Math.max(d.y, e.clientY) - r.top];
        this.regionSelect([xa, ya, xb, ya, xb, yb, xa, yb], e.clientX >= d.x ? "window" : "crossing");
      }
    }
  };

  // ---------------------------------------------------------------- picking

  private pick(cx: number, cy: number) {
    const m = this.host.model();
    if (!m) return null;
    const r = this.vp.renderer.domElement.getBoundingClientRect();
    if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.vp.camera);
    const hit = pickObject(m.root, this.raycaster.ray);
    return hit ? objectInfo(m.root, hit.layer, hit.index) : null;
  }

  private hoverAt(cx: number, cy: number) {
    const info = this.pick(cx, cy);
    this.setHover(info ? { layer: info.layer, index: info.index } : null, info, cx, cy);
  }

  /** Overlay meshes for objects (shared vertex buffers), tinted. */
  private tintGroup(refs: ObjectRef[], color: number, opacity: number): THREE.Group | null {
    const m = this.host.model();
    if (!m || !refs.length) return null;
    const grp = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({
      color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const mw = layerWorldMatrix(m.root);
    for (const r of refs) {
      const g = objectGeometry(m.root, r.layer, r.index);
      if (!g) continue;
      const mesh = new THREE.Mesh(g, mat);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(mw);
      mesh.renderOrder = 5;
      mesh.userData.noAO = true;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      grp.add(mesh);
    }
    return grp;
  }

  private dropOverlay(g: THREE.Group | null) {
    if (!g) return;
    this.vp.overlayRoot.remove(g);
    let mat: THREE.Material | null = null;
    for (const c of g.children) {
      const mesh = c as THREE.Mesh;
      disposeBorrowed(mesh.geometry); // its positions are the layer's
      mat = mesh.material as THREE.Material;
    }
    mat?.dispose();
  }

  private setHover(h: { layer: string; index: number } | null, info?: ObjectInfo | null, cx = this.last.x, cy = this.last.y) {
    const m = this.host.model();
    const same = h && this.hovered && h.layer === this.hovered.layer && h.index === this.hovered.index;
    if (!same || !h) {
      this.dropOverlay(this.overlay);
      this.overlay = null;
      if (h && m) {
        this.overlay = this.tintGroup(this.role === "material" ? [h] : groupMembers(m.root, h), TINT[this.role], 0.55);
        if (this.overlay) this.vp.overlayRoot.add(this.overlay);
      }
      this.hovered = h;
      this.vp.requestRender();
    }
    const label = h && m ? (info ?? objectInfo(m.root, h.layer, h.index)) : null;
    if (label) {
      const r = this.vp.container.getBoundingClientRect();
      this.tipEl.textContent = this.host.tip(label);
      this.tipEl.style.left = `${cx - r.left + 14}px`;
      this.tipEl.style.top = `${cy - r.top + 16}px`;
      this.tipEl.hidden = false;
    } else this.tipEl.hidden = true;
  }

  private setSelection(refs: ObjectRef[]) {
    this.selected = refs;
    this.drawSelection();
  }

  private drawSelection() {
    this.dropOverlay(this.selOverlay);
    this.selOverlay = this.tintGroup(this.selected, SELECTED, 0.35);
    if (this.selOverlay) this.vp.overlayRoot.add(this.selOverlay);
    this.vp.requestRender();
  }

  /** Applies the current target to objects (widened to their groups). */
  private apply(refs: ObjectRef[], add: boolean, toggleRole = false) {
    const m = this.host.model();
    if (!m) return;
    if (this.role === "material") {
      const byLayer = new Map<string, MaterialChange[]>();
      for (const c of refs) {
        if (!byLayer.has(c.layer)) byLayer.set(c.layer, []);
        byLayer.get(c.layer)!.push([c.index, this.materialId]);
      }
      const undo: { layer: string; changes: MaterialChange[] }[] = [];
      for (const [layer, changes] of byLayer) undo.push({ layer, changes: setObjectMaterials(m.root, layer, changes) });
      if (undo.length) this.push(() => { for (const u of undo.reverse()) setObjectMaterials(m.root, u.layer, u.changes); });
      this.host.changed();
      return;
    }
    const all = expandToGroups(m.root, refs);
    if (this.role === "select") {
      if (!add) this.setSelection(all);
      else {
        const key = (r: ObjectRef) => `${r.index}\u0000${r.layer}`;
        const have = new Map(this.selected.map((r) => [key(r), r]));
        // Shift+click on a selected object takes it (and its group) out again; regions only add.
        if (toggleRole && all.every((r) => have.has(key(r)))) for (const r of all) have.delete(key(r));
        else for (const r of all) have.set(key(r), r);
        this.setSelection([...have.values()]);
      }
      this.host.changed();
      return;
    }
    if (this.role === "glass") {
      // Click: unmark when the object is glass already (all or part), else mark. Regions mark.
      let on = true;
      if (toggleRole && all.length && glassState(m.root, all[0].layer, all[0].index).state !== "none") on = false;
      const byLayer = new Map<string, GlassChange[]>();
      for (const c of all) {
        if (!byLayer.has(c.layer)) byLayer.set(c.layer, []);
        byLayer.get(c.layer)!.push([c.index, on]);
      }
      const undo: { layer: string; changes: GlassChange[] }[] = [];
      for (const [layer, changes] of byLayer) undo.push({ layer, changes: setObjectGlass(m.root, layer, changes) });
      if (undo.length) this.push(() => { for (const u of undo.reverse()) setObjectGlass(m.root, u.layer, u.changes); });
      this.host.changed();
      return;
    }
    let role: Role = this.role;
    if (toggleRole && all.length) {
      const first = objectInfo(m.root, all[0].layer, all[0].index);
      if (first?.role === this.role) role = this.role === "context" ? "analysis" : "context";
    }
    const byLayer = new Map<string, RoleChange[]>();
    for (const c of all) {
      const info = objectInfo(m.root, c.layer, c.index);
      if (!info || info.role === role) continue;
      if (!byLayer.has(c.layer)) byLayer.set(c.layer, []);
      byLayer.get(c.layer)!.push([c.index, role]);
    }
    const steps: UndoStep[] = [];
    for (const [layer, changes] of byLayer) steps.push({ layer, changes: setObjectRoles(m.root, layer, changes) });
    this.record(steps);
    this.host.changed();
  }

  private click(cx: number, cy: number, shift: boolean) {
    const info = this.pick(cx, cy);
    if (!info) {
      if (this.role === "select" && !shift && this.selected.length) this.clearSelection();
      return;
    }
    this.apply([{ layer: info.layer, index: info.index }], shift, true);
    this.setHover(null);
    this.hoverAt(cx, cy);
  }

  private drawBox(x0: number, y0: number, x1: number, y1: number) {
    const r = this.vp.container.getBoundingClientRect();
    Object.assign(this.box.style, {
      left: `${Math.min(x0, x1) - r.left}px`, top: `${Math.min(y0, y1) - r.top}px`,
      width: `${Math.abs(x1 - x0)}px`, height: `${Math.abs(y1 - y0)}px`,
    });
    this.box.hidden = false;
  }

  private addLassoPoint(cx: number, cy: number) {
    const n = this.lassoPts.length;
    if (n >= 2 && Math.hypot(cx - this.lassoPts[n - 2], cy - this.lassoPts[n - 1]) < 4) return; // thin out: one point per 4 px
    this.lassoPts.push(cx, cy);
    const r = this.vp.container.getBoundingClientRect();
    const pts: string[] = [];
    for (let i = 0; i < this.lassoPts.length; i += 2) pts.push(`${this.lassoPts[i] - r.left},${this.lassoPts[i + 1] - r.top}`);
    if (pts.length) pts.push(pts[0]); // drawn closed
    const el = this.lasso();
    el.line.setAttribute("points", pts.join(" "));
    el.svg.style.display = "";
  }

  /** The lasso outline (SVG over the view), made on first use. */
  private lasso() {
    if (!this.lassoEl) {
      const NS = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
      svg.setAttribute("class", "assign-lasso");
      const line = document.createElementNS(NS, "polyline") as SVGPolylineElement;
      svg.append(line);
      this.vp.container.append(svg);
      this.lassoEl = { svg, line };
    }
    return this.lassoEl;
  }

  /** Objects in a screen region (canvas px), by their triangles. */
  private objectsIn(poly: number[], mode: "window" | "crossing"): ObjectRef[] {
    const m = this.host.model();
    if (!m) return [];
    const dom = this.vp.renderer.domElement;
    this.vp.camera.updateMatrixWorld();
    return objectsInRegion(m.root, this.vp.camera, dom.clientWidth, dom.clientHeight, poly, mode);
  }

  /** Every object in the region gets the chosen role (or joins the selection). */
  private regionSelect(poly: number[], mode: "window" | "crossing") {
    this.apply(this.objectsIn(poly, mode), true);
    this.setHover(null);
  }
}
