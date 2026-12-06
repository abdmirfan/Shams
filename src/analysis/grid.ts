/**
 * Analysis grids for sun hours (and later radiation).
 *
 * A grid is a list of small "cells". Each cell has a test point (its
 * centroid), a unit normal (the side of the surface we are asking about),
 * an area, and the triangle(s) that draw it as a coloured result mesh.
 *
 * Two kinds of grid:
 * - Surface grid: every triangle of the selected geometry is cut into
 *   equal smaller triangles ("uniform barycentric subdivision"): each edge
 *   is split into n equal parts, which makes n x n sub-triangles that are
 *   exact scaled copies of the original. n is chosen so the longest edge of
 *   each sub-triangle is no longer than the cell size. One sub-triangle =
 *   one cell.
 * - Ground grid: a flat rectangle around the model (plus a margin) cut into
 *   square cells; each square is drawn as 2 triangles.
 *
 * Note for Ladybug comparisons: Ladybug grids faces into (mostly) square
 * cells, ours into triangles, so individual test points sit in different
 * places. Compare face/area averages, or compare at matching points.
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
  /** Triangles that draw the cells: 9 floats (3 vertices) per triangle. */
  triangles: Float32Array;
  /** Cell index of each drawing triangle (surface: 1 triangle per cell, ground: 2). */
  triangleCell: Uint32Array;
  /** Surface grids: index of the input geometry each cell came from. Ground: all 0. */
  source: Uint32Array;
  /** Cell size asked for (m). */
  requestedSize: number;
  /** Cell size actually used (m); larger than requested when the cell cap forced coarsening. */
  size: number;
  /** True when the cap forced a larger cell size than requested. */
  coarsened: boolean;
  /** Input triangles dropped because they had (almost) no area. */
  droppedDegenerate: number;
}

export interface GridOptions {
  /** Maximum number of cells (default 200,000). */
  maxCells?: number;
}

export const DEFAULT_MAX_CELLS = 200_000;

/** A triangle with less area than this (m2) is treated as degenerate. */
const MIN_AREA = 1e-8;

// ------------------------------------------------------------------ surface grid

interface Tri { ax: number; ay: number; az: number; bx: number; by: number; bz: number; cx: number; cy: number; cz: number; longest: number; src: number }

/** Reads every triangle of the geometries (indexed or not); drops degenerate ones. */
function readTriangles(geometries: THREE.BufferGeometry[]): { tris: Tri[]; dropped: number } {
  const tris: Tri[] = [];
  let dropped = 0;
  geometries.forEach((g, src) => {
    const pos = g.getAttribute("position");
    if (!pos) return;
    const index = g.getIndex();
    const n = index ? index.count : pos.count;
    for (let i = 0; i + 2 < n; i += 3) {
      const a = index ? index.getX(i) : i, b = index ? index.getX(i + 1) : i + 1, c = index ? index.getX(i + 2) : i + 2;
      const t: Tri = {
        ax: pos.getX(a), ay: pos.getY(a), az: pos.getZ(a),
        bx: pos.getX(b), by: pos.getY(b), bz: pos.getZ(b),
        cx: pos.getX(c), cy: pos.getY(c), cz: pos.getZ(c),
        longest: 0, src,
      };
      const [nx, ny, nz] = cross(t.bx - t.ax, t.by - t.ay, t.bz - t.az, t.cx - t.ax, t.cy - t.ay, t.cz - t.az);
      const area = 0.5 * Math.hypot(nx, ny, nz);
      if (!(area > MIN_AREA)) { dropped++; continue; }
      t.longest = Math.max(
        Math.hypot(t.bx - t.ax, t.by - t.ay, t.bz - t.az),
        Math.hypot(t.cx - t.bx, t.cy - t.by, t.cz - t.bz),
        Math.hypot(t.ax - t.cx, t.ay - t.cy, t.az - t.cz),
      );
      tris.push(t);
    }
  });
  return { tris, dropped };
}

/** Number of cells the subdivision makes at a given cell size. */
function cellsAt(tris: Tri[], size: number): number {
  let total = 0;
  for (const t of tris) {
    const n = Math.max(1, Math.ceil(t.longest / size - 1e-9));
    total += n * n;
  }
  return total;
}

/**
 * Smallest cell size >= `size` that keeps the total under `maxCells`.
 * The cell count only goes down as the size goes up, so a bisection works.
 */
function fitSize(tris: Tri[], size: number, maxCells: number): number {
  if (cellsAt(tris, size) <= maxCells) return size;
  let lo = size;
  let hi = size * 2;
  while (cellsAt(tris, hi) > maxCells) hi *= 2;
  for (let i = 0; i < 50 && hi - lo > 1e-4 * lo; i++) {
    const mid = (lo + hi) / 2;
    if (cellsAt(tris, mid) > maxCells) lo = mid; else hi = mid;
  }
  return hi;
}

/**
 * Builds a surface grid from world-space geometries.
 * Throws if the geometries alone have more triangles than `maxCells`
 * (each triangle needs at least one cell); simplify or select less geometry.
 */
export function surfaceGrid(geometries: THREE.BufferGeometry[], cellSize: number, options: GridOptions = {}): AnalysisGrid {
  if (!(cellSize > 0)) throw new RangeError("cell size must be > 0");
  const maxCells = options.maxCells ?? DEFAULT_MAX_CELLS;
  const { tris, dropped } = readTriangles(geometries);
  if (tris.length > maxCells) {
    throw new RangeError(`The selected surfaces have ${tris.length} triangles, more than the ${maxCells} cell limit. Select fewer surfaces or simplify the model.`);
  }
  const size = fitSize(tris, cellSize, maxCells);
  const count = cellsAt(tris, size);

  const centroids = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const areas = new Float32Array(count);
  const triangles = new Float32Array(count * 9);
  const triangleCell = new Uint32Array(count);
  const source = new Uint32Array(count);

  let k = 0;
  const emit = (src: number, nx: number, ny: number, nz: number, area: number,
    px: number, py: number, pz: number, qx: number, qy: number, qz: number, rx: number, ry: number, rz: number) => {
    centroids[3 * k] = (px + qx + rx) / 3;
    centroids[3 * k + 1] = (py + qy + ry) / 3;
    centroids[3 * k + 2] = (pz + qz + rz) / 3;
    normals[3 * k] = nx; normals[3 * k + 1] = ny; normals[3 * k + 2] = nz;
    areas[k] = area;
    const o = 9 * k;
    triangles[o] = px; triangles[o + 1] = py; triangles[o + 2] = pz;
    triangles[o + 3] = qx; triangles[o + 4] = qy; triangles[o + 5] = qz;
    triangles[o + 6] = rx; triangles[o + 7] = ry; triangles[o + 8] = rz;
    triangleCell[k] = k;
    source[k] = src;
    k++;
  };

  for (const t of tris) {
    const n = Math.max(1, Math.ceil(t.longest / size - 1e-9));
    // Face normal from the winding order (right-hand rule). Flipped faces
    // in the model give flipped normals here; see "two-sided" in sunhours.ts.
    const [cx_, cy_, cz_] = cross(t.bx - t.ax, t.by - t.ay, t.bz - t.az, t.cx - t.ax, t.cy - t.ay, t.cz - t.az);
    const len = Math.hypot(cx_, cy_, cz_);
    const nx = cx_ / len, ny = cy_ / len, nz = cz_ / len;
    // Every sub-triangle is a 1/n scaled copy, so all have the same area.
    const area = (0.5 * len) / (n * n);
    // Edge steps: u along A->B, v along A->C.
    const ux = (t.bx - t.ax) / n, uy = (t.by - t.ay) / n, uz = (t.bz - t.az) / n;
    const vx = (t.cx - t.ax) / n, vy = (t.cy - t.ay) / n, vz = (t.cz - t.az) / n;
    // Lattice point (i, j) = A + i*u + j*v, for i + j <= n.
    for (let j = 0; j < n; j++) {
      for (let i = 0; i + j < n; i++) {
        const p0x = t.ax + i * ux + j * vx, p0y = t.ay + i * uy + j * vy, p0z = t.az + i * uz + j * vz;
        // "Upright" triangle (i,j) (i+1,j) (i,j+1): same winding as the parent.
        emit(t.src, nx, ny, nz, area, p0x, p0y, p0z, p0x + ux, p0y + uy, p0z + uz, p0x + vx, p0y + vy, p0z + vz);
        // "Inverted" triangle (i+1,j) (i+1,j+1) (i,j+1), when it fits inside.
        if (i + j + 1 < n) {
          emit(t.src, nx, ny, nz, area,
            p0x + ux, p0y + uy, p0z + uz,
            p0x + ux + vx, p0y + uy + vy, p0z + uz + vz,
            p0x + vx, p0y + vy, p0z + vz);
        }
      }
    }
  }

  return {
    kind: "surface", count, centroids, normals, areas, triangles, triangleCell, source,
    requestedSize: cellSize, size, coarsened: size > cellSize, droppedDegenerate: dropped,
  };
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
  const count = nx * ny;

  const centroids = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const areas = new Float32Array(count).fill(size * size);
  const triangles = new Float32Array(count * 18);
  const triangleCell = new Uint32Array(count * 2);
  let k = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++, k++) {
      const ax = ox + i * size, ay = oy + j * size, bx = ax + size, by = ay + size;
      centroids[3 * k] = ax + size / 2; centroids[3 * k + 1] = ay + size / 2; centroids[3 * k + 2] = z;
      normals[3 * k + 2] = 1;
      // Two counter-clockwise triangles (seen from above), so their normals are +Z.
      triangles.set([ax, ay, z, bx, ay, z, bx, by, z, ax, ay, z, bx, by, z, ax, by, z], 18 * k);
      triangleCell[2 * k] = k;
      triangleCell[2 * k + 1] = k;
    }
  }
  return {
    kind: "ground", count, centroids, normals, areas, triangles, triangleCell, source: new Uint32Array(count),
    requestedSize: cellSize, size, coarsened: size > cellSize, droppedDegenerate: 0,
  };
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

/**
 * A non-indexed BufferGeometry that draws the grid (positions + flat normals).
 * Colour it with `gridVertexColors` from colors.ts set as the "color" attribute.
 */
export function gridGeometry(grid: AnalysisGrid): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(grid.triangles, 3));
  const nTri = grid.triangleCell.length;
  const nrm = new Float32Array(nTri * 9);
  for (let t = 0; t < nTri; t++) {
    const c = grid.triangleCell[t];
    for (let v = 0; v < 3; v++) {
      nrm[9 * t + 3 * v] = grid.normals[3 * c];
      nrm[9 * t + 3 * v + 1] = grid.normals[3 * c + 1];
      nrm[9 * t + 3 * v + 2] = grid.normals[3 * c + 2];
    }
  }
  g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  return g;
}

function cross(ax: number, ay: number, az: number, bx: number, by: number, bz: number): [number, number, number] {
  return [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
}

/** A copy of the grid with only the cells where keep[i] is true (drawing triangles follow). */
export function filterGrid(grid: AnalysisGrid, keep: ArrayLike<boolean>): AnalysisGrid {
  const map = new Int32Array(grid.count).fill(-1);
  let n = 0;
  for (let i = 0; i < grid.count; i++) if (keep[i]) map[i] = n++;
  if (n === grid.count) return grid;
  const centroids = new Float32Array(n * 3), normals = new Float32Array(n * 3), areas = new Float32Array(n), source = new Uint32Array(n);
  for (let i = 0; i < grid.count; i++) {
    const j = map[i];
    if (j < 0) continue;
    centroids.set(grid.centroids.subarray(3 * i, 3 * i + 3), 3 * j);
    normals.set(grid.normals.subarray(3 * i, 3 * i + 3), 3 * j);
    areas[j] = grid.areas[i];
    source[j] = grid.source[i];
  }
  let nt = 0;
  for (let t = 0; t < grid.triangleCell.length; t++) if (map[grid.triangleCell[t]] >= 0) nt++;
  const triangles = new Float32Array(nt * 9), triangleCell = new Uint32Array(nt);
  let k = 0;
  for (let t = 0; t < grid.triangleCell.length; t++) {
    const j = map[grid.triangleCell[t]];
    if (j < 0) continue;
    triangles.set(grid.triangles.subarray(9 * t, 9 * t + 9), 9 * k);
    triangleCell[k++] = j;
  }
  return { ...grid, count: n, centroids, normals, areas, source, triangles, triangleCell };
}
