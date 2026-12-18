/**
 * Unit guess for files that store no units (OBJ, STL, PLY, 3DS).
 *
 * The rule, kept simple on purpose (the student can always change it):
 * 1. Try metres, millimetres and centimetres, in that order of preference.
 * 2. A unit is plausible if the model's height comes out between 2 m and
 *    600 m (one storey up to a very tall tower) and its plan between 1 m and
 *    20 km (a whole district of context is fine).
 * 3. If only one unit is plausible, take it.
 * 4. If several are, use the smallest feature size (a low percentile of the
 *    triangle edge lengths). Walls, slabs and mullions are 5-50 cm thick, so
 *    the unit whose smallest features come closest to 15 cm wins; but between
 *    millimetres and centimetres, millimetres unless the features read as
 *    10-50 cm in centimetres (a box model drawn in cm). Revit, Archicad and
 *    most CAD exports are in mm and their tessellation leaves edges of a few
 *    units: the 15 cm rule took a Revit duplex STL (smallest edges 3.9 units)
 *    for cm and made it 266 m long (review IMP-4).
 * 5. Flat models (height under 2 m in every unit) fall back to the plan size
 *    alone, still preferring metres.
 *
 * Example: a 3000-unit-tall model is 30 m in cm or 3 m in mm. Its 200-unit
 * wall thickness is 2 m in cm (implausible) or 0.2 m in mm, so mm wins.
 * Unlike the old size-only rule, a 900 m wide site plan in metres stays metres.
 */
import type { Units } from "./types";
import { UNIT_SCALE } from "./types";

export interface SizeStats {
  /** Bounding-box size in file units (x, y, z in file axes). */
  size: [number, number, number];
  up: "y" | "z";
  /** Smallest typical feature (file units), or 0 if unknown. */
  feature: number;
}

const ORDER: Units[] = ["m", "mm", "cm"];
const TYPICAL_FEATURE_M = 0.15;
/** Smallest features (m, read in cm) that make a model that is plausible in mm and in cm a cm model. */
const CM_BOX_FEATURE = [0.1, 0.5];

export function guessUnitsFromStats({ size, up, feature }: SizeStats): Units {
  const height = up === "y" ? size[1] : size[2];
  const plan = up === "y" ? Math.max(size[0], size[2]) : Math.max(size[0], size[1]);
  if (!(height > 0) && !(plan > 0)) return "m";
  const planOk = (u: Units) => {
    const p = plan * UNIT_SCALE[u];
    return p >= 1 && p <= 20_000;
  };
  let candidates = ORDER.filter((u) => {
    const h = height * UNIT_SCALE[u];
    return h >= 2 && h <= 600 && planOk(u);
  });
  if (candidates.length === 0) {
    // Flat or odd model: plan size alone.
    candidates = ORDER.filter((u) => height * UNIT_SCALE[u] <= 600 && planOk(u));
    if (candidates.length === 0) {
      // Bigger than 20 km in metres: assume millimetres if that makes it sensible.
      return plan * UNIT_SCALE.mm <= 20_000 ? "mm" : "m";
    }
    return candidates[0];
  }
  if (candidates.length === 1 || !(feature > 0)) return candidates[0];
  if (candidates.includes("mm") && candidates.includes("cm")) {
    const f = feature * UNIT_SCALE.cm;
    return f >= CM_BOX_FEATURE[0] && f <= CM_BOX_FEATURE[1] ? "cm" : "mm";
  }
  let best = candidates[0];
  let bestScore = Infinity;
  for (const u of candidates) {
    const score = Math.abs(Math.log(feature * UNIT_SCALE[u] / TYPICAL_FEATURE_M));
    if (score < bestScore - 1e-9) {
      best = u;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Smallest typical feature: the 10th percentile of non-zero triangle edge
 * lengths, sampled from at most ~60k triangles.
 */
export function featureSize(positionsList: { position: ArrayLike<number>; index?: ArrayLike<number> | null }[]): number {
  const lens: number[] = [];
  let total = 0;
  for (const p of positionsList) total += (p.index ? p.index.length : p.position.length / 3) / 3;
  const step = Math.max(1, Math.floor(total / 60_000));
  let k = 0;
  for (const { position: pos, index } of positionsList) {
    const tris = (index ? index.length : pos.length / 3) / 3;
    for (let t = 0; t < tris; t++, k++) {
      if (k % step) continue;
      const v = [0, 1, 2].map((j) => (index ? index[t * 3 + j] : t * 3 + j) * 3);
      for (let e = 0; e < 3; e++) {
        const a = v[e], b = v[(e + 1) % 3];
        const d = Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]);
        if (d > 0) lens.push(d);
      }
    }
  }
  if (lens.length === 0) return 0;
  lens.sort((a, b) => a - b);
  return lens[Math.floor(lens.length * 0.1)];
}

/**
 * Up axis for files that do not store one (OBJ, STL, PLY, 3DS).
 *
 * `areas` is the triangle area whose normal lies within ~10° of ±X, ±Y and ±Z.
 * X is horizontal whichever of Y or Z is up, so its area is "wall area". The
 * wrong up candidate also holds walls (about as much as X); the right one
 * holds floors, roofs and ground, which differ from the wall area (more for a
 * house or site, less for a tower). So the candidate whose area differs most
 * from the X area, on a log scale, is up.
 *
 * Too close to call (IFC-derived exports where room volumes, slabs and walls
 * balance out: the Revit duplex, clinic and Smiley West OBJs, review IMP-5):
 * with `size` (bounding box in file axes), a model clearly lower along one
 * candidate than the other (at least 1.5 times) stands on that axis; buildings
 * are wider than tall far more often than not, and a tower decides by area.
 * Flagged `bySize` so the report asks the user to check. Otherwise the
 * format's usual axis, flagged as ambiguous.
 */
export const AXIS_SIZE_RATIO = 1.5;
export function detectUpAxis(
  areas: [number, number, number], fallback: "y" | "z", size?: [number, number, number],
): { up: "y" | "z"; ambiguous: boolean; bySize?: boolean } {
  const [ax, ay, az] = areas;
  const total = ax + ay + az;
  if (total > 0) {
    const eps = total * 1e-6;
    const score = (a: number) => Math.abs(Math.log((a + eps) / (ax + eps)));
    const sy = score(ay), sz = score(az);
    if (Math.abs(sy - sz) >= 0.3) return { up: sy > sz ? "y" : "z", ambiguous: false };
  }
  const hy = size?.[1] ?? 0, hz = size?.[2] ?? 0;
  if (hy > 0 && hz > 0 && Math.max(hy, hz) >= AXIS_SIZE_RATIO * Math.min(hy, hz)) return { up: hy < hz ? "y" : "z", ambiguous: true, bySize: true };
  return { up: fallback, ambiguous: true };
}

const COS10 = Math.cos((10 * Math.PI) / 180);
/** Adds the area of triangles facing within ~10° of each axis to `acc`. */
export function addAxisAreas(pos: ArrayLike<number>, index: ArrayLike<number> | null, acc: [number, number, number]) {
  const tris = (index ? index.length : pos.length / 3) / 3;
  for (let t = 0; t < tris; t++) {
    const a = (index ? index[t * 3] : t * 3) * 3, b = (index ? index[t * 3 + 1] : t * 3 + 1) * 3, c = (index ? index[t * 3 + 2] : t * 3 + 2) * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 0)) continue;
    const area = len / 2;
    if (Math.abs(nx) >= COS10 * len) acc[0] += area;
    else if (Math.abs(ny) >= COS10 * len) acc[1] += area;
    else if (Math.abs(nz) >= COS10 * len) acc[2] += area;
  }
}
