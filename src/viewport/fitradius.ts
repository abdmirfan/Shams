import type * as THREE from "three";

/** Radius around `centre` that holds the model (`radius`), the app's margin (`extra`) and every extra sphere (the sky domes). */
export function fitRadius(radius: number, extra: number, centre: THREE.Vector3, spheres: Iterable<{ c: THREE.Vector3; r: number }>): number {
  let f = Math.max(radius, extra);
  for (const s of spheres) f = Math.max(f, centre.distanceTo(s.c) + s.r);
  return f;
}
