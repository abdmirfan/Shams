/** Value probe on result maps (src/viewport/probe.ts) and the radiation split it shows. */
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { gridGeometry, surfaceGrid } from "../src/analysis/grid";
import { cellOfFace, isClick, CLICK_SLOP } from "../src/viewport/probe";
import { cellRadiationParts, integrateRadiation, wordsPerCell } from "../src/analysis/radiation";

function soup(...tris: number[][][]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(tris.flat(2), 3));
  return g;
}

describe("value probe", () => {
  // A 10 x 6 roof (z = 0, facing up) fanned from one corner, so cells are cut across several input triangles.
  const ring = [[0, 0], [4, 0], [7, 0], [10, 0], [10, 2.5], [10, 6], [6, 6], [2.5, 6], [0, 6], [0, 3]].map(([x, y]) => [x, y, 0]);
  const tris: number[][][] = [];
  for (let k = 1; k + 1 < ring.length; k++) tris.push([ring[0], ring[k], ring[k + 1]]);
  const grid = surfaceGrid([soup(...tris)], 1);

  for (const smooth of [true, false]) {
    it(`a click on a cell reads that cell (${smooth ? "smooth" : "flat"} drawing)`, () => {
      const mesh = new THREE.Mesh(gridGeometry(grid, smooth), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      const rc = new THREE.Raycaster();
      expect(grid.count).toBe(60);
      for (let c = 0; c < grid.count; c++) {
        const [x, y] = [grid.centroids[3 * c], grid.centroids[3 * c + 1]];
        rc.set(new THREE.Vector3(x, y, 50), new THREE.Vector3(0, 0, -1));
        const hit = rc.intersectObject(mesh)[0];
        expect(hit).toBeDefined();
        expect(cellOfFace(grid, hit.faceIndex)).toBe(c);
      }
    });
  }

  it("out-of-range faces read nothing", () => {
    expect(cellOfFace(grid, undefined)).toBe(-1);
    expect(cellOfFace(grid, -1)).toBe(-1);
    expect(cellOfFace(grid, grid.triangleCell.length)).toBe(-1);
  });

  it("a press and release within a few pixels is a click; more is navigation", () => {
    expect(isClick({ x: 100, y: 100 }, { x: 100, y: 100 })).toBe(true);
    expect(isClick({ x: 100, y: 100 }, { x: 102, y: 103 })).toBe(true); // 3.6 px
    expect(isClick({ x: 100, y: 100 }, { x: 100 + CLICK_SLOP, y: 100 })).toBe(true);
    expect(isClick({ x: 100, y: 100 }, { x: 103, y: 104 })).toBe(false); // 5 px
  });
});

describe("radiation split for one cell", () => {
  it("direct + diffuse is the cell's total, on the same face", () => {
    // 40 random directions over the sphere, random visibility, random direct/diffuse energy per direction.
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const nd = 40;
    const vectors = new Float32Array(nd * 3);
    for (let j = 0; j < nd; j++) {
      const z = 2 * rnd() - 1, a = 2 * Math.PI * rnd(), r = Math.sqrt(1 - z * z);
      vectors.set([r * Math.cos(a), r * Math.sin(a), z], 3 * j);
    }
    const dirs = { count: nd, vectors };
    const direct = Float64Array.from({ length: nd }, () => (rnd() < 0.3 ? 50 * rnd() : 0));
    const diffuse = Float64Array.from({ length: nd }, () => 10 * rnd());
    const total = direct.map((d, j) => d + diffuse[j]);
    const cells = 25, W = wordsPerCell(nd);
    const bits = new Uint32Array(cells * W);
    for (let i = 0; i < bits.length; i++) bits[i] = (rnd() * 0xffffffff) >>> 0;
    const normals = new Float32Array(cells * 3);
    for (let c = 0; c < cells; c++) {
      const z = 2 * rnd() - 1, a = 2 * Math.PI * rnd(), r = Math.sqrt(1 - z * z);
      normals.set([r * Math.cos(a), r * Math.sin(a), z], 3 * c);
    }
    for (const twoSided of [true, false]) {
      const sum = integrateRadiation(bits, normals, dirs, total, twoSided);
      for (let c = 0; c < cells; c++) {
        const p = cellRadiationParts(bits, normals, c, dirs, direct, diffuse, twoSided);
        expect(p.direct).toBeGreaterThanOrEqual(0);
        expect(p.diffuse).toBeGreaterThanOrEqual(0);
        expect(p.direct + p.diffuse).toBeCloseTo(sum[c], 3);
      }
    }
  });
});
