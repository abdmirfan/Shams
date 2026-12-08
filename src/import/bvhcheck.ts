/**
 * three-mesh-bvh stores a leaf's triangle count in 16 bits: a leaf of more
 * than 65,535 triangles (all centres in one place, so they cannot be split)
 * silently loses the rest from every raycast. The native core refuses such a
 * tree (bvh.rs LeafOverflow); this is the same check for the TS builds.
 */

/** Most triangles one leaf can hold. */
export const MAX_LEAF = 0xffff;

/** Triangles reachable through the leaves of serialized BVH roots (32-byte nodes). */
export function leafTriangles(roots: ArrayBuffer[]): number {
  let n = 0;
  for (const root of roots) {
    const u16 = new Uint16Array(root);
    for (let node = 0; node < root.byteLength / 32; node++) {
      if (u16[16 * node + 15] === 0xffff) n += u16[16 * node + 14];
    }
  }
  return n;
}

/** True when a leaf overflowed: fewer triangles reachable than built over. */
export function dropsTriangles(roots: ArrayBuffer[], triangles: number): boolean {
  return leafTriangles(roots) < triangles;
}
