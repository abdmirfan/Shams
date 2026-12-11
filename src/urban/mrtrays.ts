/**
 * Closest-hit ray distance over the packed occluder (the same BVH layout as makeAnyHit in
 * analysis/sunhours.ts), for MRT: which surface a person sees in each direction. Triangles count
 * from both sides. Allocation-free per ray.
 */
import type { PackedOccluder } from "../analysis/sunhours";

const UINT32_PER_NODE = 8;
const LEAF_FLAG = 0xffff;
const T_MIN = 1e-9;

/** Distance along a unit direction to the first triangle, or Infinity. */
export type ClosestHit = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) => number;

export function makeClosestHit(occ: PackedOccluder): ClosestHit {
  const roots = occ.roots.map((buf) => ({ f32: new Float32Array(buf), u32: new Uint32Array(buf), u16: new Uint16Array(buf) }));
  const tris = occ.tris;
  const stack = new Int32Array(128);
  return (ox, oy, oz, dx, dy, dz) => {
    const ix = 1 / (dx === 0 ? 1e-30 : dx), iy = 1 / (dy === 0 ? 1e-30 : dy), iz = 1 / (dz === 0 ? 1e-30 : dz);
    let best = Infinity;
    for (let r = 0; r < roots.length; r++) {
      const { f32, u32, u16 } = roots[r];
      let sp = 0;
      stack[sp++] = 0;
      while (sp > 0) {
        const n = stack[--sp];
        let t0 = (f32[n] - ox) * ix, t1 = (f32[n + 3] - ox) * ix;
        let tmin = t0 < t1 ? t0 : t1, tmax = t0 < t1 ? t1 : t0;
        t0 = (f32[n + 1] - oy) * iy; t1 = (f32[n + 4] - oy) * iy;
        if (t0 > t1) { const s = t0; t0 = t1; t1 = s; }
        if (t0 > tmin) tmin = t0;
        if (t1 < tmax) tmax = t1;
        t0 = (f32[n + 2] - oz) * iz; t1 = (f32[n + 5] - oz) * iz;
        if (t0 > t1) { const s = t0; t0 = t1; t1 = s; }
        if (t0 > tmin) tmin = t0;
        if (t1 < tmax) tmax = t1;
        // Skip boxes behind the origin, missed, or farther than the best hit so far.
        if (tmax < 0 || tmin > tmax || tmin > best) continue;
        if (u16[2 * n + 15] === LEAF_FLAG) {
          const first = u32[n + 6], end = first + u16[2 * n + 14];
          for (let t = first; t < end; t++) {
            const o = 9 * t;
            const ax = tris[o], ay = tris[o + 1], az = tris[o + 2];
            const e1x = tris[o + 3] - ax, e1y = tris[o + 4] - ay, e1z = tris[o + 5] - az;
            const e2x = tris[o + 6] - ax, e2y = tris[o + 7] - ay, e2z = tris[o + 8] - az;
            const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
            const det = e1x * px + e1y * py + e1z * pz;
            if (det === 0) continue;
            const inv = 1 / det;
            const sx = ox - ax, sy = oy - ay, sz = oz - az;
            const u = (sx * px + sy * py + sz * pz) * inv;
            if (u < 0 || u > 1) continue;
            const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
            const v = (dx * qx + dy * qy + dz * qz) * inv;
            if (v < 0 || u + v > 1) continue;
            const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
            if (dist > T_MIN && dist < best) best = dist;
          }
        } else {
          const left = n + UINT32_PER_NODE, right = n + u32[n + 6] * UINT32_PER_NODE;
          const axis = u32[n + 7];
          const forward = (axis === 0 ? dx : axis === 1 ? dy : dz) >= 0;
          // Near child last (popped first), so the best distance shrinks early.
          if (forward) { stack[sp++] = right; stack[sp++] = left; } else { stack[sp++] = left; stack[sp++] = right; }
        }
      }
    }
    return best;
  };
}
