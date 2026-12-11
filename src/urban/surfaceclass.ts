/**
 * What lies behind the surface cells of an outdoor comfort run (U1), from short rays
 * through the model (worker side, with the model's context):
 *
 * - Behind a wall, roof or soffit cell (review S5): a ray from 2 cm behind the face, straight back.
 *   If it leaves a closed solid (it hits a face from behind) within THIN_ELEMENT, or the solid is
 *   thinner than that across the face (the top or end of a garden wall: two chords in the face's
 *   plane), the element is thin: a garden wall, parapet, fin, canopy slab or an exterior wall
 *   modelled as its own solid.
 *   If it hits nothing, or a face from the front, the face is a single sheet with open space behind
 *   it. A thin element or a sheet is free-standing when the space just behind it is outdoors: one of
 *   21 rays from there (up, and round the horizon level, at 15° and at 50°) gets out of the model.
 *   A room behind an exterior wall solid sends none out. Thicker solids (a building's massing) keep
 *   their indoor space.
 *
 * Faces are taken as outward-facing (their winding), as the surface grid's normals are.
 */
import type { CallContext } from "../analysis/worker-core";
import type { SunHoursPool } from "../analysis/pool";
import type { PackedOccluder } from "../analysis/sunhours";
import { makeClosestHit, type ClosestHit } from "./mrtrays";

/** Behind the face: a room (the inside boundary at the indoor temperature). */
export const SURFACE_ENCLOSED = 0;
/** A thin element with outdoor air behind it (both faces have their own cells). */
export const SURFACE_FREE = 1;
/** A single sheet (no thickness) with outdoor air behind it: one set of cells, seen from both sides. */
export const SURFACE_SHEET = 2;

/** Offset behind a face for the back ray (m). */
export const BACK_OFFSET = 0.02;
/** A closed solid thinner than this cannot hold a room (m). */
export const THIN_ELEMENT = 0.5;
/**
 * Escape directions for the "outdoors" test: up, 8 azimuths level and at 15°, 4 at 50° elevation
 * (the level ones find the open sides under a canopy, from just below it).
 */
const ESCAPE: number[] = (() => {
  const d = [0, 0, 1];
  for (const [el, n] of [[0, 8], [15, 8], [50, 4]] as const) {
    const ce = Math.cos((el * Math.PI) / 180), se = Math.sin((el * Math.PI) / 180);
    for (let k = 0; k < n; k++) { const a = (2 * Math.PI * (k + 0.5)) / n; d.push(ce * Math.cos(a), ce * Math.sin(a), se); }
  }
  return d;
})();

/** True when one of the escape rays from the point reaches the sky. */
export function outdoors(hit: ClosestHit, x: number, y: number, z: number): boolean {
  for (let k = 0; k < ESCAPE.length; k += 3) if (hit(x, y, z, ESCAPE[k], ESCAPE[k + 1], ESCAPE[k + 2]) === Infinity) return true;
  return false;
}

/** Distance to where a ray from inside a closed solid leaves it (a face hit from behind), or Infinity. */
function exitAlong(hit: ClosestHit, x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
  const t = hit(x, y, z, dx, dy, dz), N = hit.normal!;
  return t !== Infinity && N[0] * dx + N[1] * dy + N[2] * dz > 0 ? t : Infinity;
}

/** SURFACE_ENCLOSED, SURFACE_FREE or SURFACE_SHEET per cell (points and unit normals, xyz each). */
export function classifySurfaces(points: Float32Array, normals: Float32Array, hit: ClosestHit): Uint8Array {
  const n = points.length / 3, out = new Uint8Array(n);
  for (let c = 0; c < n; c++) {
    const nx = normals[3 * c], ny = normals[3 * c + 1], nz = normals[3 * c + 2];
    const ox = points[3 * c] - BACK_OFFSET * nx, oy = points[3 * c + 1] - BACK_OFFSET * ny, oz = points[3 * c + 2] - BACK_OFFSET * nz;
    const t = hit(ox, oy, oz, -nx, -ny, -nz);
    const N = hit.normal!;
    // Hit from behind (its normal along the ray): the point behind the face is inside a closed solid.
    const inside = t !== Infinity && -(N[0] * nx + N[1] * ny + N[2] * nz) > 0;
    if (inside) {
      if (t + BACK_OFFSET < THIN_ELEMENT) {
        const e = t + 0.02;
        out[c] = outdoors(hit, ox - e * nx, oy - e * ny, oz - e * nz) ? SURFACE_FREE : SURFACE_ENCLOSED;
        continue;
      }
      // Deep behind the face, but maybe thin across it: the top or the end of a garden wall or a
      // parapet. Chords of the solid along two directions in the face's plane.
      let tx: number, ty: number, tz: number;
      if (Math.abs(nz) < 0.9) { const l = Math.hypot(nx, ny); tx = -ny / l; ty = nx / l; tz = 0; } else { tx = 1; ty = 0; tz = 0; }
      const ux = ny * tz - nz * ty, uy = nz * tx - nx * tz, uz = nx * ty - ny * tx;
      for (const [ax, ay, az] of [[tx, ty, tz], [ux, uy, uz]]) {
        const l = Math.hypot(ax, ay, az), dx = ax / l, dy = ay / l, dz = az / l;
        const a = exitAlong(hit, ox, oy, oz, dx, dy, dz), b = exitAlong(hit, ox, oy, oz, -dx, -dy, -dz);
        if (a + b >= THIN_ELEMENT) continue;
        const e = a < b ? a + 0.02 : -(b + 0.02);
        out[c] = outdoors(hit, ox + e * dx, oy + e * dy, oz + e * dz) ? SURFACE_FREE : SURFACE_ENCLOSED;
        break;
      }
    } else {
      out[c] = outdoors(hit, ox, oy, oz) ? SURFACE_SHEET : SURFACE_ENCLOSED;
    }
  }
  return out;
}

/** Worker calls (worker-core.ts CALLS): classify cells with the model's context (mapChunks, contexts). */
let cache: { occ: PackedOccluder; hit: ClosestHit } | null = null;
const hitFor = (ctx: CallContext): ClosestHit => {
  if (cache?.occ !== ctx.occluder) cache = { occ: ctx.occluder, hit: makeClosestHit(ctx.occluder) };
  return cache.hit;
};

export const surfaceClassCalls = {
  surfaceClassSetup: () => true,
  surfaceClassChunk: (a: { points: Float32Array; normals: Float32Array; mode: "back" | "column" }, ctx: CallContext) =>
    classifySurfaces(a.points, a.normals, hitFor(ctx)),
  surfaceClassRelease: () => { cache = null; return true; },
};

/**
 * Runs classifySurfaces ("back") over cells on the pool's workers, with
 * the model's context (the last prepare). Chunks of 2048 cells keep cancel responsive.
 */
export async function runSurfaceClasses(pool: SunHoursPool, points: Float32Array, normals: Float32Array, mode: "back" | "column", signal?: AbortSignal): Promise<Uint8Array> {
  const n = points.length / 3, size = 2048, chunks = [];
  for (let s = 0; s < n; s += size) {
    const e = Math.min(n, s + size);
    chunks.push(() => {
      const args = { points: points.slice(3 * s, 3 * e), normals: normals.slice(3 * s, 3 * e), mode };
      return { args, transfer: [args.points.buffer, args.normals.buffer] };
    });
  }
  const out = new Uint8Array(n);
  if (!n) return out;
  try {
    const parts = await pool.mapChunks<Uint8Array>({ fn: "surfaceClassSetup", args: {} }, "surfaceClassChunk", chunks, { signal, contexts: true });
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
  } finally {
    await pool.callAll("surfaceClassRelease", {}).catch(() => undefined);
  }
  return out;
}
