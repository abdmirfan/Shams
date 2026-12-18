/** Booklet camera helpers with no renderer imports (unit-testable in Node). */
import * as THREE from "three";
import type { BuildingStudy } from "./building";

/** Model direction (x, y) of a compass bearing, north = counter-clockwise angle from model +Y to true north. */
export function compassToModel(bearingDeg: number, northDeg: number): [number, number] {
  const b = (bearingDeg * Math.PI) / 180, a = (northDeg * Math.PI) / 180;
  const E = Math.sin(b), N = Math.cos(b), c = Math.cos(a), s = Math.sin(a);
  return [E * c - N * s, E * s + N * c];
}

/**
 * Plan camera straight down on the analysed building (context layers get no cells), true north up,
 * framed so the building's whole plan fits the circle inscribed in the square picture.
 */
export function planCamera(study: BuildingStudy, northDeg: number): THREE.OrthographicCamera | null {
  const b = new THREE.Box3();
  for (const g of study.grids) {
    if (g.kind === "ground") continue;
    const c = g.centroids;
    for (let i = 0; i < c.length; i += 3) b.expandByPoint(new THREE.Vector3(c[i], c[i + 1], c[i + 2]));
  }
  if (b.isEmpty()) return null;
  const centre = b.getCenter(new THREE.Vector3()), size = b.getSize(new THREE.Vector3());
  const r = Math.max(1, 1.06 * Math.hypot(size.x, size.y) / 2);
  const [nx, ny] = compassToModel(0, northDeg);
  const cam = new THREE.OrthographicCamera(-r, r, r, -r, 0.1, size.z + 200);
  cam.up.set(nx, ny, 0);
  cam.position.set(centre.x, centre.y, b.max.z + 100);
  cam.lookAt(centre.x, centre.y, b.min.z);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

