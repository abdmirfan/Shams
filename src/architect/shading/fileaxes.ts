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

/** A world -> export map; `upTurned` is true when the source file was not Z-up and its axes were turned Z-up. */
export type ExportAxes = ((p: Vec3) => Vec3) & { readonly upTurned: boolean };

/**
 * The map for Z-up formats (IFC is Z-up by schema, Rhino is Z-up). If the host's toFile keeps
 * world +Z on file +Z (a Z-up source), this is fileAxesInMetres: the file's own axes, position
 * and metres. If world +Z lands on another file axis (a Y-up OBJ / glTF source, review A4), the
 * file's coordinates (in metres) are turned by the shortest rotation that takes that axis to +Z,
 * as Rhino and Blender do when they import a Y-up file: file (x, y, z) -> (x, -z, y) for +Y up.
 * Overall the world is then only turned about the vertical, shifted and scaled: devices stand
 * upright and the user's Z-up copy of the source lines up with them.
 * The host's toFile is read on every call (it changes when another model is imported).
 */
export function zUpFileAxes(toFile: (p: THREE.Vector3) => THREE.Vector3): ExportAxes {
  const basis = () => {
    const o = toFile(new THREE.Vector3(0, 0, 0));
    const s = toFile(new THREE.Vector3(1, 0, 0)).distanceTo(o);
    const k = s > 0 && Number.isFinite(s) ? 1 / s : 1;
    const up = toFile(new THREE.Vector3(0, 0, 1)).sub(o).normalize();
    const turned = !(up.z > 1 - 1e-9);
    const q = new THREE.Quaternion().setFromUnitVectors(up, new THREE.Vector3(0, 0, 1));
    return { k, turned, q };
  };
  const f = ((p: Vec3): Vec3 => {
    const b = basis();
    const v = toFile(new THREE.Vector3(p[0], p[1], p[2])).multiplyScalar(b.k);
    if (b.turned) v.applyQuaternion(b.q);
    return [v.x, v.y, v.z];
  }) as ExportAxes;
  Object.defineProperty(f, "upTurned", { get: () => basis().turned });
  return f;
}
