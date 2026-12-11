/**
 * Solar access (urban track U5): vertical sky component and solar envelopes.
 *
 * VERTICAL SKY COMPONENT (BRE 209, 3rd ed. 2022, Appendix A; Littlefair):
 * the illuminance a vertical (or any) window plane receives directly from a
 * CIE standard overcast sky, as a share of the illuminance an unobstructed
 * horizontal plane receives from the whole sky. CIE overcast luminance
 * L(γ) = Lz (1 + 2 sin γ) / 3 (Moon & Spencer 1942, CIE S 011), so the
 * unobstructed horizontal illuminance is (7/9) π Lz and
 *   VSC = Σ visible dirs  (1 + 2 sin γ)/3 · cos i · ΔΩ  /  (7π/9).
 * With the equal-solid-angle hemisphere of svf.ts (ΔΩ = 2π/N) each direction
 * weighs (1 + 2 z)/3 · 18 / (7 N), and the integrator applies cos i. An
 * unobstructed vertical window gets (π/6 + 4/9) · 9/(7π) = 39.6 %, the
 * figure BRE 209 quotes; an unobstructed roof light 100 %.
 *
 * SOLAR ENVELOPES (Knowles 1981; Capeluto & Shaviv 2001):
 *  - Rights envelope (upper bound): the tallest building on the site that
 *    casts no shadow on the protected surfaces at any of the given sun
 *    positions. For a site point p and a sun vector s with altitude α and
 *    horizontal direction u, a mass of height h at p shades every point q
 *    on the horizontal half-line p − d·u (d > 0) that lies below the ray,
 *    so h(p) ≤ q_z + d · tan α for every protected q on that half-line;
 *    the envelope is the minimum over q and s.
 *  - Collection envelope (lower bound): the lowest height at p from which
 *    the sun is seen at every given sun position over the obstacles: for
 *    obstacle points q on p + d·u, h(p) ≥ q_z − d · tan α; maximum over q, s.
 *  The half-line meets each triangle in a segment (or not at all); along
 *  the segment q_z ± d tan α is linear, so its extreme is at an end. The
 *  result is exact for the given triangles and sun vectors: no rays, no
 *  sampling of the protected surfaces.
 *
 *  Conservative choices (stated on the Methods page): a protected surface is
 *  protected at every listed sun position, even when existing buildings
 *  already shade it or it faces away from the sun (imported normals are not
 *  reliable enough to decide that). The envelope can therefore be lower than
 *  strictly necessary, never higher.
 */
import type { AnalysisGrid } from "../analysis/grid";
import type { SunHoursPool } from "../analysis/pool";
import { hemisphereDirections, SVF_RAYS } from "./svf";

// ---------------------------------------------------------------- VSC

/** Per-direction weights for the radiation integrator (which applies cos i): (1 + 2 z)/3 · 18 / (7 N). */
export function vscWeights(dirs: { count: number; vectors: Float32Array }): Float64Array {
  const n = dirs.count, w = new Float64Array(n);
  for (let i = 0; i < n; i++) w[i] = ((1 + 2 * dirs.vectors[3 * i + 2]) / 3) * (18 / (7 * n));
  return w;
}

/** The unobstructed VSC of a vertical window, (π/6 + 4/9)·9/(7π) = 0.3962. */
export const VSC_OPEN_VERTICAL = (Math.PI / 6 + 4 / 9) * 9 / (7 * Math.PI);

export interface VscRunInput {
  pool: SunHoursPool;
  grids: AnalysisGrid[];
  north: number;
  rays?: number;
  offset?: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/** VSC (0–1) per cell, on the side the cell's normal faces (window cells must face outwards). */
export async function runVsc(input: VscRunInput): Promise<Float32Array[]> {
  const dirs = hemisphereDirections(input.rays ?? SVF_RAYS, input.north);
  const vals = vscWeights(dirs);
  const total = input.grids.reduce((a, g) => a + g.count, 0);
  let doneBefore = 0;
  const out: Float32Array[] = [];
  for (const g of input.grids) {
    const bits = await input.pool.runVisibility({ points: g.centroids, normals: g.normals, dirs, twoSided: false, offset: input.offset },
      { signal: input.signal, onProgress: (f) => input.onProgress?.((doneBefore + f * g.count) / Math.max(1, total)) });
    const [v] = await input.pool.call<Float32Array[]>("integrate", { bits: [bits], normals: [g.normals], twoSided: [false], dirs, vals, scale: 1 },
      { signal: input.signal, transfer: [bits.buffer] });
    out.push(v);
    doneBefore += g.count;
  }
  return out;
}

// ---------------------------------------------------------------- site lattice

export interface SiteLattice {
  /** Lattice points inside the site, xy interleaved. */
  points: Float64Array;
  count: number;
  /** Lattice size and origin: point (i, j) is at (x0 + i·spacing, y0 + j·spacing); index[j·nx + i] = point number or −1. */
  nx: number;
  ny: number;
  x0: number;
  y0: number;
  spacing: number;
  index: Int32Array;
}

/** Even–odd point in polygon (xy pairs, either winding). */
export function insidePolygon(x: number, y: number, poly: ArrayLike<number>): boolean {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[2 * i], yi = poly[2 * i + 1], xj = poly[2 * j], yj = poly[2 * j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Regular lattice over the site polygon's bounding box, keeping the points inside the polygon. */
export function siteLattice(polygon: ArrayLike<number>, spacing: number, maxPoints = 250_000): SiteLattice {
  if (!(spacing > 0)) throw new Error("spacing must be > 0");
  if (polygon.length < 6) throw new Error("the site needs at least 3 corners");
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < polygon.length; i += 2) {
    minX = Math.min(minX, polygon[i]); maxX = Math.max(maxX, polygon[i]);
    minY = Math.min(minY, polygon[i + 1]); maxY = Math.max(maxY, polygon[i + 1]);
  }
  // Points at cell centres, so a site edge never sits exactly on a row.
  const nx = Math.max(1, Math.ceil((maxX - minX) / spacing)), ny = Math.max(1, Math.ceil((maxY - minY) / spacing));
  if (nx * ny > maxPoints) throw new Error(`site lattice of ${nx * ny} points exceeds ${maxPoints}; use a larger spacing`);
  const x0 = minX + spacing / 2, y0 = minY + spacing / 2;
  const index = new Int32Array(nx * ny).fill(-1);
  const pts: number[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const x = x0 + i * spacing, y = y0 + j * spacing;
    if (!insidePolygon(x, y, polygon)) continue;
    index[j * nx + i] = pts.length / 2;
    pts.push(x, y);
  }
  return { points: Float64Array.from(pts), count: pts.length / 2, nx, ny, x0, y0, spacing, index };
}

// ---------------------------------------------------------------- envelope kernel

export interface EnvelopeSetup {
  key: number;
  /** Sun vectors towards the sun, model axes (z up), xyz interleaved; only those above minAltitude are used. */
  suns: Float32Array;
  /** Protected triangles (rights), 9 floats each. */
  protectedTris: Float32Array;
  /** Obstacle triangles (collection), 9 floats each. */
  obstacleTris: Float32Array;
  /** y-extent (in each sun's frame) of the points that will be asked, to bin the triangles: the site's xy bounds. */
  siteBounds: [number, number, number, number];
  /** Bin width (m) for the triangle lists; the lattice spacing is a good choice. */
  binWidth: number;
  /**
   * Absolute heights outside which a constraint changes nothing (the run clips to them):
   * rights above zTop (the height cap) and collection below zFloor (the ground). Triangles
   * that can only give such constraints are dropped before binning. Omit for no pruning.
   */
  zTop?: number;
  zFloor?: number;
}

export interface SunFrame {
  ux: number; uy: number; tanAlt: number;
  /** Triangles rotated into the frame (x' along u, y' across), 9 floats each: x', y', z per vertex. */
  rTri: Float64Array; oTri: Float64Array;
  /** CSR bins over y' for each set. */
  yMin: number; bins: number; binWidth: number;
  rStart: Uint32Array; rList: Uint32Array;
  oStart: Uint32Array; oList: Uint32Array;
}

function rotate(tris: Float32Array, ux: number, uy: number): Float64Array {
  const out = new Float64Array(tris.length);
  for (let i = 0; i < tris.length; i += 3) {
    const x = tris[i], y = tris[i + 1];
    out[i] = ux * x + uy * y; // along the sun's horizontal direction
    out[i + 1] = -uy * x + ux * y; // across it
    out[i + 2] = tris[i + 2];
  }
  return out;
}

function binTriangles(t: Float64Array, yMin: number, bins: number, w: number, keep: (k: number) => boolean): { start: Uint32Array; list: Uint32Array } {
  const n = t.length / 9;
  const lo = new Int32Array(n), hi = new Int32Array(n);
  const count = new Uint32Array(bins + 1);
  for (let k = 0; k < n; k++) {
    if (!keep(k)) { lo[k] = 1; hi[k] = 0; continue; }
    const a = t[9 * k + 1], b = t[9 * k + 4], c = t[9 * k + 7];
    const y0 = Math.min(a, b, c), y1 = Math.max(a, b, c);
    let i0 = Math.floor((y0 - yMin) / w), i1 = Math.floor((y1 - yMin) / w);
    if (i1 < 0 || i0 >= bins) { lo[k] = 1; hi[k] = 0; continue; }
    i0 = Math.max(0, i0); i1 = Math.min(bins - 1, i1);
    lo[k] = i0; hi[k] = i1;
    for (let i = i0; i <= i1; i++) count[i + 1]++;
  }
  for (let i = 0; i < bins; i++) count[i + 1] += count[i];
  const list = new Uint32Array(count[bins]);
  const fill = count.slice(0, bins);
  for (let k = 0; k < n; k++) for (let i = lo[k]; i <= hi[k]; i++) list[fill[i]++] = k;
  return { start: count, list };
}

/** Per-sun frames (rotated and binned triangles); built once per worker per run. */
export function envelopeFrames(s: EnvelopeSetup): SunFrame[] {
  const frames: SunFrame[] = [];
  const [minX, minY, maxX, maxY] = s.siteBounds;
  for (let k = 0; k < s.suns.length; k += 3) {
    const sx = s.suns[k], sy = s.suns[k + 1], sz = s.suns[k + 2];
    const hl = Math.hypot(sx, sy);
    if (!(sz > 0) || hl < 1e-9) continue; // sun at the zenith shades nothing beside the mass: no constraint
    const ux = sx / hl, uy = sy / hl, tanAlt = sz / hl;
    // x' and y' range of the site: the corners of its bounding box.
    let yMin = Infinity, yMax = -Infinity, xMin = Infinity, xMax = -Infinity;
    for (const [x, y] of [[minX, minY], [maxX, minY], [minX, maxY], [maxX, maxY]]) {
      const yp = -uy * x + ux * y, xp = ux * x + uy * y;
      yMin = Math.min(yMin, yp); yMax = Math.max(yMax, yp);
      xMin = Math.min(xMin, xp); xMax = Math.max(xMax, xp);
    }
    const w = s.binWidth;
    yMin -= w; // margin so points on the edge are inside a bin
    const bins = Math.max(1, Math.ceil((yMax + w - yMin) / w));
    const rTri = rotate(s.protectedTris, ux, uy), oTri = rotate(s.obstacleTris, ux, uy);
    const top = s.zTop ?? Infinity, floor = s.zFloor ?? -Infinity;
    const ext = (t: Float64Array, k: number) => {
      const o = 9 * k;
      return {
        x0: Math.min(t[o], t[o + 3], t[o + 6]), x1: Math.max(t[o], t[o + 3], t[o + 6]),
        z0: Math.min(t[o + 2], t[o + 5], t[o + 8]), z1: Math.max(t[o + 2], t[o + 5], t[o + 8]),
      };
    };
    // Rights: a protected triangle constrains only from behind the site points (x' < px), and
    // only below zTop: its lowest bound is z0 + (xMin − x1)·tanα at the nearest site point.
    const keepR = (k: number) => {
      const e = ext(rTri, k);
      return e.x0 < xMax && e.z0 + Math.max(0, xMin - e.x1) * tanAlt < top;
    };
    // Collection: an obstacle constrains only in front (x' > px), and only above zFloor.
    const keepO = (k: number) => {
      const e = ext(oTri, k);
      return e.x1 > xMin && e.z1 - Math.max(0, e.x0 - xMax) * tanAlt > floor;
    };
    const r = binTriangles(rTri, yMin, bins, w, keepR), o = binTriangles(oTri, yMin, bins, w, keepO);
    frames.push({ ux, uy, tanAlt, rTri, oTri, yMin, bins, binWidth: w, rStart: r.start, rList: r.list, oStart: o.start, oList: o.list });
  }
  return frames;
}

/**
 * Intersection of triangle k (rotated, 9 floats at t[9k]) with the vertical plane y' = py.
 * Writes the segment ends (x', z) into seg and returns true when there is one.
 */
function sliceTriangle(t: Float64Array, k: number, py: number, seg: Float64Array): boolean {
  let m = 0;
  const o = 9 * k;
  for (let e = 0; e < 3; e++) {
    const a = o + 3 * e, b = o + 3 * ((e + 1) % 3);
    const ya = t[a + 1] - py, yb = t[b + 1] - py;
    if (ya === 0 && yb === 0) {
      // Edge lies in the plane: both ends are on the slice.
      if (m < 4) { seg[2 * m] = t[a]; seg[2 * m + 1] = t[a + 2]; m++; }
      if (m < 4) { seg[2 * m] = t[b]; seg[2 * m + 1] = t[b + 2]; m++; }
      continue;
    }
    if ((ya <= 0 && yb > 0) || (ya > 0 && yb <= 0) || (ya < 0 && yb >= 0) || (ya >= 0 && yb < 0)) {
      if (ya === yb) continue;
      const f = ya / (ya - yb);
      if (m < 4) { seg[2 * m] = t[a] + f * (t[b] - t[a]); seg[2 * m + 1] = t[a + 2] + f * (t[b + 2] - t[a + 2]); m++; }
    }
  }
  if (m === 0) return false;
  // Reduce to the two ends of the segment (all points are collinear): the lexicographic
  // minimum and maximum by (x', z), so a vertical slice (wall facing the sun) keeps its z extent.
  const less = (i: number, j: number) => seg[2 * i] < seg[2 * j] || (seg[2 * i] === seg[2 * j] && seg[2 * i + 1] < seg[2 * j + 1]);
  let i0 = 0, i1 = 0;
  for (let i = 1; i < m; i++) {
    if (less(i, i0)) i0 = i;
    if (less(i1, i)) i1 = i;
  }
  const xa = seg[2 * i0], za = seg[2 * i0 + 1], xb = seg[2 * i1], zb = seg[2 * i1 + 1];
  seg[0] = xa; seg[1] = za; seg[2] = xb; seg[3] = zb;
  return true;
}

export interface EnvelopeChunkResult {
  /** Rights envelope height (absolute z) per point; +Infinity where no protected surface constrains it. */
  rights: Float64Array;
  /** Index (into the used sun list) of the sun position that sets the rights height; −1 when unconstrained. */
  rightsSun: Int32Array;
  /** Collection envelope height (absolute z); −Infinity where no obstacle constrains it. */
  collection: Float64Array;
  collectionSun: Int32Array;
}

/** Both envelopes at the given points (xy interleaved). */
export function envelopeAt(frames: SunFrame[], points: Float64Array): EnvelopeChunkResult {
  const n = points.length / 2;
  const rights = new Float64Array(n).fill(Infinity), collection = new Float64Array(n).fill(-Infinity);
  const rightsSun = new Int32Array(n).fill(-1), collectionSun = new Int32Array(n).fill(-1);
  const seg = new Float64Array(8);
  frames.forEach((f, si) => {
    for (let p = 0; p < n; p++) {
      const x = points[2 * p], y = points[2 * p + 1];
      const px = f.ux * x + f.uy * y, py = -f.uy * x + f.ux * y;
      const bin = Math.floor((py - f.yMin) / f.binWidth);
      if (bin < 0 || bin >= f.bins) continue;
      // Rights: protected q behind p (x' < px, d = px − x'), h ≤ z + d tanα.
      for (let i = f.rStart[bin]; i < f.rStart[bin + 1]; i++) {
        if (!sliceTriangle(f.rTri, f.rList[i], py, seg)) continue;
        let xa = seg[0], za = seg[1], xb = seg[2], zb = seg[3];
        if (xa > px) continue; // whole slice in front of p
        if (xb > px) { zb = za + ((px - xa) / (xb - xa)) * (zb - za); xb = px; }
        const h = Math.min(za + (px - xa) * f.tanAlt, zb + (px - xb) * f.tanAlt);
        if (h < rights[p]) { rights[p] = h; rightsSun[p] = si; }
      }
      // Collection: obstacle q in front of p (x' > px, d = x' − px), h ≥ z − d tanα.
      for (let i = f.oStart[bin]; i < f.oStart[bin + 1]; i++) {
        if (!sliceTriangle(f.oTri, f.oList[i], py, seg)) continue;
        let xa = seg[0], za = seg[1];
        const xb = seg[2], zb = seg[3];
        if (xb < px) continue; // whole slice behind p
        if (xa < px) { za = za + ((px - xa) / (xb - xa)) * (zb - za); xa = px; }
        const h = Math.max(za - (xa - px) * f.tanAlt, zb - (xb - px) * f.tanAlt);
        if (h > collection[p]) { collection[p] = h; collectionSun[p] = si; }
      }
    }
  });
  return { rights, rightsSun, collection, collectionSun };
}

/** Indices (into the setup's sun list) of the suns envelopeFrames keeps, in frame order. */
export function usedSunIndices(suns: Float32Array): number[] {
  const out: number[] = [];
  for (let k = 0; k < suns.length; k += 3) if (suns[k + 2] > 0 && Math.hypot(suns[k], suns[k + 1]) >= 1e-9) out.push(k / 3);
  return out;
}

// ---------------------------------------------------------------- run on the pool

export interface EnvelopeRunInput {
  pool: SunHoursPool;
  /** Site boundary, xy pairs (model axes). */
  polygon: ArrayLike<number>;
  spacing: number;
  /** Ground level of the site (m); heights are reported above it. */
  baseZ: number;
  /** Sun vectors (towards the sun, model axes) of the protected period. */
  suns: Float32Array;
  protectedTris: Float32Array;
  obstacleTris: Float32Array;
  /** Height cap above baseZ where no protected surface constrains the site (zoning limit), m. */
  maxHeight: number;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

export interface EnvelopeResult {
  lattice: SiteLattice;
  /** Heights above baseZ per lattice point: rights clipped to [0, maxHeight]; collection clipped to [0, maxHeight]. */
  rights: Float32Array;
  collection: Float32Array;
  /** Hour-sample index (into the input suns) that sets each point; −1 when the cap or the ground sets it. */
  rightsSun: Int32Array;
  collectionSun: Int32Array;
  /** Rights point not constrained by any protected surface (height = cap). */
  rightsFree: Uint8Array;
  /** Volumes (m³) of the rights envelope and of the band between collection and rights (where rights ≥ collection). */
  rightsVolume: number;
  bandVolume: number;
  /** Lattice points where the collection height exceeds the rights height (no height both gets and gives sun). */
  conflicts: number;
}

let envelopeKey = 1;

export async function runEnvelope(input: EnvelopeRunInput): Promise<EnvelopeResult> {
  const lattice = siteLattice(input.polygon, input.spacing);
  const n = lattice.count;
  const xs: number[] = [], ys: number[] = [];
  for (let i = 0; i < input.polygon.length; i += 2) { xs.push(input.polygon[i]); ys.push(input.polygon[i + 1]); }
  const setup: EnvelopeSetup = {
    key: envelopeKey++, suns: input.suns, protectedTris: input.protectedTris, obstacleTris: input.obstacleTris,
    siteBounds: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], binWidth: input.spacing,
    zTop: input.baseZ + input.maxHeight, zFloor: input.baseZ,
  };
  const CHUNK = 2048;
  const chunks: { args: unknown; transfer?: Transferable[] }[] = [];
  for (let s = 0; s < n; s += CHUNK) {
    const pts = lattice.points.slice(2 * s, 2 * Math.min(n, s + CHUNK));
    chunks.push({ args: { key: setup.key, points: pts }, transfer: [pts.buffer] });
  }
  const parts = await input.pool.mapChunks<EnvelopeChunkResult>({ fn: "envelopeSetup", args: setup }, "envelopeChunk", chunks,
    { signal: input.signal, onProgress: input.onProgress });
  const used = usedSunIndices(input.suns);
  const rights = new Float32Array(n), collection = new Float32Array(n);
  const rightsSun = new Int32Array(n), collectionSun = new Int32Array(n), rightsFree = new Uint8Array(n);
  let p = 0;
  for (const part of parts) {
    for (let i = 0; i < part.rights.length; i++, p++) {
      const r = part.rights[i] - input.baseZ;
      rightsFree[p] = Number.isFinite(part.rights[i]) ? 0 : 1;
      rights[p] = Math.min(input.maxHeight, Math.max(0, r));
      rightsSun[p] = rightsFree[p] || r >= input.maxHeight || r <= 0 ? -1 : used[part.rightsSun[i]];
      const c = part.collection[i] - input.baseZ;
      collection[p] = Math.min(input.maxHeight, Math.max(0, c));
      collectionSun[p] = c <= 0 || !Number.isFinite(c) || c >= input.maxHeight ? -1 : used[part.collectionSun[i]];
    }
  }
  const area = input.spacing * input.spacing;
  let rightsVolume = 0, bandVolume = 0, conflicts = 0;
  for (let i = 0; i < n; i++) {
    rightsVolume += rights[i] * area;
    if (rights[i] >= collection[i]) bandVolume += (rights[i] - collection[i]) * area;
    else conflicts++;
  }
  return { lattice, rights, collection, rightsSun, collectionSun, rightsFree, rightsVolume, bandVolume, conflicts };
}
