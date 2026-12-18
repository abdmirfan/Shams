/**
 * Value probe for result maps: click a coloured cell of a Sun Hours,
 * Radiation, Solar energy or Sky view map and a small tooltip shows that
 * cell's own value (the number in the CSV), not the blended display colour.
 *
 * A result tool marks each result mesh with setProbe(mesh, { grid, read }).
 * Drawing triangle t of a result mesh is drawing triangle t of its grid in
 * both the smooth (indexed) and the flat geometry (analysis/grid.ts
 * gridGeometry), so the raycast's face index gives the cell through
 * grid.triangleCell.
 *
 * A click is a left-button (or one-finger) press and release that moves at
 * most CLICK_SLOP pixels, as in the assign tool; the left button is free in
 * every navigation scheme (viewport/navigation.ts), and anything longer is a
 * drag and left alone. The first result surface along the ray is read, unless
 * the model is in front of it (a cell behind a building is not picked). Esc,
 * a click on empty space, or the cell's map going away hides the tooltip;
 * while it is open it follows its point when the view moves.
 */
import * as THREE from "three";
import type { Viewport } from "./viewport";
import { pickObject } from "../import/objectroles";

export const CLICK_SLOP = 4; // px

export interface ProbeReading {
  /** What the number is, e.g. "Direct sun hours". */
  title: string;
  /** The value with its unit, formatted (numbers in Latin digits, as everywhere in Noor). */
  value: string;
  /** Extra lines: label, value with unit. */
  rows?: [string, string][];
  /** A note under the value (e.g. "Not used for panels"). */
  note?: string;
}

export interface ProbeSource {
  grid: { triangleCell: Uint32Array };
  /** The reading of a cell, or null when the cell has no value to show. */
  read(cell: number): ProbeReading | null;
}

/** Marks a result mesh as readable by the probe. */
export function setProbe(mesh: THREE.Mesh, src: ProbeSource) {
  mesh.userData.probe = src;
}

/** Cell under a raycast hit on a result mesh (face index = drawing triangle). */
export function cellOfFace(grid: { triangleCell: Uint32Array }, faceIndex: number | null | undefined): number {
  return faceIndex != null && faceIndex >= 0 && faceIndex < grid.triangleCell.length ? grid.triangleCell[faceIndex] : -1;
}

/** True when the press and release are close enough to be a click, not a drag. */
export function isClick(down: { x: number; y: number }, up: { x: number; y: number }, slop = CLICK_SLOP): boolean {
  return Math.hypot(up.x - down.x, up.y - down.y) <= slop;
}

function shownInScene(o: THREE.Object3D, scene: THREE.Object3D): boolean {
  let p: THREE.Object3D | null = o;
  while (p) {
    if (!p.visible) return false;
    if (p === scene) return true;
    p = p.parent;
  }
  return false;
}

export interface ProbeHost {
  /** False while another tool owns left clicks (assign, ground picking). */
  enabled(): boolean;
  /** The model root (for occlusion), or null. */
  model(): THREE.Object3D | null;
}

export class ResultProbe {
  private tip: HTMLElement;
  private down: { x: number; y: number; id: number } | null = null;
  private raycaster = new THREE.Raycaster();
  private anchor: { point: THREE.Vector3; mesh: THREE.Mesh } | null = null;

  constructor(private vp: Viewport, private host: ProbeHost, private render: (tip: HTMLElement, r: ProbeReading) => void) {
    this.tip = document.createElement("div");
    this.tip.className = "probe-tip";
    this.tip.setAttribute("role", "status");
    this.tip.hidden = true;
    vp.container.parentElement?.append(this.tip);
    const dom = vp.renderer.domElement;
    // Pointers down on the view now: a second finger (pinch, two-finger pan) makes the gesture navigation, not a click.
    const pressed = new Set<number>();
    dom.addEventListener("pointerdown", (e) => {
      pressed.add(e.pointerId);
      this.down = pressed.size === 1 && e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null;
    });
    window.addEventListener("pointercancel", (e) => {
      pressed.delete(e.pointerId);
      this.down = null;
    });
    window.addEventListener("pointerup", (e) => {
      pressed.delete(e.pointerId);
      const d = this.down;
      if (d && e.pointerId !== d.id) return; // another finger lifted: keep waiting (the press was cleared if it was multi-touch)
      this.down = null;
      if (!d || e.pointerId !== d.id || e.button !== 0 || e.target !== dom) return;
      if (!isClick(d, { x: e.clientX, y: e.clientY })) return; // a drag: navigation
      if (!this.host.enabled()) return;
      this.probeAt(e.clientX, e.clientY);
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !this.tip.hidden) this.hide();
    });
    vp.onRender(() => this.place());
  }

  /** Reads the result under a screen point (client pixels); hides the tooltip when there is none. Returns the reading. */
  probeAt(cx: number, cy: number): ProbeReading | null {
    const r = this.vp.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.vp.camera);
    const meshes: THREE.Mesh[] = [];
    this.vp.scene.traverseVisible((o) => {
      if ((o as THREE.Mesh).isMesh && o.userData.probe) meshes.push(o as THREE.Mesh);
    });
    const hit = meshes.length ? this.raycaster.intersectObjects(meshes, false)[0] : undefined;
    if (!hit) { this.hide(); return null; }
    // The model in front of the cell (a building between the camera and a ground cell): nothing to read.
    const model = this.host.model();
    const block = model ? pickObject(model, this.raycaster.ray) : null;
    if (block && block.distance < hit.distance - Math.max(0.05, hit.distance * 1e-3)) { this.hide(); return null; }
    const mesh = hit.object as THREE.Mesh;
    const src = mesh.userData.probe as ProbeSource;
    const cell = cellOfFace(src.grid, hit.faceIndex);
    const reading = cell >= 0 ? src.read(cell) : null;
    if (!reading) { this.hide(); return null; }
    this.render(this.tip, reading);
    this.tip.hidden = false;
    this.anchor = { point: hit.point.clone(), mesh };
    this.place();
    return reading;
  }

  hide() {
    this.tip.hidden = true;
    this.anchor = null;
  }

  get open() {
    return !this.tip.hidden;
  }

  /** Keeps the tooltip on its point as the view moves; hides it when the map went away. */
  private place() {
    const a = this.anchor;
    if (!a) return;
    if (!shownInScene(a.mesh, this.vp.scene)) { this.hide(); return; }
    const p = a.point.clone().project(this.vp.camera);
    const canvas = this.vp.renderer.domElement.getBoundingClientRect();
    const host = (this.tip.offsetParent as HTMLElement | null)?.getBoundingClientRect() ?? canvas;
    if (p.z > 1) { this.tip.style.visibility = "hidden"; return; }
    this.tip.style.visibility = "";
    const x = canvas.left - host.left + ((p.x + 1) / 2) * canvas.width;
    const y = canvas.top - host.top + ((1 - p.y) / 2) * canvas.height;
    // Physical left/top: the tooltip points at a spot in the 3D view, which is never mirrored.
    const w = this.tip.offsetWidth, h = this.tip.offsetHeight;
    const left = Math.min(Math.max(4, x + 12), host.width - w - 4);
    const top = y - h - 12 < 4 ? y + 14 : y - h - 12;
    this.tip.style.left = `${left}px`;
    this.tip.style.top = `${top}px`;
  }
}
