/**
 * Smooth display of grid results.
 *
 * The analysis itself stays per cell (one value per test point). For display
 * only, the cell values are turned into a continuous field:
 * 1. each lattice node (cell corner) gets the area-weighted mean of the
 *    cells around it;
 * 2. each drawing vertex gets the bilinear interpolation of the 4 nodes of
 *    its lattice square, so its value depends only on where it is. Vertices
 *    on a hidden edge of the input triangulation (a quad's diagonal, an
 *    n-gon's fan, a T-junction) therefore get the same value from both sides
 *    and no line shows where there is no edge;
 * 3. where two regions meet at a shallow angle (facets of a curved surface:
 *    normals within CREASE_DEG), the vertices they share are averaged, so
 *    domes and vaults stay smooth; a wall corner or the two faces of a thin
 *    wall never blend;
 * 4. the fan centre of each piece follows the average change of its outline.
 * The GPU interpolates the vertex values and looks the colour up per pixel.
 * This removes the staircase look of flat cells without changing any number
 * in the results.
 */
import type { AnalysisGrid } from "./grid";

const CREASE_DEG = 50;
const COS_CREASE = Math.cos((CREASE_DEG * Math.PI) / 180);

/**
 * Display values for gridGeometry(grid, smooth): one per vertex when smooth
 * (indexed geometry), 3 per triangle (one per corner, the cell's own value) when flat.
 */
export function gridVertexValues(grid: AnalysisGrid, values: ArrayLike<number>, smooth = true): Float32Array {
  const nTri = grid.triangleCell.length;
  if (!smooth) {
    const out = new Float32Array(nTri * 3);
    for (let t = 0; t < nTri; t++) out[3 * t] = out[3 * t + 1] = out[3 * t + 2] = values[grid.triangleCell[t]];
    return out;
  }
  const nv = grid.vertices.length / 3;
  // 1. Node values.
  const nSum = new Float64Array(grid.nodeCount), nW = new Float64Array(grid.nodeCount);
  for (let c = 0; c < grid.count; c++) {
    const v = values[c];
    if (Number.isNaN(v)) continue;
    const a = grid.areas[c] > 0 ? grid.areas[c] : 1e-12;
    for (let k = 0; k < 4; k++) {
      const n = grid.cellNodes[4 * c + k];
      if (n >= 0) { nSum[n] += v * a; nW[n] += a; }
    }
  }
  // Vertex -> one cell (normal, fallback value); centres = first index of each fan.
  const vCell = new Int32Array(nv).fill(-1);
  const isCentre = new Uint8Array(nv);
  for (let t = 0; t < nTri; t++) {
    const c = grid.triangleCell[t];
    for (let k = 0; k < 3; k++) vCell[grid.faces[3 * t + k]] = c;
    isCentre[grid.faces[3 * t]] = 1;
  }
  // 2. Bilinear per vertex.
  const out = new Float32Array(nv);
  const base = new Float32Array(nv);
  for (let v = 0; v < nv; v++) {
    if (vCell[v] < 0) continue;
    let s = 0, w = 0;
    for (let k = 0; k < 4; k++) {
      const n = grid.vertexNodes[4 * v + k];
      if (n < 0 || !(nW[n] > 0)) continue;
      const wk = grid.vertexWeights[4 * v + k];
      s += wk * (nSum[n] / nW[n]);
      w += wk;
    }
    out[v] = base[v] = w > 0 ? s / w : values[vCell[v]];
  }
  // 3. Blend coincident outline vertices of neighbouring regions within the crease angle.
  const N = grid.normals;
  const q = 1e4; // 0.1 mm
  let cap = 1;
  while (cap < nv * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1);
  const next = new Int32Array(nv).fill(-1); // chain of vertices at the same position
  const P = grid.vertices;
  const qx = new Float64Array(nv), qy = new Float64Array(nv), qz = new Float64Array(nv);
  let shared = false;
  for (let v = 0; v < nv; v++) {
    if (vCell[v] < 0 || isCentre[v]) continue;
    const x = Math.round(P[3 * v] * q), y = Math.round(P[3 * v + 1] * q), z = Math.round(P[3 * v + 2] * q);
    qx[v] = x; qy[v] = y; qz[v] = z;
    let h = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791)) & (cap - 1);
    for (;;) {
      const r = table[h];
      if (r < 0) { table[h] = v; break; }
      if (qx[r] === x && qy[r] === y && qz[r] === z) { next[v] = next[r]; next[r] = v; shared = true; break; }
      h = (h + 1) & (cap - 1);
    }
  }
  if (shared) {
    for (let s = 0; s < cap; s++) {
      const head = table[s];
      if (head < 0 || next[head] < 0) continue;
      const group: number[] = [];
      for (let v = head; v >= 0; v = next[v]) group.push(v);
      for (const v of group) {
        const c = vCell[v];
        let sum = 0, cnt = 0;
        for (const u of group) {
          const cu = vCell[u];
          if (N[3 * c] * N[3 * cu] + N[3 * c + 1] * N[3 * cu + 1] + N[3 * c + 2] * N[3 * cu + 2] < COS_CREASE) continue;
          sum += base[u];
          cnt++;
        }
        out[v] = sum / cnt;
      }
    }
    // 4. Fan centres follow the mean change of their outline.
    const corr = new Float64Array(nv), cnt = new Float64Array(nv);
    for (let t = 0; t < nTri; t++) {
      const c = grid.faces[3 * t], a = grid.faces[3 * t + 1], b = grid.faces[3 * t + 2];
      corr[c] += out[a] - base[a] + out[b] - base[b];
      cnt[c] += 2;
    }
    for (let v = 0; v < nv; v++) if (isCentre[v] && cnt[v] > 0) out[v] = base[v] + corr[v] / cnt[v];
  }
  return out;
}
