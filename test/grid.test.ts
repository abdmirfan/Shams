/**
 * Surface grid regions and smooth display: no seams along hidden edges
 * (bug "gradient shows edges where there are none", reported 2026-12-06).
 */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { filterGrid, gridArea, gridGeometry, groundGrid, surfaceGrid, type AnalysisGrid } from "../src/analysis/grid";
import { gridVertexValues } from "../src/analysis/smooth";

/** Triangle soup from [x,y,z] triples, 3 per triangle. */
function soup(...tris: number[][][]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(tris.flat(2), 3));
  return g;
}

/** A 20 x 8 wall in the plane y = 0 facing -y, made of long thin fan triangles (x 0..20) ... */
function thinFanWall(): number[][][] {
  const b0 = [0, 0, 0], b20 = [20, 0, 0];
  const top = [0, 5, 10, 15, 20].map((x) => [x, 0, 8]);
  const out = [[b0, b20, top[4]]];
  for (let k = 4; k > 0; k--) out.push([b0, top[k], top[k - 1]]);
  return out;
}
/** ... continued by a fine mesh (x 20..30) with its own vertices: T-junctions along x = 20. */
function fineWall(): number[][][] {
  const out: number[][][] = [];
  const at = (i: number, j: number) => [20 + i * 0.5, 0, j * 0.5];
  for (let j = 0; j < 16; j++) for (let i = 0; i < 20; i++) {
    const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
    if ((i * 7 + j * 3) % 5 < 2) out.push([a, b, c], [a, c, d]); else out.push([a, b, d], [b, c, d]);
  }
  return out;
}

/** Same 10 x 6 rectangle (z = 0, facing +z) triangulated three ways. */
const R = [[0, 0, 0], [10, 0, 0], [10, 6, 0], [0, 6, 0]];
const quadA = () => soup([R[0], R[1], R[2]], [R[0], R[2], R[3]]);
const quadB = () => soup([R[0], R[1], R[3]], [R[1], R[2], R[3]]);
function ngonFan(): THREE.BufferGeometry {
  // Rectangle with extra outline vertices, fanned from one corner (as OBJ/Rhino n-gons are).
  const ring = [[0, 0], [4, 0], [7, 0], [10, 0], [10, 2.5], [10, 6], [6, 6], [2.5, 6], [0, 6], [0, 3]].map(([x, y]) => [x, y, 0]);
  const t: number[][][] = [];
  for (let k = 1; k + 1 < ring.length; k++) t.push([ring[0], ring[k], ring[k + 1]]);
  return soup(...t);
}

/** Smooth display value at each drawing vertex, keyed by its rounded position (mm). */
function valuesByPosition(grid: AnalysisGrid, f: (x: number, y: number, z: number) => number): Map<string, number> {
  const vals = new Float32Array(grid.count);
  for (let i = 0; i < grid.count; i++) vals[i] = f(grid.centroids[3 * i], grid.centroids[3 * i + 1], grid.centroids[3 * i + 2]);
  const v = gridVertexValues(grid, vals, true);
  const used = new Uint8Array(v.length);
  for (const k of grid.faces) used[k] = 1;
  const out = new Map<string, number>();
  for (let k = 0; k < v.length; k++) {
    if (!used[k]) continue;
    const key = [0, 1, 2].map((a) => Math.round(grid.vertices[3 * k + a] * 1000)).join(",");
    out.set(key, v[k]);
  }
  return out;
}

/** Drawing edges with a vertex lying strictly inside them (T-junctions in the drawing mesh). */
function tJunctions(grid: AnalysisGrid): number {
  const P = grid.vertices;
  const used = new Set<number>(grid.faces);
  const verts = [...used];
  let bad = 0;
  const seen = new Set<string>();
  for (let t = 0; t < grid.faces.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = grid.faces[t + k], b = grid.faces[t + ((k + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2];
      const dx = P[3 * b] - ax, dy = P[3 * b + 1] - ay, dz = P[3 * b + 2] - az;
      const L2 = dx * dx + dy * dy + dz * dz;
      for (const v of verts) {
        if (v === a || v === b) continue;
        const px = P[3 * v] - ax, py = P[3 * v + 1] - ay, pz = P[3 * v + 2] - az;
        const s = (px * dx + py * dy + pz * dz) / L2;
        if (s <= 1e-6 || s >= 1 - 1e-6) continue;
        const ex = px - s * dx, ey = py - s * dy, ez = pz - s * dz;
        if (ex * ex + ey * ey + ez * ez < 1e-10) bad++;
      }
    }
  }
  return bad;
}

describe("surface grid: flat regions instead of per-triangle subdivision", () => {
  it("merges a wall of long thin triangles and a finely meshed wall (T-junctions) into one region", () => {
    const g = surfaceGrid([soup(...thinFanWall(), ...fineWall())], 1);
    expect(g.regions).toBe(1);
    expect(gridArea(g)).toBeCloseTo(30 * 8, 4);
    // 30 x 8 m at 1 m: exactly 240 square cells, whatever the triangulation.
    expect(g.count).toBe(240);
    for (let i = 0; i < g.count; i++) expect(g.areas[i]).toBeCloseTo(1, 4);
  });

  it("is conforming: every vertex on a hidden edge is shared by the pieces on both sides (no T-junctions)", () => {
    for (const geo of [soup(...thinFanWall(), ...fineWall()), quadA(), ngonFan()]) {
      const g = surfaceGrid([geo], 0.75);
      expect(tJunctions(g)).toBe(0);
    }
  });

  it("areas sum to the input area, also with holes, notches and several geometries", () => {
    // 10 x 10 slab with a 4 x 4 hole, as 8 triangles, plus a separate tilted triangle in a second geometry.
    const o = [[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, y]) => [x, y, 3]);
    const h = [[3, 3], [7, 3], [7, 7], [3, 7]].map(([x, y]) => [x, y, 3]);
    const ring: number[][][] = [];
    for (let k = 0; k < 4; k++) {
      const k1 = (k + 1) % 4;
      ring.push([o[k], o[k1], h[k1]], [o[k], h[k1], h[k]]);
    }
    const tri = soup([[0, 0, 0], [5, 1, 2], [1, 4, 6]]);
    const g = surfaceGrid([soup(...ring), tri], 0.6);
    const triArea = new THREE.Triangle(new THREE.Vector3(0, 0, 0), new THREE.Vector3(5, 1, 2), new THREE.Vector3(1, 4, 6)).getArea();
    expect(gridArea(g)).toBeCloseTo(100 - 16 + triArea, 3);
    // No test point in the hole; sources follow the input geometries.
    for (let i = 0; i < g.count; i++) {
      const x = g.centroids[3 * i], y = g.centroids[3 * i + 1], z = g.centroids[3 * i + 2];
      if (Math.abs(z - 3) < 1e-4) {
        expect(x > 3 + 1e-6 && x < 7 - 1e-6 && y > 3 + 1e-6 && y < 7 - 1e-6).toBe(false);
        expect(g.source[i]).toBe(0);
      } else expect(g.source[i]).toBe(1);
    }
  });

  it("lines cells up with the face: a rotated roof gets cells parallel to its edges", () => {
    const a = Math.PI / 7;
    const rot = (x: number, y: number) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), 0];
    const g = surfaceGrid([soup([rot(0, 0), rot(8, 0), rot(8, 4)], [rot(0, 0), rot(8, 4), rot(0, 4)])], 1);
    expect(g.count).toBe(32); // 8 x 4 whole cells, none cut
    for (let i = 0; i < g.count; i++) expect(g.areas[i]).toBeCloseTo(1, 4);
  });

  it("keeps real edges: faces of a box and the two faces of a thin wall stay separate regions", () => {
    const boxG = new THREE.BoxGeometry(4, 3, 2, 3, 2, 2);
    expect(surfaceGrid([boxG], 0.5).regions).toBe(6);
    const front = [[0, 0, 0], [5, 0, 0], [5, 0, 3]], back = [[0, 0.01, 0], [5, 0.01, 3], [5, 0.01, 0]];
    expect(surfaceGrid([soup(front, back)], 0.5).regions).toBe(2);
  });

  it("does not creep along a finely faceted curved surface", () => {
    // Cylinder r = 5 m with 64 facets (5.6 degrees apart): every facet is its own region.
    const cyl = new THREE.CylinderGeometry(5, 5, 6, 64, 1, true).rotateX(Math.PI / 2);
    expect(surfaceGrid([cyl], 1).regions).toBe(64);
  });

  it("caps the cell count by coarsening", () => {
    const g = surfaceGrid([soup(...thinFanWall(), ...fineWall()), ngonFan()], 0.01, { maxCells: 3000 });
    expect(g.count).toBeLessThanOrEqual(3000);
    expect(g.count).toBeGreaterThan(1500);
    expect(g.coarsened).toBe(true);
  });
});

describe("smooth display: continuous across hidden edges", () => {
  // A smooth "shadow edge" running at an angle across the rectangle.
  const field = (x: number, y: number) => 10 / (1 + Math.exp(-(x - 0.6 * y - 3)));

  it("gives the same display values whatever the hidden triangulation (quad diagonal either way, n-gon fan)", () => {
    const maps = [quadA(), quadB(), ngonFan()].map((geo) => valuesByPosition(surfaceGrid([geo], 0.5), field));
    // Compare at the lattice nodes (positions present in all three).
    let compared = 0;
    for (const [key, v] of maps[0]) {
      const others = maps.slice(1).map((m) => m.get(key));
      if (others.some((o) => o === undefined)) continue;
      for (const o of others) expect(o!).toBeCloseTo(v, 4);
      compared++;
    }
    expect(compared).toBeGreaterThanOrEqual(21 * 13); // every node of the 20 x 12 lattice
  });

  it("is continuous along a T-junction line: vertices at the same position get the same value", () => {
    const g = surfaceGrid([soup(...thinFanWall(), ...fineWall())], 0.8);
    const vals = new Float32Array(g.count);
    for (let i = 0; i < g.count; i++) vals[i] = field(g.centroids[3 * i], g.centroids[3 * i + 2]);
    const v = gridVertexValues(g, vals, true);
    const at = new Map<string, number>();
    for (let k = 0; k < v.length; k++) {
      const key = [0, 1, 2].map((a) => Math.round(g.vertices[3 * k + a] * 1e4)).join(",");
      const prev = at.get(key);
      if (prev !== undefined) expect(v[k]).toBeCloseTo(prev, 5);
      else at.set(key, v[k]);
    }
    // Values stay within the cells' range.
    expect(Math.min(...v)).toBeGreaterThanOrEqual(Math.min(...vals) - 1e-5);
    expect(Math.max(...v)).toBeLessThanOrEqual(Math.max(...vals) + 1e-5);
  });

  it("never blends across a real crease (wall corner), but blends facets of a curved surface", () => {
    // Two walls meeting at a right angle: 0 h on one, 10 h on the other.
    const south = [[0, 0, 0], [4, 0, 0], [4, 0, 3]], south2 = [[0, 0, 0], [4, 0, 3], [0, 0, 3]];
    const east = [[4, 0, 0], [4, 4, 0], [4, 4, 3]], east2 = [[4, 0, 0], [4, 4, 3], [4, 0, 3]];
    const g = surfaceGrid([soup(south, south2, east, east2)], 1);
    const vals = new Float32Array(g.count);
    for (let i = 0; i < g.count; i++) vals[i] = g.normals[3 * i] > 0.5 ? 10 : 0;
    const v = gridVertexValues(g, vals, true);
    for (let t = 0; t < g.triangleCell.length; t++) {
      const want = vals[g.triangleCell[t]];
      for (let k = 0; k < 3; k++) expect(v[g.faces[3 * t + k]]).toBeCloseTo(want, 6);
    }
    // Two facets 10 degrees apart sharing an edge: the shared vertices take a value in between.
    const a = (10 * Math.PI) / 180;
    const f1 = [[0, 0, 0], [3, 0, 0], [3, 0, 2]], f1b = [[0, 0, 0], [3, 0, 2], [0, 0, 2]];
    const p = (x: number, z: number) => [3 + x * Math.cos(a), x * Math.sin(a), z];
    const f2 = [p(0, 0), p(3, 0), p(3, 2)], f2b = [p(0, 0), p(3, 2), p(0, 2)];
    const c = surfaceGrid([soup(f1, f1b, f2, f2b)], 1);
    expect(c.regions).toBe(2);
    const cv = new Float32Array(c.count);
    for (let i = 0; i < c.count; i++) cv[i] = c.centroids[3 * i + 1] > 1e-3 ? 10 : 0;
    const out = gridVertexValues(c, cv, true);
    let onSeam = 0;
    for (let k = 0; k < out.length; k++) {
      if (Math.abs(c.vertices[3 * k] - 3) < 1e-4 && Math.abs(c.vertices[3 * k + 1]) < 1e-4) {
        expect(out[k]).toBeGreaterThan(1);
        expect(out[k]).toBeLessThan(9);
        onSeam++;
      }
    }
    expect(onSeam).toBeGreaterThan(0);
  });

  it("flat mode and the geometry line up; ground keeps working after filtering", () => {
    const g = groundGrid(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(6, 4, 1)), 1, { margin: 0 });
    const keep = Array.from({ length: g.count }, (_, i) => i % 3 !== 0);
    const f = filterGrid(g, keep);
    const vals = Array.from({ length: f.count }, (_, i) => i);
    const flat = gridVertexValues(f, vals, false);
    expect(flat.length).toBe(gridGeometry(f, false).getAttribute("position").count);
    const smooth = gridVertexValues(f, vals, true);
    expect(smooth.length).toBe(gridGeometry(f, true).getAttribute("position").count);
    for (const k of f.faces) {
      expect(Number.isFinite(smooth[k])).toBe(true);
      expect(smooth[k]).toBeGreaterThanOrEqual(0);
      expect(smooth[k]).toBeLessThanOrEqual(f.count - 1);
    }
  });
});
