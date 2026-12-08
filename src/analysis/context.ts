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
import { CENTER, MeshBVH, SAH } from "three-mesh-bvh";
import { dropsTriangles } from "../import/bvhcheck";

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

/** Above this many triangles the BVH is built with the CENTER split instead of SAH (see buildContext). */
export const SAH_TRIANGLE_LIMIT = 1_000_000;

/**
 * Builds the shadow-casting context: merged geometry plus its BVH, with small
 * leaves. Split strategy: SAH (slower to build, faster rays) up to
 * SAH_TRIANGLE_LIMIT triangles, CENTER above. Measured (test/perf, one
 * thread): 5M triangles build in 11.3 s with SAH vs 2.5 s with CENTER, while
 * rays are about 1.4x slower with CENTER (0.21 us more per ray), so SAH only
 * pays back on such models for runs of more than ~25 rays per triangle (a
 * whole year hourly on a fine grid). Pass `strategy` to force one.
 */
export function buildContext(geometries: THREE.BufferGeometry[], options: { strategy?: typeof SAH | typeof CENTER } = {}): MeshBVH {
  const merged = mergePositions(geometries);
  const tris = merged.getAttribute("position").count / 3;
  const strategy = options.strategy ?? (tris > SAH_TRIANGLE_LIMIT ? CENTER : SAH);
  const bvh = new MeshBVH(merged, { strategy, targetLeafSize: 8, verbose: false });
  // A leaf over 65,535 triangles would let rays pass through the rest (bvhcheck.ts):
  // refuse with a code the tools translate (STACKED_FACES), as the core does.
  if (dropsTriangles(MeshBVH.serialize(bvh, { cloneBuffers: false }).roots, tris)) throw new Error(STACKED_FACES);
  return bvh;
}

/** Error message of buildContext for more than 65,535 blockers in one place; the tools show their own text. */
export const STACKED_FACES = "stackedFaces";

/**
 * True for ground cells that lie inside a closed building volume (its
 * footprint): a ray straight up from just above the ground crosses the
 * model's surfaces an odd number of times. Cells under an overhang, a
 * canopy slab or a tree (closed shapes above) cross an even number and stay.
 */
export function insideFootprint(bvh: MeshBVH, centroids: Float32Array, lift = 0.05): boolean[] {
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, 0, 1));
  const out = new Array<boolean>(centroids.length / 3);
  for (let i = 0; i < out.length; i++) {
    ray.origin.set(centroids[3 * i], centroids[3 * i + 1], centroids[3 * i + 2] + lift);
    const hits = bvh.raycast(ray, THREE.DoubleSide).map((h) => h.distance).sort((a, b) => a - b);
    // Hits on a shared edge come back once per triangle: count distinct distances.
    let n = 0, last = -Infinity;
    for (const d of hits) if (d - last > 1e-4) { n++; last = d; }
    out[i] = n % 2 === 1;
  }
  return out;
}
