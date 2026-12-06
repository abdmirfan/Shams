/**
 * Smooth display of grid results.
 *
 * The analysis itself stays per cell (one value per test point). For display
 * only, each drawing vertex gets the area-weighted mean of the cells that
 * touch it on the same surface, and the GPU interpolates that value across
 * each triangle and looks the colour up per pixel. This removes the
 * staircase look of flat cells without changing any number in the results.
 *
 * "Same surface" = cells whose normals are within CREASE_DEG of each other,
 * so a wall corner or the two faces of a thin wall never blend, while curved
 * surfaces (domes, vaults) stay smooth.
 */
import type { AnalysisGrid } from "./grid";

const CREASE_DEG = 50;
const COS_CREASE = Math.cos((CREASE_DEG * Math.PI) / 180);

/** One value per drawing vertex (3 per triangle), aligned with AnalysisGrid.triangles. */
export function gridVertexValues(grid: AnalysisGrid, values: ArrayLike<number>, smooth = true): Float32Array {
  const nTri = grid.triangleCell.length;
  const out = new Float32Array(nTri * 3);
  if (!smooth) {
    for (let t = 0; t < nTri; t++) out[3 * t] = out[3 * t + 1] = out[3 * t + 2] = values[grid.triangleCell[t]];
    return out;
  }
  const tri = grid.triangles;
  const nv = nTri * 3;
  // Weld vertices by position (0.1 mm grid) with an open-addressing hash on the
  // quantised coordinates (no string keys: ~10x faster at 200k cells).
  const q = 1e4;
  const qx = new Float64Array(nv), qy = new Float64Array(nv), qz = new Float64Array(nv);
  let cap = 1;
  while (cap < nv * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1); // -> first vertex with this position
  const weld = new Int32Array(nv); // vertex -> representative vertex
  for (let v = 0; v < nv; v++) {
    const x = Math.round(tri[3 * v] * q), y = Math.round(tri[3 * v + 1] * q), z = Math.round(tri[3 * v + 2] * q);
    qx[v] = x; qy[v] = y; qz[v] = z;
    let hsh = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) & (cap - 1);
    for (;;) {
      const r = table[hsh];
      if (r < 0) { table[hsh] = v; weld[v] = v; break; }
      if (qx[r] === x && qy[r] === y && qz[r] === z) { weld[v] = r; break; }
      hsh = (hsh + 1) & (cap - 1);
    }
  }
  // Cells using each welded position (CSR lists, duplicates removed).
  const count = new Int32Array(nv + 1);
  for (let v = 0; v < nv; v++) count[weld[v] + 1]++;
  for (let v = 0; v < nv; v++) count[v + 1] += count[v];
  const fill = count.slice(0, nv);
  const cellsAt = new Int32Array(nv);
  const len = new Int32Array(nv);
  for (let v = 0; v < nv; v++) {
    const r = weld[v], c = grid.triangleCell[(v / 3) | 0], s0 = count[r];
    let dup = false;
    for (let k = s0; k < s0 + len[r]; k++) if (cellsAt[k] === c) { dup = true; break; }
    if (!dup) { cellsAt[fill[r]++] = c; len[r]++; }
  }
  const N = grid.normals, A = grid.areas;
  for (let v = 0; v < nv; v++) {
    const c0 = grid.triangleCell[(v / 3) | 0];
    const nx = N[3 * c0], ny = N[3 * c0 + 1], nz = N[3 * c0 + 2];
    const r = weld[v];
    let sum = 0, w = 0;
    for (let k = count[r], e = count[r] + len[r]; k < e; k++) {
      const c = cellsAt[k];
      const val = values[c];
      if (Number.isNaN(val)) continue;
      if (nx * N[3 * c] + ny * N[3 * c + 1] + nz * N[3 * c + 2] < COS_CREASE) continue;
      const a = A[c] > 0 ? A[c] : 1e-6;
      sum += val * a;
      w += a;
    }
    out[v] = w > 0 ? sum / w : values[c0];
  }
  return out;
}
