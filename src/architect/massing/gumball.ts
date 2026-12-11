/**
 * Rhino-style gumball for the selected massing block: move arrows, scale boxes and a rotate
 * ring together, aligned to the block's rotation, drawn at a constant size on screen.
 *
 *   arrows  X red, Y green, Z blue   move along that axis (Z: the base above ground)
 *   boxes   on +X, -X, +Y, -Y, +Z     move that face, the opposite face stays (Z: whole floors)
 *   ring    about Z (blue arcs)       rotate in plan (blocks never tilt)
 *
 * Geometry is built for a unit gumball (arrow length 1) at the origin; `pose` puts it on a
 * block and `fit` scales it so an arrow is ARROW_PX pixels long whatever the zoom. `fit` runs
 * from every part's onBeforeRender (three computes the model-view matrix after that call), so
 * orbit and zoom keep the size without a hook in the viewport, and before every pick.
 * Every part has a wider, never-drawn twin used for picking (material.visible = false).
 */
import * as THREE from "three";

export type GAxis = "x" | "y" | "z";
export interface GPart { kind: "move" | "scale" | "rotate"; axis: GAxis; sign: 1 | -1 }

export const ARROW_PX = 100;
export const COLORS = { x: 0xe0362c, y: 0x2e9b3e, z: 0x2f6fe1, hover: 0xffc400 };

const AXIS: Record<GAxis, THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

export class Gumball {
  readonly group = new THREE.Group();
  private mats = new Map<string, THREE.MeshBasicMaterial>();
  private hitMat = new THREE.MeshBasicMaterial({ visible: false });
  private geoms: THREE.BufferGeometry[] = [];
  /** Visible meshes of each part (for the hover colour). */
  private shown = new Map<string, THREE.Mesh[]>();
  /** Pick targets (invisible), each with userData.part. */
  readonly targets: THREE.Mesh[] = [];
  private hovered: string | null = null;
  private lastK = -1;

  constructor(private heightPx: () => number) {
    this.group.name = "massing-gumball";
    this.group.visible = false;
    for (const axis of ["x", "y", "z"] as const) {
      this.arrow(axis);
      this.box(axis, 1);
      if (axis !== "z") this.box(axis, -1);
    }
    this.ring();
  }

  /** Puts the gumball on a block: at its base centre, turned with it (massing coordinates). */
  pose(x: number, y: number, base: number, rotDeg: number) {
    this.group.position.set(x, y, base);
    this.group.rotation.set(0, 0, (rotDeg * Math.PI) / 180);
    this.lastK = -1;
  }

  /** Scale for a constant on-screen size with this camera; updates the world matrices. */
  fit(camera: THREE.Camera) {
    this.group.updateWorldMatrix(true, false);
    const p = new THREE.Vector3().setFromMatrixPosition(this.group.matrixWorld);
    const k = worldPerPixel(camera, p, this.heightPx()) * ARROW_PX;
    if (Math.abs(k - this.lastK) > 1e-9 * Math.max(1, k)) {
      this.lastK = k;
      this.group.scale.setScalar(k);
      this.group.updateMatrixWorld(true);
    }
  }

  /** Highlights one part (null: none). True when that changed. */
  hover(part: GPart | null): boolean {
    const key = part ? partKey(part) : null;
    if (key === this.hovered) return false;
    if (this.hovered) for (const m of this.shown.get(this.hovered) ?? []) (m.material as THREE.MeshBasicMaterial).color.setHex(m.userData.baseColor);
    this.hovered = key;
    if (key) for (const m of this.shown.get(key) ?? []) (m.material as THREE.MeshBasicMaterial).color.setHex(COLORS.hover);
    return true;
  }

  get hoveredKey() { return this.hovered; }

  /** The part under a ray (scale boxes win over arrows, arrows over the ring). */
  pick(ray: THREE.Raycaster, camera: THREE.Camera): GPart | null {
    if (!this.group.visible) return null;
    this.fit(camera);
    const hits = ray.intersectObjects(this.targets, false);
    if (!hits.length) return null;
    const rank = { scale: 0, move: 1, rotate: 2 } as const;
    const near = hits[0].distance;
    // Among hits within a short distance of the nearest, the higher-priority part wins.
    const close = hits.filter((h) => h.distance - near < 0.15 * this.lastK);
    close.sort((a, b) => rank[(a.object.userData.part as GPart).kind] - rank[(b.object.userData.part as GPart).kind]);
    return close[0].object.userData.part as GPart;
  }

  /** A point on a part, in world coordinates, for this camera (tests and screenshots). */
  anchor(part: GPart, camera: THREE.Camera): THREE.Vector3 {
    this.fit(camera);
    const q = part.kind === "rotate" ? new THREE.Vector3(0.38 * Math.SQRT1_2, 0.38 * Math.SQRT1_2, 0)
      : AXIS[part.axis].clone().multiplyScalar(part.kind === "move" ? 0.85 : 0.5 * part.sign);
    return this.group.localToWorld(q);
  }

  dispose() {
    for (const g of this.geoms) g.dispose();
    for (const m of this.mats.values()) m.dispose();
    this.hitMat.dispose();
    this.group.clear();
  }

  // ---------------------------------------------------------------- building

  private mat(key: string, color: number) {
    const m = new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 });
    this.mats.set(key, m);
    return m;
  }

  private add(part: GPart, color: number, visible: THREE.BufferGeometry[], hit: THREE.BufferGeometry, place: (o: THREE.Object3D) => void) {
    const key = partKey(part);
    const mat = this.mat(key, color);
    const list: THREE.Mesh[] = [];
    for (const g of visible) {
      this.geoms.push(g);
      const m = new THREE.Mesh(g, mat);
      m.userData.baseColor = color;
      m.renderOrder = 20;
      m.frustumCulled = false;
      m.onBeforeRender = (_r, _s, cam) => this.fit(cam);
      m.raycast = () => {};
      place(m);
      this.group.add(m);
      list.push(m);
    }
    this.shown.set(key, list);
    this.geoms.push(hit);
    const t = new THREE.Mesh(hit, this.hitMat);
    t.userData.part = part;
    t.frustumCulled = false;
    place(t);
    this.group.add(t);
    this.targets.push(t);
  }

  /** Cylinder / cone along +Y in three; turned onto the axis. */
  private static along(o: THREE.Object3D, axis: GAxis, sign: number, from: number, to: number) {
    o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), AXIS[axis].clone().multiplyScalar(sign));
    o.position.copy(AXIS[axis]).multiplyScalar(sign * (from + to) / 2);
  }

  private arrow(axis: GAxis) {
    const shaft = new THREE.CylinderGeometry(0.018, 0.018, 0.62, 8);
    const tip = new THREE.ConeGeometry(0.065, 0.2, 16);
    // Shaft 0.18..0.8 and tip 0.8..1.0 as one part: the tip is placed relative to the shaft.
    tip.translate(0, 0.41, 0);
    const hit = new THREE.CylinderGeometry(0.08, 0.08, 0.36, 8);
    hit.translate(0, 0.31, 0); // 0.67..1.03 along the axis (the box sits at 0.5)
    this.add({ kind: "move", axis, sign: 1 }, COLORS[axis], [shaft, tip], hit, (o) => Gumball.along(o, axis, 1, 0.18, 0.8));
  }

  private box(axis: GAxis, sign: 1 | -1) {
    const s = 0.1;
    const g = new THREE.BoxGeometry(s, s, s);
    const hit = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    this.add({ kind: "scale", axis, sign }, COLORS[axis], [g], hit, (o) => {
      o.position.copy(AXIS[axis]).multiplyScalar(0.5 * sign);
    });
  }

  private ring() {
    const vis: THREE.BufferGeometry[] = [];
    const R = 0.38, gap = (14 * Math.PI) / 180, arc = Math.PI / 2 - 2 * gap;
    // Four arcs, one per quadrant, leaving the axes free (so the ring never covers an arrow).
    const hit = new THREE.TorusGeometry(R, 0.06, 6, 48);
    for (let q = 0; q < 4; q++) {
      const t = new THREE.TorusGeometry(R, 0.014, 6, 16, arc);
      t.rotateZ(q * (Math.PI / 2) + gap);
      vis.push(t);
    }
    this.add({ kind: "rotate", axis: "z", sign: 1 }, COLORS.z, vis, hit, () => {});
  }
}

export const partKey = (p: GPart) => `${p.kind}${p.sign < 0 ? "-" : "+"}${p.axis}`;

/** World size of one pixel at point p (perspective: grows with distance; parallel: zoom). */
export function worldPerPixel(camera: THREE.Camera, p: THREE.Vector3, heightPx: number): number {
  const h = Math.max(1, heightPx);
  if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
    const c = camera as THREE.OrthographicCamera;
    return (c.top - c.bottom) / c.zoom / h;
  }
  const c = camera as THREE.PerspectiveCamera;
  const camPos = new THREE.Vector3().setFromMatrixPosition(c.matrixWorld);
  // Depth along the view direction (not the straight distance), as the projection scales.
  const dir = new THREE.Vector3();
  c.getWorldDirection(dir);
  const depth = Math.max(1e-6, p.clone().sub(camPos).dot(dir));
  return (2 * depth * Math.tan((c.fov * Math.PI) / 360)) / c.zoom / h;
}

/**
 * Parameter s of the point on the line p0 + s u closest to the ray (unit u). null when the
 * ray runs (nearly) along the line: no meaningful drag along it from this view.
 */
export function axisParam(ray: THREE.Ray, p0: THREE.Vector3, u: THREE.Vector3): number | null {
  const d = ray.direction;
  const b = u.dot(d);
  const den = 1 - b * b;
  if (den < 1e-4) return null;
  const w0 = p0.clone().sub(ray.origin);
  return (b * d.dot(w0) - u.dot(w0)) / den;
}
