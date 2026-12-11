/**
 * Clicking points on the ground plane in the 3D view, for the urban tools
 * (street centre line, site boundary, a point of the envelope).
 *
 * A click is a press and release within a few pixels with the left button,
 * as in the assign tool (viewport/assign.ts), so orbit, pan and zoom keep
 * working. The click ray is intersected with the horizontal plane at the
 * height asked for. Keys while picking: Enter closes a polygon, Backspace
 * removes the last point, Esc cancels; a double-click closes a polygon. "polyline" is an open
 * line of two or more points that Enter or a double-click finishes (street edge for the Trees panel).
 * The points in progress are drawn as a line with a dot at each point.
 */
import * as THREE from "three";
import type { Viewport } from "../../viewport/viewport";

export type PickMode = "line" | "polygon" | "polyline" | "point";
export type XY = [number, number];

const CLICK_SLOP = 4; // px
const MIN_POLYGON_POINTS = 3;
const MIN_POLYLINE_POINTS = 2;
/** Points needed before Enter or a double-click finishes a multi-point pick. */
const minPoints = (m: PickMode) => (m === "polyline" ? MIN_POLYLINE_POINTS : MIN_POLYGON_POINTS);

export interface PickSession {
  mode: PickMode;
  /** Height (m) of the picking plane; read at every click. */
  z: () => number;
  /** The points changed (count shown in the panel). */
  onChange?: (pts: XY[]) => void;
  /** The pick is complete: 2 points for "line", 1 for "point", at least 3 for "polygon", at least 2 for "polyline". */
  onDone: (pts: XY[]) => void;
  onCancel?: () => void;
}

/** Intersection of a click ray with the plane z = zPlane; null when the ray is parallel to it or points away. */
export function rayToPlane(ray: THREE.Ray, zPlane: number): XY | null {
  const p = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -zPlane), new THREE.Vector3());
  return p ? [p.x, p.y] : null;
}

/** Points to draw a polyline in the overlay (a Line and a Points object in one group); the caller disposes it with disposeOverlay. */
export function polylineOverlay(pts: XY[], z: number, closed: boolean, color: number): THREE.Group {
  const g = new THREE.Group();
  g.userData.noAO = true;
  if (!pts.length) return g;
  const a: number[] = [];
  for (const [x, y] of pts) a.push(x, y, z);
  if (closed && pts.length > 2) a.push(pts[0][0], pts[0][1], z);
  const lg = new THREE.BufferGeometry();
  lg.setAttribute("position", new THREE.Float32BufferAttribute(a, 3));
  const line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
  line.renderOrder = 20;
  const pg = new THREE.BufferGeometry();
  pg.setAttribute("position", new THREE.Float32BufferAttribute(pts.flatMap(([x, y]) => [x, y, z]), 3));
  const dots = new THREE.Points(pg, new THREE.PointsMaterial({ color, size: 8, sizeAttenuation: false, depthTest: false, transparent: true }));
  dots.renderOrder = 21;
  g.add(line, dots);
  return g;
}

export function disposeOverlay(g: THREE.Object3D | null) {
  if (!g) return;
  g.traverse((o) => {
    (o as THREE.Mesh).geometry?.dispose();
    ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose?.();
  });
  g.removeFromParent();
}

export class GroundPicker {
  private session: PickSession | null = null;
  private pts: XY[] = [];
  private down: { x: number; y: number } | null = null;
  private overlay: THREE.Group | null = null;
  private raycaster = new THREE.Raycaster();
  private disposed = false;

  constructor(private vp: Viewport) {
    const dom = vp.renderer.domElement;
    dom.addEventListener("pointerdown", this.onDown);
    window.addEventListener("pointerup", this.onUp);
    dom.addEventListener("dblclick", this.onDouble);
    window.addEventListener("keydown", this.onKey);
  }

  get active() {
    return this.session !== null;
  }
  get points(): readonly XY[] {
    return this.pts;
  }

  start(s: PickSession) {
    this.cancel(false);
    this.session = s;
    this.pts = [];
    this.vp.container.classList.add("picking");
    this.redraw();
    s.onChange?.([]);
  }

  /** Stops picking without calling onCancel (the panel changed state itself). */
  stop() {
    this.cancel(false);
  }

  private cancel(notify: boolean) {
    const s = this.session;
    this.session = null;
    this.pts = [];
    this.down = null;
    disposeOverlay(this.overlay);
    this.overlay = null;
    this.vp.container.classList.remove("picking");
    this.vp.requestRender();
    if (s && notify) s.onCancel?.();
  }

  private finish() {
    const s = this.session;
    if (!s) return;
    const pts = this.pts.slice();
    this.cancel(false);
    s.onDone(pts);
  }

  private redraw() {
    disposeOverlay(this.overlay);
    this.overlay = null;
    const s = this.session;
    if (s && this.pts.length) {
      this.overlay = polylineOverlay(this.pts, s.z(), false, 0xff8a3d);
      this.vp.overlayRoot.add(this.overlay);
    }
    this.vp.requestRender();
  }

  private pointAt(cx: number, cy: number): XY | null {
    const s = this.session;
    if (!s) return null;
    const r = this.vp.renderer.domElement.getBoundingClientRect();
    if (cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
    const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.vp.camera);
    return rayToPlane(this.raycaster.ray, s.z());
  }

  private onDown = (e: PointerEvent) => {
    if (!this.session || e.button !== 0) return;
    this.down = { x: e.clientX, y: e.clientY };
  };

  private onUp = (e: PointerEvent) => {
    const d = this.down;
    this.down = null;
    const s = this.session;
    if (!s || !d || e.button !== 0) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP) return; // a drag: orbit or pan
    if (e.target !== this.vp.renderer.domElement) return;
    const p = this.pointAt(e.clientX, e.clientY);
    if (!p) return;
    this.add(p);
  };

  /** Adds a point as a click would (also used by tests and by the panel). */
  add(p: XY) {
    const s = this.session;
    if (!s) return;
    this.pts.push(p);
    this.redraw();
    s.onChange?.(this.pts.slice());
    if ((s.mode === "line" && this.pts.length === 2) || (s.mode === "point" && this.pts.length === 1)) this.finish();
  }

  private onDouble = () => {
    const s = this.session;
    if (!s || (s.mode !== "polygon" && s.mode !== "polyline")) return;
    // The two clicks of the double-click each added a point at the same place: drop the repeat.
    const n = this.pts.length;
    if (n >= 2 && Math.hypot(this.pts[n - 1][0] - this.pts[n - 2][0], this.pts[n - 1][1] - this.pts[n - 2][1]) < 0.003 * Math.max(1, this.vp.sceneRadius)) this.pts.pop();
    if (this.pts.length >= minPoints(s.mode)) this.finish();
    else { this.redraw(); s.onChange?.(this.pts.slice()); }
  };

  private onKey = (e: KeyboardEvent) => {
    const s = this.session;
    if (!s) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.code === "Escape") {
      e.preventDefault();
      this.cancel(true);
    } else if ((e.code === "Enter" || e.code === "NumpadEnter") && (s.mode === "polygon" || s.mode === "polyline")) {
      e.preventDefault();
      if (this.pts.length >= minPoints(s.mode)) this.finish();
    } else if (e.code === "Backspace") {
      e.preventDefault();
      this.pts.pop();
      this.redraw();
      s.onChange?.(this.pts.slice());
    }
  };

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const dom = this.vp.renderer.domElement;
    dom.removeEventListener("pointerdown", this.onDown);
    window.removeEventListener("pointerup", this.onUp);
    dom.removeEventListener("dblclick", this.onDouble);
    window.removeEventListener("keydown", this.onKey);
    this.cancel(false);
  }
}
