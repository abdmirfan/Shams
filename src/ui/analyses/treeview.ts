/**
 * Trees in the viewport (urban track U3). Trunks are one opaque brown instanced cylinder; crowns are
 * semi-transparent instanced ellipsoids and cones (opacity below 0.5, no depth write, no shadows), so a
 * crown looks like what it is in the model: a filter that lets a share of the light through, not a solid.
 *
 * Three instanced meshes and four shared materials draw any number of trees; a rebuild only rewrites
 * matrices and colours. The selected tree is outlined with one extra wireframe mesh. Picking is done
 * against these meshes only, never the model.
 */
import * as THREE from "three";
import type { PlacedTree } from "../../urban/treestore";

export const CROWN_OPACITY = 0.4;
const TRUNK_COLOUR = 0x7a5230;
const SELECT_COLOUR = 0xff8a3d;

type Inst = THREE.InstancedMesh & { treeIds: Int32Array };

/** Crown colour from its transmittance: dense crowns dark green, open crowns lighter and yellower. */
export function crownColour(tau: number, out: THREE.Color = new THREE.Color()): THREE.Color {
  const f = Math.min(1, Math.max(0, (tau - 0.02) / 0.38));
  return out.setRGB(0.1 + 0.4 * f, 0.4 + 0.27 * f, 0.12 + 0.12 * f);
}

export class TreeView {
  private ellipsoid = new THREE.SphereGeometry(1, 16, 10);
  private cone = new THREE.ConeGeometry(1, 1, 20, 1, false).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  private cylinder = new THREE.CylinderGeometry(1, 1, 1, 8, 1, false).rotateX(Math.PI / 2).translate(0, 0, 0.5);
  private crownMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: CROWN_OPACITY, depthWrite: false });
  private trunkMat = new THREE.MeshLambertMaterial({ color: TRUNK_COLOUR });
  private selectMat = new THREE.MeshBasicMaterial({ color: SELECT_COLOUR, wireframe: true, depthTest: false, transparent: true });
  private crowns: Inst;
  private cones: Inst;
  private trunks: Inst;
  private selE: THREE.Mesh;
  private selC: THREE.Mesh;
  private selT: THREE.Mesh;
  private ray = new THREE.Raycaster();
  private disposed = false;

  constructor(private group: THREE.Group) {
    this.crowns = this.make(this.ellipsoid, this.crownMat, 64, true);
    this.cones = this.make(this.cone, this.crownMat, 16, true);
    this.trunks = this.make(this.cylinder, this.trunkMat, 64, false);
    this.selE = new THREE.Mesh(this.ellipsoid, this.selectMat);
    this.selC = new THREE.Mesh(this.cone, this.selectMat);
    this.selT = new THREE.Mesh(this.cylinder, this.selectMat);
    for (const m of [this.selE, this.selC, this.selT]) { m.visible = false; m.renderOrder = 30; m.frustumCulled = false; m.castShadow = false; m.receiveShadow = false; m.raycast = () => {}; }
    group.add(this.trunks, this.crowns, this.cones, this.selE, this.selC, this.selT);
  }

  private make(g: THREE.BufferGeometry, mat: THREE.Material, capacity: number, colour: boolean): Inst {
    const m = new THREE.InstancedMesh(g, mat, capacity) as Inst;
    m.treeIds = new Int32Array(capacity);
    m.count = 0;
    if (colour) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    m.frustumCulled = false;
    m.castShadow = false;
    m.receiveShadow = false;
    if (mat === this.crownMat) m.renderOrder = 10;
    return m;
  }

  /** Makes room for n instances (a new buffer when it must grow; old data is rewritten by the caller). */
  private ensure(m: Inst, n: number): Inst {
    if (n <= m.instanceMatrix.count) return m;
    const cap = Math.max(n, Math.ceil(m.instanceMatrix.count * 1.5));
    const bigger = this.make(m.geometry, m.material as THREE.Material, cap, !!m.instanceColor);
    this.group.remove(m);
    m.dispose();
    this.group.add(bigger);
    return bigger;
  }

  /** Rewrites every instance from the tree list. Allocation-free once the buffers are big enough. */
  build(trees: readonly PlacedTree[], selectedId: number | null = null) {
    if (this.disposed) return;
    let nE = 0, nC = 0, nT = 0;
    for (const t of trees) { if (t.shape === "cone") nC++; else nE++; if (t.trunkRadius > 0 && t.crownBase > 0) nT++; }
    this.crowns = this.ensure(this.crowns, nE);
    this.cones = this.ensure(this.cones, nC);
    this.trunks = this.ensure(this.trunks, nT);
    let e = 0, c = 0, k = 0;
    const eM = this.crowns.instanceMatrix.array as Float32Array, cM = this.cones.instanceMatrix.array as Float32Array, tM = this.trunks.instanceMatrix.array as Float32Array;
    const eC = this.crowns.instanceColor!.array as Float32Array, cC = this.cones.instanceColor!.array as Float32Array;
    const col = new THREE.Color();
    let selected: PlacedTree | null = null;
    for (const t of trees) {
      if (t.id === selectedId) selected = t;
      const hc = t.height - t.crownBase;
      crownColour(t.tauLeaf, col);
      if (t.shape === "cone") {
        put(cM, c * 16, t.crownRadius, t.crownRadius, hc, t.x, t.y, t.z + t.crownBase);
        cC[c * 3] = col.r; cC[c * 3 + 1] = col.g; cC[c * 3 + 2] = col.b;
        this.cones.treeIds[c++] = t.id;
      } else {
        put(eM, e * 16, t.crownRadius, t.crownRadius, hc / 2, t.x, t.y, t.z + t.crownBase + hc / 2);
        eC[e * 3] = col.r; eC[e * 3 + 1] = col.g; eC[e * 3 + 2] = col.b;
        this.crowns.treeIds[e++] = t.id;
      }
      if (t.trunkRadius > 0 && t.crownBase > 0) {
        put(tM, k * 16, t.trunkRadius, t.trunkRadius, t.crownBase, t.x, t.y, t.z);
        this.trunks.treeIds[k++] = t.id;
      }
    }
    for (const [m, n] of [[this.crowns, e], [this.cones, c], [this.trunks, k]] as [Inst, number][]) {
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.boundingSphere = null; // raycast and culling recompute it from the new matrices
      m.boundingBox = null;
    }
    this.select(selected);
  }

  private select(t: PlacedTree | null) {
    this.selE.visible = this.selC.visible = this.selT.visible = false;
    if (!t) return;
    const hc = t.height - t.crownBase;
    if (t.shape === "cone") {
      this.selC.position.set(t.x, t.y, t.z + t.crownBase);
      this.selC.scale.set(t.crownRadius, t.crownRadius, hc);
      this.selC.visible = true;
    } else {
      this.selE.position.set(t.x, t.y, t.z + t.crownBase + hc / 2);
      this.selE.scale.set(t.crownRadius, t.crownRadius, hc / 2);
      this.selE.visible = true;
    }
    if (t.trunkRadius > 0 && t.crownBase > 0) {
      this.selT.position.set(t.x, t.y, t.z);
      this.selT.scale.set(t.trunkRadius, t.trunkRadius, t.crownBase);
      this.selT.visible = true;
    }
  }

  /** Id of the nearest tree (crown or trunk) the ray hits, or null. Only this group's meshes are tested. */
  pick(ray: THREE.Ray): number | null {
    this.group.updateWorldMatrix(true, true);
    this.ray.ray.copy(ray);
    this.ray.near = 0;
    this.ray.far = Infinity;
    const hits = this.ray.intersectObjects([this.crowns, this.cones, this.trunks], false);
    const h = hits[0];
    if (!h || h.instanceId == null) return null;
    return (h.object as Inst).treeIds[h.instanceId] ?? null;
  }

  /** Number of crowns, cones and trunks drawn (tests). */
  counts() { return { ellipsoids: this.crowns.count, cones: this.cones.count, trunks: this.trunks.count }; }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const m of [this.crowns, this.cones, this.trunks]) { this.group.remove(m); m.dispose(); }
    this.group.remove(this.selE, this.selC, this.selT);
    for (const g of [this.ellipsoid, this.cone, this.cylinder]) g.dispose();
    for (const m of [this.crownMat, this.trunkMat, this.selectMat]) m.dispose();
  }
}

/** Writes a column-major matrix: scale (sx, sy, sz) then translation (x, y, z). */
function put(a: Float32Array, o: number, sx: number, sy: number, sz: number, x: number, y: number, z: number) {
  a[o] = sx; a[o + 1] = 0; a[o + 2] = 0; a[o + 3] = 0;
  a[o + 4] = 0; a[o + 5] = sy; a[o + 6] = 0; a[o + 7] = 0;
  a[o + 8] = 0; a[o + 9] = 0; a[o + 10] = sz; a[o + 11] = 0;
  a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
}
