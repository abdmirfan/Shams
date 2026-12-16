/**
 * The ground grid sits on the model's own ground when it brings one (analysis/prepare.ts
 * groundLevel): a site slab under the buildings no longer hides the ground cells.
 */
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { collectMeshInputs, groundLevel, prepareAnalysis } from "../src/analysis/prepare";

function mesh(geo: THREE.BufferGeometry, role?: string) {
  const m = new THREE.Mesh(geo.toNonIndexed(), new THREE.MeshBasicMaterial());
  if (role) m.userData.role = role;
  return m;
}
const box = (w: number, d: number, h: number, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, d, h).translate(x, y, z + h / 2);

describe("groundLevel", () => {
  it("a 0.1 m site slab: the grid goes on its top; no slab: the lowest point", () => {
    const slab = box(60, 60, 0.1, 0, 0, -0.1);
    const house = box(10, 10, 7);
    const b = new THREE.Box3().setFromBufferAttribute(slab.getAttribute("position") as THREE.BufferAttribute).union(new THREE.Box3(new THREE.Vector3(-5, -5, 0), new THREE.Vector3(5, 5, 7)));
    expect(groundLevel([slab, house], b)).toBeCloseTo(0, 6);
    const only = new THREE.Box3(new THREE.Vector3(-5, -5, 0), new THREE.Vector3(5, 5, 7));
    expect(groundLevel([house], only)).toBeCloseTo(0, 6); // its own underside covers the plan
    // A small level face near the bottom (a step) does not move the ground.
    const step = box(1, 1, 0.3, 20, 20, 0);
    const wide = new THREE.Box3(new THREE.Vector3(-30, -30, 0), new THREE.Vector3(30, 30, 7));
    expect(groundLevel([house, step], wide)).toBeCloseTo(0, 6);
    // Sloped faces are not ground.
    const ramp = new THREE.PlaneGeometry(60, 60).rotateX(0.005);
    expect(groundLevel([ramp], new THREE.Box3().setFromBufferAttribute(ramp.getAttribute("position") as THREE.BufferAttribute))).toBeCloseTo(new THREE.Box3().setFromBufferAttribute(ramp.getAttribute("position") as THREE.BufferAttribute).min.z, 6);
  });

  it("prepareAnalysis: with a context slab the ground cells sit on it, outside the house only", () => {
    const root = new THREE.Group();
    root.add(mesh(box(40, 40, 0.1, 0, 0, -0.1), "context"), mesh(box(10, 10, 7)));
    const p = prepareAnalysis({ meshes: collectMeshInputs(root), cellSize: 1, ground: true } as never);
    const g = p.grids.find((x) => x.kind === "ground")!;
    expect(g.count).toBeGreaterThan(1000);
    let under = 0;
    for (let i = 0; i < g.count; i++) {
      expect(g.centroids[3 * i + 2]).toBeCloseTo(0, 5);
      if (Math.abs(g.centroids[3 * i]) < 4.9 && Math.abs(g.centroids[3 * i + 1]) < 4.9) under++;
    }
    expect(under).toBe(0); // the house's footprint is dropped
    // Before the fix the grid sat at −0.1 m under the slab and every cell over the slab was dropped.
    // Every cell over the slab is kept, except the house's footprint (and cells its edge cuts through).
    const xs = new Set<number>(), ys = new Set<number>();
    let inSlab = 0;
    for (let i = 0; i < g.count; i++) {
      const x = g.centroids[3 * i], y = g.centroids[3 * i + 1];
      if (Math.abs(x) < 19 && Math.abs(y) < 19) { inSlab++; xs.add(Math.round(x * 1e3)); ys.add(Math.round(y * 1e3)); }
    }
    expect(inSlab).toBeGreaterThanOrEqual(xs.size * ys.size - 11 * 11);
  });

  it("a building's own solid ground slab (analysis) does not move the grid: cells inside stay dropped", () => {
    const root = new THREE.Group();
    // Solid slabs: ground floor −0.3..0, first floor 3..3.3, roof 6..6.3; walls as thin solids.
    for (const [z, h] of [[-0.3, 0.3], [3, 0.3], [6, 0.3]] as const) root.add(mesh(box(12, 12, h, 0, 0, z)));
    for (const [x, y, w, d] of [[0, 5.9, 12, 0.2], [0, -5.9, 12, 0.2], [5.9, 0, 0.2, 12], [-5.9, 0, 0.2, 12]] as const) root.add(mesh(box(w, d, 6, x, y, 0)));
    const p = prepareAnalysis({ meshes: collectMeshInputs(root), cellSize: 1, ground: true } as never);
    const g = p.grids.find((x) => x.kind === "ground")!;
    for (let i = 0; i < g.count; i++) {
      expect(g.centroids[3 * i + 2]).toBeCloseTo(-0.3, 5);
      const inside = Math.abs(g.centroids[3 * i]) < 5.5 && Math.abs(g.centroids[3 * i + 1]) < 5.5;
      expect(inside, `${g.centroids[3 * i]}, ${g.centroids[3 * i + 1]}`).toBe(false);
    }
  });
});
