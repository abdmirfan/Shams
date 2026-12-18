/**
 * Collects triangle parts from any format and turns them into one merged
 * geometry per layer (one draw call each), with edges. Runs in the worker.
 *
 * Precision: parts keep their own (float) coordinates plus a double-precision
 * placement matrix. The model's centre is found in double precision first and
 * subtracted while baking, before anything is rounded to 32-bit floats, so
 * georeferenced models keep millimetre detail.
 */
import { BufferAttribute, BufferGeometry, EdgesGeometry, Matrix3, Matrix4, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { LayerData, ObjectRange, ProgressFn, SourceMaterial } from "./types";
import { EDGE_TRIANGLE_LIMIT } from "./types";
import { addAxisAreas, featureSize } from "./units";
import { isGlassMaterial } from "./glass";

export interface PartInput {
  layer: string;
  objectId: string;
  name?: string;
  /** Vertex positions (x, y, z), local to `matrix`. */
  position: ArrayLike<number>;
  normal?: ArrayLike<number> | null;
  index?: ArrayLike<number> | null;
  /** Column-major 4x4 placement (doubles), or null for identity. */
  matrix?: ArrayLike<number> | null;
  material: SourceMaterial;
}

export const DEFAULT_SOURCE_MATERIAL: SourceMaterial = { color: 0xdcdcd8, opacity: 1 };
/** More layers than this would defeat merging; the rest go to "Other". */
export const MAX_LAYERS = 200;

export interface CollectResult {
  layers: LayerData[];
  /** Subtracted centre (file units), added to any pre-offset given. */
  origin: [number, number, number];
  /** Bounding-box size in file units. */
  size: [number, number, number];
  feature: number;
  /** Area of faces facing ±X, ±Y, ±Z (file axes), for up-axis detection. */
  axisArea: [number, number, number];
  triangles: number;
  degenerate: number;
  /** Triangles dropped because a corner coordinate is NaN or infinite (review S3). */
  nonFinite: number;
  edgesOff: boolean;
}

export class PartCollector {
  /** Glass by layer name too (off for IFC, whose layer names are storey / class and whose class rules decide). */
  glassByLayerName = true;
  private parts: PartInput[] = [];
  private layerOrder: string[] = [];
  private layerSet = new Set<string>();

  add(p: PartInput) {
    const n = p.index ? p.index.length : p.position.length / 3;
    if (n < 3) return;
    if (p.material.glass === undefined && isGlassMaterial(p.material, this.glassByLayerName ? p.layer : undefined, p.name)) p = { ...p, material: { ...p.material, glass: true } };
    if (!this.layerSet.has(p.layer)) {
      if (this.layerSet.size >= MAX_LAYERS) p = { ...p, layer: "Other" };
      if (!this.layerSet.has(p.layer)) {
        this.layerSet.add(p.layer);
        this.layerOrder.push(p.layer);
      }
    }
    this.parts.push(p);
  }

  get count() {
    return this.parts.length;
  }

  /** Bounding box of all parts in placed (double) coordinates. */
  bounds(): { min: number[]; max: number[] } | null {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const p of this.parts) {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      const pos = p.position;
      for (let i = 0; i < pos.length; i += 3) {
        // A vertex with a NaN or infinite coordinate is dropped with its triangles (removeNonFinite).
        if (!(Number.isFinite(pos[i]) && Number.isFinite(pos[i + 1]) && Number.isFinite(pos[i + 2]))) continue;
        for (let k = 0; k < 3; k++) {
          const v = pos[i + k];
          if (v < lo[k]) lo[k] = v;
          if (v > hi[k]) hi[k] = v;
        }
      }
      if (!(lo[0] <= hi[0])) continue;
      const m = p.matrix;
      for (let c = 0; c < 8; c++) {
        const x = c & 1 ? hi[0] : lo[0], y = c & 2 ? hi[1] : lo[1], z = c & 4 ? hi[2] : lo[2];
        const w = m ? [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]] : [x, y, z];
        for (let k = 0; k < 3; k++) {
          if (!Number.isFinite(w[k])) continue;
          if (w[k] < min[k]) min[k] = w[k];
          if (w[k] > max[k]) max[k] = w[k];
        }
      }
    }
    return min[0] <= max[0] ? { min, max } : null;
  }

  finish(onProgress?: ProgressFn): CollectResult {
    const box = this.bounds();
    const origin: [number, number, number] = box ? [0, 1, 2].map((k) => (box.min[k] + box.max[k]) / 2) as [number, number, number] : [0, 0, 0];
    const size: [number, number, number] = box ? [0, 1, 2].map((k) => box.max[k] - box.min[k]) as [number, number, number] : [0, 0, 0];

    let degenerate = 0;
    let nonFinite = 0;
    const byLayer = new Map<string, { geo: BufferGeometry; part: PartInput }[]>();
    for (const l of this.layerOrder) byLayer.set(l, []);
    const baked: { position: Float32Array; index: ArrayLike<number> | null }[] = [];
    const total = this.parts.length;
    const axisArea: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < total; i++) {
      const p = this.parts[i];
      const geo = bake(p, origin);
      nonFinite += removeNonFinite(geo);
      degenerate += removeDegenerate(geo);
      if (geo.getIndex() ? geo.getIndex()!.count === 0 : geo.getAttribute("position").count === 0) continue;
      if (!geo.getAttribute("normal")) geo.computeVertexNormals();
      ensureIndex(geo);
      addAxisAreas(geo.getAttribute("position").array, geo.getIndex()!.array, axisArea);
      byLayer.get(p.layer)!.push({ geo, part: p });
      baked.push({ position: geo.getAttribute("position").array as Float32Array, index: geo.getIndex()!.array });
      this.parts[i] = null as unknown as PartInput; // let the source arrays go
      if (onProgress && i % 256 === 0) onProgress("mesh", i / total);
    }
    const feature = featureSize(baked);

    let triangles = 0;
    for (const list of byLayer.values()) for (const { geo } of list) triangles += geo.getIndex()!.count / 3;
    const edgesOff = triangles > EDGE_TRIANGLE_LIMIT;

    const layers: LayerData[] = [];
    let li = 0;
    for (const [name, list] of byLayer) {
      li++;
      if (list.length === 0) continue;
      layers.push(mergeLayer(name, list, !edgesOff));
      onProgress?.("edges", li / byLayer.size);
    }
    this.parts = [];
    return { layers, origin, size, feature, axisArea, triangles: Math.round(triangles), degenerate, nonFinite, edgesOff };
  }
}

function materialKey(m: SourceMaterial) {
  return `${m.color}|${m.opacity}|${m.roughness ?? ""}|${m.metalness ?? ""}|${m.name ?? ""}|${m.glass ? 1 : 0}|${m.ifcMaterials?.join("\u0001") ?? ""}`;
}

function mergeLayer(name: string, list: { geo: BufferGeometry; part: PartInput }[], withEdges: boolean): LayerData {
  // Order by material so each material is one contiguous group.
  const materials: SourceMaterial[] = [];
  const matIndex = new Map<string, number>();
  const items = list.map((it, order) => {
    const key = materialKey(it.part.material);
    let mi = matIndex.get(key);
    if (mi === undefined) {
      mi = materials.length;
      matIndex.set(key, mi);
      materials.push(it.part.material);
    }
    return { ...it, mi, order };
  });
  items.sort((a, b) => a.mi - b.mi || a.order - b.order);

  const merged = items.length === 1 ? items[0].geo : mergeGeometries(items.map((i) => i.geo), true);
  if (!merged) throw new Error(`Could not merge layer ${name}`);
  const objects: ObjectRange[] = [];
  const groups: LayerData["groups"] = [];
  let start = 0;
  for (const it of items) {
    const count = it.geo.getIndex()!.count;
    objects.push({ id: it.part.objectId, name: it.part.name ?? "", start, count });
    const last = groups[groups.length - 1];
    if (last && last.materialIndex === it.mi) last.count += count;
    else groups.push({ start, count, materialIndex: it.mi });
    start += count;
  }
  const edges = withEdges ? (new EdgesGeometry(merged, 30).getAttribute("position").array as Float32Array) : null;
  const idx = merged.getIndex()!.array;
  return {
    name,
    position: merged.getAttribute("position").array as Float32Array,
    normal: merged.getAttribute("normal").array as Float32Array,
    index: idx instanceof Uint32Array ? idx : Uint32Array.from(idx),
    groups,
    materials,
    objects,
    edges,
  };
}

/** Apply the placement matrix and subtract the origin, in double precision. */
function bake(p: PartInput, origin: [number, number, number]): BufferGeometry {
  const src = p.position;
  const n = src.length / 3;
  const out = new Float32Array(src.length);
  const m = p.matrix;
  const [ox, oy, oz] = origin;
  if (m) {
    for (let i = 0; i < n; i++) {
      const x = src[i * 3], y = src[i * 3 + 1], z = src[i * 3 + 2];
      out[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12] - ox;
      out[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13] - oy;
      out[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14] - oz;
    }
  } else {
    for (let i = 0; i < n; i++) {
      out[i * 3] = src[i * 3] - ox;
      out[i * 3 + 1] = src[i * 3 + 1] - oy;
      out[i * 3 + 2] = src[i * 3 + 2] - oz;
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(out, 3));
  if (p.normal && p.normal.length === src.length) {
    const nn = Float32Array.from(p.normal);
    if (m) {
      const nm = new Matrix3().getNormalMatrix(new Matrix4().fromArray(Array.from(m)));
      const v = new Vector3();
      for (let i = 0; i < n; i++) {
        v.fromArray(nn, i * 3).applyMatrix3(nm).normalize();
        v.toArray(nn, i * 3);
      }
    }
    g.setAttribute("normal", new BufferAttribute(nn, 3));
  }
  if (p.index) g.setIndex(new BufferAttribute(Uint32Array.from(p.index), 1));
  return g;
}

function ensureIndex(g: BufferGeometry) {
  if (g.getIndex()) return;
  const n = g.getAttribute("position").count;
  const idx = new Uint32Array(n);
  for (let i = 0; i < n; i++) idx[i] = i;
  g.setIndex(new BufferAttribute(idx, 1));
}

/**
 * Drops zero-area triangles (common in exports); returns how many were removed.
 * Works on indexed and non-indexed geometry (OBJ and STL arrive non-indexed).
 */
export function removeDegenerate(g: BufferGeometry, minArea2 = 1e-20): number {
  const pos = g.getAttribute("position");
  const p = pos.array as ArrayLike<number>;
  const idx = g.getIndex();
  const n = idx ? idx.count / 3 : pos.count / 3;
  const isBad = (i0: number, i1: number, i2: number) => {
    if (i0 === i1 || i1 === i2 || i0 === i2) return true;
    const ax = p[i0 * 3], ay = p[i0 * 3 + 1], az = p[i0 * 3 + 2];
    const ux = p[i1 * 3] - ax, uy = p[i1 * 3 + 1] - ay, uz = p[i1 * 3 + 2] - az;
    const vx = p[i2 * 3] - ax, vy = p[i2 * 3 + 1] - ay, vz = p[i2 * 3 + 2] - az;
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    return cx * cx + cy * cy + cz * cz < minArea2;
  };
  let removed = 0;
  if (idx) {
    const a = idx.array as ArrayLike<number>;
    const keep = new Uint32Array(a.length);
    let k = 0;
    for (let i = 0; i < n; i++) {
      const i0 = a[i * 3], i1 = a[i * 3 + 1], i2 = a[i * 3 + 2];
      if (isBad(i0, i1, i2)) removed++;
      else {
        keep[k++] = i0;
        keep[k++] = i1;
        keep[k++] = i2;
      }
    }
    if (removed) g.setIndex(new BufferAttribute(keep.slice(0, k), 1));
    return removed;
  }
  const bad = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (isBad(i * 3, i * 3 + 1, i * 3 + 2)) {
    bad[i] = 1;
    removed++;
  }
  if (removed) dropTriangles(g, bad, removed);
  return removed;
}

/** Drops the triangles marked in `bad` from non-indexed geometry (every attribute). */
function dropTriangles(g: BufferGeometry, bad: Uint8Array, removed: number) {
  const n = bad.length;
  for (const name of Object.keys(g.attributes)) {
    const attr = g.getAttribute(name) as BufferAttribute;
    const size = attr.itemSize;
    const src = attr.array as Float32Array;
    const out = new (src.constructor as Float32ArrayConstructor)((n - removed) * 3 * size);
    let o = 0;
    for (let i = 0; i < n; i++) {
      if (bad[i]) continue;
      out.set(src.subarray(i * 3 * size, (i + 1) * 3 * size), o);
      o += 3 * size;
    }
    g.setAttribute(name, new BufferAttribute(out, size, attr.normalized));
  }
}

/**
 * Drops triangles with a NaN or infinite corner coordinate (review S3: one
 * bad vertex from a DWG-to-OBJ export must not reach the shading context,
 * where it changes the ray offset of every cell). On indexed geometry,
 * unused corners without a number are set to 0 so they cannot reach the
 * render bounds. Returns how many triangles were removed. Same rule as
 * noor-core collector.rs remove_non_finite.
 */
export function removeNonFinite(g: BufferGeometry): number {
  const pos = g.getAttribute("position");
  const p = pos.array as Float32Array;
  const badV = (v: number) => !(Number.isFinite(p[3 * v]) && Number.isFinite(p[3 * v + 1]) && Number.isFinite(p[3 * v + 2]));
  const idx = g.getIndex();
  if (idx) {
    let all = true;
    for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) { all = false; break; }
    if (all) return 0;
    const a = idx.array as ArrayLike<number>;
    const keep = new Uint32Array(a.length);
    let k = 0, removed = 0;
    for (let i = 0; i + 2 < a.length; i += 3) {
      if (badV(a[i]) || badV(a[i + 1]) || badV(a[i + 2])) removed++;
      else {
        keep[k++] = a[i];
        keep[k++] = a[i + 1];
        keep[k++] = a[i + 2];
      }
    }
    if (removed) g.setIndex(new BufferAttribute(keep.slice(0, k), 1));
    for (let i = 0; i < p.length; i++) if (!Number.isFinite(p[i])) p[i] = 0;
    return removed;
  }
  const n = pos.count / 3;
  const bad = new Uint8Array(n);
  let removed = 0;
  for (let i = 0; i < n; i++) if (badV(3 * i) || badV(3 * i + 1) || badV(3 * i + 2)) {
    bad[i] = 1;
    removed++;
  }
  if (removed) dropTriangles(g, bad, removed);
  return removed;
}
