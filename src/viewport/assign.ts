/**
 * "Assign by clicking": mark single objects of the model as analysis or
 * context in the 3D view.
 *
 * While the mode is on, the object under the cursor is tinted, a click flips
 * its role, Shift+drag a box sets every object whose centre is inside the box
 * to the chosen role, Esc leaves the mode and Ctrl+Z undoes the last
 * assignment. A click is a press and release within a few pixels; anything
 * longer is a drag and left alone. The left mouse button is free in every
 * navigation scheme, so orbit, pan and zoom keep working (right/middle
 * buttons and the wheel never reach this tool).
 */
import * as THREE from "three";
import type { Viewport } from "./viewport";
import {
  clearObjectRoles, disposeBorrowed, layerWorldMatrix, objectCentres, objectGeometry, objectInfo, pickObject, prepareAssignable, setObjectRoles,
  type ObjectInfo, type RoleChange,
} from "../import/objectroles";
import { setLayerRole } from "../import/importer";
import type { ImportReport, Role } from "../import/types";

const CLICK_SLOP = 4; // px of movement that still counts as a click
const TINT: Record<Role, number> = { context: 0xff8a3d, analysis: 0x1f9d8f };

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
  private role: Role = "context";
  private undoStack: UndoStep[][] = [];
  private down: { x: number; y: number; shift: boolean } | null = null;
  private last = { x: 0, y: 0 };
  private hovered: { layer: string; index: number } | null = null;
  private overlay: THREE.Mesh | null = null;
  private raf = 0;
  private box: HTMLDivElement;
  private tipEl: HTMLDivElement;
  private raycaster = new THREE.Raycaster();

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
    }
    this.host.changed();
  }

  setTarget(role: Role) {
    this.role = role;
    this.setHover(null); // the tint colour follows the choice
    this.host.changed();
  }

  /** New model or project: forget undo steps and the hover. */
  reset() {
    this.undoStack = [];
    this.setHover(null);
    const m = this.host.model();
    if (this.on && m) prepareAssignable(m.root); // the tool stayed on: get the new model ready before the first hover
    this.host.changed();
  }

  undo() {
    const m = this.host.model();
    const step = this.undoStack.pop();
    if (!m || !step) return;
    for (const s of [...step].reverse()) {
      if (s.layerRole) setLayerRole(m.root, s.layer, s.layerRole);
      if (s.changes.length) setObjectRoles(m.root, s.layer, s.changes);
    }
    this.setHover(null);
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
    this.undoStack.push([{ layer, changes: cleared, layerRole: before }]);
    this.trim();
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

  /** Records `changes` (what setObjectRoles returned) so Ctrl+Z can restore them. */
  private record(steps: UndoStep[]) {
    const real = steps.filter((s) => s.changes.length);
    if (!real.length) return;
    this.undoStack.push(real);
    this.trim();
  }

  private trim() {
    if (this.undoStack.length > 100) this.undoStack.shift();
  }

  // ---------------------------------------------------------------- events

  private onKey = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (this.on && this.hovered && !e.ctrlKey && !e.metaKey && !/Shift|Control|Alt|Meta/.test(e.code)) this.setHover(null); // view shortcuts move the camera
    if (e.code === "Escape" && this.on) {
      this.setActive(false);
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
  };

  private onMove = (e: PointerEvent) => {
    if (!this.on) return;
    this.last = { x: e.clientX, y: e.clientY };
    const d = this.down;
    if (d) {
      if (d.shift && Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP) this.drawBox(d.x, d.y, e.clientX, e.clientY);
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
    if (!this.on || !d || e.button !== 0) return;
    const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
    if (moved <= CLICK_SLOP) this.click(e.clientX, e.clientY);
    else if (d.shift) this.boxSelect(d.x, d.y, e.clientX, e.clientY);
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

  private setHover(h: { layer: string; index: number } | null, info?: ObjectInfo | null, cx = this.last.x, cy = this.last.y) {
    const m = this.host.model();
    const same = h && this.hovered && h.layer === this.hovered.layer && h.index === this.hovered.index;
    if (!same || !h) {
      if (this.overlay) {
        this.vp.overlayRoot.remove(this.overlay);
        disposeBorrowed(this.overlay.geometry); // its positions are the layer's
        (this.overlay.material as THREE.Material).dispose();
        this.overlay = null;
      }
      if (h && m) {
        const g = objectGeometry(m.root, h.layer, h.index);
        if (g) {
          const mat = new THREE.MeshBasicMaterial({
            color: TINT[this.role], transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide,
            polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
          });
          const mesh = new THREE.Mesh(g, mat);
          mesh.matrixAutoUpdate = false;
          mesh.matrix.copy(layerWorldMatrix(m.root));
          mesh.renderOrder = 5;
          mesh.userData.noAO = true;
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          this.overlay = mesh;
          this.vp.overlayRoot.add(mesh);
        }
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

  private click(cx: number, cy: number) {
    const m = this.host.model();
    const info = this.pick(cx, cy);
    if (!m || !info) return;
    const next: Role = info.role === this.role ? (this.role === "context" ? "analysis" : "context") : this.role;
    const prev = setObjectRoles(m.root, info.layer, [[info.index, next]]);
    this.record([{ layer: info.layer, changes: prev }]);
    this.setHover(null);
    this.hoverAt(cx, cy);
    this.host.changed();
  }

  private drawBox(x0: number, y0: number, x1: number, y1: number) {
    const r = this.vp.container.getBoundingClientRect();
    Object.assign(this.box.style, {
      left: `${Math.min(x0, x1) - r.left}px`, top: `${Math.min(y0, y1) - r.top}px`,
      width: `${Math.abs(x1 - x0)}px`, height: `${Math.abs(y1 - y0)}px`,
    });
    this.box.hidden = false;
  }

  /** Every object whose centre lies in the box gets the chosen role. */
  private boxSelect(x0: number, y0: number, x1: number, y1: number) {
    const m = this.host.model();
    if (!m) return;
    const dom = this.vp.renderer.domElement;
    const r = dom.getBoundingClientRect();
    const [xa, xb] = [Math.min(x0, x1) - r.left, Math.max(x0, x1) - r.left];
    const [ya, yb] = [Math.min(y0, y1) - r.top, Math.max(y0, y1) - r.top];
    const byLayer = new Map<string, RoleChange[]>();
    for (const c of objectCentres(m.root)) {
      const p = this.vp.toScreen(c.centre);
      if (p.behind || p.x < xa || p.x > xb || p.y < ya || p.y > yb) continue;
      const info = objectInfo(m.root, c.layer, c.index);
      if (!info || info.role === this.role) continue;
      if (!byLayer.has(c.layer)) byLayer.set(c.layer, []);
      byLayer.get(c.layer)!.push([c.index, this.role]);
    }
    const steps: UndoStep[] = [];
    for (const [layer, changes] of byLayer) steps.push({ layer, changes: setObjectRoles(m.root, layer, changes) });
    this.record(steps);
    this.setHover(null);
    this.host.changed();
  }
}
