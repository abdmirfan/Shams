/**
 * Analysis grids for sun hours (and later radiation).
 *
 * A grid is a list of "cells". Each cell has a test point (its centroid),
 * a unit normal (the side of the surface we are asking about), an area,
 * and the triangles that draw it as a coloured result mesh.
 *
 * Two kinds of grid:
 * - Surface grid: the input triangles are first merged into flat regions
 *   (edge- or corner-connected triangles in the same plane, facing the same
 *   way), so the hidden triangulation of a face (the diagonal of every quad,
 *   the fan of an n-gon, a wall split into many small triangles) no longer
 *   matters. Each region gets its own 2D frame, lined up with its dominant
 *   edge direction (horizontal on walls and roofs), and a lattice of
 *   near-square cells that fits the region's bounding rectangle exactly:
 *   nu x nv cells of (W/nu) x (H/nv), never larger than the cell size.
 *   Cells along the region's outline are cut to it (holes and notches too);
 *   a cut cell keeps its true area and its test point stays on the surface.
 *   Like Ladybug's grids, but with the cell outline following the face.
 * - Ground grid: a flat rectangle around the model (plus a margin) cut into
 *   square cells of exactly the cell size.
 *
 * Drawing: every cell piece (a convex polygon) is drawn as a fan around its
 * centroid, with vertices shared inside a region. For smooth colours each
 * vertex also knows the lattice nodes around it and its bilinear weights, so
 * the display field (smooth.ts) depends only on position and is continuous
 * across the hidden edges of the input triangulation.
 *
 * Axes: world/model space, metres, x = east, y = north, z = up.
 */
import * as THREE from "three";

export interface AnalysisGrid {
  kind: "surface" | "ground";
  /** Number of cells. */
  count: number;
  /** Cell test points (centroids), xyz interleaved, length 3 * count. */
  centroids: Float32Array;
  /** Unit normals, xyz interleaved, length 3 * count. */
  normals: Float32Array;
  /** Cell areas, m2. */
  areas: Float32Array;
  /** Drawing vertices, xyz interleaved (shared between the triangles of a region). */
  vertices: Float32Array;
  /** Drawing triangles: 3 vertex indices each. The first index of every triangle is the centre of its fan. */
  faces: Uint32Array;
  /** Cell index of each drawing triangle. */
  triangleCell: Uint32Array;
  /** Smooth display: 4 lattice nodes per vertex (-1 = unused) ... */
  vertexNodes: Int32Array;
  /** ... and their bilinear weights. */
  vertexWeights: Float32Array;
  /** The 4 lattice nodes at the corners of each cell's square. */
  cellNodes: Int32Array;
  /** Number of lattice nodes. */
  nodeCount: number;
  /** Surface grids: index of the input geometry each cell came from (the one covering most of it). Ground: all 0. */
  source: Uint32Array;
  /** Cell size asked for (m). */
  requestedSize: number;
  /** Cell size actually used (m); larger than requested when the cell cap forced coarsening. */
  size: number;
  /** True when the cap forced a larger cell size than requested. */
  coarsened: boolean;
  /** Input triangles dropped because they had (almost) no area. */
  droppedDegenerate: number;
  /** Surface grids: number of flat regions the input triangles were merged into. */
  regions: number;
}

export interface GridOptions {
  /** Maximum number of cells (default 200,000). */
  maxCells?: number;
}

export const DEFAULT_MAX_CELLS = 200_000;

/** A triangle with less area than this (m2) is treated as degenerate. */
const MIN_AREA = 1e-8;
/** Triangles join a region if their normal is within this angle of the region's first triangle ... */
const COS_PLANE = Math.cos((1 * Math.PI) / 180);
/** ... and their corners are within this distance (m) of its plane. */
const PLANE_TOL = 1e-3;
/** Vertex weld for region building (m). */
const WELD = 1e-4;

// ------------------------------------------------------------------ small helpers

/** Growable typed arrays (amortised doubling). */
class F64 {
  a = new Float64Array(1024);
  n = 0;
  push(x: number) {
    if (this.n === this.a.length) { const b = new Float64Array(this.a.length * 2); b.set(this.a); this.a = b; }
    this.a[this.n++] = x;
  }
  push2(x: number, y: number) { this.push(x); this.push(y); }
}
class I32 {
  a = new Int32Array(1024);
  n = 0;
  push(x: number) {
    if (this.n === this.a.length) { const b = new Int32Array(this.a.length * 2); b.set(this.a); this.a = b; }
    this.a[this.n++] = x;
  }
}

/** Open-addressing hash of integer pairs/triples -> dense ids. */
class IntHash {
  private keys: Float64Array;
  private ids: Int32Array;
  private cap: number;
  size = 0;
  constructor(private dim: 2 | 3, expected = 1024) {
    this.cap = 1;
    while (this.cap < expected * 2) this.cap <<= 1;
    this.keys = new Float64Array(this.cap * dim);
    this.ids = new Int32Array(this.cap).fill(-1);
  }
  /** Id of (x, y[, z]); a new id (= size before the call) if unseen. */
  get(x: number, y: number, z = 0): number {
    if (this.size * 2 >= this.cap) this.grow();
    const d = this.dim, mask = this.cap - 1;
    let h = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791) ^ Math.imul((x / 4294967296) | 0, 2654435761)) & mask;
    for (;;) {
      const id = this.ids[h];
      if (id < 0) {
        this.ids[h] = this.size;
        this.keys[d * h] = x; this.keys[d * h + 1] = y; if (d === 3) this.keys[d * h + 2] = z;
        return this.size++;
      }
      if (this.keys[d * h] === x && this.keys[d * h + 1] === y && (d === 2 || this.keys[d * h + 2] === z)) return id;
      h = (h + 1) & mask;
    }
  }
  private grow() {
    const { keys, ids, dim } = this;
    const old = this.cap;
    this.cap *= 2;
    this.keys = new Float64Array(this.cap * dim);
    this.ids = new Int32Array(this.cap).fill(-1);
    const mask = this.cap - 1;
    for (let s = 0; s < old; s++) {
      const id = ids[s];
      if (id < 0) continue;
      const x = keys[dim * s], y = keys[dim * s + 1], z = dim === 3 ? keys[dim * s + 2] : 0;
      let h = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791) ^ Math.imul((x / 4294967296) | 0, 2654435761)) & mask;
      while (this.ids[h] >= 0) h = (h + 1) & mask;
      this.ids[h] = id;
      this.keys[dim * h] = x; this.keys[dim * h + 1] = y; if (dim === 3) this.keys[dim * h + 2] = z;
    }
  }
}

/**
 * Clips a polygon (flat [x0,y0,x1,y1,...]) to coord[axis] >= lo (sign 1)
 * or coord[axis] <= hi (sign -1). Sutherland-Hodgman; keeps the winding.
 */
function clipAxis(src: number[], axis: 0 | 1, bound: number, keepAbove: boolean): number[] {
  const out: number[] = [];
  const n = src.length / 2;
  if (n === 0) return out;
  for (let k = 0; k < n; k++) {
    const ax = src[2 * k], ay = src[2 * k + 1];
    const b = (k + 1) % n;
    const bx = src[2 * b], by = src[2 * b + 1];
    const ac = axis === 0 ? ax : ay, bc = axis === 0 ? bx : by;
    const aIn = keepAbove ? ac >= bound : ac <= bound;
    const bIn = keepAbove ? bc >= bound : bc <= bound;
    if (aIn) out.push(ax, ay);
    if (aIn !== bIn) {
      const t = (bound - ac) / (bc - ac);
      if (axis === 0) out.push(bound, ay + t * (by - ay));
      else out.push(ax + t * (bx - ax), bound);
    }
  }
  return out;
}

/** Signed area of a flat polygon (CCW positive). */
function polyArea(p: number[]): number {
  let a = 0;
  const n = p.length / 2;
  for (let k = 0; k < n; k++) {
    const b = (k + 1) % n;
    a += p[2 * k] * p[2 * b + 1] - p[2 * b] * p[2 * k + 1];
  }
  return a / 2;
}

/** Drops consecutive (near-)duplicate points left by clipping. */
function dedupePoly(p: number[], eps: number): number[] {
  const out: number[] = [];
  const n = p.length / 2;
  for (let k = 0; k < n; k++) {
    const x = p[2 * k], y = p[2 * k + 1];
    const m = out.length;
    if (m >= 2 && Math.abs(out[m - 2] - x) <= eps && Math.abs(out[m - 1] - y) <= eps) continue;
    out.push(x, y);
  }
  while (out.length >= 4 && Math.abs(out[0] - out[out.length - 2]) <= eps && Math.abs(out[1] - out[out.length - 1]) <= eps) out.length -= 2;
  return out;
}

// ------------------------------------------------------------------ surface grid: regions

interface Tris {
  n: number;
  /** 9 floats per triangle. */
  p: Float64Array;
  /** Unit normal, 3 per triangle. */
  nrm: Float64Array;
  area: Float64Array;
  src: Uint32Array;
}

/** Reads every triangle of the geometries (indexed or not); drops degenerate ones. */
function readTriangles(geometries: THREE.BufferGeometry[]): { tris: Tris; dropped: number } {
  let total = 0;
  for (const g of geometries) {
    const pos = g.getAttribute("position");
    if (!pos) continue;
    total += Math.floor((g.getIndex() ? g.getIndex()!.count : pos.count) / 3);
  }
  const p = new Float64Array(total * 9), nrm = new Float64Array(total * 3), area = new Float64Array(total), src = new Uint32Array(total);
  let n = 0, dropped = 0;
  geometries.forEach((g, s) => {
    const pos = g.getAttribute("position");
    if (!pos) return;
    const index = g.getIndex();
    const cnt = index ? index.count : pos.count;
    for (let i = 0; i + 2 < cnt; i += 3) {
      const o = 9 * n;
      for (let k = 0; k < 3; k++) {
        const v = index ? index.getX(i + k) : i + k;
        p[o + 3 * k] = pos.getX(v); p[o + 3 * k + 1] = pos.getY(v); p[o + 3 * k + 2] = pos.getZ(v);
      }
      const ux = p[o + 3] - p[o], uy = p[o + 4] - p[o + 1], uz = p[o + 5] - p[o + 2];
      const vx = p[o + 6] - p[o], vy = p[o + 7] - p[o + 1], vz = p[o + 8] - p[o + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz);
      if (!(0.5 * len > MIN_AREA)) { dropped++; continue; }
      nrm[3 * n] = nx / len; nrm[3 * n + 1] = ny / len; nrm[3 * n + 2] = nz / len;
      area[n] = 0.5 * len;
      src[n] = s;
      n++;
    }
  });
  return { tris: { n, p, nrm, area, src }, dropped };
}

/** A flat region with its own 2D frame (u along U, v along V, origin at the plane point). */
interface Region {
  tris: Int32Array;
  /** Unit normal and axes. */
  N: [number, number, number];
  U: [number, number, number];
  V: [number, number, number];
  /** Plane offset: N . p = d. */
  d: number;
  /** Triangle corners in (u, v), 6 per member triangle. */
  uv: Float64Array;
  umin: number; vmin: number; W: number; H: number;
}

/**
 * Merges triangles into flat regions: flood fill over welded shared corners,
 * accepting a neighbour if it lies in the first triangle's plane (normal
 * within 1 degree, corners within 1 mm). Comparing with the first triangle,
 * not with the neighbour, keeps finely tessellated curved surfaces from
 * creeping into one "plane".
 */
function buildRegions(t: Tris, maxRegions = Infinity): Region[] {
  const { n, p, nrm } = t;
  // Weld corners.
  const weld = new IntHash(3, n * 2);
  const vid = new Int32Array(3 * n);
  for (let i = 0; i < 3 * n; i++) vid[i] = weld.get(Math.round(p[3 * i] / WELD), Math.round(p[3 * i + 1] / WELD), Math.round(p[3 * i + 2] / WELD));
  const nv = weld.size;
  // Vertex -> triangles (CSR).
  const start = new Int32Array(nv + 1);
  for (let i = 0; i < 3 * n; i++) start[vid[i] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const fill = start.slice(0, nv);
  const vt = new Int32Array(3 * n);
  for (let i = 0; i < 3 * n; i++) vt[fill[vid[i]]++] = (i / 3) | 0;

  const region = new Int32Array(n).fill(-1);
  const regions: Region[] = [];
  const stack = new I32();
  for (let seed = 0; seed < n; seed++) {
    if (region[seed] >= 0) continue;
    const r = regions.length;
    if (r >= maxRegions) throw new RangeError(tooManyFacesMessage(maxRegions)); // early: the rest is not read
    const sx = nrm[3 * seed], sy = nrm[3 * seed + 1], sz = nrm[3 * seed + 2];
    const sd = sx * p[9 * seed] + sy * p[9 * seed + 1] + sz * p[9 * seed + 2];
    const members = new I32();
    region[seed] = r;
    stack.n = 0;
    stack.push(seed);
    while (stack.n > 0) {
      const a = stack.a[--stack.n];
      members.push(a);
      for (let k = 0; k < 3; k++) {
        const v = vid[3 * a + k];
        for (let q = start[v]; q < start[v + 1]; q++) {
          const b = vt[q];
          if (region[b] >= 0) continue;
          if (sx * nrm[3 * b] + sy * nrm[3 * b + 1] + sz * nrm[3 * b + 2] < COS_PLANE) continue;
          let ok = true;
          for (let c = 0; c < 3 && ok; c++) {
            const o = 9 * b + 3 * c;
            if (Math.abs(sx * p[o] + sy * p[o + 1] + sz * p[o + 2] - sd) > PLANE_TOL) ok = false;
          }
          if (!ok) continue;
          region[b] = r;
          stack.push(b);
        }
      }
    }
    regions.push(makeFrame(t, members.a.slice(0, members.n), vid));
  }
  return regions;
}

/** Normal, plane, and the in-plane axes of a region (see buildRegions). */
function makeFrame(t: Tris, tris: Int32Array, vid: Int32Array): Region {
  const { p, nrm, area } = t;
  // Area-weighted normal and plane offset.
  let nx = 0, ny = 0, nz = 0;
  for (const a of tris) { nx += nrm[3 * a] * area[a]; ny += nrm[3 * a + 1] * area[a]; nz += nrm[3 * a + 2] * area[a]; }
  const nl = Math.hypot(nx, ny, nz);
  const N: [number, number, number] = nl > 0 ? [nx / nl, ny / nl, nz / nl] : [nrm[3 * tris[0]], nrm[3 * tris[0] + 1], nrm[3 * tris[0] + 2]];
  let dsum = 0, asum = 0;
  for (const a of tris) {
    const o = 9 * a;
    const cx = (p[o] + p[o + 3] + p[o + 6]) / 3, cy = (p[o + 1] + p[o + 4] + p[o + 7]) / 3, cz = (p[o + 2] + p[o + 5] + p[o + 8]) / 3;
    dsum += (N[0] * cx + N[1] * cy + N[2] * cz) * area[a];
    asum += area[a];
  }
  const d = dsum / asum;
  // Reference axis R: horizontal in the plane (world X on flat roofs and floors).
  let R: [number, number, number];
  if (Math.abs(N[2]) > 0.9999) {
    const k = N[0];
    R = [1 - k * N[0], -k * N[1], -k * N[2]];
  } else R = [-N[1], N[0], 0]; // Z x N
  const rl = Math.hypot(R[0], R[1], R[2]);
  R = [R[0] / rl, R[1] / rl, R[2] / rl];
  const R2: [number, number, number] = [N[1] * R[2] - N[2] * R[1], N[2] * R[0] - N[0] * R[2], N[0] * R[1] - N[1] * R[0]];
  // Dominant direction of the outline (boundary edges), modulo 90 degrees,
  // weighted by length: the cells line up with the region's edges.
  const edges = new Map<number, number>();
  const nvTotal = 4294967296;
  for (const a of tris) {
    for (let k = 0; k < 3; k++) {
      const i = vid[3 * a + k], j = vid[3 * a + ((k + 1) % 3)];
      const key = i < j ? i * nvTotal + j : j * nvTotal + i;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  const BINS = 180;
  const hist = new Float64Array(BINS);
  const segs: number[] = []; // angle (deg, [0,90)), length
  for (const a of tris) {
    for (let k = 0; k < 3; k++) {
      const i = vid[3 * a + k], j = vid[3 * a + ((k + 1) % 3)];
      const key = i < j ? i * nvTotal + j : j * nvTotal + i;
      if (edges.get(key) !== 1) continue;
      const o = 9 * a + 3 * k, q = 9 * a + 3 * ((k + 1) % 3);
      const ex = p[q] - p[o], ey = p[q + 1] - p[o + 1], ez = p[q + 2] - p[o + 2];
      const len = Math.hypot(ex, ey, ez);
      if (!(len > 0)) continue;
      let ang = (Math.atan2(ex * R2[0] + ey * R2[1] + ez * R2[2], ex * R[0] + ey * R[1] + ez * R[2]) * 180) / Math.PI;
      ang = ((ang % 90) + 90) % 90;
      hist[Math.min(BINS - 1, Math.floor((ang / 90) * BINS))] += len;
      segs.push(ang, len);
    }
  }
  let best = 0;
  for (let b = 1; b < BINS; b++) if (hist[b] > hist[best]) best = b;
  const centre = ((best + 0.5) * 90) / BINS;
  let s = 0, w = 0;
  for (let k = 0; k < segs.length; k += 2) {
    let diff = segs[k] - centre;
    diff = ((diff + 45) % 90 + 90) % 90 - 45;
    if (Math.abs(diff) <= 0.75) { s += diff * segs[k + 1]; w += segs[k + 1]; }
  }
  let theta = w > 0 ? centre + s / w : 0;
  theta = ((theta % 90) + 90) % 90;
  if (theta < 0.25 || theta > 89.75) theta = 0;
  const c = Math.cos((theta * Math.PI) / 180), sn = Math.sin((theta * Math.PI) / 180);
  let U: [number, number, number] = [c * R[0] + sn * R2[0], c * R[1] + sn * R2[1], c * R[2] + sn * R2[2]];
  let V: [number, number, number] = [N[1] * U[2] - N[2] * U[1], N[2] * U[0] - N[0] * U[2], N[0] * U[1] - N[1] * U[0]];
  // Deterministic sign: V points up (walls) or north/east (flat faces).
  const flip = V[2] < -1e-6 || (Math.abs(V[2]) <= 1e-6 && (V[1] < -1e-6 || (Math.abs(V[1]) <= 1e-6 && V[0] < 0)));
  if (flip) { U = [-U[0], -U[1], -U[2]]; V = [-V[0], -V[1], -V[2]]; }
  // (Flipping both keeps U x V = N.)
  const uv = new Float64Array(tris.length * 6);
  let umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity;
  tris.forEach((a, m) => {
    for (let k = 0; k < 3; k++) {
      const o = 9 * a + 3 * k;
      const u = p[o] * U[0] + p[o + 1] * U[1] + p[o + 2] * U[2];
      const v = p[o] * V[0] + p[o + 1] * V[1] + p[o + 2] * V[2];
      uv[6 * m + 2 * k] = u; uv[6 * m + 2 * k + 1] = v;
      if (u < umin) umin = u; if (u > umax) umax = u;
      if (v < vmin) vmin = v; if (v > vmax) vmax = v;
    }
  });
  return { tris, N, U, V, d, uv, umin, vmin, W: Math.max(umax - umin, 1e-9), H: Math.max(vmax - vmin, 1e-9) };
}

/** Lattice of a region at a cell size: nu x nv cells of du x dv (<= size). */
function lattice(r: Region, size: number) {
  // 1e-3 cell of slack: float32 model coordinates must not add a sliver row.
  const nu = Math.max(1, Math.ceil(r.W / size - 1e-3));
  const nv = Math.max(1, Math.ceil(r.H / size - 1e-3));
  return { nu, nv, du: r.W / nu, dv: r.H / nv };
}

/**
 * Calls f(j, i0, i1) for each lattice row j the triangle m of the region
 * crosses, with the column span [i0, i1] it covers in that row.
 */
function rowSpans(r: Region, m: number, nu: number, nv: number, du: number, dv: number, f: (j: number, i0: number, i1: number, s: number[], t: number[]) => void) {
  const s = [0, 0, 0], t = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    s[k] = (r.uv[6 * m + 2 * k] - r.umin) / du;
    t[k] = (r.uv[6 * m + 2 * k + 1] - r.vmin) / dv;
  }
  const tmin = Math.min(t[0], t[1], t[2]), tmax = Math.max(t[0], t[1], t[2]);
  const j0 = Math.max(0, Math.min(nv - 1, Math.floor(tmin))), j1 = Math.max(0, Math.min(nv - 1, Math.ceil(tmax) - 1));
  for (let j = j0; j <= j1; j++) {
    const lo = j === 0 ? -Infinity : j, hi = j === nv - 1 ? Infinity : j + 1;
    let smin = Infinity, smax = -Infinity;
    for (let k = 0; k < 3; k++) {
      if (t[k] >= lo && t[k] <= hi) { smin = Math.min(smin, s[k]); smax = Math.max(smax, s[k]); }
      const b = (k + 1) % 3;
      for (const bound of [lo, hi]) {
        if (!Number.isFinite(bound)) continue;
        if ((t[k] - bound) * (t[b] - bound) < 0) {
          const x = s[k] + ((bound - t[k]) / (t[b] - t[k])) * (s[b] - s[k]);
          smin = Math.min(smin, x); smax = Math.max(smax, x);
        }
      }
    }
    if (!(smax >= smin)) continue;
    const i0 = Math.max(0, Math.min(nu - 1, Math.floor(smin))), i1 = Math.max(0, Math.min(nu - 1, Math.ceil(smax) - 1));
    f(j, i0, Math.max(i0, i1), s, t);
  }
}

/** Upper bound of the cell count at a cell size (cells cannot exceed it). */
function estimateCells(regions: Region[], size: number): number {
  let total = 0;
  for (const r of regions) {
    const { nu, nv, du, dv } = lattice(r, size);
    const box = nu * nv;
    let sum = 0;
    for (let m = 0; m < r.tris.length && sum < box; m++) rowSpans(r, m, nu, nv, du, dv, (_j, i0, i1) => { sum += i1 - i0 + 1; });
    total += Math.min(box, sum);
  }
  return total;
}

/** Smallest cell size >= `size` whose cell estimate stays under `maxCells` (bisection). */
function fitSize(regions: Region[], size: number, maxCells: number): number {
  if (estimateCells(regions, size) <= maxCells) return size;
  let lo = size, hi = size * 2;
  while (estimateCells(regions, hi) > maxCells) hi *= 2;
  for (let i = 0; i < 40 && hi - lo > 2e-3 * lo; i++) {
    const mid = (lo + hi) / 2;
    if (estimateCells(regions, mid) > maxCells) lo = mid; else hi = mid;
  }
  return hi;
}

/** Shared output builder for surface and ground grids. */
class GridBuilder {
  // cells
  cx = new F64(); cy = new F64(); cz = new F64();
  nx = new F64(); ny = new F64(); nz = new F64();
  area = new F64();
  src = new I32();
  cellNodes = new I32();
  // drawing
  vx = new F64();
  faces = new I32();
  faceCell = new I32();
  vNodes = new I32();
  vW = new F64();
  nodeCount = 0;
  get cells() { return this.area.n; }
  get verts() { return this.vx.n / 3; }
  addCell(c: [number, number, number], n: [number, number, number], a: number, src: number, nodes: [number, number, number, number]): number {
    this.cx.push(c[0]); this.cy.push(c[1]); this.cz.push(c[2]);
    this.nx.push(n[0]); this.ny.push(n[1]); this.nz.push(n[2]);
    this.area.push(a);
    this.src.push(src);
    for (const q of nodes) this.cellNodes.push(q);
    return this.area.n - 1;
  }
  /** New vertex at x,y,z with bilinear weights over the 4 nodes of a lattice square, at local (fs, ft). */
  addVertex(x: number, y: number, z: number, nodes: [number, number, number, number], fs: number, ft: number): number {
    this.vx.push(x); this.vx.push(y); this.vx.push(z);
    fs = Math.min(1, Math.max(0, fs)); ft = Math.min(1, Math.max(0, ft));
    const w = [(1 - fs) * (1 - ft), fs * (1 - ft), fs * ft, (1 - fs) * ft];
    for (let k = 0; k < 4; k++) { this.vNodes.push(w[k] > 0 ? nodes[k] : -1); this.vW.push(w[k]); }
    return this.verts - 1;
  }
  addFace(a: number, b: number, c: number, cell: number) {
    this.faces.push(a); this.faces.push(b); this.faces.push(c);
    this.faceCell.push(cell);
  }
  finish(kind: AnalysisGrid["kind"], extra: Pick<AnalysisGrid, "requestedSize" | "size" | "coarsened" | "droppedDegenerate" | "regions">): AnalysisGrid {
    const count = this.cells;
    const centroids = new Float32Array(count * 3), normals = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      centroids[3 * i] = this.cx.a[i]; centroids[3 * i + 1] = this.cy.a[i]; centroids[3 * i + 2] = this.cz.a[i];
      normals[3 * i] = this.nx.a[i]; normals[3 * i + 1] = this.ny.a[i]; normals[3 * i + 2] = this.nz.a[i];
    }
    return {
      kind, count, centroids, normals,
      areas: Float32Array.from(this.area.a.subarray(0, count)),
      vertices: Float32Array.from(this.vx.a.subarray(0, this.vx.n)),
      faces: Uint32Array.from(this.faces.a.subarray(0, this.faces.n)),
      triangleCell: Uint32Array.from(this.faceCell.a.subarray(0, this.faceCell.n)),
      vertexNodes: this.vNodes.a.slice(0, this.vNodes.n),
      vertexWeights: Float32Array.from(this.vW.a.subarray(0, this.vW.n)),
      cellNodes: this.cellNodes.a.slice(0, this.cellNodes.n),
      nodeCount: this.nodeCount,
      source: Uint32Array.from(this.src.a.subarray(0, count)),
      ...extra,
    };
  }
}

/**
 * Error message code of a surface grid refused because its geometries make more separate flat
 * faces (regions) than the cell limit: `tooManyFaces:<limit>`. Each region needs at least one cell,
 * so no cell size fits; the panels translate it (ui/griderror.ts, review IMP-6).
 */
export const TOO_MANY_FACES = "tooManyFaces";
export const tooManyFacesMessage = (max: number) => `${TOO_MANY_FACES}:${max}`;
/** The limit named by a TOO_MANY_FACES message, or null for any other message. */
export function tooManyFacesLimit(message: string | undefined | null): number | null {
  const m = /^tooManyFaces:(\d+)$/.exec(message ?? "");
  return m ? Number(m[1]) : null;
}

/**
 * Builds a surface grid from world-space geometries (see the file comment).
 * Throws if the geometries make more flat regions than `maxCells`
 * (each region needs at least one cell); simplify or select less geometry.
 */
export function surfaceGrid(geometries: THREE.BufferGeometry[], cellSize: number, options: GridOptions = {}): AnalysisGrid {
  if (!(cellSize > 0)) throw new RangeError("cell size must be > 0");
  const maxCells = options.maxCells ?? DEFAULT_MAX_CELLS;
  const { tris, dropped } = readTriangles(geometries);
  const regions = buildRegions(tris, maxCells);
  const size = fitSize(regions, cellSize, maxCells);
  const out = new GridBuilder();
  for (const r of regions) gridRegion(r, tris, size, out);
  return out.finish("surface", { requestedSize: cellSize, size, coarsened: size > cellSize, droppedDegenerate: dropped, regions: regions.length });
}

/** Lattice-units area below which a clipped piece is only a touch, not a piece. */
const MIN_PIECE = 1e-9;

function gridRegion(r: Region, t: Tris, size: number, out: GridBuilder) {
  const { nu, nv, du, dv } = lattice(r, size);
  const { N, U, V, d, umin, vmin } = r;
  const toXYZ = (s: number, tt: number): [number, number, number] => {
    const u = umin + s * du, v = vmin + tt * dv;
    return [N[0] * d + u * U[0] + v * V[0], N[1] * d + u * U[1] + v * V[1], N[2] * d + u * U[2] + v * V[2]];
  };
  // 1. Clip every triangle against the lattice squares it crosses.
  const cellOf = new Map<number, number>(); // square -> local cell
  const cSq: number[] = [], cArea: number[] = [], cSx: number[] = [], cSy: number[] = [], cBest: number[] = [], cSrc: number[] = [];
  const pCell: number[] = [], pStart: number[] = [0], pts: number[] = [], pArea: number[] = [];
  for (let m = 0; m < r.tris.length; m++) {
    const tri = r.tris[m];
    rowSpans(r, m, nu, nv, du, dv, (j, i0, i1, s, tt) => {
      let row = [s[0], tt[0], s[1], tt[1], s[2], tt[2]];
      if (polyArea(row) < 0) row = [s[0], tt[0], s[2], tt[2], s[1], tt[1]];
      if (j > 0) row = clipAxis(row, 1, j, true);
      if (j < nv - 1) row = clipAxis(row, 1, j + 1, false);
      if (row.length < 6) return;
      for (let i = i0; i <= i1; i++) {
        let poly = row;
        if (i > 0) poly = clipAxis(poly, 0, i, true);
        if (i < nu - 1) poly = clipAxis(poly, 0, i + 1, false);
        poly = dedupePoly(poly, 1e-12);
        if (poly.length < 6) continue;
        const a = polyArea(poly);
        if (!(a > MIN_PIECE)) continue;
        const sq = j * nu + i;
        let c = cellOf.get(sq);
        if (c === undefined) {
          c = cSq.length;
          cellOf.set(sq, c);
          cSq.push(sq); cArea.push(0); cSx.push(0); cSy.push(0); cBest.push(0); cSrc.push(t.src[tri]);
        }
        // Piece centroid (polygon centroid formula).
        let gx = 0, gy = 0;
        const np = poly.length / 2;
        for (let k = 0; k < np; k++) {
          const b = (k + 1) % np;
          const cr = poly[2 * k] * poly[2 * b + 1] - poly[2 * b] * poly[2 * k + 1];
          gx += (poly[2 * k] + poly[2 * b]) * cr;
          gy += (poly[2 * k + 1] + poly[2 * b + 1]) * cr;
        }
        gx /= 6 * a; gy /= 6 * a;
        cArea[c] += a; cSx[c] += gx * a; cSy[c] += gy * a;
        if (a > cBest[c]) { cBest[c] = a; cSrc[c] = t.src[tri]; }
        pCell.push(c);
        pArea.push(a);
        for (const x of poly) pts.push(x);
        pts.push(gx, gy); // piece centroid stored after its points
        pStart.push(pts.length);
      }
    });
  }
  const nCells = cSq.length;
  if (!nCells) return;
  // 2. Lattice nodes used by this region.
  const nodeOf = new Map<number, number>();
  const node = (i: number, j: number) => {
    const key = j * (nu + 1) + i;
    let id = nodeOf.get(key);
    if (id === undefined) { id = out.nodeCount++; nodeOf.set(key, id); }
    return id;
  };
  const sqNodes = (sq: number): [number, number, number, number] => {
    const i = sq % nu, j = (sq - i) / nu;
    return [node(i, j), node(i + 1, j), node(i + 1, j + 1), node(i, j + 1)];
  };
  // 3. Cells: test point = area-weighted centroid of the pieces, moved to the
  //    largest piece's centroid if it falls outside every piece (a notch).
  const piecesOf: number[][] = Array.from({ length: nCells }, () => []);
  for (let q = 0; q < pCell.length; q++) piecesOf[pCell[q]].push(q);
  const base = out.cells;
  const cellArea = du * dv;
  for (let c = 0; c < nCells; c++) {
    let sx = cSx[c] / cArea[c], sy = cSy[c] / cArea[c];
    let inside = false, big = piecesOf[c][0];
    for (const q of piecesOf[c]) {
      if (pArea[q] > pArea[big]) big = q;
      if (!inside && insideConvex(pts, pStart[q], pStart[q + 1] - 2, sx, sy)) inside = true;
    }
    if (!inside) { sx = pts[pStart[big + 1] - 2]; sy = pts[pStart[big + 1] - 1]; }
    out.addCell(toXYZ(sx, sy), N, cArea[c] * cellArea, cSrc[c], sqNodes(cSq[c]));
  }
  // 4. Drawing: shared polygon vertices (welded in lattice units), one fan centre per piece.
  const vweld = new IntHash(2, pts.length);
  const vmap: number[] = []; // weld key -> output vertex
  const vS: number[] = [], vT: number[] = [];
  const Q = 1e7;
  const pKeys: number[] = new Array(pts.length / 2); // weld key of each stored point (centroid slots unused)
  // Off-node vertices (where input edges cross lattice lines, input corners)
  // listed per square, to split piece edges they lie on: no T-junctions.
  const offNode = new Map<number, number[]>();
  for (let q = 0; q < pCell.length; q++) {
    const sq = cSq[pCell[q]], i = sq % nu, j = (sq - i) / nu;
    const nodes = sqNodes(sq);
    for (let k = pStart[q]; k < pStart[q + 1] - 2; k += 2) {
      const sv = pts[k], tv = pts[k + 1];
      const key = vweld.get(Math.round(sv * Q), Math.round(tv * Q));
      if (key === vmap.length) {
        const p = toXYZ(sv, tv);
        vmap.push(out.addVertex(p[0], p[1], p[2], nodes, sv - i, tv - j));
        vS.push(sv); vT.push(tv);
        if (Math.abs(sv - Math.round(sv)) > 1e-7 || Math.abs(tv - Math.round(tv)) > 1e-7) {
          const list = offNode.get(sq);
          if (list) list.push(key); else offNode.set(sq, [key]);
        }
      } else if (offNode.size && (Math.abs(sv - Math.round(sv)) > 1e-7 || Math.abs(tv - Math.round(tv)) > 1e-7)) {
        const list = offNode.get(sq);
        if (!list) offNode.set(sq, [key]); else if (!list.includes(key)) list.push(key);
      }
      pKeys[k / 2] = key;
    }
  }
  const cand: number[] = [];
  for (let q = 0; q < pCell.length; q++) {
    const c = pCell[q];
    const sq = cSq[c], i = sq % nu, j = (sq - i) / nu;
    const nodes = sqNodes(sq);
    cand.length = 0;
    if (offNode.size) {
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= nu || jj >= nv) continue;
        const list = offNode.get(jj * nu + ii);
        if (list) for (const key of list) cand.push(key);
      }
    }
    const e = pStart[q + 1] - 2;
    const ids: number[] = [];
    const n = (e - pStart[q]) / 2;
    for (let m = 0; m < n; m++) {
      const ka = pKeys[pStart[q] / 2 + m], kb = pKeys[pStart[q] / 2 + ((m + 1) % n)];
      ids.push(vmap[ka]);
      if (!cand.length) continue;
      const ax = vS[ka], ay = vT[ka], dx = vS[kb] - ax, dy = vT[kb] - ay;
      const L2 = dx * dx + dy * dy;
      if (!(L2 > 0)) continue;
      let on: [number, number][] | null = null;
      for (const key of cand) {
        if (key === ka || key === kb) continue;
        const px = vS[key] - ax, py = vT[key] - ay;
        const u = (px * dx + py * dy) / L2;
        if (u <= 1e-9 || u >= 1 - 1e-9) continue;
        if (Math.abs(px * dy - py * dx) > 1e-7 * Math.sqrt(L2)) continue;
        if (on?.some(([, k]) => k === key)) continue;
        (on ??= []).push([u, key]);
      }
      if (on) for (const [, key] of on.sort((x, y) => x[0] - y[0])) ids.push(vmap[key]);
    }
    const gs = pts[e], gt = pts[e + 1];
    const g = toXYZ(gs, gt);
    const centre = out.addVertex(g[0], g[1], g[2], nodes, gs - i, gt - j);
    for (let k = 0; k < ids.length; k++) out.addFace(centre, ids[k], ids[(k + 1) % ids.length], base + c);
  }
}

/** Point inside (or on) a convex CCW polygon stored as pts[from..to). */
function insideConvex(pts: number[], from: number, to: number, x: number, y: number): boolean {
  const n = (to - from) / 2;
  for (let k = 0; k < n; k++) {
    const ax = pts[from + 2 * k], ay = pts[from + 2 * k + 1];
    const b = (k + 1) % n;
    const bx = pts[from + 2 * b], by = pts[from + 2 * b + 1];
    if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < -1e-9) return false;
  }
  return true;
}

// ------------------------------------------------------------------ ground grid

export interface GroundGridOptions extends GridOptions {
  /** Margin around the model footprint (m). Default: max(5 m, model height). */
  margin?: number;
  /** Ground level (m). Default: the bottom of the bounds. */
  z?: number;
}

/**
 * A flat ground grid of square cells around `bounds` (a box, or geometries
 * to measure). Cells are exactly `cellSize` square; the rectangle is grown
 * symmetrically to a whole number of cells. Normals point up (+Z).
 * If the cell count would pass `maxCells`, the cell size is increased.
 * Each square is drawn as 4 triangles around its centre.
 */
export function groundGrid(bounds: THREE.Box3 | THREE.BufferGeometry[], cellSize: number, options: GroundGridOptions = {}): AnalysisGrid {
  if (!(cellSize > 0)) throw new RangeError("cell size must be > 0");
  const box = Array.isArray(bounds) ? boundsOf(bounds) : bounds;
  if (box.isEmpty()) throw new RangeError("ground grid: empty bounds");
  const maxCells = options.maxCells ?? DEFAULT_MAX_CELLS;
  const margin = options.margin ?? Math.max(5, box.max.z - box.min.z);
  const z = options.z ?? box.min.z;
  const x0 = box.min.x - margin, x1 = box.max.x + margin;
  const y0 = box.min.y - margin, y1 = box.max.y + margin;
  const w = x1 - x0, d = y1 - y0;

  let size = cellSize;
  const cellsFor = (s: number) => Math.max(1, Math.ceil(w / s - 1e-9)) * Math.max(1, Math.ceil(d / s - 1e-9));
  if (cellsFor(size) > maxCells) {
    // First guess from the area, then nudge up until it fits.
    size = Math.max(size, Math.sqrt((w * d) / maxCells));
    while (cellsFor(size) > maxCells) size *= 1.01;
  }
  const nx = Math.max(1, Math.ceil(w / size - 1e-9));
  const ny = Math.max(1, Math.ceil(d / size - 1e-9));
  // Centre the whole-cell rectangle on the requested one.
  const ox = x0 - (nx * size - w) / 2;
  const oy = y0 - (ny * size - d) / 2;
  const out = new GridBuilder();
  const nodeId = (i: number, j: number) => j * (nx + 1) + i;
  out.nodeCount = (nx + 1) * (ny + 1);
  // Node vertices first (vertex index = node index), then one centre per cell.
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const n = nodeId(i, j);
    out.addVertex(ox + i * size, oy + j * size, z, [n, n, n, n], 0, 0);
  }
  const up: [number, number, number] = [0, 0, 1];
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const nodes: [number, number, number, number] = [nodeId(i, j), nodeId(i + 1, j), nodeId(i + 1, j + 1), nodeId(i, j + 1)];
      const c = out.addCell([ox + (i + 0.5) * size, oy + (j + 0.5) * size, z], up, size * size, 0, nodes);
      const m = out.addVertex(ox + (i + 0.5) * size, oy + (j + 0.5) * size, z, nodes, 0.5, 0.5);
      // Counter-clockwise seen from above, so the triangles face +Z.
      for (let k = 0; k < 4; k++) out.addFace(m, nodes[k], nodes[(k + 1) % 4], c);
    }
  }
  return out.finish("ground", { requestedSize: cellSize, size, coarsened: size > cellSize, droppedDegenerate: 0, regions: 1 });
}

// ------------------------------------------------------------------ helpers

/** Bounding box of world-space geometries. */
export function boundsOf(geometries: THREE.BufferGeometry[]): THREE.Box3 {
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  for (const g of geometries) {
    if (!g.getAttribute("position")) continue;
    tmp.setFromBufferAttribute(g.getAttribute("position") as THREE.BufferAttribute);
    box.union(tmp);
  }
  return box;
}

/** Total area of the grid (m2). */
export function gridArea(grid: AnalysisGrid): number {
  let s = 0;
  for (let i = 0; i < grid.count; i++) s += grid.areas[i];
  return s;
}

/** Drawing triangles as a flat list, 9 floats per triangle (face order), e.g. for tests and flat drawing. */
export function gridTriangles(grid: AnalysisGrid): Float32Array {
  const { faces, vertices } = grid;
  const out = new Float32Array(faces.length * 3);
  for (let k = 0; k < faces.length; k++) {
    const v = faces[k];
    out[3 * k] = vertices[3 * v]; out[3 * k + 1] = vertices[3 * v + 1]; out[3 * k + 2] = vertices[3 * v + 2];
  }
  return out;
}

/**
 * A BufferGeometry that draws the grid. Smooth: indexed, shared vertices
 * (set the "value" attribute from gridVertexValues(grid, values, true)).
 * Flat: non-indexed, 3 vertices per triangle, aligned with gridVertexValues(…, false)
 * and with gridVertexColors(grid.triangleCell, …) from colors.ts.
 */
export function gridGeometry(grid: AnalysisGrid, smooth = false): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const nTri = grid.triangleCell.length;
  if (smooth) {
    g.setAttribute("position", new THREE.BufferAttribute(grid.vertices, 3));
    const nrm = new Float32Array(grid.vertices.length);
    for (let t = 0; t < nTri; t++) {
      const c = grid.triangleCell[t];
      for (let k = 0; k < 3; k++) nrm.set(grid.normals.subarray(3 * c, 3 * c + 3), 3 * grid.faces[3 * t + k]);
    }
    g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
    g.setIndex(new THREE.BufferAttribute(grid.faces, 1));
    return g;
  }
  g.setAttribute("position", new THREE.BufferAttribute(gridTriangles(grid), 3));
  const nrm = new Float32Array(nTri * 9);
  for (let t = 0; t < nTri; t++) {
    const c = grid.triangleCell[t];
    for (let v = 0; v < 3; v++) nrm.set(grid.normals.subarray(3 * c, 3 * c + 3), 9 * t + 3 * v);
  }
  g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  return g;
}

/**
 * A copy of the grid with only the cells where keep[i] is true. Drawing
 * triangles of dropped cells go too; the vertex and node arrays are shared
 * (unused entries are harmless).
 */
export function filterGrid(grid: AnalysisGrid, keep: ArrayLike<boolean>): AnalysisGrid {
  const map = new Int32Array(grid.count).fill(-1);
  let n = 0;
  for (let i = 0; i < grid.count; i++) if (keep[i]) map[i] = n++;
  if (n === grid.count) return grid;
  const centroids = new Float32Array(n * 3), normals = new Float32Array(n * 3), areas = new Float32Array(n), source = new Uint32Array(n), cellNodes = new Int32Array(n * 4);
  for (let i = 0; i < grid.count; i++) {
    const j = map[i];
    if (j < 0) continue;
    centroids.set(grid.centroids.subarray(3 * i, 3 * i + 3), 3 * j);
    normals.set(grid.normals.subarray(3 * i, 3 * i + 3), 3 * j);
    cellNodes.set(grid.cellNodes.subarray(4 * i, 4 * i + 4), 4 * j);
    areas[j] = grid.areas[i];
    source[j] = grid.source[i];
  }
  let nt = 0;
  for (let t = 0; t < grid.triangleCell.length; t++) if (map[grid.triangleCell[t]] >= 0) nt++;
  const faces = new Uint32Array(nt * 3), triangleCell = new Uint32Array(nt);
  let k = 0;
  for (let t = 0; t < grid.triangleCell.length; t++) {
    const j = map[grid.triangleCell[t]];
    if (j < 0) continue;
    faces.set(grid.faces.subarray(3 * t, 3 * t + 3), 3 * k);
    triangleCell[k++] = j;
  }
  return { ...grid, count: n, centroids, normals, areas, source, cellNodes, faces, triangleCell };
}
