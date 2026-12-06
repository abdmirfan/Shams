import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { gridVertexValues, groundGrid } from "../src/analysis";

describe("smooth display values", () => {
  const grid = groundGrid(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(4, 4, 1)), 1, { margin: 0 });
  const values = Array.from({ length: grid.count }, (_, i) => i % 2);
  it("flat mode copies each cell's value to its 3 vertices", () => {
    const v = gridVertexValues(grid, values, false);
    for (let t = 0; t < grid.triangleCell.length; t++) for (let k = 0; k < 3; k++) expect(v[3 * t + k]).toBe(values[grid.triangleCell[t]]);
  });
  it("smooth mode stays within the neighbours' range and blends at shared vertices", () => {
    const v = gridVertexValues(grid, values, true);
    expect(Math.min(...v)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...v)).toBeLessThanOrEqual(1);
    expect(v.some((x) => x > 0 && x < 1)).toBe(true);
  });
  it("uniform field stays exactly uniform", () => {
    const v = gridVertexValues(grid, new Array(grid.count).fill(5), true);
    expect(v.every((x) => Math.abs(x - 5) < 1e-6)).toBe(true);
  });
});
