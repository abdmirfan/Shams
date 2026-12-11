import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";

// The climate and i18n modules read localStorage when they load.
vi.hoisted(() => {
  (globalThis as { localStorage?: unknown }).localStorage ??= { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});
import { importObj } from "../src/import/importer";
import { makeServices } from "../src/ui/analyses/services";

function deps(root: THREE.Object3D | null) {
  const overlayRoot = new THREE.Group();
  let renders = 0;
  const vp = { overlayRoot, requestRender: () => renders++, renderer: { domElement: new EventTarget() }, camera: new THREE.PerspectiveCamera() };
  const s = makeServices({
    vp: vp as never, model: () => root, siteId: () => "baghdad", release: () => null,
    hint: () => {}, pickHint: () => "", notGlass: () => "", saveTitle: () => "",
  });
  return { s, overlayRoot, renders: () => renders };
}

describe("analysis host services", () => {
  it("toFile maps Noor's world back to the file's axes and units", () => {
    // A Y-up file in millimetres, off the origin: placement scales, rotates and moves it.
    const m = importObj("v 1000 2000 3000\nv 5000 2000 3000\nv 1000 6000 3000\nv 1000 2000 9000\nf 1 2 3\nf 1 2 4\n", "box.obj");
    m.report.units = "mm";
    m.report.upAxis = "y";
    const { s } = deps(m.root);
    const holder = m.root.userData.holder as THREE.Object3D;
    holder.updateWorldMatrix(true, false);
    for (const p of [[1000, 2000, 3000], [5000, 2000, 3000], [1000, 2000, 9000]]) {
      const world = new THREE.Vector3(...p).applyMatrix4(holder.matrixWorld);
      const back = s.toFile!(world);
      expect(back.x).toBeCloseTo(p[0], 3);
      expect(back.y).toBeCloseTo(p[1], 3);
      expect(back.z).toBeCloseTo(p[2], 3);
    }
    // Before any import: unchanged.
    expect(deps(null).s.toFile!(new THREE.Vector3(1, 2, 3)).toArray()).toEqual([1, 2, 3]);
  });

  it("preview draws temporary solids in the overlay and clears them", () => {
    const { s, overlayRoot, renders } = deps(null);
    const box = { name: "fin", corners: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1], quads: [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]] as [number, number, number, number][] };
    s.preview!([box, { ...box, name: "bad", corners: [0, 0, 0] }]);
    const group = overlayRoot.children[0];
    expect(group.children.map((c) => c.name)).toEqual(["fin"]);
    expect(((group.children[0] as THREE.Mesh).geometry.getIndex()!.count)).toBe(36);
    s.preview!(null);
    expect(group.children).toHaveLength(0);
    expect(renders()).toBe(2);
  });

  it("sceneGroup is one named group under the overlay root and dispose removes and frees it", () => {
    const { s, overlayRoot } = deps(null);
    const g = s.sceneGroup!("trees");
    expect(g.name).toBe("trees");
    expect(g.parent).toBe(overlayRoot);
    expect(s.sceneGroup!("trees")).toBe(g);
    expect(s.sceneGroup!("other")).not.toBe(g);
    // Never under the scene root or the model root: only the overlay root holds it.
    const geo = new THREE.BoxGeometry(), mat = new THREE.MeshBasicMaterial();
    let freed = 0;
    geo.addEventListener("dispose", () => freed++);
    mat.addEventListener("dispose", () => freed++);
    g.add(new THREE.Mesh(geo, mat));
    s.dispose!();
    expect(freed).toBe(2);
    expect(g.parent).toBeNull();
    expect(overlayRoot.children).toHaveLength(0);
  });
});
