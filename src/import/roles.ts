/**
 * Per-object analysis/context roles: pure maths, no THREE, so it runs in tests.
 *
 *  - resolveRole: a layer has a role; single objects of that layer can override it.
 *  - connectedComponents: for files with no object structure (STL, a whole
 *    building and its neighbours on one layer), split the mesh into pieces:
 *    closed shells (one per house in a row of touching houses), with open
 *    surfaces glued to whatever they touch. Vertices are welded by position
 *    with a hash table, then union-finds join triangles across edges and
 *    vertices. A few passes over the triangles: tens of ms for 50 000.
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
  /** Triangles whose winding should be turned round (closed shells saved inside out), 1 = flip; null when none. */
  flip: Uint8Array | null;
  flipCount: number;
}

/**
 * No triangle limit any more: closed shells need about 70 bytes per triangle
 * of scratch memory (350 MB at 5 million), which the import worker can afford.
 * Kept for callers that want to bound it.
 */
export const SHELL_TRIANGLE_LIMIT = Infinity;
/** Progress is reported every this many triangles. */
const CHUNK = 1 << 18;

/**
 * Pieces of a triangle mesh.
 *
 * With `shells` (the default) a closed shell is its own piece even when it
 * touches another one: a row of houses modelled as boxes that share corners,
 * edges or a party-wall face gives one piece per house. Triangles are first
 * joined across edges that exactly two triangles use (manifold edges). A
 * piece is "closed" when every edge of it is used by exactly two of its own
 * triangles. Pieces that are not closed (single walls, open surfaces, faces
 * cut at a T-junction) are then glued to everything they touch at a vertex,
 * exactly as without `shells`, so an open model is never cut into more
 * pieces than before; only touching closed solids come apart. As in Rhino,
 * a closed solid is one object, so a building made of several touching
 * solids also becomes several pieces.
 *
 * Without `shells`, pieces are the sets of triangles connected through
 * shared (welded) vertices.
 */
export function connectedComponents(position: Float32Array, index: Uint32Array, shells = true, onProgress?: (fraction: number) => void): Components {
  const nTri = Math.floor(index.length / 3);
  // Welded points <= vertices: size the table by vertices, not corners (3x less memory on indexed meshes).
  const welder = new Welder(Math.max(Math.min(index.length, Math.floor(position.length / 3)), 1), weldScale(position));
  const cornerVertex = new Int32Array(nTri * 3);
  for (let c = 0; c < nTri * 3; c++) {
    const v = index[c] * 3;
    cornerVertex[c] = welder.weld(position[v], position[v + 1], position[v + 2]);
    if (onProgress && c % (3 * CHUNK) === 0) onProgress(0.3 * (c / (3 * nTri)));
  }
  const ofTriangle = new Uint32Array(nTri);
  let count = 0;
  if (shells && nTri <= SHELL_TRIANGLE_LIMIT) {
    const { piece, flip, flipCount } = shellPieces(position, index, cornerVertex, nTri, welder.count, onProgress);
    const label = new Int32Array(nTri).fill(-1);
    for (let t = 0; t < nTri; t++) {
      const r = piece[t];
      if (label[r] < 0) label[r] = count++;
      ofTriangle[t] = label[r];
    }
    onProgress?.(1);
    return { ofTriangle, count, welder, cornerVertex, flip, flipCount };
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
  const label = new Int32Array(welder.count).fill(-1);
  for (let t = 0; t < nTri; t++) {
    const r = find(cornerVertex[3 * t]);
    if (label[r] < 0) label[r] = count++;
    ofTriangle[t] = label[r];
  }
  onProgress?.(1);
  return { ofTriangle, count, welder, cornerVertex, flip: null, flipCount: 0 };
}

/** Root triangle of the piece of every triangle (see connectedComponents, `shells`). */
function shellPieces(
  position: Float32Array, index: Uint32Array, cv: Int32Array, nTri: number, nVert: number, onProgress?: (fraction: number) => void,
): { piece: Int32Array; flip: Uint8Array | null; flipCount: number } {
  // Edges between welded vertices, in an open-addressing hash table.
  const maxEdges = nTri * 3;
  let size = 16;
  while (size < maxEdges * 2) size <<= 1;
  const mask = size - 1;
  const slot = new Int32Array(size).fill(-1);
  const ea = new Int32Array(maxEdges), eb = new Int32Array(maxEdges);
  const valence = new Uint8Array(maxEdges); // 0, 1, 2 or 3 (= 3 or more)
  const t0 = new Int32Array(maxEdges), t1 = new Int32Array(maxEdges);
  const cornerEdge = new Int32Array(maxEdges).fill(-1); // edge from corner k to corner k+1 of each triangle
  let nEdges = 0;
  for (let t = 0; t < nTri; t++) {
    for (let k = 0; k < 3; k++) {
      const a = cv[3 * t + k], b = cv[3 * t + (k === 2 ? 0 : k + 1)];
      if (a === b) continue; // collapsed by welding
      const lo = a < b ? a : b, hi = a < b ? b : a;
      let h = (Math.imul(lo, 73856093) ^ Math.imul(hi, 19349663)) & mask;
      while (slot[h] >= 0 && (ea[slot[h]] !== lo || eb[slot[h]] !== hi)) h = (h + 1) & mask;
      let e = slot[h];
      if (e < 0) {
        e = slot[h] = nEdges++;
        ea[e] = lo; eb[e] = hi; t0[e] = t;
      } else if (valence[e] === 1) t1[e] = t;
      if (valence[e] < 3) valence[e]++;
      cornerEdge[3 * t + k] = e;
    }
    if (onProgress && t % CHUNK === 0) onProgress(0.3 + 0.3 * (t / nTri));
  }
  const parent = new Int32Array(nTri);
  for (let i = 0; i < nTri; i++) parent[i] = i;
  const find = (a: number) => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]];
      a = parent[a];
    }
    return a;
  };
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  /**
   * Radial pairing at an edge shared by several faces: sorted by angle around
   * the edge, each face is joined to the next one when the solid behind it
   * (opposite its normal, from the winding) lies in that direction. Faces of
   * touching boxes (a party wall: two coincident faces) are told apart this
   * way. Inconsistent normals leave the faces unpaired; their pieces are then
   * "open" and glued as before.
   */
  let ang = new Float64Array(16), side = new Int8Array(16), order = new Int32Array(16);
  const before = (a: number, b: number) => (Math.abs(ang[a] - ang[b]) > 1e-6 ? ang[a] < ang[b] : side[a] < side[b]);
  const pairAroundEdge = (e: number, list: Int32Array) => {
    const lo = ea[e];
    const n = list.length;
    if (n > ang.length) {
      ang = new Float64Array(n); side = new Int8Array(n); order = new Int32Array(n);
    }
    let ux = 0, uy = 0, uz = 0, b1x = 0, b1y = 0, b1z = 0, b2x = 0, b2y = 0, b2z = 0;
    for (let i = 0; i < n; i++) {
      const t = list[i];
      // Corners in winding order; k = the corner at the edge's `lo` end.
      let k = 0;
      while (k < 3 && cv[3 * t + k] !== lo) k++;
      if (k === 3) return;
      const kn = k === 2 ? 0 : k + 1, kp = k === 0 ? 2 : k - 1;
      const forward = cv[3 * t + kn] !== lo && cv[3 * t + kn] === eb[e]; // winding runs lo -> hi
      const p = index[3 * t + k] * 3, q = index[3 * t + (forward ? kn : kp)] * 3, r = index[3 * t + (forward ? kp : kn)] * 3;
      const qx = position[q] - position[p], qy = position[q + 1] - position[p + 1], qz = position[q + 2] - position[p + 2];
      const wx0 = position[r] - position[p], wy0 = position[r + 1] - position[p + 1], wz0 = position[r + 2] - position[p + 2];
      if (i === 0) {
        const l = Math.hypot(qx, qy, qz) || 1;
        ux = qx / l; uy = qy / l; uz = qz / l;
      }
      // Third corner, perpendicular to the edge.
      const d = wx0 * ux + wy0 * uy + wz0 * uz;
      const wx = wx0 - d * ux, wy = wy0 - d * uy, wz = wz0 - d * uz;
      if (i === 0) {
        const l = Math.hypot(wx, wy, wz) || 1;
        b1x = wx / l; b1y = wy / l; b1z = wz / l;
        b2x = uy * b1z - uz * b1y; b2y = uz * b1x - ux * b1z; b2z = ux * b1y - uy * b1x;
      }
      ang[i] = Math.atan2(wx * b2x + wy * b2y + wz * b2z, wx * b1x + wy * b1y + wz * b1z);
      // Normal by winding: (lo -> hi) x (lo -> third) when the winding runs lo -> hi.
      let nx = qy * wz0 - qz * wy0, ny = qz * wx0 - qx * wz0, nz = qx * wy0 - qy * wx0;
      if (!forward) { nx = -nx; ny = -ny; nz = -nz; }
      // Direction of growing angle at this face: u x w.
      const tx = uy * wz - uz * wy, ty = uz * wx - ux * wz, tz = ux * wy - uy * wx;
      side[i] = nx * tx + ny * ty + nz * tz > 0 ? -1 : 1; // +1: the solid lies towards growing angle
    }
    // Pairs only when every face finds its partner; else a second try with all
    // normals turned round (a model saved inside out, e.g. mirrored); else none.
    for (const flip of [1, -1]) {
      if (flip === -1) for (let i = 0; i < n; i++) side[i] = -side[i];
      // Insertion sort by angle (a handful of faces). Same angle (coincident faces):
      // the face closing a solid first, then the one opening the next.
      for (let i = 0; i < n; i++) {
        let j = i;
        while (j > 0 && before(i, order[j - 1])) {
          order[j] = order[j - 1];
          j--;
        }
        order[j] = i;
      }
      let pairs = 0;
      for (let j = 0; j < n; j++) if (side[order[j]] === 1 && side[order[(j + 1) % n]] === -1) pairs++;
      if (pairs * 2 !== n) continue;
      for (let j = 0; j < n; j++) {
        const a = order[j], b = order[(j + 1) % n];
        if (side[a] === 1 && side[b] === -1) union(list[a], list[b]);
      }
      return;
    }
  };
  // 1. Join across manifold edges.
  for (let e = 0; e < nEdges; e++) if (valence[e] === 2) union(t0[e], t1[e]);
  // Triangles of every edge used three or more times (touching solids), in CSR form.
  const start = new Int32Array(nEdges + 1);
  for (let c = 0; c < maxEdges; c++) {
    const e = cornerEdge[c];
    if (e >= 0 && valence[e] === 3) start[e + 1]++;
  }
  for (let e = 0; e < nEdges; e++) start[e + 1] += start[e];
  const tris = new Int32Array(start[nEdges]);
  if (tris.length) {
    const fill = start.slice(0, nEdges);
    for (let c = 0; c < maxEdges; c++) {
      const e = cornerEdge[c];
      if (e >= 0 && valence[e] === 3) tris[fill[e]++] = (c / 3) | 0;
    }
    // 2. Around such an edge, pair each face with its neighbour inside the same solid.
    for (let e = 0; e < nEdges; e++) if (valence[e] === 3) pairAroundEdge(e, tris.subarray(start[e], start[e + 1]));
  }
  // 3. Open pieces: a boundary edge, a triangle collapsed by welding, or a shared
  // edge that the piece itself uses other than twice.
  const open = new Uint8Array(nTri); // by root
  for (let e = 0; e < nEdges; e++) if (valence[e] === 1) open[find(t0[e])] = 1;
  for (let t = 0; t < nTri; t++) {
    if (cv[3 * t] === cv[3 * t + 1] || cv[3 * t + 1] === cv[3 * t + 2] || cv[3 * t + 2] === cv[3 * t]) open[find(t)] = 1;
  }
  const roots: number[] = [];
  for (let e = 0; e < nEdges; e++) {
    if (valence[e] !== 3) continue;
    roots.length = 0;
    for (let i = start[e]; i < start[e + 1]; i++) roots.push(find(tris[i]));
    roots.sort((x, y) => x - y);
    for (let i = 0; i < roots.length; ) {
      let j = i;
      while (j < roots.length && roots[j] === roots[i]) j++;
      if (j - i !== 2) open[roots[i]] = 1;
      i = j;
    }
  }
  // 4. Open pieces are glued to every piece they touch at a vertex (order-independent:
  // all open flags are read before the first union).
  const openAt = new Int32Array(nVert).fill(-1);
  for (let t = 0; t < nTri; t++) {
    if (!open[find(t)]) continue;
    for (let k = 0; k < 3; k++) if (openAt[cv[3 * t + k]] < 0) openAt[cv[3 * t + k]] = t;
  }
  for (let t = 0; t < nTri; t++) {
    for (let k = 0; k < 3; k++) {
      const o = openAt[cv[3 * t + k]];
      if (o >= 0) union(o, t);
    }
  }
  const out = new Int32Array(nTri);
  for (let t = 0; t < nTri; t++) out[t] = find(t);
  return { piece: out, flip: null, flipCount: 0 };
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
