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
 * Imported normals are not reliable (flipped faces are common), so by
 * default both faces of a cell are tested and the face that receives more
 * of the sky is reported, as for SVF and PV (the inner face of a closed
 * building sees nothing). `side: "normal"` trusts the normals instead.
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
 *
 *  CELLS (what runEnvelope reports). A result is a height per lattice cell
 *  (the square of side `spacing` centred on each lattice point) and a volume,
 *  i.e. a massing. A mass filling a cell shades along the half-lines of every
 *  point of the cell, not only of its centre, so the per-cell height is the
 *  minimum (rights) or maximum (collection) of the pointwise height over the
 *  whole square. In each sun's frame the set of protected points a cell can
 *  shade is the cell itself (d = 0) plus, behind each of its (at most two)
 *  edges that face away from the sun, the strip swept back along −u from
 *  that edge, where d is the distance from the point to the edge along u, a
 *  linear function. Each protected triangle is clipped to those (at most
 *  three) convex regions; on each one the bound is linear, so its extreme
 *  is at a vertex of the clipped polygon. The result is exact for the cell,
 *  for the given triangles and sun vectors: no rays, no sampling, and a
 *  protected window narrower than the lattice spacing is still caught.
 *  With cellSize 0 the same code gives the exact value on the half-line of
 *  the point itself (the slice of each triangle by the vertical plane
 *  through p along u, including a triangle that lies in that plane).
 *
 *  POLICY (state the one used on the Methods page):
 *  - Default: a protected surface is protected at every counted sun
 *    position, even when existing buildings already shade it or it faces
 *    away from the sun. Adding constraints can only lower a minimum, so the
 *    rights envelope is then never higher than needed for the given surfaces
 *    and suns; it may be lower than strictly necessary.
 *  - Suns: only suns at or above `minAltitude` (default 10°) count, and
 *    optionally only those within ± `cutoff.hours` of apparent solar noon.
 *    Knowles (1981) and its regulatory use rely on cut-off times (Boulder:
 *    10:00–14:00 solar time on 21 December, i.e. ±2 h); without one, a sun at
 *    1–2° gives tan α ≈ 0.02–0.03 and the envelope collapses to the height of
 *    the protected surfaces along shadows 30–60 times longer than the mass is
 *    tall. 10° is the low end of the 10–15° the solar access review
 *    recommends; pass minAltitude 0 to protect every given position.
 *  - Shadow fence (Knowles; Boulder 12/25 ft): `fenceHeight` protects the
 *    protected surfaces only from that height above them, and
 *    `fenceTriangles` turns a property line into protected segments at a
 *    given height.
 *  - Facing (optional): `sunFacingOnly` drops a protected triangle for the
 *    suns its face cannot see; `southFacing` keeps only faces within a given
 *    angle (BRE 209: 90°) of due south, plus horizontal faces. Both use
 *    `protectedNormals` when given, else the triangles' winding, which is
 *    only as reliable as the imported model: pass oriented normals.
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
  /**
   * Which face of each cell is the window. "auto" (default): both faces are tested and the
   * one that receives more of the sky counts, so flipped imported normals do no harm (the
   * inner face of a closed building sees nothing). "normal": the face the normal points to.
   */
  side?: "auto" | "normal";
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/** VSC (0–1) per cell, on the face that sees more sky (or the normal's face with side "normal"). */
export async function runVsc(input: VscRunInput): Promise<Float32Array[]> {
  const dirs = hemisphereDirections(input.rays ?? SVF_RAYS, input.north);
  const vals = vscWeights(dirs);
  const twoSided = (input.side ?? "auto") === "auto";
  const total = input.grids.reduce((a, g) => a + g.count, 0);
  let doneBefore = 0;
  const out: Float32Array[] = [];
  for (const g of input.grids) {
    const bits = await input.pool.runVisibility({ points: g.centroids, normals: g.normals, dirs, twoSided, offset: input.offset },
      { signal: input.signal, onProgress: (f) => input.onProgress?.((doneBefore + f * g.count) / Math.max(1, total)) });
    const [v] = await input.pool.call<Float32Array[]>("integrate", { bits: [bits], normals: [g.normals], twoSided: [twoSided], dirs, vals, scale: 1 },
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

/** Most lattice points (inside the site) siteLattice and runEnvelope accept by default. */
export const ENVELOPE_MAX_POINTS = 250_000;

/** Largest lattice bounding box (cells) siteLattice accepts, as a multiple of maxPoints (the index array is bbox-sized). */
const BBOX_FACTOR = 16;

/**
 * Regular lattice over the site polygon's bounding box, keeping the points inside the polygon
 * (even–odd rule over the outer ring and any `holes`, e.g. courtyards; holes must lie inside it).
 * Scanline fill: per row the edge crossings are computed once and sorted, so the cost is
 * O(vertices · log + rows · active edges + points), not O(points · vertices). `maxPoints` caps the points inside.
 */
export function siteLattice(polygon: ArrayLike<number>, spacing: number, maxPoints = ENVELOPE_MAX_POINTS, holes: ArrayLike<number>[] = []): SiteLattice {
  const sc = scanSite(polygon, spacing, holes);
  const { nx, ny, x0, y0, eachInside } = sc;
  if (nx * ny > BBOX_FACTOR * maxPoints) throw new Error(`site lattice bounding box of ${nx * ny} points exceeds ${BBOX_FACTOR * maxPoints}; use a larger spacing`);
  let count = 0;
  eachInside(() => { count++; });
  if (count > maxPoints) throw new Error(`site lattice of ${count} points exceeds ${maxPoints}; use a larger spacing`);
  const index = new Int32Array(nx * ny).fill(-1);
  const points = new Float64Array(2 * count);
  let p = 0;
  eachInside((i, j, x, y) => { index[j * nx + i] = p; points[2 * p] = x; points[2 * p + 1] = y; p++; });
  return { points, count, nx, ny, x0, y0, spacing, index };
}

/**
 * Largest spacing needed (from `spacing` up) for siteLattice to accept the site: under maxPoints inside
 * the polygon and under its bounding-box limit. Counts the points inside (not the bounding box), so a
 * thin diagonal site is not coarsened needlessly.
 */
export function fitLatticeSpacing(polygon: ArrayLike<number>, spacing: number, maxPoints = ENVELOPE_MAX_POINTS, holes: ArrayLike<number>[] = []): { spacing: number; coarsened: boolean } {
  let s = spacing;
  for (let it = 0; it < 60; it++) {
    const sc = scanSite(polygon, s, holes);
    const box = sc.nx * sc.ny;
    if (box > BBOX_FACTOR * maxPoints) { s *= Math.max(1.01, Math.sqrt(box / (BBOX_FACTOR * maxPoints)) * 1.01); continue; }
    let count = 0;
    sc.eachInside(() => { count++; });
    if (count <= maxPoints) break;
    s *= Math.max(1.01, Math.sqrt(count / maxPoints) * 1.005);
  }
  if (s === spacing) return { spacing, coarsened: false };
  // Rounded up to cm; rounding up only lowers the count.
  return { spacing: Math.ceil(s * 100) / 100, coarsened: true };
}

/** The lattice's size and a scanline walk over its points inside the site (siteLattice). */
function scanSite(polygon: ArrayLike<number>, spacing: number, holes: ArrayLike<number>[]) {
  if (!(spacing > 0)) throw new Error("spacing must be > 0");
  if (polygon.length < 6) throw new Error("the site needs at least 3 corners");
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < polygon.length; i += 2) {
    minX = Math.min(minX, polygon[i]); maxX = Math.max(maxX, polygon[i]);
    minY = Math.min(minY, polygon[i + 1]); maxY = Math.max(maxY, polygon[i + 1]);
  }
  if (!Number.isFinite(minX + minY + maxX + maxY)) throw new Error("the site polygon has non-finite coordinates");
  // Points at cell centres, so a site edge never sits exactly on a row.
  const nx = Math.max(1, Math.ceil((maxX - minX) / spacing)), ny = Math.max(1, Math.ceil((maxY - minY) / spacing));
  const x0 = minX + spacing / 2, y0 = minY + spacing / 2;
  // Edges (current vertex i, previous vertex j, as insidePolygon), sorted by their lower y; rows are
  // swept upwards with an active list, so a row only looks at the edges that span it.
  const rings = [polygon, ...holes];
  let ne = 0;
  for (const r of rings) ne += Math.floor(r.length / 2);
  const ed = new Float64Array(4 * ne), eLo = new Float64Array(ne), eHi = new Float64Array(ne);
  let m0 = 0;
  for (const poly of rings) {
    const n = Math.floor(poly.length / 2);
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const yi = poly[2 * i + 1], yj = poly[2 * j + 1];
      if (!(yi !== yj)) continue; // horizontal (or NaN): never crosses a row
      ed[4 * m0] = poly[2 * i]; ed[4 * m0 + 1] = yi; ed[4 * m0 + 2] = poly[2 * j]; ed[4 * m0 + 3] = yj;
      eLo[m0] = Math.min(yi, yj); eHi[m0] = Math.max(yi, yj);
      m0++;
    }
  }
  const order = Array.from({ length: m0 }, (_, k) => k).sort((a, b) => eLo[a] - eLo[b] || a - b);
  const xs = new Float64Array(m0), active = new Int32Array(m0);
  // Inside (even–odd, as insidePolygon: x < crossing toggles) ⇔ an odd number of crossings ≤ x
  // (the count per row is even) ⇔ xs[2k] ≤ x < xs[2k+1] for some k.
  const eachInside = (cb: (i: number, j: number, x: number, y: number) => void) => {
    let next = 0, na = 0;
    for (let j = 0; j < ny; j++) {
      const y = y0 + j * spacing;
      while (next < m0 && eLo[order[next]] <= y) active[na++] = order[next++];
      // An edge crosses the row when (yi > y) !== (yj > y), i.e. lo ≤ y < hi; rows only go up, so drop hi ≤ y for good.
      let m = 0, keep = 0;
      for (let a = 0; a < na; a++) {
        const k = active[a];
        if (eHi[k] <= y) continue;
        active[keep++] = k;
        const xi = ed[4 * k], yi = ed[4 * k + 1], xj = ed[4 * k + 2], yj = ed[4 * k + 3];
        xs[m++] = ((xj - xi) * (y - yi)) / (yj - yi) + xi;
      }
      na = keep;
      xs.subarray(0, m).sort();
      for (let k = 0; k + 1 < m; k += 2) {
        const a = xs[k], b = xs[k + 1];
        let i = Math.max(0, Math.floor((a - x0) / spacing) - 1);
        while (i < nx && x0 + i * spacing < a) i++;
        for (; i < nx; i++) {
          const x = x0 + i * spacing;
          if (!(x < b)) break;
          cb(i, j, x, y);
        }
      }
    }
  };
  return { nx, ny, x0, y0, eachInside };
}

// ---------------------------------------------------------------- which suns count

/** Default lowest sun altitude (deg) of the solar envelopes; see the module comment. */
export const ENVELOPE_MIN_ALTITUDE = 10;

export interface SunFilter {
  /** Lowest sun altitude (deg) that counts. Default ENVELOPE_MIN_ALTITUDE (10°); 0 keeps every sun above the horizon. */
  minAltitude?: number;
  /**
   * Keep only suns within ± hours of apparent solar noon (Knowles' cut-off times; Boulder: 2).
   * The hour angle is computed from the sun vector, so the site latitude and the model's north
   * angle (counter-clockwise from model +Y to true north, deg) are needed.
   */
  cutoff?: { hours: number; latitude: number; north: number };
}

/**
 * Hours from apparent solar noon (negative in the morning) of a sun vector in model axes:
 * hour angle H = atan2(−E, U cos φ − N sin φ) with E, N, U the east, north and up components.
 */
export function hoursFromSolarNoon(sx: number, sy: number, sz: number, latitude: number, north: number): number {
  const a = (north * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const e = sx * c + sy * s, n = -sx * s + sy * c; // inverse of toModelAxes
  const phi = (latitude * Math.PI) / 180;
  return (Math.atan2(-e, sz * Math.cos(phi) - n * Math.sin(phi)) * 12) / Math.PI;
}

/**
 * The one predicate for "this sun counts" (envelope frames and reported sun indices both use it,
 * so indices never shift): finite, above the horizon, not at the zenith (a zenith sun shades
 * nothing beside the mass), at or above minAltitude, and inside the cut-off hours if given.
 */
export function isUsableSun(sx: number, sy: number, sz: number, filter: SunFilter = {}): boolean {
  if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sz)) return false;
  const hl = Math.hypot(sx, sy);
  if (!(sz > 0) || hl < 1e-9) return false;
  const minAlt = filter.minAltitude ?? ENVELOPE_MIN_ALTITUDE;
  if ((Math.atan2(sz, hl) * 180) / Math.PI < minAlt) return false;
  const cut = filter.cutoff;
  if (cut && !(Math.abs(hoursFromSolarNoon(sx, sy, sz, cut.latitude, cut.north)) <= cut.hours)) return false;
  return true;
}

/** Indices (into the sun list) of the suns that count, in order: the envelope frames are built for exactly these. */
export function usedSunIndices(suns: Float32Array, filter: SunFilter = {}): number[] {
  const out: number[] = [];
  for (let k = 0; k + 2 < suns.length; k += 3) if (isUsableSun(suns[k], suns[k + 1], suns[k + 2], filter)) out.push(k / 3);
  return out;
}

// ---------------------------------------------------------------- envelope kernel

export interface EnvelopeSetup extends SunFilter {
  key: number;
  /** Sun vectors towards the sun, model axes (z up), xyz interleaved; only those passing isUsableSun are used. */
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
  /**
   * Side (m) of the square cell centred on each asked point. > 0: each height holds for the
   * whole cell (runEnvelope passes the lattice spacing). 0 (default): exact at the point only.
   */
  cellSize?: number;
  /** Shadow fence: protected surfaces may be shaded up to this height (m) above them. Default 0. */
  fenceHeight?: number;
  /** Outward normal per protected triangle (3 floats each) for the facing filters; default: the triangles' winding. */
  protectedNormals?: Float32Array;
  /** A protected triangle constrains only at suns its face can see (normal · sun > 0). Default false. */
  sunFacingOnly?: boolean;
  /**
   * Keep only protected triangles facing within maxAngle (deg, default 90: BRE 209 sunlight) of due
   * south, plus near-horizontal ones. `north`: counter-clockwise from model +Y to true north (deg).
   */
  southFacing?: { north: number; maxAngle?: number };
}

/**
 * envelopeSetup as sent to a worker. Large triangle arrays go ahead in pieces (envelopePiece, all
 * workers) and the setup names them: `pieces.protectedTris` / `pieces.obstacleTris` are piece-array
 * numbers of the run `key`, and the setup's own arrays are then empty.
 */
export interface EnvelopeSetupMessage extends EnvelopeSetup {
  pieces?: { protectedTris: number; obstacleTris: number };
}

/** One piece of a triangle array for the workers: array `which` of run `key`, `length` floats in all. */
export interface EnvelopePiece { key: number; which: number; length: number; offset: number; data: Float32Array }

/** Largest piece of triangles sent to the workers in one message (bytes). */
export const ENVELOPE_PIECE_BYTES = 4 << 20;
/** Bytes cloned on the UI thread in one task (one piece to every worker): ~1 ms per MB. */
const ENVELOPE_TASK_BYTES = 8 << 20;

export interface SunFrame {
  /** Index of this sun in the setup's sun list. */
  sun: number;
  ux: number; uy: number; tanAlt: number;
  /** The setup's triangle arrays (model axes), shared by every frame: no per-sun copy. */
  rTri: Float32Array; oTri: Float32Array;
  /**
   * Kept triangle indices per bin over y' (across the sun), in a multi-level CSR: level L has
   * bins of width binWidth·2^L starting at levelStart[L]; a triangle sits at the finest level where
   * it spans at most two bins. A point looks at one bin per level, so a triangle is seen once.
   */
  yMin: number; bins: number; binWidth: number;
  levelStart: Int32Array;
  rStart: Uint32Array; rList: Uint32Array;
  oStart: Uint32Array; oList: Uint32Array;
  /** Cell side (m), 0 for exact points; fence height (m). */
  cell: number; fence: number;
}

/** Multi-level bins for one triangle set in one frame. */
function binLevels(n: number, levels: number, levelStart: Int32Array, lo: Int32Array, lvl: Int8Array): { start: Uint32Array; list: Uint32Array } {
  const total = levelStart[levels];
  const count = new Uint32Array(total + 1);
  for (let k = 0; k < n; k++) {
    const L = lvl[k];
    if (L < 0) continue;
    const a = lo[2 * k] >> L, b = lo[2 * k + 1] >> L;
    count[levelStart[L] + a + 1]++;
    if (b !== a) count[levelStart[L] + b + 1]++;
  }
  for (let i = 0; i < total; i++) count[i + 1] += count[i];
  const list = new Uint32Array(count[total]);
  const fill = count.slice(0, total);
  for (let k = 0; k < n; k++) {
    const L = lvl[k];
    if (L < 0) continue;
    const a = lo[2 * k] >> L, b = lo[2 * k + 1] >> L;
    list[fill[levelStart[L] + a]++] = k;
    if (b !== a) list[fill[levelStart[L] + b]++] = k;
  }
  return { start: count, list };
}

/** Per-sun frames (kept triangle indices, binned); built once per worker per run. */
export function envelopeFrames(s: EnvelopeSetup): SunFrame[] {
  const frames: SunFrame[] = [];
  const [minX, minY, maxX, maxY] = s.siteBounds;
  const cell = Math.max(0, s.cellSize ?? 0), fence = s.fenceHeight ?? 0;
  const R = s.protectedTris, O = s.obstacleTris;
  const nR = Math.floor(R.length / 9), nO = Math.floor(O.length / 9);
  const top = s.zTop ?? Infinity, floor = s.zFloor ?? -Infinity;
  // Scratch, reused for every sun: fine-bin range per triangle and its level (−1 = dropped).
  const loR = new Int32Array(2 * nR), lvR = new Int8Array(nR), loO = new Int32Array(2 * nO), lvO = new Int8Array(nO);
  // Normals of the protected triangles, only when a facing filter needs them.
  const normal = (k: number, out: number[]) => {
    if (s.protectedNormals && s.protectedNormals.length >= 3 * nR) {
      out[0] = s.protectedNormals[3 * k]; out[1] = s.protectedNormals[3 * k + 1]; out[2] = s.protectedNormals[3 * k + 2];
      return;
    }
    const o = 9 * k;
    const ax = R[o + 3] - R[o], ay = R[o + 4] - R[o + 1], az = R[o + 5] - R[o + 2];
    const bx = R[o + 6] - R[o], by = R[o + 7] - R[o + 1], bz = R[o + 8] - R[o + 2];
    out[0] = ay * bz - az * by; out[1] = az * bx - ax * bz; out[2] = ax * by - ay * bx;
  };
  let southOk: Uint8Array | null = null;
  const nv = [0, 0, 0];
  if (s.southFacing) {
    southOk = new Uint8Array(nR);
    const a = (s.southFacing.north * Math.PI) / 180;
    const sx = Math.sin(a), sy = -Math.cos(a); // due south in model axes (toModelAxes of [0, −1, 0])
    const cosMax = Math.cos(((s.southFacing.maxAngle ?? 90) * Math.PI) / 180);
    for (let k = 0; k < nR; k++) {
      normal(k, nv);
      const l = Math.hypot(nv[0], nv[1], nv[2]), hn = Math.hypot(nv[0], nv[1]);
      // No facing information (degenerate, e.g. a fence segment) or a near-horizontal face: kept.
      southOk[k] = l === 0 || hn <= 1e-6 * l || (nv[0] * sx + nv[1] * sy) / hn >= cosMax - 1e-12 ? 1 : 0;
    }
  }
  for (const si of usedSunIndices(s.suns, s)) {
    const sx = s.suns[3 * si], sy = s.suns[3 * si + 1], sz = s.suns[3 * si + 2];
    const hl = Math.hypot(sx, sy);
    const ux = sx / hl, uy = sy / hl, tanAlt = sz / hl;
    // Half-extent of a cell along x' and y' (a square of side c projects to c/2·(|ux|+|uy|) on any frame axis).
    const r = (cell / 2) * (Math.abs(ux) + Math.abs(uy));
    // x' and y' range of the site: the corners of its bounding box, widened by the cell.
    let yMin = Infinity, yMax = -Infinity, xMin = Infinity, xMax = -Infinity;
    for (const [x, y] of [[minX, minY], [maxX, minY], [minX, maxY], [maxX, maxY]]) {
      const yp = -uy * x + ux * y, xp = ux * x + uy * y;
      yMin = Math.min(yMin, yp); yMax = Math.max(yMax, yp);
      xMin = Math.min(xMin, xp); xMax = Math.max(xMax, xp);
    }
    xMin -= r; xMax += r;
    const w = s.binWidth;
    yMin -= r + w; // margin so points on the edge are inside a bin
    const bins = Math.max(1, Math.ceil((yMax + r + w - yMin) / w));
    let levels = 1;
    while ((bins - 1) >> (levels - 1) > 0) levels++;
    const levelStart = new Int32Array(levels + 1);
    for (let L = 0; L < levels; L++) levelStart[L + 1] = levelStart[L] + ((bins - 1) >> L) + 1;
    // A triangle is binned over its y' range widened by the cell's half-extent (and a hair, so
    // rounding cannot drop a triangle that touches the cell's strip: the clipping decides exactly).
    const grow = r + 1e-9 * (1 + Math.abs(yMin) + Math.abs(yMax));
    const place = (T: Float32Array, k: number, lo: Int32Array, lv: Int8Array, keep: (x0: number, x1: number, z0: number, z1: number) => boolean) => {
      lv[k] = -1;
      const o = 9 * k;
      let y0 = Infinity, y1 = -Infinity, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let v = 0; v < 9; v += 3) {
        const x = T[o + v], y = T[o + v + 1], z = T[o + v + 2];
        const xp = ux * x + uy * y, yp = -uy * x + ux * y;
        if (yp < y0) y0 = yp; if (yp > y1) y1 = yp;
        if (xp < x0) x0 = xp; if (xp > x1) x1 = xp;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      if (!(y0 <= y1) || !keep(x0, x1, z0, z1)) return; // NaN vertices are dropped
      let i0 = Math.floor((y0 - grow - yMin) / w), i1 = Math.floor((y1 + grow - yMin) / w);
      if (i1 < 0 || i0 >= bins) return;
      i0 = Math.max(0, i0); i1 = Math.min(bins - 1, i1);
      let L = 0;
      while ((i1 >> L) - (i0 >> L) > 1) L++;
      lo[2 * k] = i0; lo[2 * k + 1] = i1; lv[k] = L;
    };
    // Rights: a protected triangle constrains only from behind the cells (x' ≤ their front) and only
    // below zTop: its lowest bound is z0 + fence + (xMin − x1)·tanα at the nearest cell.
    const keepR = (x0: number, x1: number, z0: number) => x0 <= xMax && z0 + fence + Math.max(0, xMin - x1) * tanAlt < top;
    // Collection: an obstacle constrains only in front of the cells, and only above zFloor.
    const keepO = (x0: number, x1: number, _z0: number, z1: number) => x1 >= xMin && z1 - Math.max(0, x0 - xMax) * tanAlt > floor;
    for (let k = 0; k < nR; k++) {
      if (southOk && !southOk[k]) { lvR[k] = -1; continue; }
      if (s.sunFacingOnly) {
        normal(k, nv);
        if (nv[0] !== 0 || nv[1] !== 0 || nv[2] !== 0) {
          if (!(nv[0] * sx + nv[1] * sy + nv[2] * sz > 0)) { lvR[k] = -1; continue; }
        }
      }
      place(R, k, loR, lvR, keepR);
    }
    for (let k = 0; k < nO; k++) place(O, k, loO, lvO, keepO);
    const rb = binLevels(nR, levels, levelStart, loR, lvR), ob = binLevels(nO, levels, levelStart, loO, lvO);
    frames.push({ sun: si, ux, uy, tanAlt, rTri: R, oTri: O, yMin, bins, binWidth: w, levelStart, rStart: rb.start, rList: rb.list, oStart: ob.start, oList: ob.list, cell, fence });
  }
  return frames;
}

/**
 * Upper bound of the memory (bytes) one pool worker holds for an envelope run (envelopeFrames):
 * its own structured-clone copy of the triangle arrays (36 B per triangle), per-run scratch
 * (9 B per triangle), and per counted sun at most two 4-byte indices per kept triangle plus the
 * multi-level bin starts (two sets). Every worker of the pool holds this much at the same time.
 * `siteExtent`: the site's largest bounding-box side or diagonal (m); `binWidth`: the lattice spacing.
 */
export function envelopeMemoryEstimate(a: { protectedTris: number; obstacleTris: number; suns: number; siteExtent: number; binWidth: number }): number {
  const tris = a.protectedTris + a.obstacleTris;
  const bins = Math.ceil((Math.SQRT2 * a.siteExtent) / a.binWidth) + 4;
  const binStarts = 2 * (2 * bins + Math.ceil(Math.log2(bins)) + 2) * 4;
  return tris * (36 + 9) + a.suns * (tris * 8 + binStarts);
}

// Polygon clipping scratch (one kernel runs at a time per worker). A vertex is (x, y, z, x', y').
const NV = 5, MAXV = 32;
const clipA = new Float64Array(MAXV * NV), clipB = new Float64Array(MAXV * NV);
const baseTri = new Float64Array(3 * NV);
/** The polygon left by the last clipChain call (clipA or clipB). */
let clipped = clipA;
// Half-planes of one region: attribute index, keep "≤ c" (1) or "≥ c" (0), c.
const planeAttr = new Int32Array(4), planeLE = new Uint8Array(4), planeC = new Float64Array(4);

/**
 * Sutherland–Hodgman clip of src (n vertices) by attr ≤ c (le) or attr ≥ c; points on the line are
 * kept (so a polygon lying in the line survives whole), and a new vertex gets attr = c exactly.
 */
function clipPlane(src: Float64Array, n: number, dst: Float64Array, attr: number, le: boolean, c: number): number {
  let m = 0;
  for (let i = 0; i < n; i++) {
    const e = i * NV, s = ((i + n - 1) % n) * NV;
    const ve = src[e + attr], vs = src[s + attr];
    const eIn = le ? ve <= c : ve >= c, sIn = le ? vs <= c : vs >= c;
    if (eIn !== sIn && m < MAXV) {
      const t = (c - vs) / (ve - vs);
      const o = m * NV;
      for (let a = 0; a < NV; a++) dst[o + a] = src[s + a] + t * (src[e + a] - src[s + a]);
      dst[o + attr] = c;
      m++;
    }
    if (eIn && m < MAXV) {
      const o = m * NV;
      for (let a = 0; a < NV; a++) dst[o + a] = src[e + a];
      m++;
    }
  }
  return m;
}

/** Clip baseTri by the first `planes` half-planes; the result is left in `clipped`. */
function clipChain(planes: number): number {
  let src = clipA, dst = clipB;
  src.set(baseTri);
  let n = 3;
  for (let p = 0; p < planes && n > 0; p++) {
    n = clipPlane(src, n, dst, planeAttr[p], planeLE[p] === 1, planeC[p]);
    const t = src; src = dst; dst = t;
  }
  clipped = src;
  return n;
}

export interface EnvelopeChunkResult {
  /** Rights envelope height (absolute z) per point; +Infinity where no protected surface constrains it. */
  rights: Float64Array;
  /** Index (into the frames, i.e. the used sun list) of the sun position that sets the rights height; −1 when unconstrained. */
  rightsSun: Int32Array;
  /** Collection envelope height (absolute z); −Infinity where no obstacle constrains it. */
  collection: Float64Array;
  collectionSun: Int32Array;
}

/** A back- or front-facing cell edge in one frame: model axis (0 = x, 1 = y), its coordinate, u along that axis, y' range. */
interface CellEdge { axis: number; e: number; u: number; ya: number; yb: number }

/**
 * Both envelopes at the given points (xy interleaved): exact for the square cell of side
 * frames[·].cell centred on each point (or for the point itself when the cell is 0).
 */
export function envelopeAt(frames: SunFrame[], points: Float64Array): EnvelopeChunkResult {
  const n = Math.floor(points.length / 2);
  const rights = new Float64Array(n).fill(Infinity), collection = new Float64Array(n).fill(-Infinity);
  const rightsSun = new Int32Array(n).fill(-1), collectionSun = new Int32Array(n).fill(-1);
  const backE: CellEdge[] = [newEdge(), newEdge()], frontE: CellEdge[] = [newEdge(), newEdge()];
  const cy4 = new Float64Array(4);
  for (let si = 0; si < frames.length; si++) {
    const f = frames[si];
    const { ux, uy, tanAlt: t, fence } = f;
    const h = f.cell / 2, cellMode = f.cell > 0;
    const r = h * (Math.abs(ux) + Math.abs(uy));
    // An edge nearly parallel to u (|u| < 1e-9 along its normal) faces neither way; the other edge then covers the whole strip.
    const useX = Math.abs(ux) >= 1e-9, useY = Math.abs(uy) >= 1e-9;
    for (let p = 0; p < n; p++) {
      const cx = points[2 * p], cy = points[2 * p + 1];
      const px = ux * cx + uy * cy, py = -uy * cx + ux * cy;
      const b = Math.floor((py - f.yMin) / f.binWidth);
      if (b < 0 || b >= f.bins) continue;
      let lo = py, hi = py, nb = 0, nf = 0;
      if (cellMode) {
        // y' of the corners (cx−h, cy−h), (cx+h, cy−h), (cx+h, cy+h), (cx−h, cy+h).
        cy4[0] = -uy * (cx - h) + ux * (cy - h); cy4[1] = -uy * (cx + h) + ux * (cy - h);
        cy4[2] = -uy * (cx + h) + ux * (cy + h); cy4[3] = -uy * (cx - h) + ux * (cy + h);
        lo = Math.min(cy4[0], cy4[1], cy4[2], cy4[3]); hi = Math.max(cy4[0], cy4[1], cy4[2], cy4[3]);
        // Back edges (outward normal against u: the protected side) and front edges (the obstacle side).
        if (useX) {
          const left = ux > 0; // the left edge (x = cx − h) faces −x
          setEdge(backE[nb++], 0, left ? cx - h : cx + h, ux, left ? cy4[0] : cy4[1], left ? cy4[3] : cy4[2]);
          setEdge(frontE[nf++], 0, left ? cx + h : cx - h, ux, left ? cy4[1] : cy4[0], left ? cy4[2] : cy4[3]);
        }
        if (useY) {
          const bottom = uy > 0;
          setEdge(backE[nb++], 1, bottom ? cy - h : cy + h, uy, bottom ? cy4[0] : cy4[3], bottom ? cy4[1] : cy4[2]);
          setEdge(frontE[nf++], 1, bottom ? cy + h : cy - h, uy, bottom ? cy4[3] : cy4[0], bottom ? cy4[2] : cy4[1]);
        }
        if (nb === 1) { backE[0].ya = lo; backE[0].yb = hi; frontE[0].ya = lo; frontE[0].yb = hi; }
      }
      // The cell's x' extent: every point of the cell has x' in [px − r, px + r].
      const xIn = px - r, xOut = px + r;
      for (let set = 0; set < 2; set++) {
        const rightsSet = set === 0;
        const T = rightsSet ? f.rTri : f.oTri, start = rightsSet ? f.rStart : f.oStart, list = rightsSet ? f.rList : f.oList;
        const edges = rightsSet ? backE : frontE, ne = rightsSet ? nb : nf;
        for (let L = 0; L + 1 < f.levelStart.length; L++) {
          const bin = f.levelStart[L] + (b >> L);
          for (let i = start[bin]; i < start[bin + 1]; i++) {
            const o = 9 * list[i];
            const x0 = T[o], y0 = T[o + 1], z0 = T[o + 2], x1 = T[o + 3], y1 = T[o + 4], z1 = T[o + 5], x2 = T[o + 6], y2 = T[o + 7], z2 = T[o + 8];
            // Rotate into the frame (no stored copy); reject cheaply when the triangle cannot matter.
            const q0 = -uy * x0 + ux * y0, q1 = -uy * x1 + ux * y1, q2 = -uy * x2 + ux * y2;
            const ylo = Math.min(q0, q1, q2), yhi = Math.max(q0, q1, q2);
            if (yhi < lo || ylo > hi) continue;
            const a0 = ux * x0 + uy * y0, a1 = ux * x1 + uy * y1, a2 = ux * x2 + uy * y2;
            // Lower (upper) bound of what the triangle can give: d ≥ (cell's back x') − (triangle's front x').
            if (rightsSet) {
              const bound = Math.min(z0, z1, z2) + fence + Math.max(0, xIn - Math.max(a0, a1, a2)) * t;
              if (bound >= rights[p] || Math.min(a0, a1, a2) > xOut) continue;
            } else {
              const bound = Math.max(z0, z1, z2) - Math.max(0, Math.min(a0, a1, a2) - xOut) * t;
              if (bound <= collection[p] || Math.max(a0, a1, a2) < xIn) continue;
            }
            baseTri[0] = x0; baseTri[1] = y0; baseTri[2] = z0; baseTri[3] = a0; baseTri[4] = q0;
            baseTri[5] = x1; baseTri[6] = y1; baseTri[7] = z1; baseTri[8] = a1; baseTri[9] = q1;
            baseTri[10] = x2; baseTri[11] = y2; baseTri[12] = z2; baseTri[13] = a2; baseTri[14] = q2;
            let best = rightsSet ? rights[p] : collection[p];
            const before = best;
            if (!cellMode) {
              // The point's own half-line: the slice y' = py, behind (rights) or in front of (collection) p.
              planeAttr[0] = 4; planeLE[0] = 0; planeC[0] = py;
              planeAttr[1] = 4; planeLE[1] = 1; planeC[1] = py;
              planeAttr[2] = 3; planeLE[2] = rightsSet ? 1 : 0; planeC[2] = px;
              const m = clipChain(3);
              for (let v = 0; v < m; v++) {
                const d = rightsSet ? px - clipped[v * NV + 3] : clipped[v * NV + 3] - px;
                const z = clipped[v * NV + 2];
                const val = rightsSet ? z + fence + d * t : z - d * t;
                if (rightsSet ? val < best : val > best) best = val;
              }
            } else {
              // The cell's own column (d = 0).
              const xlo = Math.min(x0, x1, x2), xhi = Math.max(x0, x1, x2), ylo2 = Math.min(y0, y1, y2), yhi2 = Math.max(y0, y1, y2);
              if (xhi >= cx - h && xlo <= cx + h && yhi2 >= cy - h && ylo2 <= cy + h) {
                planeAttr[0] = 0; planeLE[0] = 0; planeC[0] = cx - h;
                planeAttr[1] = 0; planeLE[1] = 1; planeC[1] = cx + h;
                planeAttr[2] = 1; planeLE[2] = 0; planeC[2] = cy - h;
                planeAttr[3] = 1; planeLE[3] = 1; planeC[3] = cy + h;
                const m = clipChain(4);
                for (let v = 0; v < m; v++) {
                  const val = rightsSet ? clipped[v * NV + 2] + fence : clipped[v * NV + 2];
                  if (rightsSet ? val < best : val > best) best = val;
                }
              }
              // The strips swept from the back (rights) or front (collection) edges, d = distance to the edge along u.
              for (let ei = 0; ei < ne; ei++) {
                const E = edges[ei];
                if (yhi < E.ya || ylo > E.yb) continue;
                const c0 = E.axis === 0 ? x0 : y0, c1 = E.axis === 0 ? x1 : y1, c2 = E.axis === 0 ? x2 : y2;
                const s0 = rightsSet ? (E.e - c0) / E.u : (c0 - E.e) / E.u;
                const s1 = rightsSet ? (E.e - c1) / E.u : (c1 - E.e) / E.u;
                const s2 = rightsSet ? (E.e - c2) / E.u : (c2 - E.e) / E.u;
                if (Math.max(s0, s1, s2) < 0) continue; // entirely on the cell's side of the edge
                const dmin = Math.max(0, Math.min(s0, s1, s2));
                if (rightsSet ? Math.min(z0, z1, z2) + fence + dmin * t >= best : Math.max(z0, z1, z2) - dmin * t <= best) continue;
                // Rights: behind the edge, (coord − e)·sign(u) ≤ 0; collection: in front, ≥ 0.
                const le = (E.u > 0) === rightsSet;
                planeAttr[0] = 4; planeLE[0] = 0; planeC[0] = E.ya;
                planeAttr[1] = 4; planeLE[1] = 1; planeC[1] = E.yb;
                planeAttr[2] = E.axis; planeLE[2] = le ? 1 : 0; planeC[2] = E.e;
                const m = clipChain(3);
                for (let v = 0; v < m; v++) {
                  const c = clipped[v * NV + E.axis], z = clipped[v * NV + 2];
                  const d = rightsSet ? (E.e - c) / E.u : (c - E.e) / E.u;
                  const val = rightsSet ? z + fence + d * t : z - d * t;
                  if (rightsSet ? val < best : val > best) best = val;
                }
              }
            }
            if (best !== before) {
              if (rightsSet) { rights[p] = best; rightsSun[p] = si; }
              else { collection[p] = best; collectionSun[p] = si; }
            }
          }
        }
      }
    }
  }
  return { rights, rightsSun, collection, collectionSun };
}

function newEdge(): CellEdge { return { axis: 0, e: 0, u: 0, ya: 0, yb: 0 }; }
function setEdge(E: CellEdge, axis: number, e: number, u: number, c0: number, c1: number) {
  E.axis = axis; E.e = e; E.u = u; E.ya = Math.min(c0, c1); E.yb = Math.max(c0, c1);
}

/**
 * Knowles shadow fence: a property line (xy pairs, model axes) at absolute height z as protected
 * segments (degenerate triangles a, b, b), to append to the protected triangles. With `closed`
 * the last point joins the first.
 */
export function fenceTriangles(line: ArrayLike<number>, z: number, closed = false): Float32Array {
  const n = Math.floor(line.length / 2);
  const segs = n < 2 ? 0 : closed ? n : n - 1;
  const out = new Float32Array(9 * segs);
  for (let s = 0; s < segs; s++) {
    const a = s, b = (s + 1) % n, o = 9 * s;
    out[o] = line[2 * a]; out[o + 1] = line[2 * a + 1]; out[o + 2] = z;
    out[o + 3] = line[2 * b]; out[o + 4] = line[2 * b + 1]; out[o + 5] = z;
    out[o + 6] = line[2 * b]; out[o + 7] = line[2 * b + 1]; out[o + 8] = z;
  }
  return out;
}

// ---------------------------------------------------------------- context on the site, and the ground

/**
 * A near-horizontal face has its normal within this angle (deg) of vertical. Used to tell the
 * ground (and a building's underside resting on it) from walls and pitched roofs.
 */
export const GROUND_MAX_TILT = 10;
/**
 * A near-horizontal face whose highest vertex is at most this far (m) above the site's ground
 * level is ground: paving, kerbs, a terrain or slab top modelled a little above or below the base.
 * No flat roof is this low. The ground level is the higher of the base height and the lowest point
 * of the context geometry over the site (see contextExclusion).
 */
export const GROUND_TOLERANCE = 0.3;
/** Plan distance (m) within which a triangle only touches the site boundary (a party wall on the line): kept. */
const SITE_EDGE_EPS = 0.01;

/**
 * The site's outline (and holes) in plan, for "does this context triangle stand on the site?".
 * Overlap means the triangle's plan projection has points inside the site by more than 1 cm; a
 * triangle that only touches the boundary (a neighbour's wall built on the property line) does not
 * overlap. Tested: the triangle's vertices, edge midpoints and centroid inside the site; a site
 * corner inside the triangle; a triangle edge properly crossing a site edge.
 */
export class SiteFootprint {
  private rings: Float64Array[];
  private x0 = Infinity; private y0 = Infinity; private x1 = -Infinity; private y1 = -Infinity;
  constructor(polygon: ArrayLike<number>, holes: ArrayLike<number>[] = []) {
    this.rings = [polygon, ...holes].filter((r) => r.length >= 6).map((r) => Float64Array.from(r));
    for (const r of this.rings) for (let i = 0; i + 1 < r.length; i += 2) {
      this.x0 = Math.min(this.x0, r[i]); this.x1 = Math.max(this.x1, r[i]);
      this.y0 = Math.min(this.y0, r[i + 1]); this.y1 = Math.max(this.y1, r[i + 1]);
    }
  }

  /** Inside the site (even–odd over the rings) and farther than the margin from every edge. */
  insideBy(x: number, y: number, eps = SITE_EDGE_EPS): boolean {
    let inside = false;
    for (const r of this.rings) if (insidePolygon(x, y, r)) inside = !inside;
    if (!inside) return false;
    for (const r of this.rings) {
      const n = r.length / 2;
      for (let i = 0, j = n - 1; i < n; j = i++) if (segDist2(x, y, r[2 * j], r[2 * j + 1], r[2 * i], r[2 * i + 1]) <= eps * eps) return false;
    }
    return true;
  }

  /** Whether the plan projection of the triangle (a, b, c) overlaps the site's interior. */
  overlaps(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): boolean {
    const e = SITE_EDGE_EPS;
    if (Math.max(ax, bx, cx) <= this.x0 + e || Math.min(ax, bx, cx) >= this.x1 - e || Math.max(ay, by, cy) <= this.y0 + e || Math.min(ay, by, cy) >= this.y1 - e) return false;
    if (this.insideBy(ax, ay) || this.insideBy(bx, by) || this.insideBy(cx, cy)) return true;
    if (this.insideBy((ax + bx) / 2, (ay + by) / 2) || this.insideBy((bx + cx) / 2, (by + cy) / 2) || this.insideBy((cx + ax) / 2, (cy + ay) / 2)) return true;
    if (this.insideBy((ax + bx + cx) / 3, (ay + by + cy) / 3)) return true;
    // A site corner strictly inside the triangle (by more than the margin from each of its edges).
    const area2 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const sgn = area2 >= 0 ? 1 : -1;
    const lab = Math.hypot(bx - ax, by - ay), lbc = Math.hypot(cx - bx, cy - by), lca = Math.hypot(ax - cx, ay - cy);
    for (const r of this.rings) {
      const n = r.length / 2;
      for (let i = 0; i < n; i++) {
        const px = r[2 * i], py = r[2 * i + 1];
        if (Math.abs(area2) > 0 &&
          sgn * ((bx - ax) * (py - ay) - (by - ay) * (px - ax)) > e * lab &&
          sgn * ((cx - bx) * (py - by) - (cy - by) * (px - bx)) > e * lbc &&
          sgn * ((ax - cx) * (py - cy) - (ay - cy) * (px - cx)) > e * lca) return true;
      }
      // A triangle edge properly crossing a site edge (each one's ends strictly on both sides of the other).
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const qx = r[2 * j], qy = r[2 * j + 1], sx = r[2 * i], sy = r[2 * i + 1];
        if (properCross(ax, ay, bx, by, qx, qy, sx, sy, e) || properCross(bx, by, cx, cy, qx, qy, sx, sy, e) || properCross(cx, cy, ax, ay, qx, qy, sx, sy, e)) return true;
      }
    }
    return false;
  }
}

function segDist2(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2;
}

/** Segments ab and qs cross, with every end farther than eps from the other segment's line. */
function properCross(ax: number, ay: number, bx: number, by: number, qx: number, qy: number, sx: number, sy: number, eps: number): boolean {
  const lab = Math.hypot(bx - ax, by - ay), lqs = Math.hypot(sx - qx, sy - qy);
  if (lab === 0 || lqs === 0) return false;
  const o1 = ((bx - ax) * (qy - ay) - (by - ay) * (qx - ax)) / lab, o2 = ((bx - ax) * (sy - ay) - (by - ay) * (sx - ax)) / lab;
  const o3 = ((sx - qx) * (ay - qy) - (sy - qy) * (ax - qx)) / lqs, o4 = ((sx - qx) * (by - qy) - (sy - qy) * (bx - qx)) / lqs;
  return ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) && ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps));
}

/** Per-triangle facts for contextExclusion: plan overlap with the site, near-horizontal, highest z. */
export const TRI_ON_SITE = 1, TRI_FLAT = 2;
const COS_GROUND_TILT = Math.cos((GROUND_MAX_TILT * Math.PI) / 180);

/** Classifies one triangle (9 floats at T[o]): TRI_ON_SITE | TRI_FLAT bits. */
export function classifyTriangle(T: ArrayLike<number>, o: number, site: SiteFootprint): number {
  const ax = T[o], ay = T[o + 1], az = T[o + 2], bx = T[o + 3], by = T[o + 4], bz = T[o + 5], cx = T[o + 6], cy = T[o + 7], cz = T[o + 8];
  let f = site.overlaps(ax, ay, bx, by, cx, cy) ? TRI_ON_SITE : 0;
  const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  if (l > 0 && Math.abs(nz) >= COS_GROUND_TILT * l) f |= TRI_FLAT;
  return f;
}

/**
 * Which context triangles the solar envelope leaves out by default (review PB1). Every context
 * surface is protected (rights) and an obstacle (collection), but the importer gives the Context
 * role to the ground, the terrain and existing buildings too; protecting the ground under the site
 * makes every rights height 0 (a cell's own column gives d = 0), and on-site buildings are what the
 * new building replaces. So:
 *  - a triangle whose plan overlaps the site (TRI_ON_SITE, SiteFootprint.overlaps) is left out;
 *  - a near-horizontal triangle (normal within GROUND_MAX_TILT of vertical) whose highest vertex is at
 *    most GROUND_TOLERANCE above the ground level is ground and is left out, unless `protectGround`
 *    (BRE 209 amenity areas: gardens). Ground level = max(baseZ, lowest z of the on-site triangles):
 *    the base height, raised to the terrain under the site when that is higher (a model in real
 *    elevations with the base left at 0).
 * groundLevel gives that level; keepContextTriangle decides one triangle from its flags and highest z.
 */
export function groundLevel(baseZ: number, onSiteLowZ: number): number {
  return Number.isFinite(onSiteLowZ) ? Math.max(baseZ, onSiteLowZ) : baseZ;
}
export function keepContextTriangle(flags: number, maxZ: number, groundZ: number, protectGround = false): "keep" | "onSite" | "ground" {
  if (flags & TRI_ON_SITE) return "onSite";
  if (!protectGround && flags & TRI_FLAT && maxZ <= groundZ + GROUND_TOLERANCE) return "ground";
  return "keep";
}

/** The same filter on a flat triangle array (tests, scripts): kept triangles and the counts left out. */
export function contextExclusion(T: Float32Array, polygon: ArrayLike<number>, opts: { holes?: ArrayLike<number>[]; baseZ: number; protectGround?: boolean }):
  { tris: Float32Array; onSite: number; ground: number; groundZ: number } {
  const site = new SiteFootprint(polygon, opts.holes);
  const n = Math.floor(T.length / 9);
  const flags = new Uint8Array(n);
  let low = Infinity;
  for (let k = 0; k < n; k++) {
    flags[k] = classifyTriangle(T, 9 * k, site);
    if (flags[k] & TRI_ON_SITE) low = Math.min(low, T[9 * k + 2], T[9 * k + 5], T[9 * k + 8]);
  }
  const groundZ = groundLevel(opts.baseZ, low);
  const keep = new Uint8Array(n);
  let onSite = 0, ground = 0, kept = 0;
  for (let k = 0; k < n; k++) {
    const v = keepContextTriangle(flags[k], Math.max(T[9 * k + 2], T[9 * k + 5], T[9 * k + 8]), groundZ, opts.protectGround);
    if (v === "onSite") onSite++; else if (v === "ground") ground++; else { keep[k] = 1; kept++; }
  }
  const tris = new Float32Array(9 * kept);
  for (let k = 0, at = 0; k < n; k++) if (keep[k]) { tris.set(T.subarray(9 * k, 9 * k + 9), at); at += 9; }
  return { tris, onSite, ground, groundZ };
}

// ---------------------------------------------------------------- run on the pool

export interface EnvelopeRunInput extends SunFilter {
  pool: SunHoursPool;
  /** Site boundary, xy pairs (model axes). */
  polygon: ArrayLike<number>;
  /** Holes in the site (courtyards), xy pairs each; even–odd rule. */
  holes?: ArrayLike<number>[];
  spacing: number;
  /** Ground level of the site (m); heights are reported above it. */
  baseZ: number;
  /** Sun vectors (towards the sun, model axes) of the protected period. */
  suns: Float32Array;
  protectedTris: Float32Array;
  obstacleTris: Float32Array;
  /** Height cap above baseZ where no protected surface constrains the site (zoning limit), m. */
  maxHeight: number;
  /** Shadow fence height above the protected surfaces (m), default 0; see EnvelopeSetup. */
  fenceHeight?: number;
  protectedNormals?: Float32Array;
  sunFacingOnly?: boolean;
  southFacing?: { north: number; maxAngle?: number };
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Largest piece (bytes) of the triangle arrays sent to the workers; default ENVELOPE_PIECE_BYTES. */
  pieceBytes?: number;
}

export interface EnvelopeResult {
  lattice: SiteLattice;
  /**
   * Heights above baseZ per lattice cell (the square of side `spacing` centred on each lattice
   * point), safe for the whole cell: rights clipped to [0, maxHeight]; collection clipped to [0, maxHeight].
   */
  rights: Float32Array;
  collection: Float32Array;
  /**
   * Sun index (into the input suns) that sets each cell; −1 when the cap or the ground sets it.
   * A rights height of 0 forced by a protected surface keeps its sun.
   */
  rightsSun: Int32Array;
  collectionSun: Int32Array;
  /** Rights cell not constrained by any protected surface (height = cap). */
  rightsFree: Uint8Array;
  /**
   * Volumes (m³) of the rights envelope and of the band between collection and rights (where rights ≥ collection),
   * as massings of whole cells (cells whose centre is inside the site, boundary cells counted whole).
   */
  rightsVolume: number;
  bandVolume: number;
  /** Lattice cells where the collection height exceeds the rights height (no height both gets and gives sun). */
  conflicts: number;
  /** Input sun indices that counted (isUsableSun with the run's filter). */
  usedSuns?: Int32Array;
  /** Cell side the heights hold for (= spacing). */
  cellSize?: number;
}

let envelopeKey = 1;

/**
 * The setup message of a run. Triangle arrays over `pieceBytes` in all are first sent to every worker in
 * pieces, one piece to every worker per task, so no task clones more than ~8 MB on the UI thread
 * (a single 255 MB setup clone took ~250 ms; review S4). Arrays shared by both sets go once.
 */
async function sendTriangles(pool: SunHoursPool, setup: EnvelopeSetup, pieceBytes: number, signal?: AbortSignal): Promise<EnvelopeSetupMessage> {
  const R = setup.protectedTris, O = setup.obstacleTris;
  const bytes = R.byteLength + (O === R ? 0 : O.byteLength);
  if (bytes <= pieceBytes) return setup;
  // Every worker of the run must exist now: call() makes them all (and frees any earlier run's tables).
  await pool.call("envelopeRelease", {}, { signal });
  const workers = Math.max(1, pool.workerCount);
  const piece = Math.max(9 * 4 * 1024, Math.min(pieceBytes, Math.floor(ENVELOPE_TASK_BYTES / workers)));
  const floats = Math.max(9, Math.floor(piece / 4 / 9) * 9);
  const arrays = O === R ? [R] : [R, O];
  for (let which = 0; which < arrays.length; which++) {
    const A = arrays[which];
    for (let off = 0; off < A.length || off === 0; off += floats) {
      if (signal?.aborted) throw new DOMException("Run cancelled", "AbortError");
      const data = A.slice(off, Math.min(A.length, off + floats));
      const p: EnvelopePiece = { key: setup.key, which, length: A.length, offset: off, data };
      await pool.callAll("envelopePiece", p);
      if (A.length === 0) break;
    }
  }
  const empty = new Float32Array(0);
  return { ...setup, protectedTris: empty, obstacleTris: empty, pieces: { protectedTris: 0, obstacleTris: O === R ? 0 : 1 } };
}

export async function runEnvelope(input: EnvelopeRunInput): Promise<EnvelopeResult> {
  const lattice = siteLattice(input.polygon, input.spacing, undefined, input.holes ?? []);
  const n = lattice.count;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i + 1 < input.polygon.length; i += 2) {
    const x = input.polygon[i], y = input.polygon[i + 1];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const filter: SunFilter = { minAltitude: input.minAltitude, cutoff: input.cutoff };
  const setup: EnvelopeSetup = {
    key: envelopeKey++, suns: input.suns, protectedTris: input.protectedTris, obstacleTris: input.obstacleTris,
    siteBounds: [minX, minY, maxX, maxY], binWidth: input.spacing,
    zTop: input.baseZ + input.maxHeight, zFloor: input.baseZ,
    cellSize: input.spacing, ...filter,
    fenceHeight: input.fenceHeight, protectedNormals: input.protectedNormals, sunFacingOnly: input.sunFacingOnly, southFacing: input.southFacing,
  };
  const CHUNK = 2048;
  const chunks: { args: unknown; transfer?: Transferable[] }[] = [];
  for (let s = 0; s < n; s += CHUNK) {
    const pts = lattice.points.slice(2 * s, 2 * Math.min(n, s + CHUNK));
    chunks.push({ args: { key: setup.key, points: pts }, transfer: [pts.buffer] });
  }
  let parts: EnvelopeChunkResult[];
  try {
    const msg = await sendTriangles(input.pool, setup, input.pieceBytes ?? ENVELOPE_PIECE_BYTES, input.signal);
    parts = await input.pool.mapChunks<EnvelopeChunkResult>({ fn: "envelopeSetup", args: msg }, "envelopeChunk", chunks,
      { signal: input.signal, onProgress: input.onProgress });
  } finally {
    // The per-sun tables and the triangle copies are not needed after the run (review S6).
    await input.pool.callAll("envelopeRelease", {}).catch(() => undefined);
  }
  const used = usedSunIndices(input.suns, filter);
  const rights = new Float32Array(n), collection = new Float32Array(n);
  const rightsSun = new Int32Array(n), collectionSun = new Int32Array(n), rightsFree = new Uint8Array(n);
  let p = 0;
  for (const part of parts) {
    for (let i = 0; i < part.rights.length; i++, p++) {
      const r = part.rights[i] - input.baseZ;
      rightsFree[p] = Number.isFinite(part.rights[i]) ? 0 : 1;
      rights[p] = Math.min(input.maxHeight, Math.max(0, r));
      // A protected surface that forces 0 is still reported with its sun; only the cap gives −1.
      rightsSun[p] = rightsFree[p] || r >= input.maxHeight ? -1 : used[part.rightsSun[i]];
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
  return {
    lattice, rights, collection, rightsSun, collectionSun, rightsFree, rightsVolume, bandVolume, conflicts,
    usedSuns: Int32Array.from(used), cellSize: input.spacing,
  };
}
