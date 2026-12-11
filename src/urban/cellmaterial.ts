/**
 * The model triangle each surface cell lies on (for its material), found in a worker: a BVH over
 * the triangles (MaterialTriangles.positions, world space) and the closest point to each cell's
 * centroid within `maxDist`. Returns the triangle index per cell, or −1.
 */
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";

export function nearestTriangles(positions: Float32Array, points: Float32Array, maxDist: number): Int32Array {
  const n = points.length / 3, out = new Int32Array(n).fill(-1);
  if (!positions.length || !n) return out;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  // Non-indexed input: the BVH makes an index and reorders it; vertex v belongs to triangle ⌊v/3⌋.
  const bvh = new MeshBVH(geometry);
  const index = geometry.index!.array;
  const p = new THREE.Vector3(), hit = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  for (let c = 0; c < n; c++) {
    p.set(points[3 * c], points[3 * c + 1], points[3 * c + 2]);
    const r = bvh.closestPointToPoint(p, hit, 0, maxDist);
    if (r && r.distance <= maxDist) out[c] = Math.floor(index[3 * r.faceIndex] / 3);
  }
  return out;
}
