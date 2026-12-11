/**
 * The massing editor in the 3D view: draws the blocks (coloured by the live radiation when
 * there is a result), casts their shadows with the view's sun, and turns left-button drags
 * into editing operations:
 *
 *   drag a block                  move it (0.5 m steps; Alt: free)
 *   drag a side handle (square)   move that face along its normal, the opposite face stays
 *   drag the roof handle          height in whole floors
 *   drag the round handle         rotate about the centre (5 deg steps; Alt: free)
 *   click empty ground            deselect
 *   Delete, Ctrl+Z, Ctrl+Y / Ctrl+Shift+Z, Esc   when the 3D view or the page has focus
 *
 * Every drag applies its operation to the model from the drag's start (ops.ts) and reports
 * the result with `preview`; the pointer release reports it once with `commit` (one undo step).
 * The left button is free in every navigation scheme (src/viewport/navigation.ts), so a drag
 * on a block never fights the orbit; a drag that starts on nothing is left to the view.
 *
 * Runs on the UI thread: everything here is a few hundred triangles per block, and sync()
 * rebuilds only the blocks whose drawing changed (during a drag: the dragged block alone).
 * The selected block keeps its radiation colours and is marked by an orange outline.
 */
import * as THREE from "three";
import type { Viewport } from "../../viewport/viewport";
import { paletteRgb, srgbToLinear, type PaletteName } from "../../analysis/colors";
import { axes, heightOf, topOf, type Block, type MassingModel } from "./model";
import { blockById, moveBlock, resizeFace, rotateBlock, setHeightByDrag, type Face, type SideFace } from "./ops";
import { blockFaces, blockMesh } from "./mesh";
import type { SolarResult } from "./solar";
import type { Vec3 } from "./placement";

export interface EditorHost {
  model(): MassingModel;
  selected(): number | null;
  select(id: number | null): void;
  /** During a drag: the model as it would be now (not a history step). */
  preview(m: MassingModel): void;
  /** Drag finished: one history step (unchanged models are ignored by the history). */
  commit(m: MassingModel): void;
  remove(id: number): void;
  undo(): void;
  redo(): void;
  /** Massing coordinates -> world: added to every point drawn. */
  offset(): Vec3;
}

type Handle = { kind: "face"; face: SideFace } | { kind: "top" } | { kind: "rotate" };

interface Drag {
  id: number;
  what: "move" | Handle;
  start: MassingModel;
  block: Block;
  plane: THREE.Plane;
  from: THREE.Vector3;
  moved: boolean;
}

const MOVE_SNAP = 0.5;
const ROT_SNAP = 5;
const COLORS = { analysis: 0xece6da, context: 0xb0b2b6, selected: 0x9cc3ee, edge: 0x3a3d42, edgeSel: 0xd9822b, handle: 0x2f7de1, rotate: 0x16a085 };
const PALETTE: PaletteName = "original";

export class MassEditor {
  readonly group = new THREE.Group();
  private blocksGroup = new THREE.Group();
  private handles = new THREE.Group();
  private ray = new THREE.Raycaster();
  private drag: Drag | null = null;
  private down: { x: number; y: number } | null = null;
  private active = false;
  /** Drawn without handles or input while another tool is open (panel.updatePassive). */
  private passive = false;
  /** Per block: the key of what is drawn and its objects (reused while the key is unchanged). */
  private drawn = new Map<number, { key: string; objs: THREE.Object3D[] }>();
  /** Bumped with every new result or colour mode: every coloured block is redrawn. */
  private resultSeq = 0;
  /** Blocks (re)built by the last sync (tests and benchmarks). */
  lastBuilt = 0;
  private result: SolarResult | null = null;
  private legendMax = 1;
  private colourBy = true;
  /** Block id whose result is stale (being dragged): drawn plain. */
  private stale = new Set<number>();
  private mats = {
    analysis: new THREE.MeshLambertMaterial({ color: COLORS.analysis }),
    context: new THREE.MeshLambertMaterial({ color: COLORS.context }),
    selected: new THREE.MeshLambertMaterial({ color: COLORS.selected }),
    // Results unlit, as Noor's result maps: the colour is the value, not the light.
    cells: new THREE.MeshBasicMaterial({ vertexColors: true }),
    edge: new THREE.LineBasicMaterial({ color: COLORS.edge }),
    edgeSel: new THREE.LineBasicMaterial({ color: COLORS.edgeSel }),
    handle: new THREE.MeshBasicMaterial({ color: COLORS.handle, depthTest: false, transparent: true, opacity: 0.95 }),
    rotate: new THREE.MeshBasicMaterial({ color: COLORS.rotate, depthTest: false, transparent: true, opacity: 0.95 }),
  };

  constructor(private vp: Viewport, private host: EditorHost) {
    this.group.name = "massing-editor";
    this.group.add(this.blocksGroup, this.handles);
    this.group.visible = false;
    vp.overlayRoot.add(this.group);
  }

  setPassive(on: boolean) {
    if (on === this.passive) return;
    this.passive = on;
    this.group.visible = this.active || on;
    this.sync();
  }

  setActive(on: boolean) {
    if (on === this.active) return;
    this.active = on;
    this.group.visible = on || this.passive;
    const dom = this.vp.renderer.domElement;
    if (on) {
      window.addEventListener("pointerdown", this.onDown, true);
      window.addEventListener("keydown", this.onKey);
      dom.style.cursor = "";
      this.sync();
    } else {
      window.removeEventListener("pointerdown", this.onDown, true);
      window.removeEventListener("pointermove", this.onMove, true);
      window.removeEventListener("pointerup", this.onUp, true);
      window.removeEventListener("keydown", this.onKey);
      this.drag = null;
      this.sync();
    }
    this.vp.invalidateShadows();
  }

  setResult(r: SolarResult | null, colourBy: boolean) {
    this.result = r;
    this.colourBy = colourBy;
    this.resultSeq++;
    this.stale.clear();
    this.legendMax = r && r.max > 0 ? r.max : 1;
    this.sync();
  }

  /** Legend top (kWh/m2) of the colours on screen. */
  get max() { return this.legendMax; }
  get dragging() { return this.drag !== null; }

  /** Brings the drawing up to the model: rebuilds changed blocks only, and the selected block's handles. */
  sync() {
    const m = this.host.model();
    const off = this.host.offset();
    this.group.position.set(off[0], off[1], off[2]);
    this.disposeChildren(this.handles);
    this.lastBuilt = 0;
    if (!this.active && !this.passive) {
      this.clearBlocks();
      return;
    }
    const sel = this.active ? this.host.selected() : null;
    const keep = new Set<number>();
    for (const b of m.blocks) {
      keep.add(b.id);
      const coloured = this.colourBy && this.result && !this.stale.has(b.id);
      const key = `${b.x},${b.y},${b.w},${b.d},${b.rot},${b.base},${b.floors},${b.floorHeight},${b.role}|${b.id === sel ? 1 : 0}|${coloured ? this.resultSeq : "-"}`;
      const old = this.drawn.get(b.id);
      if (old?.key === key) continue;
      if (old) this.disposeObjects(old.objs);
      const objs = this.blockObjects(b, b.id === sel);
      this.blocksGroup.add(...objs);
      this.drawn.set(b.id, { key, objs });
      this.lastBuilt++;
    }
    for (const [id, d] of [...this.drawn]) if (!keep.has(id)) { this.disposeObjects(d.objs); this.drawn.delete(id); }
    const sb = blockById(m, sel);
    if (sb) this.addHandles(sb);
    this.group.updateMatrixWorld(true);
    this.vp.invalidateShadows();
    this.vp.requestRender();
  }

  dispose() {
    this.passive = false;
    this.setActive(false);
    this.clearBlocks();
    this.disposeChildren(this.handles);
    this.vp.overlayRoot.remove(this.group);
    for (const m of Object.values(this.mats)) m.dispose();
    this.vp.requestRender();
  }

  // ---------------------------------------------------------------- drawing

  private blockObjects(b: Block, selected: boolean): THREE.Object3D[] {
    const faces = this.colourBy && this.result && !this.stale.has(b.id) ? this.result.faces.filter((f) => f.block === b.id) : [];
    let mesh: THREE.Mesh;
    // The selected block keeps its colours too (a new block shows its own radiation at once); the outline marks it.
    if (faces.length) {
      mesh = new THREE.Mesh(this.cellGeometry(b), this.mats.cells);
    } else {
      const { positions, indices } = blockMesh(b);
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      g.setIndex(new THREE.BufferAttribute(indices, 1));
      g.computeVertexNormals();
      mesh = new THREE.Mesh(g, selected ? this.mats.selected : b.role === "context" ? this.mats.context : this.mats.analysis);
    }
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.blockId = b.id;
    const box = boxGeometry(b);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(box), selected ? this.mats.edgeSel : this.mats.edge);
    box.dispose();
    edges.userData.blockId = b.id;
    edges.raycast = () => {}; // picking goes by the faces
    return [mesh, edges];
  }

  /** Faces split into the result's cells, each cell one colour (bottom face plain). */
  private cellGeometry(b: Block): THREE.BufferGeometry {
    const res = this.result!.faces.filter((f) => f.block === b.id);
    const pos: number[] = [], col: number[] = [];
    const grey = new THREE.Color(COLORS.analysis); // THREE.Color holds linear values
    for (const f of blockFaces(b)) {
      const r = res.find((x) => x.kind === f.kind);
      const q = f.quad;
      const nu = r?.nu ?? 1, nv = r?.nv ?? 1;
      const e1 = [q[3] - q[0], q[4] - q[1], q[5] - q[2]], e2 = [q[9] - q[0], q[10] - q[1], q[11] - q[2]];
      const P = (a: number, c: number) => [q[0] + a * e1[0] + c * e2[0], q[1] + a * e1[1] + c * e2[1], q[2] + a * e1[2] + c * e2[2]];
      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
          const a0 = i / nu, a1 = (i + 1) / nu, c0 = j / nv, c1 = (j + 1) / nv;
          const v = [P(a0, c0), P(a1, c0), P(a1, c1), P(a0, c1)];
          for (const k of [0, 1, 2, 0, 2, 3]) pos.push(...v[k]);
          let rgb: [number, number, number] = [grey.r, grey.g, grey.b];
          if (r) {
            const t = Math.max(0, Math.min(1, r.values[j * nu + i] / this.legendMax));
            const c = paletteRgb(t, PALETTE);
            // Vertex colours are linear in three.js.
            rgb = [srgbToLinear(c[0]), srgbToLinear(c[1]), srgbToLinear(c[2])];
          }
          for (let k = 0; k < 6; k++) col.push(rgb[0], rgb[1], rgb[2]);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  }

  private addHandles(b: Block) {
    const { ux, uy } = axes(b);
    const h = heightOf(b);
    const s = Math.max(0.5, Math.min(2.5, Math.min(b.w, b.d, h) * 0.12));
    const midZ = b.base + h / 2;
    const square = new THREE.BoxGeometry(s, s, s);
    const faces: [SideFace, [number, number], number][] = [["+x", ux, b.w / 2], ["-x", [-ux[0], -ux[1]], b.w / 2], ["+y", uy, b.d / 2], ["-y", [-uy[0], -uy[1]], b.d / 2]];
    for (const [face, n, dist] of faces) {
      const m = new THREE.Mesh(square, this.mats.handle);
      m.position.set(b.x + n[0] * (dist + s), b.y + n[1] * (dist + s), midZ);
      m.rotation.z = (b.rot * Math.PI) / 180;
      m.renderOrder = 10;
      m.userData.handle = { kind: "face", face } satisfies Handle;
      this.handles.add(m);
    }
    const top = new THREE.Mesh(square, this.mats.handle);
    top.position.set(b.x, b.y, topOf(b) + s);
    top.renderOrder = 10;
    top.userData.handle = { kind: "top" } satisfies Handle;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(s * 0.7, 16, 12), this.mats.rotate);
    // The rotate handle sits off the block's +x/+y corner.
    const r = Math.hypot(b.w, b.d) / 2 + 2 * s;
    const a = (b.rot * Math.PI) / 180 + Math.atan2(b.d, b.w);
    ball.position.set(b.x + r * Math.cos(a), b.y + r * Math.sin(a), b.base + 0.05);
    ball.renderOrder = 10;
    ball.userData.handle = { kind: "rotate" } satisfies Handle;
    this.handles.add(top, ball);
  }

  private clearBlocks() {
    for (const d of this.drawn.values()) this.disposeObjects(d.objs);
    this.drawn.clear();
    this.blocksGroup.clear();
  }

  private disposeObjects(objs: THREE.Object3D[]) {
    for (const o of objs) {
      (o as THREE.Mesh).geometry?.dispose();
      this.blocksGroup.remove(o);
    }
  }

  private disposeChildren(g: THREE.Group) {
    const geoms = new Set<THREE.BufferGeometry>();
    for (const c of g.children) {
      const gm = (c as THREE.Mesh).geometry;
      if (gm) geoms.add(gm);
    }
    geoms.forEach((x) => x.dispose());
    g.clear();
  }

  // ---------------------------------------------------------------- picking and dragging

  private ndc(e: PointerEvent): THREE.Vector2 | null {
    const dom = this.vp.renderer.domElement;
    const r = dom.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  /** World ray of a pointer event, in massing coordinates. */
  private localRay(e: PointerEvent): THREE.Ray | null {
    const p = this.ndc(e);
    if (!p) return null;
    this.ray.setFromCamera(p, this.vp.camera);
    const off = this.host.offset();
    const r = this.ray.ray.clone();
    r.origin.sub(new THREE.Vector3(off[0], off[1], off[2]));
    return r;
  }

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0 || e.target !== this.vp.renderer.domElement) return;
    const p = this.ndc(e);
    if (!p) return;
    this.ray.setFromCamera(p, this.vp.camera);
    const hit = this.ray.intersectObjects(this.handles.children, false)[0] ?? this.ray.intersectObjects(this.blocksGroup.children, false)[0];
    if (!hit) {
      this.down = { x: e.clientX, y: e.clientY };
      window.addEventListener("pointerup", this.onUp, true);
      return;
    }
    const m = this.host.model();
    const handle = hit.object.userData.handle as Handle | undefined;
    const id = handle ? this.host.selected() : (hit.object.userData.blockId as number);
    const b = blockById(m, id);
    if (!b || id == null) return;
    e.stopPropagation();
    e.preventDefault();
    if (!handle && this.host.selected() !== id) this.host.select(id);
    const local = hit.point.clone().sub(new THREE.Vector3(...this.host.offset()));
    let plane: THREE.Plane;
    if (handle?.kind === "top") {
      // Vertical plane through the handle, facing the camera.
      const view = new THREE.Vector3();
      this.vp.camera.getWorldDirection(view);
      view.z = 0;
      if (view.lengthSq() < 1e-9) view.set(0, 1, 0);
      plane = new THREE.Plane().setFromNormalAndCoplanarPoint(view.normalize(), local);
    } else {
      plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -local.z);
    }
    this.drag = { id, what: handle ?? "move", start: m, block: b, plane, from: local, moved: false };
    window.addEventListener("pointermove", this.onMove, true);
    window.addEventListener("pointerup", this.onUp, true);
  };

  private onMove = (e: PointerEvent) => {
    const d = this.drag;
    if (!d) return;
    const r = this.localRay(e);
    const p = r?.intersectPlane(d.plane, new THREE.Vector3());
    if (!p) return;
    e.stopPropagation();
    const free = e.altKey;
    const dx = p.x - d.from.x, dy = p.y - d.from.y;
    let next = d.start;
    const b = d.block;
    if (d.what === "move") next = moveBlock(d.start, d.id, dx, dy, free ? 0 : MOVE_SNAP);
    else if (d.what.kind === "face") {
      const { ux, uy } = axes(b);
      const n = d.what.face[1] === "x" ? ux : uy;
      const sgn = d.what.face[0] === "+" ? 1 : -1;
      next = resizeFace(d.start, d.id, d.what.face, sgn * (dx * n[0] + dy * n[1]), free ? 0 : MOVE_SNAP);
    } else if (d.what.kind === "top") next = setHeightByDrag(d.start, d.id, heightOf(b) + (p.z - d.from.z));
    else {
      const a0 = Math.atan2(d.from.y - b.y, d.from.x - b.x), a1 = Math.atan2(p.y - b.y, p.x - b.x);
      next = rotateBlock(d.start, d.id, b.rot + ((a1 - a0) * 180) / Math.PI, free ? 0 : ROT_SNAP);
    }
    if (!d.moved && Math.hypot(dx, dy, p.z - d.from.z) < 1e-6) return;
    d.moved = true;
    this.stale.add(d.id);
    this.host.preview(next);
  };

  private onUp = (e: PointerEvent) => {
    window.removeEventListener("pointermove", this.onMove, true);
    window.removeEventListener("pointerup", this.onUp, true);
    const d = this.drag;
    this.drag = null;
    if (d) {
      e.stopPropagation();
      if (d.moved) this.host.commit(this.host.model());
      return;
    }
    // A click (not a drag) on nothing: deselect. Orbit drags are left alone.
    const dn = this.down;
    this.down = null;
    if (dn && Math.hypot(e.clientX - dn.x, e.clientY - dn.y) < 4 && this.host.selected() != null) this.host.select(null);
  };

  private onKey = (e: KeyboardEvent) => {
    if (!keyForEditor(e)) return;
    const mod = e.ctrlKey || e.metaKey;
    // e.code is the physical key: Ctrl+Z works on an Arabic layout too (as viewport/assign.ts).
    const z = e.code === "KeyZ", y = e.code === "KeyY";
    if (mod && z && !e.shiftKey) { e.preventDefault(); this.host.undo(); }
    else if (mod && (y || (z && e.shiftKey))) { e.preventDefault(); this.host.redo(); }
    else if ((e.key === "Delete" || e.key === "Backspace") && this.host.selected() != null) { e.preventDefault(); this.host.remove(this.host.selected()!); }
    else if (e.key === "Escape" && this.host.selected() != null) this.host.select(null);
  };
}

/**
 * Keys reach the editor only from the 3D view or the page: not while typing in a field, nor on a
 * button (Delete there must not delete the block), nor inside a dialog.
 */
export function keyForEditor(e: { target: EventTarget | null }): boolean {
  const t = e.target as HTMLElement | null;
  if (!t || typeof t.closest !== "function") return true;
  if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable) return false;
  return !t.closest("[aria-modal='true'], button, [role=dialog]");
}

/** Plain box (8 corners) for edge lines. */
function boxGeometry(b: Block): THREE.BufferGeometry {
  const { positions, indices } = blockMesh(b, false);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  return g;
}

export type { Face };
