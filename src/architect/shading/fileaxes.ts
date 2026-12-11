import * as THREE from "three";
import type { Vec3 } from "./frame";

/**
 * The host maps a world point to the imported file's axes AND units (e.g. mm). Exports are
 * written in metres (3DM unit system and IFC length unit both declare metres), so the
 * file-unit scale is divided back out: the devices land in the file's axes and position,
 * and Rhino / Revit rescale on import if the target model uses another unit.
 */
export function fileAxesInMetres(toFile: (p: THREE.Vector3) => THREE.Vector3): (p: Vec3) => Vec3 {
  const o = toFile(new THREE.Vector3(0, 0, 0));
  const unitsPerMetre = toFile(new THREE.Vector3(1, 0, 0)).distanceTo(o);
  const k = unitsPerMetre > 0 && Number.isFinite(unitsPerMetre) ? 1 / unitsPerMetre : 1;
  return (p) => {
    const q = toFile(new THREE.Vector3(p[0], p[1], p[2]));
    return [q.x * k, q.y * k, q.z * k];
  };
}
