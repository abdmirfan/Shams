/**
 * Trees and vegetation as light filters (urban track U3).
 *
 * A tree is a parametric object, not a mesh: an opaque trunk (vertical cylinder from the
 * ground to the crown base) and a crown solid (ellipsoid or cone) that lets a fraction τ of
 * the light through. Following SOLWEIG's single-value canopy transmissivity (Lindberg &
 * Grimmond 2011; Konarska et al. 2014), τ applies once per crown a ray passes through,
 * whatever the path length inside it; a ray through two crowns gets τ1·τ2. The same τ is used
 * for direct sun and for each diffuse sky direction. Deciduous trees use a second value
 * (leafless crown) in the leaf-off months.
 *
 * Trees are traced in a separate pass after the opaque visibility pass (radiation.ts /
 * the native core): a direction the buildings already block stays blocked; a direction that
 * reaches the sky gets the product of the crowns it crosses, or 0 if it hits a trunk. Only
 * rays that actually cross a crown are stored (sparse), so a model without trees costs
 * nothing and one with trees costs memory in proportion to the shaded rays only.
 *
 * Not modelled (stated in Methods): evapotranspiration cooling of the air, light scattered
 * inside the crown towards the ground (τ is an effective value that includes it), crowns
 * emitting longwave at anything but air temperature (U1), wind effects.
 */

export type CrownShape = "ellipsoid" | "cone";

export interface Tree {
  /** Base of the trunk on the ground (model axes, metres, z up). */
  x: number;
  y: number;
  z: number;
  /** Total height above the base (m). */
  height: number;
  /** Height of the crown's lowest point above the base (m); the trunk runs up to it. */
  crownBase: number;
  /** Horizontal crown radius (m). */
  crownRadius: number;
  shape: CrownShape;
  /** Trunk radius (m); 0 = no trunk. */
  trunkRadius: number;
  /** Crown transmittance with leaves, 0..1. */
  tauLeaf: number;
  /** Crown transmittance when leafless (deciduous only), 0..1. */
  tauBare: number;
  deciduous: boolean;
}

/** Where a preset's τ comes from: a measurement or literature value, or Noor's assumption. */
export type TauBasis = "literature" | "assumed";

export interface TreePreset {
  id: string;
  names: { en: string; ar: string };
  tree: Omit<Tree, "x" | "y" | "z">;
  tauBasis: TauBasis;
  /** Source keys (Methods page sources) and a short note on the value. */
  sources: string[];
  note: string;
}

/**
 * Presets (research/urban-analysis.md, U3 spec). Dimensions are typical mature sizes, assumed,
 * and editable per tree. τ values: dense broad crown 0.05, between SOLWEIG's 3 % default and
 * measured 9–30 %; light crown 0.20; date palms 0.30 assumed (no measured palm value found).
 */
export const TREE_PRESETS: TreePreset[] = [
  {
    id: "broad-dense",
    names: { en: "Street tree, broad and dense (e.g. Ficus, Albizia)", ar: "شجرة شارع عريضة كثيفة (مثل التين البنغالي، الألبيزيا)" },
    tree: { height: 8, crownBase: 2.5, crownRadius: 3.5, shape: "ellipsoid", trunkRadius: 0.2, tauLeaf: 0.05, tauBare: 0.05, deciduous: false },
    tauBasis: "literature",
    sources: ["lindberg11", "acero25"],
    note: "τ 0.05: between SOLWEIG's 3 % default (Lindberg & Grimmond 2011, after Konarska et al.) and the 9–30 % measured for six park trees (Acero et al. 2025).",
  },
  {
    id: "light",
    names: { en: "Street tree, light crown (e.g. Prosopis, Ziziphus)", ar: "شجرة شارع خفيفة التاج (مثل الغاف، السدر)" },
    tree: { height: 6, crownBase: 2, crownRadius: 3, shape: "ellipsoid", trunkRadius: 0.15, tauLeaf: 0.2, tauBare: 0.2, deciduous: false },
    tauBasis: "literature",
    sources: ["acero25"],
    note: "τ 0.20: within the 9–30 % measured for open crowns (Acero et al. 2025).",
  },
  {
    id: "palm-mature",
    names: { en: "Date palm, mature", ar: "نخلة تمر ناضجة" },
    tree: { height: 12, crownBase: 9.5, crownRadius: 4, shape: "ellipsoid", trunkRadius: 0.3, tauLeaf: 0.3, tauBare: 0.3, deciduous: false },
    tauBasis: "assumed",
    sources: [],
    note: "τ 0.30 assumed: no measured date-palm crown transmittance was found in the literature searched.",
  },
  {
    id: "palm-young",
    names: { en: "Date palm, young", ar: "نخلة تمر فتية" },
    tree: { height: 5, crownBase: 2.5, crownRadius: 2.5, shape: "ellipsoid", trunkRadius: 0.25, tauLeaf: 0.3, tauBare: 0.3, deciduous: false },
    tauBasis: "assumed",
    sources: [],
    note: "τ 0.30 assumed: no measured date-palm crown transmittance was found in the literature searched.",
  },
  {
    id: "eucalyptus",
    names: { en: "Eucalyptus", ar: "يوكالبتوس" },
    tree: { height: 15, crownBase: 5, crownRadius: 4, shape: "ellipsoid", trunkRadius: 0.3, tauLeaf: 0.2, tauBare: 0.2, deciduous: false },
    tauBasis: "assumed",
    sources: [],
    note: "τ 0.20 assumed, as for light crowns (eucalyptus crowns are open; no measured value used).",
  },
];

/** Crown and trunk of one tree in tracing form. */
const REC = 13;
// Record layout (Float64): 0 shape (0 ellipsoid, 1 cone), 1 x, 2 y, 3 z0 crown base (abs), 4 z1 crown top (abs),
// 5 crown radius, 6 trunk radius, 7 trunk bottom (abs), 8 trunk top (abs), 9 τ leaf, 10 τ bare, 11 unused, 12 unused.

export interface TreeIndex {
  count: number;
  rec: Float64Array;
  /** Uniform xy grid over the crowns' and trunks' footprints. */
  x0: number; y0: number; cell: number; nx: number; ny: number;
  start: Uint32Array;
  list: Uint32Array;
  zMin: number; zMax: number;
}

export function validateTree(t: Tree): string | null {
  const fin = [t.x, t.y, t.z, t.height, t.crownBase, t.crownRadius, t.trunkRadius, t.tauLeaf, t.tauBare].every(Number.isFinite);
  if (!fin) return "non-finite value";
  if (!(t.height > 0)) return "height must be > 0";
  if (!(t.crownBase >= 0 && t.crownBase < t.height)) return "crown base must be ≥ 0 and below the top";
  if (!(t.crownRadius > 0)) return "crown radius must be > 0";
  if (!(t.trunkRadius >= 0 && t.trunkRadius < t.crownRadius)) return "trunk radius must be ≥ 0 and smaller than the crown";
  if (!(t.tauLeaf >= 0 && t.tauLeaf <= 1 && t.tauBare >= 0 && t.tauBare <= 1)) return "transmittance must be in [0, 1]";
  return null;
}

/** Builds the tracing index. Throws on an invalid tree (the UI validates first). */
export function buildTreeIndex(trees: readonly Tree[]): TreeIndex {
  const n = trees.length;
  const rec = new Float64Array(n * REC);
  let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity, zMin = Infinity, zMax = -Infinity, rSum = 0;
  trees.forEach((t, i) => {
    const err = validateTree(t);
    if (err) throw new Error(`tree ${i}: ${err}`);
    const o = i * REC;
    rec[o] = t.shape === "cone" ? 1 : 0;
    rec[o + 1] = t.x; rec[o + 2] = t.y;
    rec[o + 3] = t.z + t.crownBase; rec[o + 4] = t.z + t.height;
    rec[o + 5] = t.crownRadius; rec[o + 6] = t.trunkRadius;
    rec[o + 7] = t.z; rec[o + 8] = t.z + t.crownBase;
    rec[o + 9] = t.tauLeaf; rec[o + 10] = t.deciduous ? t.tauBare : t.tauLeaf;
    xMin = Math.min(xMin, t.x - t.crownRadius); xMax = Math.max(xMax, t.x + t.crownRadius);
    yMin = Math.min(yMin, t.y - t.crownRadius); yMax = Math.max(yMax, t.y + t.crownRadius);
    zMin = Math.min(zMin, t.z); zMax = Math.max(zMax, t.z + t.height);
    rSum += t.crownRadius;
  });
  if (n === 0) return { count: 0, rec, x0: 0, y0: 0, cell: 1, nx: 0, ny: 0, start: new Uint32Array(1), list: new Uint32Array(0), zMin: 0, zMax: 0 };
  // Cell about one crown diameter, but never more than ~4 cells per tree on average.
  let cell = Math.max(2 * (rSum / n), 1e-3);
  const area = Math.max((xMax - xMin) * (yMax - yMin), cell * cell);
  while (area / (cell * cell) > 4 * n + 16) cell *= 1.5;
  const nx = Math.max(1, Math.ceil((xMax - xMin) / cell)), ny = Math.max(1, Math.ceil((yMax - yMin) / cell));
  const counts = new Uint32Array(nx * ny + 1);
  const span = (i: number) => {
    const o = i * REC, r = rec[o + 5];
    return [
      Math.min(nx - 1, Math.max(0, Math.floor((rec[o + 1] - r - xMin) / cell))), Math.min(nx - 1, Math.max(0, Math.floor((rec[o + 1] + r - xMin) / cell))),
      Math.min(ny - 1, Math.max(0, Math.floor((rec[o + 2] - r - yMin) / cell))), Math.min(ny - 1, Math.max(0, Math.floor((rec[o + 2] + r - yMin) / cell))),
    ];
  };
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = span(i);
    for (let gy = c; gy <= d; gy++) for (let gx = a; gx <= b; gx++) counts[gy * nx + gx + 1]++;
  }
  for (let k = 1; k <= nx * ny; k++) counts[k] += counts[k - 1];
  const list = new Uint32Array(counts[nx * ny]);
  const fill = counts.slice(0, nx * ny);
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = span(i);
    for (let gy = c; gy <= d; gy++) for (let gx = a; gx <= b; gx++) list[fill[gy * nx + gx]++] = i;
  }
  return { count: n, rec, x0: xMin, y0: yMin, cell, nx, ny, start: counts, list, zMin, zMax };
}

/** Does the half-line o + t·d, t > 0, pass through the crown solid of record o? */
function crossesCrown(r: Float64Array, o: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMax = Infinity): boolean {
  const cx = r[o + 1], cy = r[o + 2], z0 = r[o + 3], z1 = r[o + 4], R = r[o + 5];
  const px = ox - cx, py = oy - cy;
  // Slab z0 ≤ z ≤ z1.
  let tLo = 0, tHi = tMax;
  if (dz !== 0) {
    let a = (z0 - oz) / dz, b = (z1 - oz) / dz;
    if (a > b) { const s = a; a = b; b = s; }
    tLo = Math.max(tLo, a); tHi = Math.min(tHi, b);
  } else if (oz < z0 || oz > z1) return false;
  if (!(tHi > tLo)) return false;
  let A: number, B: number, C: number;
  if (r[o] === 0) {
    // Ellipsoid: ((x−cx)² + (y−cy)²)/R² + (z−zc)²/c² ≤ 1.
    const zc = 0.5 * (z0 + z1), c = 0.5 * (z1 - z0), k = (R * R) / (c * c), pz = oz - zc;
    A = dx * dx + dy * dy + k * dz * dz; B = 2 * (px * dx + py * dy + k * pz * dz); C = px * px + py * py + k * pz * pz - R * R;
  } else {
    // Cone, apex up at z1: (x−cx)² + (y−cy)² ≤ (R/H)²·(z1 − z)², with z ≤ z1 from the slab.
    const s = R / (z1 - z0), q = z1 - oz;
    A = dx * dx + dy * dy - s * s * dz * dz; B = 2 * (px * dx + py * dy + s * s * q * dz); C = px * px + py * py - s * s * q * q;
  }
  // Is A t² + B t + C ≤ 0 anywhere on (tLo, tHi)?
  if (Math.abs(A) < 1e-14) {
    if (Math.abs(B) < 1e-14) return C <= 0;
    const t = -C / B;
    return B > 0 ? t > tLo : t < tHi;
  }
  const disc = B * B - 4 * A * C;
  if (disc < 0) return A < 0; // A < 0: holds everywhere; A > 0: nowhere
  const sq = Math.sqrt(disc);
  let t1 = (-B - sq) / (2 * A), t2 = (-B + sq) / (2 * A);
  if (t1 > t2) { const s = t1; t1 = t2; t2 = s; }
  if (A > 0) return Math.max(t1, tLo) < Math.min(t2, tHi); // inside between the roots
  // A < 0 (cone, ray steeper than its side): holds outside the roots.
  return tLo < t1 || tHi > t2;
}

/** Does the half-line hit the trunk (vertical cylinder, closed at the bottom by the ground)? */
function hitsTrunk(r: Float64Array, o: number, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMax = Infinity): boolean {
  const rt = r[o + 6];
  if (!(rt > 0)) return false;
  const zb = r[o + 7], zt = r[o + 8];
  const px = ox - r[o + 1], py = oy - r[o + 2];
  const A = dx * dx + dy * dy, B = 2 * (px * dx + py * dy), C = px * px + py * py - rt * rt;
  let tLo = 0, tHi = tMax;
  if (A < 1e-14) {
    if (C > 0) return false; // vertical ray outside the trunk
  } else {
    const disc = B * B - 4 * A * C;
    if (disc <= 0) return false;
    const sq = Math.sqrt(disc);
    tLo = Math.max(tLo, (-B - sq) / (2 * A)); tHi = Math.min(tHi, (-B + sq) / (2 * A));
  }
  if (dz !== 0) {
    let a = (zb - oz) / dz, b = (zt - oz) / dz;
    if (a > b) { const s = a; a = b; b = s; }
    tLo = Math.max(tLo, a); tHi = Math.min(tHi, b);
  } else if (oz < zb || oz > zt) return false;
  return tHi > tLo;
}

/** Scratch for one query (per worker). */
export interface TreeRay {
  on: number;
  off: number;
  /** Mailbox: last ray stamp per tree, so a tree in several grid cells counts once. */
  stamp: Uint32Array;
  ray: number;
}

export function treeRayScratch(index: TreeIndex): TreeRay {
  return { on: 1, off: 1, stamp: new Uint32Array(index.count), ray: 0 };
}

/**
 * Transmittance of the half-line o + t·d (t > 0, d unit) through all trees: `on` with leaves,
 * `off` in leaf-off months (deciduous crowns leafless). 0 if a trunk is hit. Results in `s`.
 * Only the part of the ray with t < tMax counts (e.g. up to the wall it hits).
 */
export function traceTrees(index: TreeIndex, s: TreeRay, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, tMax = Infinity): void {
  s.on = 1; s.off = 1;
  if (index.count === 0) return;
  if (++s.ray === 0xffffffff) { s.stamp.fill(0); s.ray = 1; }
  const stamp = s.ray, rec = index.rec;
  // Parameter range where the ray is within the trees' height band and the grid's box.
  let t0 = 0, t1 = tMax;
  if (dz > 1e-12) { t0 = Math.max(t0, (index.zMin - oz) / dz); t1 = Math.min(t1, (index.zMax - oz) / dz); }
  else if (dz < -1e-12) { t0 = Math.max(t0, (index.zMax - oz) / dz); t1 = Math.min(t1, (index.zMin - oz) / dz); }
  else if (oz < index.zMin || oz > index.zMax) return;
  const X0 = index.x0, Y0 = index.y0, X1 = X0 + index.nx * index.cell, Y1 = Y0 + index.ny * index.cell;
  if (Math.abs(dx) > 1e-12) {
    let a = (X0 - ox) / dx, b = (X1 - ox) / dx;
    if (a > b) { const q = a; a = b; b = q; }
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
  } else if (ox < X0 || ox > X1) return;
  if (Math.abs(dy) > 1e-12) {
    let a = (Y0 - oy) / dy, b = (Y1 - oy) / dy;
    if (a > b) { const q = a; a = b; b = q; }
    t0 = Math.max(t0, a); t1 = Math.min(t1, b);
  } else if (oy < Y0 || oy > Y1) return;
  if (!(t1 >= t0)) return;
  // 2-D DDA over the grid cells the xy projection crosses between t0 and t1.
  const cell = index.cell, nx = index.nx, ny = index.ny;
  const sx = ox + dx * t0, sy = oy + dy * t0;
  let gx = Math.min(nx - 1, Math.max(0, Math.floor((sx - X0) / cell)));
  let gy = Math.min(ny - 1, Math.max(0, Math.floor((sy - Y0) / cell)));
  const stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1;
  const hx = Math.hypot(dx, dy) < 1e-12; // (near-)vertical ray: one cell
  let tMaxX = Math.abs(dx) > 1e-12 ? (X0 + (gx + (dx > 0 ? 1 : 0)) * cell - ox) / dx : Infinity;
  let tMaxY = Math.abs(dy) > 1e-12 ? (Y0 + (gy + (dy > 0 ? 1 : 0)) * cell - oy) / dy : Infinity;
  const tDX = Math.abs(dx) > 1e-12 ? cell / Math.abs(dx) : Infinity, tDY = Math.abs(dy) > 1e-12 ? cell / Math.abs(dy) : Infinity;
  for (;;) {
    const g = gy * nx + gx;
    for (let k = index.start[g]; k < index.start[g + 1]; k++) {
      const i = index.list[k];
      if (s.stamp[i] === stamp) continue;
      s.stamp[i] = stamp;
      const o = i * REC;
      if (hitsTrunk(rec, o, ox, oy, oz, dx, dy, dz, tMax)) { s.on = 0; s.off = 0; return; }
      if (crossesCrown(rec, o, ox, oy, oz, dx, dy, dz, tMax)) { s.on *= rec[o + 9]; s.off *= rec[o + 10]; }
    }
    if (hx) break;
    if (tMaxX < tMaxY) {
      if (tMaxX > t1) break;
      gx += stepX; tMaxX += tDX;
      if (gx < 0 || gx >= nx) break;
    } else {
      if (tMaxY > t1) break;
      gy += stepY; tMaxY += tDY;
      if (gy < 0 || gy >= ny) break;
    }
  }
}

/**
 * Sparse tree factors for a visibility result: for every cell and direction the opaque pass
 * left visible (bit set) and that crosses a crown or trunk, the factor with leaves and leaf-off.
 * Directions not listed have factor 1 (visible bit) or 0 (blocked bit).
 */
export interface TreeFactors {
  /** Per cell (n + 1): first entry of the cell. */
  start: Uint32Array;
  dir: Uint32Array;
  on: Float32Array;
  off: Float32Array;
}

export interface TreeFactorJob {
  points: Float32Array;
  normals: Float32Array;
  dirs: { count: number; vectors: Float32Array };
  /** Visibility bits of these cells (one word per 32 directions), as computeVisibility / runVisibility. */
  bits: Uint32Array;
  twoSided: boolean;
  /** The ray offset the visibility pass used (RunStats.offset). */
  offset: number;
  /**
   * Two-sided cells: "max" (default) keeps the brighter face, as Radiation does; "sum" adds both
   * faces, as Sun Hours does (each sun counts on whichever face it is in front of).
   */
  combine?: "max" | "sum";
}

/** Same ray origins as computeVisibility: front face when the direction is in front, back face when behind (two-sided). */
export function treeFactors(job: TreeFactorJob, index: TreeIndex, scratch = treeRayScratch(index)): TreeFactors {
  const n = Math.floor(job.points.length / 3), nd = job.dirs.count, W = Math.ceil(nd / 32);
  const start = new Uint32Array(n + 1);
  let cap = 64, used = 0;
  let dir = new Uint32Array(cap), on = new Float32Array(cap), off = new Float32Array(cap);
  const dv = new Float64Array(3 * nd);
  for (let j = 0; j < nd; j++) {
    const x = job.dirs.vectors[3 * j], y = job.dirs.vectors[3 * j + 1], z = job.dirs.vectors[3 * j + 2];
    const l = Math.hypot(x, y, z) || 1;
    dv[3 * j] = x / l; dv[3 * j + 1] = y / l; dv[3 * j + 2] = z / l;
  }
  const off0 = job.offset;
  for (let c = 0; c < n; c++) {
    start[c] = used;
    if (index.count === 0) continue;
    const px = job.points[3 * c], py = job.points[3 * c + 1], pz = job.points[3 * c + 2];
    let nx = job.normals[3 * c], ny = job.normals[3 * c + 1], nz = job.normals[3 * c + 2];
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 0) { nx /= nl; ny /= nl; nz /= nl; }
    for (let j = 0; j < nd; j++) {
      if (!(job.bits[c * W + (j >>> 5)] & (1 << (j & 31)))) continue;
      const dx = dv[3 * j], dy = dv[3 * j + 1], dz = dv[3 * j + 2];
      const dot = nx * dx + ny * dy + nz * dz;
      const sgn = dot > 0 ? 1 : dot < 0 && job.twoSided ? -1 : 0;
      if (sgn === 0) continue;
      traceTrees(index, scratch, px + sgn * nx * off0, py + sgn * ny * off0, pz + sgn * nz * off0, dx, dy, dz);
      if (scratch.on === 1 && scratch.off === 1) continue;
      if (used === cap) {
        cap *= 2;
        const d2 = new Uint32Array(cap); d2.set(dir); dir = d2;
        const a2 = new Float32Array(cap); a2.set(on); on = a2;
        const b2 = new Float32Array(cap); b2.set(off); off = b2;
      }
      dir[used] = j; on[used] = scratch.on; off[used] = scratch.off; used++;
    }
  }
  start[n] = used;
  return { start, dir: dir.slice(0, used), on: on.slice(0, used), off: off.slice(0, used) };
}

/**
 * Leaf-off months (1–12) for deciduous trees. Default December–February, assumed for Baghdad's
 * common deciduous street trees (e.g. Melia, Morus); editable per project.
 */
export const DEFAULT_LEAF_OFF_MONTHS = [12, 1, 2];

/**
 * Like integrateRadiation (radiation.ts) with the trees applied: per cell the sum over visible
 * directions of value × transmittance × (|cos| or 1), front and back faces separately, then the
 * brighter face when two-sided. `valsOn` are the direction values for the leaf-on part of the
 * period and `valsOff` for the leaf-off part (pass zeros when the period has none).
 */
export function integrateTreeFiltered(
  job: TreeFactorJob, index: TreeIndex, valsOn: ArrayLike<number>, valsOff: ArrayLike<number>, cosine: boolean, scratch = treeRayScratch(index),
): Float32Array {
  const n = Math.floor(job.points.length / 3), nd = job.dirs.count, W = Math.ceil(nd / 32);
  const out = new Float32Array(n);
  const dv = new Float64Array(3 * nd);
  for (let j = 0; j < nd; j++) {
    const x = job.dirs.vectors[3 * j], y = job.dirs.vectors[3 * j + 1], z = job.dirs.vectors[3 * j + 2];
    const l = Math.hypot(x, y, z) || 1;
    dv[3 * j] = x / l; dv[3 * j + 1] = y / l; dv[3 * j + 2] = z / l;
  }
  const off0 = job.offset;
  for (let c = 0; c < n; c++) {
    const px = job.points[3 * c], py = job.points[3 * c + 1], pz = job.points[3 * c + 2];
    let nx = job.normals[3 * c], ny = job.normals[3 * c + 1], nz = job.normals[3 * c + 2];
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 0) { nx /= nl; ny /= nl; nz /= nl; }
    let front = 0, back = 0;
    for (let w = 0; w < W; w++) {
      let word = job.bits[c * W + w];
      while (word !== 0) {
        const b = 31 - Math.clz32(word & -word);
        word &= word - 1;
        const j = (w << 5) + b;
        if (j >= nd) break;
        const dx = dv[3 * j], dy = dv[3 * j + 1], dz = dv[3 * j + 2];
        const dot = nx * dx + ny * dy + nz * dz;
        const sgn = dot > 0 ? 1 : dot < 0 && job.twoSided ? -1 : 0;
        if (sgn === 0) continue;
        let on = 1, off = 1;
        if (index.count) {
          traceTrees(index, scratch, px + sgn * nx * off0, py + sgn * ny * off0, pz + sgn * nz * off0, dx, dy, dz);
          on = scratch.on; off = scratch.off;
        }
        const v = (valsOn[j] * on + valsOff[j] * off) * (cosine ? Math.abs(dot) : 1);
        if (sgn > 0) front += v; else back += v;
      }
    }
    out[c] = !job.twoSided ? front : job.combine === "sum" ? front + back : Math.max(front, back);
  }
  return out;
}
