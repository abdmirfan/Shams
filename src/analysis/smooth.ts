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
  // Weld vertices by position (0.1 mm grid). Each key lists the cells using it.
  const q = 1e4;
  const keyOf = (i: number) => `${Math.round(tri[3 * i] * q)},${Math.round(tri[3 * i + 1] * q)},${Math.round(tri[3 * i + 2] * q)}`;
  const users = new Map<string, number[]>();
  const keys: string[] = new Array(nTri * 3);
  for (let v = 0; v < nTri * 3; v++) {
    const k = keyOf(v);
    keys[v] = k;
    const c = grid.triangleCell[Math.floor(v / 3)];
    const list = users.get(k);
    if (!list) users.set(k, [c]);
    else if (!list.includes(c)) list.push(c);
  }
  const N = grid.normals, A = grid.areas;
  for (let v = 0; v < nTri * 3; v++) {
    const c0 = grid.triangleCell[Math.floor(v / 3)];
    const nx = N[3 * c0], ny = N[3 * c0 + 1], nz = N[3 * c0 + 2];
    let sum = 0, w = 0;
    for (const c of users.get(keys[v])!) {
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
