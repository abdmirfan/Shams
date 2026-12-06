import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { buildContext, filterGrid, groundGrid, insideFootprint } from "../src/analysis";

describe("ground cells inside building footprints", () => {
  // Closed 4 x 4 x 3 m box on the ground at the origin, and a 1 m thick slab (closed) floating 3-4 m up at x 10..14.
  const box = new THREE.BoxGeometry(4, 4, 3).translate(0, 0, 1.5).toNonIndexed();
  const slab = new THREE.BoxGeometry(4, 4, 1).translate(12, 0, 3.5).toNonIndexed();
  const bvh = buildContext([box, slab]);
  const grid = groundGrid(new THREE.Box3(new THREE.Vector3(-6, -6, 0), new THREE.Vector3(16, 6, 4)), 1, { margin: 0, z: 0 });
  const inside = insideFootprint(bvh, grid.centroids);
  const at = (x: number, y: number) => {
    for (let i = 0; i < grid.count; i++) if (Math.abs(grid.centroids[3 * i] - x) < 0.51 && Math.abs(grid.centroids[3 * i + 1] - y) < 0.51) return inside[i];
    throw new Error("no cell");
  };
  it("drops cells under a closed building, keeps open ground and cells under an overhang slab", () => {
    expect(at(0.5, 0.5)).toBe(true);
    expect(at(-5, -5)).toBe(false);
    expect(at(12, 0.5)).toBe(false);
  });
  it("filterGrid keeps cells, areas and drawing triangles consistent", () => {
    const f = filterGrid(grid, inside.map((x) => !x));
    expect(f.count).toBe(inside.filter((x) => !x).length);
    expect(f.triangleCell.length).toBe(4 * f.count);
    expect(f.faces.length).toBe(3 * f.triangleCell.length);
    expect(f.cellNodes.length).toBe(4 * f.count);
    expect(Math.max(...f.triangleCell)).toBe(f.count - 1);
  });
});
