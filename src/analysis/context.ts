/**
 * Context geometry for ray casting: everything that can cast a shadow,
 * merged into one triangle soup with a BVH on top.
 *
 * What a BVH is, briefly: a "bounding volume hierarchy" is a tree of boxes.
 * The root box holds the whole model; each box is split into two smaller
 * boxes, down to leaves that hold a handful of triangles. A ray only has to
 * test the triangles in the leaves whose boxes it passes through, so a ray
 * against a 200k-triangle model typically tests a few dozen triangles
 * instead of 200k. three-mesh-bvh (MIT) builds the tree; sunhours.ts walks it.
 */
import * as THREE from "three";
import { MeshBVH, SAH } from "three-mesh-bvh";

/**
 * World-space copies of every mesh's geometry under `root` (matrices applied).
 * Use it to turn the imported THREE.Group into inputs for grid.ts / buildContext.
 * `filter` can pick meshes, e.g. by layer name for "context" vs "analysis".
 */
export function collectWorldGeometries(root: THREE.Object3D, filter?: (mesh: THREE.Mesh) => boolean): THREE.BufferGeometry[] {
  root.updateMatrixWorld(true);
  const out: THREE.BufferGeometry[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry?.getAttribute("position")) return;
    if (filter && !filter(m)) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", m.geometry.getAttribute("position").clone());
    const idx = m.geometry.getIndex();
    if (idx) g.setIndex(idx.clone());
    g.applyMatrix4(m.matrixWorld);
    out.push(g);
  });
  return out;
}

/**
 * Merges geometries into one non-indexed, position-only geometry
 * (only positions matter for shadows; normals, UVs and groups are dropped).
 */
export function mergePositions(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const g of geometries) {
    const pos = g.getAttribute("position");
    if (!pos) continue;
    const idx = g.getIndex();
    total += Math.floor((idx ? idx.count : pos.count) / 3) * 3;
  }
  const arr = new Float32Array(total * 3);
  let o = 0;
  for (const g of geometries) {
    const pos = g.getAttribute("position");
    if (!pos) continue;
    const idx = g.getIndex();
    const n = Math.floor((idx ? idx.count : pos.count) / 3) * 3;
    for (let i = 0; i < n; i++) {
      const v = idx ? idx.getX(i) : i;
      arr[o++] = pos.getX(v); arr[o++] = pos.getY(v); arr[o++] = pos.getZ(v);
    }
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute("position", new THREE.BufferAttribute(arr, 3));
  return merged;
}

/**
 * Builds the shadow-casting context: merged geometry plus its BVH.
 * Uses the SAH split strategy (slower to build, faster rays; worth it since
 * a sun-hours run casts millions of rays) and small leaves.
 */
export function buildContext(geometries: THREE.BufferGeometry[]): MeshBVH {
  const merged = mergePositions(geometries);
  return new MeshBVH(merged, { strategy: SAH, targetLeafSize: 8, verbose: false });
}
