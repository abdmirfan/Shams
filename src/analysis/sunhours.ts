/**
 * Direct sun hours by ray casting (the method of Ladybug's "Direct Sun
 * Hours", written from the published description, no Ladybug code).
 *
 * For every grid cell and every sun vector (sun above the horizon):
 *   1. If the sun is behind the cell's surface (dot(normal, sun) <= 0) the
 *      cell gets nothing for that moment (see TWO-SIDED below).
 *   2. Otherwise a ray starts just off the surface, at point + normal *
 *      offset (so it does not hit its own surface), and goes towards the sun.
 *   3. If the ray hits nothing, the cell is in sun and gets that vector's
 *      weight in hours (1 / timestep). Any hit at all means shade, so the
 *      search stops at the first triangle found ("any hit", early out).
 * The sun is treated as a point, and there is no weather: this is geometry
 * only, exactly like Ladybug.
 *
 * TWO-SIDED SURFACES. Imported models often have some faces wound the wrong
 * way, so their normals point into the building. With twoSided = true, when
 * the sun is behind the normal (dot < 0) we test the other face instead:
 * the ray starts at point - normal * offset. Why this gives the right answer:
 * - Wall with a reversed normal, sun in front of its real outside face:
 *   dot < 0, we start just outside the wall and look at the sun: correct.
 * - Same wall, sun behind it: dot > 0, the ray starts just INSIDE the
 *   building and heads for the sun, so it hits the building's own far side
 *   and the cell is shaded: also correct.
 * So for closed buildings the result is the same whichever way faces are
 * wound. For a single free-standing sheet (a lone wall or canopy) the
 * result is "sun on either face". Default: ON for facades/roofs, OFF for the
 * ground grid (the ground has one meaningful side, facing up).
 *
 * THE OFFSET. Default 0.01 m along the normal. It is raised automatically
 * when coordinates are large, because positions are 32-bit floats whose
 * rounding grows with distance from the origin (about 32 float steps at the
 * largest coordinate). Ladybug's Direct Sun Hours offsets points by its own
 * default (check the component on the laptop; 0.1 m is commonly used); use
 * the same offset when validating.
 *
 * PERFORMANCE NOTE (why we walk the BVH ourselves). three-mesh-bvh's
 * raycastFirst() finds the CLOSEST hit and builds an intersection object
 * (with three.js vectors) for each candidate triangle. For shade we only
 * need ANY hit, and allocation in a loop that runs millions of times costs
 * garbage collection. So we read the BVH's own node buffers (the public
 * serialised form, MeshBVH.serialize) and walk them with a fixed stack.
 * The node layout is three-mesh-bvh 0.10's; test/sunhours.test.ts compares
 * this walker with raycastFirst on random rays, so a layout change in a
 * future three-mesh-bvh version fails the tests instead of silently
 * giving wrong shade.
 */
import { MeshBVH } from "three-mesh-bvh";

/** Everything the ray caster needs, in plain transferable arrays. */
/**
 * Ray start offset actually used (m): the nominal one (0.01 Sun Hours, 0.1
 * Radiation), raised to ~32 float32 steps at the largest coordinate so the
 * ray never starts inside its own surface far from the origin. Exports print this value.
 */
export function effectiveRayOffset(nominal: number, maxAbsCoord: number): number {
  // NaN-safe (review S3): a NaN coordinate must not make every ray start nowhere.
  const floor = maxAbsCoord * 4e-6;
  return Number.isFinite(floor) && floor > nominal ? floor : nominal;
}

/** `Math.max(m, |v|)` that skips NaN and infinities (noor-core ray.rs max_finite_abs). */
export function maxFiniteAbs(m: number, v: number): number {
  const a = Math.abs(v);
  return Number.isFinite(a) && a > m ? a : m;
}

/** Largest finite |coordinate| of cells [start, end) of `points`, at least `from`. */
export function cellsMaxAbs(points: Float32Array, from = 0, start = 0, end = Math.floor(points.length / 3)): number {
  let m = from;
  for (let i = 3 * start; i < 3 * end; i++) m = maxFiniteAbs(m, points[i]);
  return m;
}

export interface PackedOccluder {
  /** BVH node buffers (three-mesh-bvh layout, one per root). */
  roots: ArrayBuffer[];
  /**
   * Triangle corners in BVH leaf order: 9 floats per triangle, so a leaf's
   * triangles are contiguous in memory (fast to read).
   */
  tris: Float32Array;
  /** Largest absolute coordinate, for the automatic offset. */
  maxAbsCoord: number;
}

export interface SunVectorsInput {
  count: number;
  /** Unit vectors towards the sun, model axes, xyz interleaved. */
  vectors: Float32Array;
  /** Hours per vector. */
  weights: Float32Array;
}

export interface SunHoursOptions {
  /** Distance the ray start is moved off the surface (m). Default 0.01. */
  offset?: number;
  /** Test the reverse face when the sun is behind the normal. Default true (use false for the ground). */
  twoSided?: boolean;
  /** First cell to compute (default 0). */
  start?: number;
  /** One past the last cell to compute (default all). */
  end?: number;
  /** Called about every 1% of cells with (cells done, cells total in range). */
  onProgress?: (done: number, total: number) => void;
  /** Polled with each progress call; return true to stop (the result is then partial). */
  shouldCancel?: () => boolean;
  /**
   * Largest finite |coordinate| of all cells of the run (the pool passes it
   * so every chunk uses the same ray offset, as the native core does over
   * the whole call; review N1). The cells of this call count too.
   */
  maxAbs?: number;
  /** If given, receives the number of rays cast (for throughput measurement) and the ray offset used. */
  stats?: { rays: number; offset?: number };
}

// three-mesh-bvh 0.10 node layout (32 bytes per node):
//   float32 [0..5]  bounds: min x, y, z, max x, y, z
//   uint32  [6]     leaf: first triangle slot; inner node: right child offset (in nodes, relative)
//   uint32  [7]     inner node: split axis (0 x, 1 y, 2 z)
//   uint16  [14]    leaf: triangle count       uint16 [15] leaf flag 0xFFFF
// The left child of an inner node is the next node in the buffer.
const UINT32_PER_NODE = 8;
const LEAF_FLAG = 0xffff;

/** An empty occluder (nothing casts shade). */
export function emptyOccluder(): PackedOccluder {
  return { roots: [], tris: new Float32Array(0), maxAbsCoord: 0 };
}

/**
 * Packs a MeshBVH for the ray caster. Works with indexed BVHs (the default,
 * where three-mesh-bvh reorders the index) and "indirect" BVHs.
 */
export function packOccluder(bvh: MeshBVH | null): PackedOccluder {
  if (!bvh) return emptyOccluder();
  const data = MeshBVH.serialize(bvh, { cloneBuffers: false });
  const pos = bvh.geometry.getAttribute("position");
  const index = data.index;
  const indirect = data.indirectBuffer;
  const triCount = indirect ? indirect.length : index ? index.length / 3 : pos.count / 3;
  const tris = new Float32Array(triCount * 9);
  let maxAbs = 0;
  for (let slot = 0; slot < triCount; slot++) {
    const t = indirect ? indirect[slot] : slot;
    for (let c = 0; c < 3; c++) {
      const v = index ? index[3 * t + c] : 3 * t + c;
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      tris[9 * slot + 3 * c] = x; tris[9 * slot + 3 * c + 1] = y; tris[9 * slot + 3 * c + 2] = z;
      maxAbs = maxFiniteAbs(maxFiniteAbs(maxFiniteAbs(maxAbs, x), y), z);
    }
  }
  return { roots: data.roots.slice(), tris, maxAbsCoord: maxAbs };
}

/** Function that answers "does this ray hit anything?". */
export type AnyHit = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) => boolean;

/**
 * Makes an allocation-free "any hit" ray test over a packed occluder.
 * Rays are half-lines from the origin; triangles count from both sides.
 */
export function makeAnyHit(occ: PackedOccluder): AnyHit {
  const roots = occ.roots.map((buf) => ({ f32: new Float32Array(buf), u32: new Uint32Array(buf), u16: new Uint16Array(buf) }));
  const tris = occ.tris;
  // Tree depth is capped at 40 by three-mesh-bvh; each level pushes at most one
  // extra node, so 128 slots is plenty. Allocated once, reused for every ray.
  const stack = new Int32Array(128);
  /** Hits closer than this along the ray are ignored (numerical noise). */
  const T_MIN = 1e-9;

  return (ox, oy, oz, dx, dy, dz) => {
    // Inverse direction for the box test; a zero component becomes a huge
    // number instead of Infinity so that 0 * value never makes NaN.
    const ix = 1 / (dx === 0 ? 1e-30 : dx);
    const iy = 1 / (dy === 0 ? 1e-30 : dy);
    const iz = 1 / (dz === 0 ? 1e-30 : dz);
    for (let r = 0; r < roots.length; r++) {
      const { f32, u32, u16 } = roots[r];
      let sp = 0;
      stack[sp++] = 0;
      while (sp > 0) {
        const n = stack[--sp];
        // Ray against the node's box ("slab test"): the ray is inside the box
        // between tmin and tmax; if that range is empty or behind us, skip.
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
        if (tmax < 0 || tmin > tmax) continue;

        if (u16[2 * n + 15] === LEAF_FLAG) {
          // Leaf: test its triangles (Moller-Trumbore, both faces).
          const first = u32[n + 6];
          const end = first + u16[2 * n + 14];
          for (let t = first; t < end; t++) {
            const o = 9 * t;
            const ax = tris[o], ay = tris[o + 1], az = tris[o + 2];
            const e1x = tris[o + 3] - ax, e1y = tris[o + 4] - ay, e1z = tris[o + 5] - az;
            const e2x = tris[o + 6] - ax, e2y = tris[o + 7] - ay, e2z = tris[o + 8] - az;
            const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
            const det = e1x * px + e1y * py + e1z * pz;
            if (det === 0) continue; // ray parallel to the triangle: a graze, not a hit
            const inv = 1 / det;
            const sx = ox - ax, sy = oy - ay, sz = oz - az;
            const u = (sx * px + sy * py + sz * pz) * inv;
            if (u < 0 || u > 1) continue;
            const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
            const v = (dx * qx + dy * qy + dz * qz) * inv;
            if (v < 0 || u + v > 1) continue;
            const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
            if (dist > T_MIN) return true; // any hit = shade; stop here
          }
        } else {
          // Inner node: visit the child on the near side of the split first
          // (it is more likely to hold the first blocker), so push it last.
          const left = n + UINT32_PER_NODE;
          const right = n + u32[n + 6] * UINT32_PER_NODE;
          const axis = u32[n + 7];
          const forward = (axis === 0 ? dx : axis === 1 ? dy : dz) >= 0;
          if (forward) { stack[sp++] = right; stack[sp++] = left; } else { stack[sp++] = left; stack[sp++] = right; }
        }
      }
    }
    return false;
  };
}

/**
 * Direct sun hours per cell.
 * @param points  cell test points, xyz interleaved (e.g. AnalysisGrid.centroids)
 * @param normals unit normals, xyz interleaved
 * @param sun     sun vectors and weights (sunvectors.ts)
 * @param context shadow-casting geometry: a MeshBVH, an already packed occluder, or null (nothing)
 * @returns hours for cells [start, end), as Float32Array
 */
export function computeSunHours(
  points: Float32Array,
  normals: Float32Array,
  sun: SunVectorsInput,
  context: MeshBVH | PackedOccluder | null,
  options: SunHoursOptions = {},
): Float32Array {
  const occ = context === null ? emptyOccluder() : context instanceof MeshBVH ? packOccluder(context) : context;
  const anyHit = makeAnyHit(occ);
  const twoSided = options.twoSided ?? true;
  const totalCells = Math.floor(points.length / 3);
  const start = Math.max(0, options.start ?? 0);
  const end = Math.min(totalCells, options.end ?? totalCells);
  const n = Math.max(0, end - start);
  const out = new Float32Array(n);

  // Automatic offset: at least ~32 float32 steps at the largest coordinate.
  const maxAbs = cellsMaxAbs(points, Math.max(occ.maxAbsCoord, options.maxAbs ?? 0), start, end);
  const offset = effectiveRayOffset(options.offset ?? 0.01, maxAbs);
  if (options.stats) options.stats.offset = offset;

  // Copy the sun vectors to doubles once, outside the hot loop.
  const ns = sun.count;
  const sv = new Float64Array(3 * ns);
  const sw = new Float64Array(ns);
  for (let s = 0; s < ns; s++) {
    const x = sun.vectors[3 * s], y = sun.vectors[3 * s + 1], z = sun.vectors[3 * s + 2];
    const l = Math.hypot(x, y, z) || 1;
    sv[3 * s] = x / l; sv[3 * s + 1] = y / l; sv[3 * s + 2] = z / l;
    sw[s] = sun.weights[s];
  }

  const progressEvery = Math.max(1, Math.floor(n / 100));
  let rays = 0;
  for (let c = start; c < end; c++) {
    const px = points[3 * c], py = points[3 * c + 1], pz = points[3 * c + 2];
    let nx = normals[3 * c], ny = normals[3 * c + 1], nz = normals[3 * c + 2];
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 0) { nx /= nl; ny /= nl; nz /= nl; }
    // Ray starts for the front and back faces.
    const fx = px + nx * offset, fy = py + ny * offset, fz = pz + nz * offset;
    const bx = px - nx * offset, by = py - ny * offset, bz = pz - nz * offset;
    let hours = 0;
    for (let s = 0; s < ns; s++) {
      const dx = sv[3 * s], dy = sv[3 * s + 1], dz = sv[3 * s + 2];
      const dot = nx * dx + ny * dy + nz * dz;
      if (dot > 0) {
        rays++;
        if (!anyHit(fx, fy, fz, dx, dy, dz)) hours += sw[s];
      } else if (dot < 0 && twoSided) {
        rays++;
        if (!anyHit(bx, by, bz, dx, dy, dz)) hours += sw[s];
      }
    }
    out[c - start] = hours;
    const done = c - start + 1;
    if (done % progressEvery === 0 || done === n) {
      options.onProgress?.(done, n);
      if (options.shouldCancel?.()) break;
    }
  }
  if (options.stats) options.stats.rays += rays;
  return out;
}
