/**
 * Incident radiation by ray casting against a cumulative sky (the method of
 * Ladybug's "LB Incident Radiation", written from its published description,
 * no Ladybug code).
 *
 * Two steps, kept apart so a new period or sky does not need new rays:
 * 1. VISIBILITY (slow part, worker pool): from every grid cell, one ray to
 *    the centre of every sky patch and every ground patch (the sky patches
 *    mirrored below the horizon). A ray that hits nothing sets the patch's
 *    bit for that cell. Stored as bits: 145 + 145 patches = 10 words per
 *    cell, 577 + 577 = 37 words.
 * 2. INTEGRATION (fast, any thread): radiation = sum over the visible
 *    patches of patch energy (kWh/m2, sky.ts) x cos(angle between the cell
 *    normal and the patch direction). So a horizontal unobstructed cell gets
 *    the climate file's global horizontal total (within the sky's ~0.5 %
 *    patch error) and a cell that sees nothing gets 0.
 * Like Ladybug: no reflections between surfaces, opaque geometry, sun
 * shared into patch centres (shadow edges are blurred by up to a patch).
 *
 * TWO-SIDED SURFACES (as in sun hours, see sunhours.ts). With twoSided on, a
 * patch behind the cell normal is tested from the other face (point - normal
 * x offset), and the cell's result is the larger of the two face totals.
 * On a closed building the inner face sees nothing (its rays hit the
 * building), so the result is the outer face's whatever the winding; a
 * free-standing sheet (canopy, lone wall) reports its brighter face. For
 * correctly oriented closed geometry this equals Ladybug's one-sided result.
 * The ground grid is one-sided (upper face).
 *
 * OFFSET. Rays start 0.1 m off the surface (Ladybug's default), raised
 * automatically for large coordinates (32-bit float rounding).
 */
import { MeshBVH } from "three-mesh-bvh";
import { toModelAxes } from "../solar/time";
import type { SkyMatrix, SkyPatches } from "./sky";
import { cellsMaxAbs, effectiveRayOffset, emptyOccluder, makeAnyHit, packOccluder, type PackedOccluder } from "./sunhours";

/** Ray directions of a sky: the sky patches, then the same patches mirrored below the horizon (ground). */
export interface RadiationDirections {
  /** Number of directions (2 x sky patches). */
  count: number;
  /** Unit vectors in model axes, xyz interleaved. */
  vectors: Float32Array;
  /** Sky patches (the first half of the directions). */
  skyCount: number;
}

/** Patch directions in model axes for a north angle (counter-clockwise from model +Y to north, degrees). */
export function radiationDirections(patches: SkyPatches, northDeg = 0): RadiationDirections {
  const n = patches.count;
  const v = new Float32Array(6 * n);
  for (let i = 0; i < n; i++) {
    const x = patches.vectors[3 * i], y = patches.vectors[3 * i + 1], z = patches.vectors[3 * i + 2];
    const m = toModelAxes([x, y, z], northDeg);
    v[3 * i] = m[0]; v[3 * i + 1] = m[1]; v[3 * i + 2] = m[2];
    const g = toModelAxes([x, y, -z], northDeg);
    v[3 * (n + i)] = g[0]; v[3 * (n + i) + 1] = g[1]; v[3 * (n + i) + 2] = g[2];
  }
  return { count: 2 * n, vectors: v, skyCount: n };
}

/** Bits per cell -> 32-bit words per cell. */
export function wordsPerCell(directionCount: number): number {
  return Math.ceil(directionCount / 32);
}

export interface VisibilityOptions {
  /** Ray start offset off the surface (m). Default 0.1. */
  offset?: number;
  /** Test patches behind the normal from the other face. Default true (false for the ground). */
  twoSided?: boolean;
  start?: number;
  end?: number;
  onProgress?: (done: number, total: number) => void;
  shouldCancel?: () => boolean;
  /** Largest finite |coordinate| of all cells of the run (sunhours.ts SunHoursOptions.maxAbs). */
  maxAbs?: number;
  stats?: { rays: number; offset?: number };
}

/**
 * Visibility bits for cells [start, end): bit j of a cell is set when the
 * ray from the face that looks towards direction j reaches the sky (or the
 * ground patch) without hitting anything.
 */
export function computeVisibility(
  points: Float32Array,
  normals: Float32Array,
  dirs: { count: number; vectors: Float32Array },
  context: MeshBVH | PackedOccluder | null,
  options: VisibilityOptions = {},
): Uint32Array {
  const occ = context === null ? emptyOccluder() : context instanceof MeshBVH ? packOccluder(context) : context;
  const anyHit = makeAnyHit(occ);
  const twoSided = options.twoSided ?? true;
  const total = Math.floor(points.length / 3);
  const start = Math.max(0, options.start ?? 0);
  const end = Math.min(total, options.end ?? total);
  const n = Math.max(0, end - start);
  const nd = dirs.count;
  const W = wordsPerCell(nd);
  const out = new Uint32Array(n * W);

  const maxAbs = cellsMaxAbs(points, Math.max(occ.maxAbsCoord, options.maxAbs ?? 0), start, end);
  const offset = effectiveRayOffset(options.offset ?? 0.1, maxAbs);
  if (options.stats) options.stats.offset = offset;

  const dv = new Float64Array(3 * nd);
  for (let j = 0; j < nd; j++) {
    const x = dirs.vectors[3 * j], y = dirs.vectors[3 * j + 1], z = dirs.vectors[3 * j + 2];
    const l = Math.hypot(x, y, z) || 1;
    dv[3 * j] = x / l; dv[3 * j + 1] = y / l; dv[3 * j + 2] = z / l;
  }

  const progressEvery = Math.max(1, Math.floor(n / 100));
  let rays = 0;
  for (let c = start; c < end; c++) {
    const px = points[3 * c], py = points[3 * c + 1], pz = points[3 * c + 2];
    let nx = normals[3 * c], ny = normals[3 * c + 1], nz = normals[3 * c + 2];
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 0) { nx /= nl; ny /= nl; nz /= nl; }
    const fx = px + nx * offset, fy = py + ny * offset, fz = pz + nz * offset;
    const bx = px - nx * offset, by = py - ny * offset, bz = pz - nz * offset;
    const base = (c - start) * W;
    for (let j = 0; j < nd; j++) {
      const dx = dv[3 * j], dy = dv[3 * j + 1], dz = dv[3 * j + 2];
      const dot = nx * dx + ny * dy + nz * dz;
      let seen = false;
      if (dot > 0) { rays++; seen = !anyHit(fx, fy, fz, dx, dy, dz); }
      else if (dot < 0 && twoSided) { rays++; seen = !anyHit(bx, by, bz, dx, dy, dz); }
      if (seen) out[base + (j >>> 5)] |= 1 << (j & 31);
    }
    const done = c - start + 1;
    if (done % progressEvery === 0 || done === n) {
      options.onProgress?.(done, n);
      if (options.shouldCancel?.()) break;
    }
  }
  if (options.stats) options.stats.rays += rays;
  return out;
}

/** Energy per direction (kWh/m2 on a surface facing it): sky patch values, then ground patches (uniform ground radiance x solid angle). */
export function directionValues(sky: SkyMatrix, part: "total" | "direct" | "diffuse" = "total"): Float64Array {
  const n = sky.patches.count;
  const out = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) {
    out[i] = (part !== "diffuse" ? sky.direct[i] : 0) + (part !== "direct" ? sky.diffuse[i] : 0);
    // Reflected light counts as diffuse (it is all diffuse once it leaves the ground).
    out[n + i] = part === "direct" ? 0 : sky.groundRadiance * sky.patches.solidAngle[i];
  }
  return out;
}

/**
 * Radiation per cell (kWh/m2): sum of visible directions' energy x |cos|,
 * front and back faces summed separately; two-sided cells take the larger.
 */
export function integrateRadiation(
  bits: Uint32Array,
  normals: Float32Array,
  dirs: { count: number; vectors: Float32Array },
  values: ArrayLike<number>,
  twoSided = true,
): Float32Array {
  const nd = dirs.count;
  const W = wordsPerCell(nd);
  const cells = Math.floor(normals.length / 3);
  const out = new Float32Array(cells);
  const dv = dirs.vectors;
  for (let c = 0; c < cells; c++) {
    let nx = normals[3 * c], ny = normals[3 * c + 1], nz = normals[3 * c + 2];
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 0) { nx /= nl; ny /= nl; nz /= nl; }
    let front = 0, back = 0;
    const base = c * W;
    for (let w = 0; w < W; w++) {
      let word = bits[base + w];
      while (word !== 0) {
        const b = 31 - Math.clz32(word & -word); // lowest set bit
        word &= word - 1;
        const j = (w << 5) + b;
        if (j >= nd) break;
        const dot = nx * dv[3 * j] + ny * dv[3 * j + 1] + nz * dv[3 * j + 2];
        if (dot > 0) front += dot * values[j];
        else back -= dot * values[j];
      }
    }
    out[c] = twoSided ? Math.max(front, back) : front;
  }
  return out;
}

/**
 * Direct and diffuse parts of ONE cell's radiation (value probe), on the same
 * visible directions and the same face as integrateRadiation: a two-sided cell
 * takes the face with the larger total, so the two parts add up to the total
 * the map shows. `direct` / `diffuse` are directionValues(sky, "direct") and
 * directionValues(sky, "diffuse") (ground-reflected light counts as diffuse).
 */
export function cellRadiationParts(
  bits: Uint32Array,
  normals: Float32Array,
  cell: number,
  dirs: { count: number; vectors: Float32Array },
  direct: ArrayLike<number>,
  diffuse: ArrayLike<number>,
  twoSided = true,
): { direct: number; diffuse: number } {
  const nd = dirs.count;
  const W = wordsPerCell(nd);
  let nx = normals[3 * cell], ny = normals[3 * cell + 1], nz = normals[3 * cell + 2];
  const nl = Math.hypot(nx, ny, nz);
  if (nl > 0) { nx /= nl; ny /= nl; nz /= nl; }
  let fDir = 0, fDif = 0, bDir = 0, bDif = 0;
  const dv = dirs.vectors;
  for (let w = 0; w < W; w++) {
    let word = bits[cell * W + w];
    while (word !== 0) {
      const b = 31 - Math.clz32(word & -word);
      word &= word - 1;
      const j = (w << 5) + b;
      if (j >= nd) break;
      const dot = nx * dv[3 * j] + ny * dv[3 * j + 1] + nz * dv[3 * j + 2];
      if (dot > 0) { fDir += dot * direct[j]; fDif += dot * diffuse[j]; }
      else { bDir -= dot * direct[j]; bDif -= dot * diffuse[j]; }
    }
  }
  return twoSided && bDir + bDif > fDir + fDif ? { direct: bDir, diffuse: bDif } : { direct: fDir, diffuse: fDif };
}
