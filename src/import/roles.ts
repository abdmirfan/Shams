/**
 * Per-object analysis/context roles: pure maths, no THREE, so it runs in tests.
 *
 *  - resolveRole: a layer has a role; single objects of that layer can override it.
 *  - connectedComponents: for files with no object structure (STL, a whole
 *    building and its neighbours on one layer), split the mesh into pieces that
 *    are connected through shared vertices. Vertices are welded by position
 *    with a hash table, then a union-find joins the corners of every triangle.
 *    One pass over the triangles: about 20 ms for 50 000 triangles.
 */
import type { Role } from "./types";

/** Layer name -> object index -> role. Only objects that differ from their layer's role are stored. */
export type ObjectRoles = Record<string, Record<string, Role>>;

/** Role of object `objectIndex`: its own override if it has one, else the layer's role. */
export function resolveRole(layerRole: Role, overrides: Record<string, Role> | undefined, objectIndex: number): Role {
  const o = overrides?.[objectIndex];
  return o === "analysis" || o === "context" ? o : layerRole;
}

/** Number of overrides on a layer, by role. */
export function countOverrides(overrides: Record<string, Role> | undefined): { analysis: number; context: number } {
  const n = { analysis: 0, context: 0 };
  for (const r of Object.values(overrides ?? {})) if (r === "analysis" || r === "context") n[r]++;
  return n;
}

/** Keeps only valid entries (integer index in range, known role); drops empty layers. */
export function cleanObjectRoles(input: unknown, objectCounts?: Record<string, number>): ObjectRoles {
  const out: ObjectRoles = {};
  if (!input || typeof input !== "object") return out;
  for (const [layer, map] of Object.entries(input as Record<string, unknown>)) {
    if (!map || typeof map !== "object") continue;
    const max = objectCounts?.[layer];
    const clean: Record<string, Role> = {};
    for (const [k, r] of Object.entries(map as Record<string, unknown>)) {
      const i = Number(k);
      if (!Number.isInteger(i) || i < 0 || (max != null && i >= max)) continue;
      if (r === "analysis" || r === "context") clean[i] = r;
    }
    if (Object.keys(clean).length) out[layer] = clean;
  }
  return out;
}

/**
 * Welds points that lie within a tiny distance of each other (same quantised
 * position) and gives each distinct point an id. Open hashing with chains in
 * typed arrays: no per-vertex allocation.
 */
export class Welder {
  private head: Int32Array;
  private next: Int32Array;
  private qx: Int32Array;
  private qy: Int32Array;
  private qz: Int32Array;
  private mask: number;
  count = 0;

  constructor(capacity: number, private inv: number) {
    let size = 16;
    while (size < capacity * 2) size <<= 1;
    this.mask = size - 1;
    this.head = new Int32Array(size).fill(-1);
    this.next = new Int32Array(capacity);
    this.qx = new Int32Array(capacity);
    this.qy = new Int32Array(capacity);
    this.qz = new Int32Array(capacity);
  }

  private slot(x: number, y: number, z: number) {
    return (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & this.mask;
  }

  /** Id of the point, adding it if it is new. */
  weld(x: number, y: number, z: number): number {
    const qx = Math.round(x * this.inv) | 0, qy = Math.round(y * this.inv) | 0, qz = Math.round(z * this.inv) | 0;
    const s = this.slot(qx, qy, qz);
    for (let i = this.head[s]; i >= 0; i = this.next[i]) {
      if (this.qx[i] === qx && this.qy[i] === qy && this.qz[i] === qz) return i;
    }
    const id = this.count++;
    this.qx[id] = qx; this.qy[id] = qy; this.qz[id] = qz;
    this.next[id] = this.head[s];
    this.head[s] = id;
    return id;
  }

  /** Id of the point if it was added before, else -1. */
  find(x: number, y: number, z: number): number {
    const qx = Math.round(x * this.inv) | 0, qy = Math.round(y * this.inv) | 0, qz = Math.round(z * this.inv) | 0;
    for (let i = this.head[this.slot(qx, qy, qz)]; i >= 0; i = this.next[i]) {
      if (this.qx[i] === qx && this.qy[i] === qy && this.qz[i] === qz) return i;
    }
    return -1;
  }
}

/** Welding tolerance: a millionth of the model's size (at least 1e-9), as a multiplier for quantising. */
export function weldScale(position: Float32Array): number {
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < position.length; i++) {
    const v = position[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const size = Number.isFinite(max - min) ? max - min : 1;
  return 1 / Math.max(size * 1e-6, 1e-9);
}

export interface Components {
  /** Component id of each triangle (0..count-1, numbered by first triangle). */
  ofTriangle: Uint32Array;
  count: number;
  /** Welder over the mesh's vertices (kept so edge lines can be matched to objects), and the vertex id of every corner. */
  welder: Welder;
  cornerVertex: Int32Array;
}

/** Pieces of a triangle mesh that touch through shared (welded) vertices. */
export function connectedComponents(position: Float32Array, index: Uint32Array): Components {
  const nTri = Math.floor(index.length / 3);
  const welder = new Welder(Math.max(index.length, 1), weldScale(position));
  const cornerVertex = new Int32Array(nTri * 3);
  for (let c = 0; c < nTri * 3; c++) {
    const v = index[c] * 3;
    cornerVertex[c] = welder.weld(position[v], position[v + 1], position[v + 2]);
  }
  const parent = new Int32Array(welder.count);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (a: number) => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  for (let t = 0; t < nTri; t++) {
    const a = find(cornerVertex[3 * t]);
    const b = find(cornerVertex[3 * t + 1]);
    const c = find(cornerVertex[3 * t + 2]);
    if (a !== b) parent[b] = a;
    const a2 = find(a);
    if (a2 !== c) parent[c] = a2;
  }
  const ofTriangle = new Uint32Array(nTri);
  const label = new Int32Array(welder.count).fill(-1);
  let count = 0;
  for (let t = 0; t < nTri; t++) {
    const r = find(cornerVertex[3 * t]);
    if (label[r] < 0) label[r] = count++;
    ofTriangle[t] = label[r];
  }
  return { ofTriangle, count, welder, cornerVertex };
}

/**
 * New triangle order that groups triangles by component (stable inside a
 * component). Returns the order (new -> old triangle) and the index range of
 * every component in the reordered index buffer.
 */
export function orderByComponent(ofTriangle: Uint32Array, count: number): { order: Uint32Array; starts: Uint32Array; counts: Uint32Array } {
  const counts = new Uint32Array(count);
  for (let t = 0; t < ofTriangle.length; t++) counts[ofTriangle[t]]++;
  const starts = new Uint32Array(count);
  let acc = 0;
  for (let c = 0; c < count; c++) {
    starts[c] = acc * 3;
    acc += counts[c];
  }
  const fill = new Uint32Array(count);
  const order = new Uint32Array(ofTriangle.length);
  for (let t = 0; t < ofTriangle.length; t++) {
    const c = ofTriangle[t];
    order[starts[c] / 3 + fill[c]++] = t;
  }
  for (let c = 0; c < count; c++) counts[c] *= 3; // index units
  return { order, starts, counts };
}
