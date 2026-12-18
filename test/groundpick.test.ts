import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { rayToPlane, rayToSurface } from "../src/ui/analyses/groundpick";

function house() {
  const root = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10), new THREE.MeshBasicMaterial()); // front faces only
  box.position.set(0, 0, 5); // roof at z = 10, walls at x = +-5
  root.add(box);
  return root;
}

describe("picking a point on the model (DOME-2)", () => {
  it("a click on the roof picks the roof, 0.1 m above it, not the ground under it", () => {
    const ray = new THREE.Ray(new THREE.Vector3(1, 2, 50), new THREE.Vector3(0, 0, -1));
    const hit = rayToSurface(ray, house(), 0.1)!;
    expect(hit.z).toBeCloseTo(10.1, 6);
    expect(hit.x).toBeCloseTo(1, 6);
    expect(rayToPlane(ray, 0)).toEqual([1, 2]); // the old behaviour: ground under the roof
  });

  it("a click on a wall moves the point out along the wall normal", () => {
    const ray = new THREE.Ray(new THREE.Vector3(30, 0, 4), new THREE.Vector3(-1, 0, 0));
    const hit = rayToSurface(ray, house(), 0.1)!;
    expect(hit.x).toBeCloseTo(5.1, 6);
    expect(hit.z).toBeCloseTo(4, 6);
  });

  it("works for faces wound the wrong way and restores the material side", () => {
    const root = house();
    const mesh = root.children[0] as THREE.Mesh;
    const mat = mesh.material as THREE.MeshBasicMaterial;
    const idx = mesh.geometry.index!;
    for (let i = 0; i < idx.count; i += 3) { const a = idx.getX(i + 1); idx.setX(i + 1, idx.getX(i + 2)); idx.setX(i + 2, a); }
    const hit = rayToSurface(new THREE.Ray(new THREE.Vector3(0, 0, 50), new THREE.Vector3(0, 0, -1)), root, 0.1)!;
    expect(hit.z).toBeCloseTo(10.1, 6);
    expect(mat.side).toBe(THREE.FrontSide);
  });

  it("misses when the ray passes beside the model, and skips hidden meshes", () => {
    const root = house();
    expect(rayToSurface(new THREE.Ray(new THREE.Vector3(40, 0, 50), new THREE.Vector3(0, 0, -1)), root, 0.1)).toBeNull();
    root.children[0].visible = false;
    expect(rayToSurface(new THREE.Ray(new THREE.Vector3(0, 0, 50), new THREE.Vector3(0, 0, -1)), root, 0.1)).toBeNull();
  });
});
