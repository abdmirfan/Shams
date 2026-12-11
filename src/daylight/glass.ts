/**
 * Thin glass solids (daylight): one window, one pane.
 *
 * Radiance `glass` is a complete thin pane: one polygon transmits the glazing's visible transmittance
 * Tn with both surface reflections included. A window imported as a solid (front face, back face and
 * narrow edge faces, as most IFC, Revit, SketchUp and Rhino exports and the shipped examples model
 * it) is two panes in series to Radiance and transmits about Tn²: daylight through it would be about
 * 40 % low at Tn 0.64. The library's glazing values are those of the whole glazing unit (single or
 * double), so the physically right model of such a solid is one glass surface with that Tn.
 *
 * What this does, on the glass triangles only (no DOM, no THREE):
 *  1. Sheets: glass triangles that share a corner, lie in one plane facing the same way and do not
 *     overlap, with one modifier, are one sheet (a face of a solid, or a whole thin pane).
 *  2. Overlap: four sample points per triangle are projected onto parallel glass triangles of other
 *     sheets (normals within about 10°, either orientation). A sample "is covered" by a sheet when
 *     its projection falls inside one of the sheet's triangles at a plane distance of GLASS_GAP or
 *     less (0.1 m: the thickness of any glazing unit or glass solid, less than a box window's gap).
 *  3. One pane per stack: a sheet is left out when every sample of it is covered by sheets that
 *     extend beyond it (or, for two sheets that cover each other, by the larger one, or the first of
 *     two equal ones), smaller sheets first. So of the two faces of a glass solid one is written, and
 *     of a coincident duplicate one copy.
 *  4. Edge faces: a narrow glass sheet (every triangle at most GLASS_GAP wide) that joins a left-out
 *     face to the face kept for it is the solid's edge and is left out too.
 * Ambiguous glass is not guessed: glass that overlaps other glass within GLASS_GAP only in part, or
 * with a different transmittance, is kept as modelled and reported (`ambiguousArea`), and parallel
 * glass layers GLASS_GAP to GLASS_LAYER_REACH apart (a box window, a double-skin facade) are kept as
 * separate panes and reported (`layeredArea`), so the panel can warn.
 */

/** Parallel glass faces at most this far apart (m) are one glass solid, written as one pane. */
export const GLASS_GAP = 0.1;
/** Parallel glass layers from GLASS_GAP up to this distance (m) are reported as separate panes. */
export const GLASS_LAYER_REACH = 0.3;

export interface ThinGlassReport {
  /** Glass solids (or doubled glass faces) written as one pane: the number of second faces left out. */
  solids: number;
  /** Triangles left out (second faces and edge faces). */
  dropped: number;
  /** Area of the glass left out, m². */
  droppedArea: number;
  /** Glass kept although another glass surface overlaps it within GLASS_GAP in part, or has another transmittance (m²): light may cross both. */
  ambiguousArea: number;
  /** Glass kept with another parallel glass layer GLASS_GAP to GLASS_LAYER_REACH away (m²): treated as separate panes. */
  layeredArea: number;
}

export const emptyGlassReport = (): ThinGlassReport => ({ solids: 0, dropped: 0, droppedArea: 0, ambiguousArea: 0, layeredArea: 0 });

const PARALLEL = Math.cos((10 * Math.PI) / 180);
const COPLANAR_DOT = 0.9999;
const COPLANAR_DIST = 2e-4;
/** Glass faces this close (m) are copies of one face, joined or not. */
const COINCIDENT = 1e-3;
/** Inside tolerance of a projected sample, m (float32 corners of a model a few hundred metres across). */
const INSIDE_TOL = 1e-4;
const FULL = 1 - 1e-6;
const MAX_CELLS = 4096;

/**
 * Glass triangles to leave out of the Radiance scene. `modifier[t]` is triangle t's modifier and
 * `isGlass[k]` says whether modifier k is glass. `check` is awaited now and then, so a UI thread can yield.
 */
export async function thinGlass(
  positions: Float32Array, count: number, modifier: ArrayLike<number>, isGlass: readonly boolean[], check: () => Promise<void> = async () => {},
): Promise<{ skip: Uint8Array | null; report: ThinGlassReport }> {
  const report = emptyGlassReport();
  // Glass triangles with an area (degenerate ones are dropped by the scene writer anyway).
  const idx: number[] = [];
  for (let t = 0; t < count; t++) {
    if (isGlass[modifier[t]] && triArea(positions, 9 * t) > 1e-8) idx.push(t);
    if ((t & 65535) === 65535) await check();
  }
  const m = idx.length;
  if (m < 2) return { skip: null, report };

  const N = new Float64Array(3 * m), C = new Float64Array(3 * m), A = new Float64Array(m), ext = new Float64Array(m), mod = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    const o = 9 * idx[i], p = positions;
    const ax = p[o + 3] - p[o], ay = p[o + 4] - p[o + 1], az = p[o + 5] - p[o + 2];
    const bx = p[o + 6] - p[o], by = p[o + 7] - p[o + 1], bz = p[o + 8] - p[o + 2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    const L = Math.hypot(cx, cy, cz);
    N[3 * i] = cx / L; N[3 * i + 1] = cy / L; N[3 * i + 2] = cz / L;
    A[i] = L / 2;
    for (let k = 0; k < 3; k++) C[3 * i + k] = (p[o + k] + p[o + 3 + k] + p[o + 6 + k]) / 3;
    let e = 0;
    for (let k = 0; k < 3; k++) e = Math.max(e, Math.max(p[o + k], p[o + 3 + k], p[o + 6 + k]) - Math.min(p[o + k], p[o + 3 + k], p[o + 6 + k]));
    ext[i] = e;
    mod[i] = modifier[idx[i]];
    if ((i & 2047) === 2047) await check();
  }

  // 1. Sheets: union of coplanar glass triangles that share a corner (exact float32 corner). Solids:
  // union of all glass triangles that share a corner (a glass object, its faces joined by its edges).
  const parent = Int32Array.from({ length: m }, (_, i) => i), solidOf = Int32Array.from({ length: m }, (_, i) => i);
  const findIn = (u: Int32Array, i: number): number => { while (u[i] !== i) { u[i] = u[u[i]]; i = u[i]; } return i; };
  const unionIn = (u: Int32Array, a: number, b: number) => { const ra = findIn(u, a), rb = findIn(u, b); if (ra !== rb) u[Math.max(ra, rb)] = Math.min(ra, rb); };
  const find = (i: number) => findIn(parent, i);
  const union = (a: number, b: number) => unionIn(parent, a, b);
  /** Triangle i's centroid lies inside triangle j (j's plane, a margin inside its edges). */
  const centroidIn = (i: number, j: number) => {
    const o = 9 * idx[j], p = positions;
    for (let e = 0; e < 3; e++) {
      const a = o + 3 * e, b = o + 3 * ((e + 1) % 3);
      const ex = p[b] - p[a], ey = p[b + 1] - p[a + 1], ez = p[b + 2] - p[a + 2];
      const wx = C[3 * i] - p[a], wy = C[3 * i + 1] - p[a + 1], wz = C[3 * i + 2] - p[a + 2];
      const s = N[3 * j] * (ey * wz - ez * wy) + N[3 * j + 1] * (ez * wx - ex * wz) + N[3 * j + 2] * (ex * wy - ey * wx);
      if (s / Math.hypot(ex, ey, ez) <= INSIDE_TOL) return false;
    }
    return true;
  };
  // Same plane, same side (a double-sided copy has the opposite winding) and no overlap (a duplicate).
  const coplanar = (i: number, j: number) =>
    mod[i] === mod[j] && N[3 * i] * N[3 * j] + N[3 * i + 1] * N[3 * j + 1] + N[3 * i + 2] * N[3 * j + 2] >= COPLANAR_DOT &&
    Math.abs(N[3 * i] * (C[3 * j] - C[3 * i]) + N[3 * i + 1] * (C[3 * j + 1] - C[3 * i + 1]) + N[3 * i + 2] * (C[3 * j + 2] - C[3 * i + 2])) <= COPLANAR_DIST &&
    !centroidIn(i, j) && !centroidIn(j, i);
  /** Triangles at each corner position. */
  const corners = new Map<string, number[]>();
  for (let i = 0; i < m; i++) {
    const o = 9 * idx[i];
    for (let k = 0; k < 3; k++) {
      const key = `${positions[o + 3 * k]},${positions[o + 3 * k + 1]},${positions[o + 3 * k + 2]}`;
      const list = corners.get(key);
      if (list) list.push(i); else corners.set(key, [i]);
    }
    if ((i & 2047) === 2047) await check();
  }
  let n = 0;
  for (const list of corners.values()) {
    // One representative per plane at this corner keeps a many-triangle fan linear.
    const reps: number[] = [];
    for (const i of list) {
      unionIn(solidOf, i, list[0]);
      let joined = false;
      for (const r of reps) if (coplanar(i, r)) { union(i, r); joined = true; break; }
      if (!joined) reps.push(i);
    }
    if ((++n & 4095) === 0) await check();
  }
  const sheet = new Int32Array(m);
  for (let i = 0; i < m; i++) { sheet[i] = find(i); solidOf[i] = findIn(solidOf, i); } // a root is the smallest triangle: id and order
  const sheetArea = new Map<number, number>();
  for (let i = 0; i < m; i++) sheetArea.set(sheet[i], (sheetArea.get(sheet[i]) ?? 0) + A[i]);

  // 2. A grid over the glass, each triangle in every cell its box (grown by the reach) touches.
  const sorted = Float64Array.from(ext).sort();
  const h = Math.max(0.5, sorted[m >> 1]);
  const cells = new Map<number, number[]>();
  const big: number[] = [];
  const cell = (x: number) => Math.max(-90000, Math.min(90000, Math.floor(x / h)));
  const key = (ix: number, iy: number, iz: number) => ((ix + 100000) * 200001 + (iy + 100000)) * 200001 + (iz + 100000);
  for (let i = 0; i < m; i++) {
    const o = 9 * idx[i], p = positions;
    const lo = [0, 1, 2].map((k) => cell(Math.min(p[o + k], p[o + 3 + k], p[o + 6 + k]) - GLASS_LAYER_REACH));
    const hi = [0, 1, 2].map((k) => cell(Math.max(p[o + k], p[o + 3 + k], p[o + 6 + k]) + GLASS_LAYER_REACH));
    if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) > MAX_CELLS) { big.push(i); continue; }
    for (let x = lo[0]; x <= hi[0]; x++) for (let y = lo[1]; y <= hi[1]; y++) for (let z = lo[2]; z <= hi[2]; z++) {
      const k = key(x, y, z);
      const list = cells.get(k);
      if (list) list.push(i); else cells.set(k, [i]);
    }
    if ((i & 1023) === 1023) await check();
  }

  /** Calls `hit(j, distance)` for every parallel glass triangle j of another sheet whose plane, within the reach, holds the projection of p. */
  const covering = (i: number, px: number, py: number, pz: number, hit: (j: number, dist: number) => void) => {
    const list = cells.get(key(cell(px), cell(py), cell(pz)));
    const visit = (j: number) => {
      if (sheet[j] === sheet[i]) return;
      const nx = N[3 * j], ny = N[3 * j + 1], nz = N[3 * j + 2];
      if (Math.abs(N[3 * i] * nx + N[3 * i + 1] * ny + N[3 * i + 2] * nz) < PARALLEL) return;
      const o = 9 * idx[j], p = positions;
      const d = nx * (px - p[o]) + ny * (py - p[o + 1]) + nz * (pz - p[o + 2]);
      if (Math.abs(d) > GLASS_LAYER_REACH) return;
      const qx = px - d * nx, qy = py - d * ny, qz = pz - d * nz;
      // Signed distance of q from each edge, inside the triangle when all are >= -tolerance.
      for (let e = 0; e < 3; e++) {
        const a = o + 3 * e, b = o + 3 * ((e + 1) % 3);
        const ex = p[b] - p[a], ey = p[b + 1] - p[a + 1], ez = p[b + 2] - p[a + 2];
        const wx = qx - p[a], wy = qy - p[a + 1], wz = qz - p[a + 2];
        const s = nx * (ey * wz - ez * wy) + ny * (ez * wx - ex * wz) + nz * (ex * wy - ey * wx);
        if (s / Math.hypot(ex, ey, ez) < -INSIDE_TOL) return;
      }
      hit(j, Math.abs(d));
    };
    if (list) for (const j of list) visit(j);
    for (const j of big) visit(j);
  };
  /** The four sample points of triangle i: the centroid and the midpoints towards the corners. */
  const samples = (i: number, f: (x: number, y: number, z: number) => void) => {
    const o = 9 * idx[i];
    f(C[3 * i], C[3 * i + 1], C[3 * i + 2]);
    for (let k = 0; k < 3; k++) f((C[3 * i] + positions[o + 3 * k]) / 2, (C[3 * i + 1] + positions[o + 3 * k + 1]) / 2, (C[3 * i + 2] + positions[o + 3 * k + 2]) / 2);
  };

  /**
   * Faces i and j at plane distance d are two faces of one glass solid (or a copy of one face): same
   * transmittance, within the gap, and joined through the solid's edges or coincident. Parallel glass
   * of two separate objects within the gap is not merged (two windows side by side, a box window).
   */
  const pairs = (i: number, j: number, d: number) => d <= GLASS_GAP && mod[j] === mod[i] && (solidOf[i] === solidOf[j] || d <= COINCIDENT);
  // Pass 1: how much of each sheet each other sheet covers within the gap (same modifier only).
  const pair = new Map<number, Map<number, number>>();
  const near = new Set<number>(); // sheets with any parallel glass within the reach
  const seen = new Set<number>();
  for (let i = 0; i < m; i++) {
    const S = sheet[i];
    samples(i, (x, y, z) => {
      seen.clear();
      covering(i, x, y, z, (j, d) => {
        near.add(S);
        const T = sheet[j];
        if (!pairs(i, j, d) || seen.has(T)) return;
        seen.add(T);
        let row = pair.get(S);
        if (!row) pair.set(S, (row = new Map()));
        row.set(T, (row.get(T) ?? 0) + A[i] / 4);
      });
    });
    if ((i & 255) === 255) await check();
  }
  const cov = (S: number, T: number) => (pair.get(S)?.get(T) ?? 0) / sheetArea.get(S)!;
  /** T extends beyond S; or both cover each other and T is larger, or as large and first. */
  const dominates = (T: number, S: number) => {
    if (cov(T, S) < FULL) return true;
    if (cov(S, T) < FULL) return false;
    const aT = sheetArea.get(T)!, aS = sheetArea.get(S)!;
    return Math.abs(aT - aS) > 1e-6 * Math.max(aT, aS) ? aT > aS : T < S;
  };

  // Pass 2: a sheet whose every sample is covered by sheets that dominate it, and that are still in,
  // is left out. Smaller sheets first, so a sheet inside another goes and the outer one stays, and no
  // stack of partly overlapping sheets can lose all its glass.
  const trisOf = new Map<number, number[]>();
  for (let i = 0; i < m; i++) if (pair.has(sheet[i])) { const l = trisOf.get(sheet[i]); if (l) l.push(i); else trisOf.set(sheet[i], [i]); }
  const order = [...trisOf.keys()].sort((a, b) => sheetArea.get(a)! - sheetArea.get(b)! || b - a);
  const dropped = new Set<number>();
  const keepers = new Set<number>();
  let work = 0;
  for (const S of order) {
    let got = 0;
    const by = new Set<number>();
    for (const i of trisOf.get(S)!) {
      samples(i, (x, y, z) => {
        let hit = -1;
        covering(i, x, y, z, (j, d) => {
          const T = sheet[j];
          if (hit >= 0 || !pairs(i, j, d) || dropped.has(T) || !dominates(T, S)) return;
          hit = T;
        });
        if (hit >= 0) { got += A[i] / 4; by.add(hit); }
      });
      if ((++work & 255) === 0) await check();
    }
    if (got >= FULL * sheetArea.get(S)!) { dropped.add(S); for (const T of by) keepers.add(T); }
  }
  report.solids = dropped.size;

  /** Sheets no wider than the gap: the edge faces of a solid (or a glass slit). */
  const narrow = new Map<number, boolean>();
  for (let i = 0; i < m; i++) {
    const o = 9 * idx[i], p = positions;
    let longest = 0;
    for (let e = 0; e < 3; e++) {
      const a = o + 3 * e, b = o + 3 * ((e + 1) % 3);
      longest = Math.max(longest, Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]));
    }
    const width = (2 * A[i]) / longest;
    narrow.set(sheet[i], (narrow.get(sheet[i]) ?? true) && width <= GLASS_GAP + INSIDE_TOL);
  }

  // Edge faces: narrow sheets joining a left-out face to its kept face.
  if (dropped.size) {
    const touches = new Map<number, Set<number>>();
    for (const list of corners.values()) {
      const at = new Set(list.map((i) => sheet[i]));
      for (const S of at) {
        let s = touches.get(S);
        if (!s) touches.set(S, (s = new Set()));
        for (const T of at) s.add(T);
      }
      if ((++work & 4095) === 0) await check();
    }
    for (const [S, isNarrow] of narrow) {
      if (!isNarrow || dropped.has(S) || keepers.has(S)) continue;
      const t = touches.get(S)!;
      let toDropped = false, toKeeper = false;
      for (const T of t) { if (dropped.has(T)) toDropped = true; if (keepers.has(T) && !dropped.has(T)) toKeeper = true; }
      if (toDropped && toKeeper) dropped.add(S);
    }
  }

  // Pass 3: what is left that light may still cross twice, and parallel layers kept apart.
  for (let i = 0; i < m; i++) {
    const S = sheet[i];
    if (!near.has(S) || dropped.has(S)) continue;
    samples(i, (x, y, z) => {
      let gap = false, layer = false;
      covering(i, x, y, z, (j, d) => {
        // Edge faces of two solids side by side (a mullion between them) face each other: no matter.
        if (dropped.has(sheet[j]) || (narrow.get(S) && narrow.get(sheet[j]))) return;
        if (d <= GLASS_GAP) gap = true; else layer = true;
      });
      if (gap) report.ambiguousArea += A[i] / 4;
      else if (layer) report.layeredArea += A[i] / 4;
    });
    if ((i & 255) === 255) await check();
  }

  if (!dropped.size) return { skip: null, report };
  const skip = new Uint8Array(count);
  for (let i = 0; i < m; i++) if (dropped.has(sheet[i])) { skip[idx[i]] = 1; report.dropped++; report.droppedArea += A[i]; }
  return { skip, report };
}

function triArea(p: ArrayLike<number>, o: number): number {
  const ax = p[o + 3] - p[o], ay = p[o + 4] - p[o + 1], az = p[o + 5] - p[o + 2];
  const bx = p[o + 6] - p[o], by = p[o + 7] - p[o + 1], bz = p[o + 8] - p[o + 2];
  return Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2;
}
