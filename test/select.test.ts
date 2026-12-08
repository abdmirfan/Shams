import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { importObj } from "../src/import/importer";
import { objectsInRegion, RegionMask } from "../src/import/objectroles";

/** Boxes on one OBJ layer without objects (split into pieces), as OBJ text. */
function objText(boxes: number[][]) {
  let s = "", base = 1;
  for (const [x0, y0, z0, x1, y1, z1] of boxes) {
    const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    for (const p of v) s += `v ${p.join(" ")}\n`;
    for (const t of f) s += `f ${t.map((k) => k + base).join(" ")}\n`;
    base += 8;
  }
  return s;
}

// Three buildings in a row (x = 0-10, 20-30, 40-50; z-up model, metres) and a top camera over 100 x 100 m, 1000 x 1000 px.
function scene() {
  const m = importObj(objText([[0, 0, 0, 10, 10, 6], [20, 0, 0, 30, 10, 9], [40, 0, 0, 50, 10, 12]]), "row.obj");
  // OBJ is Y-up by default; the up axis is detected. Use world coordinates through a top camera.
  const box = new THREE.Box3().setFromObject(m.root);
  const c = box.getCenter(new THREE.Vector3());
  const cam = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 1000);
  cam.position.set(c.x, c.y, 200);
  cam.up.set(0, 1, 0);
  cam.lookAt(c.x, c.y, 0);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  // World x -> px.
  const px = (x: number) => (x - (c.x - 50)) * 10;
  return { m, cam, px, box };
}
const rect = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y0, x1, y1, x0, y1];

describe("region selection by geometry", () => {
  it("mask fills a concave lasso (even-odd)", () => {
    // An L shape.
    const r = new RegionMask(100, 100, [10, 10, 90, 10, 90, 30, 30, 30, 30, 90, 10, 90]);
    expect(r.inside(50, 20)).toBe(true);
    expect(r.inside(20, 80)).toBe(true);
    expect(r.inside(60, 60)).toBe(false);
    expect(r.segment(60, 60, 60, 20)).toBe(true);
    expect(r.segment(60, 60, 95, 95)).toBe(false);
  });

  it("window takes only objects entirely inside; crossing every object touched", () => {
    const { m, cam, px, box } = scene();
    const ids = (r: { index: number }[]) => r.map((x) => x.index).sort();
    const minX = box.min.x;
    // A box over building 1 fully and half of building 2 (world x = minX-2 .. minX+25).
    const poly = rect(px(minX - 2), 0, px(minX + 25), 1000);
    expect(ids(objectsInRegion(m.root, cam, 1000, 1000, poly, "window"))).toEqual([0]);
    expect(ids(objectsInRegion(m.root, cam, 1000, 1000, poly, "crossing"))).toEqual([0, 1]);
    // A region that only lies inside building 3's roof (no vertex inside): crossing still finds it.
    const inner = rect(px(minX + 44), 450, px(minX + 46), 550);
    expect(ids(objectsInRegion(m.root, cam, 1000, 1000, inner, "crossing"))).toEqual([2]);
    expect(ids(objectsInRegion(m.root, cam, 1000, 1000, inner, "window"))).toEqual([]);
    // A centre-only test would take building 2 here (its centre is inside); by geometry, window does not.
    const half = rect(px(minX + 24), 0, px(minX + 60), 1000);
    expect(ids(objectsInRegion(m.root, cam, 1000, 1000, half, "window"))).toEqual([2]);
  });
});
