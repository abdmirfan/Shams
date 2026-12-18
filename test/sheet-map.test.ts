import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { mapCamera } from "../src/export/layout";

describe("sheet plan map camera", () => {
  it("fits the whole box with a margin and keeps the legend strip free", () => {
    const box = new THREE.Box3(new THREE.Vector3(-30, -20, 0), new THREE.Vector3(30, 20, 10));
    const reserve = 0.3, aspect = 1.3;
    const cam = mapCamera(box, new THREE.Vector3(0, 1, 0), aspect, reserve, false);
    for (const x of [-30, 30]) for (const y of [-20, 20]) {
      const p = new THREE.Vector3(x, y, 10).project(cam); // NDC: -1..1
      expect(Math.abs(p.y)).toBeLessThan(0.93); // not touching the frame edge
      expect(p.x).toBeGreaterThan(-1);
      expect(p.x).toBeLessThanOrEqual(1 - 2 * reserve + 1e-6); // right strip (share `reserve` of the width) is empty
    }
  });
});
