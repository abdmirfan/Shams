/**
 * Mean radiant temperature of a standing person (U1 stage 3), worker side.
 *
 * Six-direction method (Höppe 1992; Thorsson et al. 2007; SOLWEIG, Lindberg et al. 2008): the
 * shortwave K_i and longwave L_i irradiance on six planes facing up, down and the four cardinal
 * points (east, west, north, south: the sides follow the compass, not the model's axes, so a
 * rotated model gives the same result), weighted F = 0.06 (up, down) and 0.22 (each side). The
 * direct beam falls on a vertical cylinder (SOLWEIG 2015a and later), projected-area factor
 * f_cyl = 0.28 for a standing person, which does not depend on the sun's azimuth:
 *   S = α_k (Σ F_i K_i + f_cyl I cos h) + ε_p Σ F_i L_i,   T_mrt = (S / (ε_p σ))^¼ − 273.15,
 * where the K_i hold the diffuse and reflected light and the beam on the up plane (I sin h).
 * The plane irradiances are sums over a fixed set of directions (the 145 Tregenza patch centres
 * and their mirror images below the horizon), each with its solid angle and its cosine to the
 * plane. Each direction sees, from the person, the first surface hit (a surface cell of the
 * temperature field: its hourly temperature and the sunlight it reflects, Lambertian, one
 * bounce), or the sky (the Perez patch radiance and the file's sky infrared, isotropic), or, below
 * the horizon with nothing modelled, the ground plane. Tree crowns on the way pass the fraction τ
 * and radiate at air temperature over the rest; they reflect no sunlight. Glass is a surface cell
 * like any other for longwave and reflected light, and passes τ_sol of the sky's or the surface's
 * shortwave behind it (glass.ts). The direct sun adds DNI·cos h on the cylinder and DNI·sin h on
 * the up plane when the person sees the sun (τ through crowns, τ_sol through glass).
 *
 * Not modelled (stated in Methods): reflections beyond one bounce, light reflected by crowns, the
 * direct sun reflected specularly (glass), and surfaces outside the temperature field (taken at
 * air temperature with no reflected sunlight; counted as `unmatched`).
 */
import { buildGlassIndex, glassTransmit, withGlass, type GlassIndex, type GlassSet } from "./glass";
import { traceTrees, type TreeIndex, type TreeRay } from "./trees";
import type { ClosestHit } from "./mrtrays";

export const SIGMA = 5.670374419e-8;
/**
 * Standing person: shortwave absorptance 0.70 and emissivity 0.97 (ISO 7726; current SOLWEIG),
 * plane weights, and the direct-beam cylinder factor (SOLWEIG, standing).
 */
export const PERSON = { absorptance: 0.7, emissivity: 0.97, fSide: 0.22, fVertical: 0.06, fCylinder: 0.28 } as const;
const PLANE_F = [PERSON.fSide, PERSON.fSide, PERSON.fSide, PERSON.fSide, PERSON.fVertical, PERSON.fVertical];

/**
 * The six plane normals in model axes (18 numbers): east, west, north, south, up, down. `toModel`
 * turns a world vector (x east, y north, z up) into model axes (the model's north angle).
 */
export function personPlanes(toModel: (v: [number, number, number]) => [number, number, number]): Float32Array {
  const e = toModel([1, 0, 0]), n = toModel([0, 1, 0]);
  return Float32Array.of(e[0], e[1], 0, -e[0], -e[1], 0, n[0], n[1], 0, -n[0], -n[1], 0, 0, 0, 1, 0, 0, -1);
}
/** Planes of a model whose axes are the world's (north angle 0). */
export const WORLD_PLANES = personPlanes((v) => v);

/** Surface cells whose temperatures and irradiance the persons see. */
export interface MrtField {
  points: Float32Array;
  normals: Float32Array;
  /** Hour-mean surface temperature °C and incident shortwave W/m², cell-major (cells × hours). */
  temp: Float32Array;
  irr: Float32Array;
  /** Shortwave reflectance (1 − solar absorptance) and longwave emissivity per cell. */
  albedo: Float32Array;
  emissivity: Float32Array;
  /**
   * Share of each cell's hemisphere that sees the sky's infrared (sky view times EnergyPlus's β for
   * its tilt): the rest of what reaches it is taken at air temperature. Sets the longwave a grey
   * cell reflects. Missing: all air.
   */
  skyLw?: Float32Array;
  /**
   * 1 for a cell of a single sheet (no thickness, outdoor air behind it): a ray hitting the sheet's
   * back takes it too, at the same temperature, reflecting no sunlight (its back's light is not
   * modelled). Missing: all one-sided.
   */
  twoSided?: Uint8Array;
  /** Cell size m (the match radius for hit points is 1.5 cells). */
  size: number;
}

export interface MrtSetup {
  field: MrtField;
  /** Open-ground stand-in for directions that reach the ground plane where there is no cell. */
  open: { temp: Float32Array; irr: Float32Array; albedo: number; emissivity: number };
  groundZ: number;
  hours: number;
  /** The person's six plane normals in model axes (personPlanes). */
  planes: Float32Array;
  /** Directions (model axes, D × 3) and solid angles; the first P are the sky patches. */
  dirs: Float32Array;
  omega: Float64Array;
  patches: number;
  /** Per hour: diffuse sky per patch (W/m² on a surface facing it, hour-major H × P), sky infrared, air °C. */
  diffuse: Float32Array;
  ir: Float32Array;
  tAir: Float32Array;
  /** Sun directions of the hours with sun (model axes), their hour and DNI. */
  sunVectors: Float32Array;
  sunHour: Int32Array;
  dni: Float32Array;
  /** Leaf-off flag per hour (deciduous crowns). */
  leafOff: Uint8Array;
  /** The model's glass, not in the occluder `hit` casts on (glass.ts). */
  glass?: GlassSet | null;
}

export interface MrtChunk {
  /** Person points (model axes, the body centre: 1.1 m above the ground for a standing person). */
  points: Float32Array;
}

export interface MrtChunkResult {
  /** T_mrt °C, person-major (persons × hours). */
  tmrt: Float32Array;
  /** Sky view per person: the cosine-free share of the upper hemisphere's solid angle that is open sky (trees with leaves count as τ). */
  skyView: Float32Array;
  /** Directions (all persons) that hit a surface with no cell near: taken at air temperature, reflecting nothing. */
  unmatched: number;
  /** Directions traced (persons × D). */
  rays: number;
}

/** Uniform 3-D hash of the field's cells for nearest-cell lookups of hit points. */
export interface CellHash { size: number; x0: number; y0: number; z0: number; nx: number; ny: number; nz: number; start: Uint32Array; list: Uint32Array }

export function buildCellHash(points: Float32Array, size: number): CellHash {
  const n = points.length / 3;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = points[3 * i], y = points[3 * i + 1], z = points[3 * i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  if (!n) { x0 = y0 = z0 = 0; x1 = y1 = z1 = 0; }
  const h = Math.max(size, 1e-3);
  const nx = Math.max(1, Math.ceil((x1 - x0) / h) + 1), ny = Math.max(1, Math.ceil((y1 - y0) / h) + 1), nz = Math.max(1, Math.ceil((z1 - z0) / h) + 1);
  const key = (i: number) => {
    const gx = Math.min(nx - 1, Math.floor((points[3 * i] - x0) / h)), gy = Math.min(ny - 1, Math.floor((points[3 * i + 1] - y0) / h)), gz = Math.min(nz - 1, Math.floor((points[3 * i + 2] - z0) / h));
    return (gz * ny + gy) * nx + gx;
  };
  // Cells in a hash slot (sparse: a Map of occupied slots would be lighter for huge empty boxes, but
  // the field is a few metres high and the site's footprint, so the dense table stays small).
  const slots = nx * ny * nz;
  const start = new Uint32Array(slots + 1);
  for (let i = 0; i < n; i++) start[key(i) + 1]++;
  for (let s = 0; s < slots; s++) start[s + 1] += start[s];
  const fill = start.slice(0, slots), list = new Uint32Array(n);
  for (let i = 0; i < n; i++) list[fill[key(i)]++] = i;
  return { size: h, x0, y0, z0, nx, ny, nz, start, list };
}

/**
 * The cell nearest to a hit point, within `radius`, that lies on the surface hit: its normal faces
 * the ray (dot < 0 with the ray direction, i.e. the person sees its front; either side for a
 * two-sided sheet cell) and the hit point is
 * within `planeTol` of the cell's plane. Without the plane test a ray hitting a wall near its foot
 * would take the nearer ground cell (or an indoor one) on coarse grids. −1 when none.
 */
export function nearestFacingCell(hash: CellHash, f: MrtField, x: number, y: number, z: number, dx: number, dy: number, dz: number, radius: number,
  planeTol = Infinity, skip?: ArrayLike<number>, skipCount = 0): number {
  const h = hash.size, r = Math.ceil(radius / h);
  const gx = Math.floor((x - hash.x0) / h), gy = Math.floor((y - hash.y0) / h), gz = Math.floor((z - hash.z0) / h);
  let best = -1, bd = radius * radius;
  for (let k = Math.max(0, gz - r); k <= Math.min(hash.nz - 1, gz + r); k++) {
    for (let j = Math.max(0, gy - r); j <= Math.min(hash.ny - 1, gy + r); j++) {
      for (let i = Math.max(0, gx - r); i <= Math.min(hash.nx - 1, gx + r); i++) {
        const s = (k * hash.ny + j) * hash.nx + i;
        for (let q = hash.start[s]; q < hash.start[s + 1]; q++) {
          const c = hash.list[q];
          const nx = f.normals[3 * c], ny = f.normals[3 * c + 1], nz = f.normals[3 * c + 2];
          if (nx * dx + ny * dy + nz * dz >= 0 && !(f.twoSided && f.twoSided[c])) continue;
          const ex = f.points[3 * c] - x, ey = f.points[3 * c + 1] - y, ez = f.points[3 * c + 2] - z;
          if (Math.abs(nx * ex + ny * ey + nz * ez) > planeTol) continue;
          const d2 = ex * ex + ey * ey + ez * ez;
          if (d2 < bd && skipCount) { let k = 0; while (k < skipCount && skip![k] !== c) k++; if (k < skipCount) continue; }
          if (d2 < bd) { bd = d2; best = c; }
        }
      }
    }
  }
  return best;
}

/**
 * Per direction d and plane i: the cosine c = max(0, d·n_i), and the weight w = c·Ω·k_i that turns a
 * radiance (W/m²/sr) into irradiance on plane i. k_i scales each plane's Σ c·Ω to exactly π (the
 * hemisphere it faces), so a uniform radiance L gives exactly πL on every plane (a person inside a
 * uniform enclosure has T_mrt equal to it): the 290 directions alone are within ~1 % of π.
 */
export function planeWeights(dirs: Float32Array, omega: Float64Array, planes: Float32Array = WORLD_PLANES): { cos: Float64Array; w: Float64Array } {
  const D = omega.length, cos = new Float64Array(6 * D), w = new Float64Array(6 * D), sum = new Float64Array(6);
  for (let d = 0; d < D; d++) {
    for (let i = 0; i < 6; i++) {
      const c = dirs[3 * d] * planes[3 * i] + dirs[3 * d + 1] * planes[3 * i + 1] + dirs[3 * d + 2] * planes[3 * i + 2];
      if (c > 0) { cos[6 * d + i] = c; sum[i] += c * omega[d]; }
    }
  }
  for (let d = 0; d < D; d++) for (let i = 0; i < 6; i++) w[6 * d + i] = sum[i] > 0 ? (cos[6 * d + i] * omega[d] * Math.PI) / sum[i] : 0;
  return { cos, w };
}

/**
 * T_mrt °C from the six plane irradiances (W/m²): shortwave K and longwave L, and the direct beam's
 * irradiance on a surface normal to it times cos h (`beamHorizontal`, W/m²) for the cylinder.
 */
export function tmrtFromPlanes(K: ArrayLike<number>, L: ArrayLike<number>, beamHorizontal = 0): number {
  let s = PERSON.fCylinder * PERSON.absorptance * beamHorizontal;
  for (let i = 0; i < 6; i++) s += PLANE_F[i] * (PERSON.absorptance * K[i] + PERSON.emissivity * L[i]);
  return Math.pow(s / (PERSON.emissivity * SIGMA), 0.25) - 273.15;
}

const KIND_SKY = 0, KIND_CELL = 1, KIND_OPEN = 2, KIND_AIR = 3, KIND_BACK = 4;

/** The worker's tables for one run (mrtSetup): cell hash, plane weights, closest-hit caster. */
export interface MrtTables {
  hash: CellHash;
  planes: { cos: Float64Array; w: Float64Array };
  /** σT⁴/π of the air per hour, and the field's emitted + reflected longwave radiance per cell-hour. */
  airRad: Float64Array;
  cellLw: Float32Array;
  cellSw: Float32Array;
  openLw: Float64Array;
  openSw: Float64Array;
  /** The glass's caster and τ_sol (null without glass). */
  glass: GlassIndex | null;
}

/** Radiances (W/m²/sr) of every cell and hour, made once per worker. */
export function mrtTables(s: MrtSetup): MrtTables {
  const f = s.field, H = s.hours, n = f.points.length / 3;
  const airRad = Float64Array.from(s.tAir, (t) => (SIGMA * (t + 273.15) ** 4) / Math.PI);
  const cellLw = new Float32Array(n * H), cellSw = new Float32Array(n * H);
  for (let c = 0; c < n; c++) {
    const e = f.emissivity[c], a = f.albedo[c], k = f.skyLw ? f.skyLw[c] : 0;
    for (let h = 0; h < H; h++) {
      const q = c * H + h;
      // Emitted, plus the longwave reaching a grey surface (ε < 1) reflected: sky infrared over its
      // sky share, air temperature over the rest (as the surface model takes it).
      const incident = k * (s.ir[h] / Math.PI) + (1 - k) * airRad[h];
      cellLw[q] = e * (SIGMA * (f.temp[q] + 273.15) ** 4) / Math.PI + (1 - e) * incident;
      cellSw[q] = (a * f.irr[q]) / Math.PI;
    }
  }
  const openLw = new Float64Array(H), openSw = new Float64Array(H), o = s.open;
  for (let h = 0; h < H; h++) {
    // Open flat ground sees the whole sky.
    openLw[h] = o.emissivity * (SIGMA * (o.temp[h] + 273.15) ** 4) / Math.PI + (1 - o.emissivity) * (s.ir[h] / Math.PI);
    openSw[h] = (o.albedo * o.irr[h]) / Math.PI;
  }
  return { hash: buildCellHash(f.points, f.size), planes: planeWeights(s.dirs, s.omega, s.planes), airRad, cellLw, cellSw, openLw, openSw, glass: buildGlassIndex(s.glass) };
}

/**
 * What a ray from a point meets, for the MRT and the surfaces' longwave: the closest hit over the
 * opaque model and the glass, and the cell it lands on (`sees`: the sky (nothing), open ground, a
 * cell's front or back, or a surface with no cell; `sees.cell` the cell, or −1).
 */
function rayMatcher(s: MrtSetup, tb: MrtTables, hit: ClosestHit) {
  const f = s.field, radius = 1.5 * f.size;
  // A hit lies on a cell's plane to float precision on flat faces: first the cells on the hit's own
  // plane (2 cm + 1 % of a cell), then, for curved faceted surfaces whose next facet is tilted, any
  // facing cell within half a cell of the hit's plane. Either way the cell must see the hit point
  // (no wall between them): on coarse grids the nearest cell can lie across a thin wall.
  const tolStrict = 0.02 + 0.01 * f.size, tolLoose = 0.5 * f.size;
  // Glass (not in the opaque occluder) is seen like any surface, and passes τ_sol of the sun and sky.
  const glass = tb.glass, hitAll = withGlass(hit, glass);
  const skip = new Int32Array(4);
  const matchCell = (x: number, y: number, z: number, dx: number, dy: number, dz: number): number => {
    for (const tol of [tolStrict, tolLoose]) {
      let n = 0;
      for (;;) {
        const c = nearestFacingCell(tb.hash, f, x, y, z, dx, dy, dz, radius, tol, skip, n);
        if (c < 0) break;
        // From just off the cell (on the side the ray comes from) towards the hit point: blocked short of
        // it means another surface between.
        const side = f.normals[3 * c] * dx + f.normals[3 * c + 1] * dy + f.normals[3 * c + 2] * dz < 0 ? 0.02 : -0.02;
        const px = f.points[3 * c] + side * f.normals[3 * c], py = f.points[3 * c + 1] + side * f.normals[3 * c + 1], pz = f.points[3 * c + 2] + side * f.normals[3 * c + 2];
        const vx = x - px, vy = y - py, vz = z - pz, len = Math.hypot(vx, vy, vz);
        if (len < 1e-6 || hitAll(px, py, pz, vx / len, vy / len, vz / len) >= len - 0.02 - 1e-3 * len) return c;
        if (n === skip.length) break;
        skip[n++] = c;
      }
    }
    return -1;
  };
  // What a ray meets at t: the sky (nothing), open ground, a cell (front or back), or a surface with no cell.
  const sees = ((ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, t: number, ground: boolean): number => {
    sees.cell = -1;
    // Below the horizon with nothing modelled (a person under the ground level): open ground.
    if (t === Infinity) return dz < 0 ? KIND_OPEN : KIND_SKY;
    const cell = matchCell(ox + dx * t, oy + dy * t, oz + dz * t, dx, dy, dz);
    if (cell >= 0) {
      sees.cell = cell;
      return f.normals[3 * cell] * dx + f.normals[3 * cell + 1] * dy + f.normals[3 * cell + 2] * dz < 0 ? KIND_CELL : KIND_BACK;
    }
    return ground ? KIND_OPEN : KIND_AIR;
  }) as ((ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, t: number, ground: boolean) => number) & { cell: number };
  sees.cell = -1;
  return { glass, hitAll, sees };
}

/** Surface cells whose surroundings' longwave is wanted (surfaceLwExcess). */
export interface MrtSurfaceChunk {
  /** Cell centres and unit normals (model axes). */
  points: Float32Array;
  normals: Float32Array;
  /** Ray offset off the face (m), as the visibility passes. */
  offset: number;
}

/**
 * Longwave coupling of the surface model (review S3): per surface cell and hour, the longwave from
 * the surfaces it sees above what the 1-D model assumed for them (air temperature):
 *   E_ns(h) = Σ_d w_d (L_d(h) − σT_a⁴/π) over the directions of the cell's hemisphere that hit a
 *   surface (a cell's emitted and reflected longwave, the open ground's; a surface with no cell is at
 *   air temperature and adds nothing), w_d = cos θ_d Ω_d scaled so the hemisphere sums to π.
 * Directions that reach the sky add nothing (the 1-D model has them), nor do crowns (at air
 * temperature; what is behind them counts by τ). W/m², cell-major (cells × hours).
 */
export function surfaceLwExcess(s: MrtSetup, tb: MrtTables, c: MrtSurfaceChunk, hit: ClosestHit,
  trees: { index: TreeIndex; scratch: TreeRay } | null): Float32Array {
  const n = c.points.length / 3, D = s.omega.length, H = s.hours;
  const { hitAll, sees } = rayMatcher(s, tb, hit);
  const out = new Float32Array(n * H), acc = new Float64Array(H);
  for (let p = 0; p < n; p++) {
    const nx = c.normals[3 * p], ny = c.normals[3 * p + 1], nz = c.normals[3 * p + 2];
    const ox = c.points[3 * p] + c.offset * nx, oy = c.points[3 * p + 1] + c.offset * ny, oz = c.points[3 * p + 2] + c.offset * nz;
    acc.fill(0);
    let wsum = 0;
    for (let d = 0; d < D; d++) {
      const dx = s.dirs[3 * d], dy = s.dirs[3 * d + 1], dz = s.dirs[3 * d + 2];
      const cs = nx * dx + ny * dy + nz * dz;
      if (cs <= 0) continue;
      const wd = cs * s.omega[d];
      wsum += wd;
      const tGround = dz < 0 ? (oz - s.groundZ) / -dz : Infinity;
      let t = hitAll(ox, oy, oz, dx, dy, dz);
      const ground = tGround > 0 && tGround < t;
      if (ground) t = tGround;
      const k = sees(ox, oy, oz, dx, dy, dz, t, ground);
      if (k === KIND_SKY || k === KIND_AIR) continue;
      let on = 1, off = 1;
      if (trees) { traceTrees(trees.index, trees.scratch, ox, oy, oz, dx, dy, dz, t); on = trees.scratch.on; off = trees.scratch.off; }
      for (let h = 0; h < H; h++) {
        const L = k === KIND_OPEN ? tb.openLw[h] : tb.cellLw[sees.cell * H + h];
        acc[h] += wd * (s.leafOff[h] ? off : on) * (L - tb.airRad[h]);
      }
    }
    if (wsum > 0) for (let h = 0; h < H; h++) out[p * H + h] = (Math.PI * acc[h]) / wsum;
  }
  return out;
}

/**
 * T_mrt of every person point and hour. What each direction sees is found once per person (it does
 * not change over the day); the sun is traced per hour with sun.
 */
export function mrtCells(s: MrtSetup, tb: MrtTables, c: MrtChunk, hit: ClosestHit,
  trees: { index: TreeIndex; scratch: TreeRay } | null): MrtChunkResult {
  const n = c.points.length / 3, D = s.omega.length, P = s.patches, H = s.hours, S = s.sunHour.length;
  const { cos, w } = tb.planes;
  const { glass, hitAll, sees } = rayMatcher(s, tb, hit);
  const tmrt = new Float32Array(n * H), skyView = new Float32Array(n);
  const kind = new Uint8Array(D), ref = new Int32Array(D), tauOn = new Float64Array(D), tauOff = new Float64Array(D);
  const kind2 = new Uint8Array(D), ref2 = new Int32Array(D), tauGlass = new Float64Array(D);
  const K = new Float64Array(6), L = new Float64Array(6);
  let upOmega = 0;
  for (let d = 0; d < P; d++) upOmega += s.omega[d];
  let unmatched = 0;
  for (let p = 0; p < n; p++) {
    const ox = c.points[3 * p], oy = c.points[3 * p + 1], oz = c.points[3 * p + 2];
    let sv = 0;
    for (let d = 0; d < D; d++) {
      const dx = s.dirs[3 * d], dy = s.dirs[3 * d + 1], dz = s.dirs[3 * d + 2];
      const tGround = dz < 0 ? (oz - s.groundZ) / -dz : Infinity;
      const tOpaque = hit(ox, oy, oz, dx, dy, dz);
      let t = hitAll(ox, oy, oz, dx, dy, dz);
      const ground = tGround > 0 && tGround < t;
      if (ground) t = tGround;
      kind[d] = sees(ox, oy, oz, dx, dy, dz, t, ground);
      ref[d] = sees.cell;
      if (kind[d] === KIND_AIR) unmatched++;
      // Glass first: behind it, what the opaque ray meets sends its sunlight (or the sky its light)
      // through the glass at τ_sol; the glass itself is what the person sees in longwave.
      tauGlass[d] = 0;
      if (t < tOpaque && !ground) {
        const ground2 = tGround > 0 && tGround < tOpaque, t2 = ground2 ? tGround : tOpaque;
        tauGlass[d] = glassTransmit(glass, ox, oy, oz, dx, dy, dz, t2);
        kind2[d] = sees(ox, oy, oz, dx, dy, dz, t2, ground2);
        ref2[d] = sees.cell;
      }
      if (trees) {
        traceTrees(trees.index, trees.scratch, ox, oy, oz, dx, dy, dz, t);
        tauOn[d] = trees.scratch.on; tauOff[d] = trees.scratch.off;
      } else { tauOn[d] = 1; tauOff[d] = 1; }
      if (kind[d] === KIND_SKY && d < P) sv += tauOn[d] * s.omega[d];
    }
    skyView[p] = sv / upOmega;
    for (let h = 0; h < H; h++) {
      K.fill(0); L.fill(0);
      let beam = 0;
      const air = tb.airRad[h], skyLw = s.ir[h] / Math.PI;
      for (let d = 0; d < D; d++) {
        const tau = s.leafOff[h] ? tauOff[d] : tauOn[d];
        // Shortwave: the sky patch's irradiance on a surface facing it (`skyE`, times the cosine), or a
        // radiance (`sw`, times the weight). Longwave: always a radiance.
        let skyE = 0, sw = 0, lw: number;
        switch (kind[d]) {
          case KIND_SKY: skyE = d < P ? s.diffuse[h * P + d] : 0; lw = skyLw; break;
          case KIND_CELL: { const q = ref[d] * H + h; sw = tb.cellSw[q]; lw = tb.cellLw[q]; break; }
          case KIND_BACK: lw = tb.cellLw[ref[d] * H + h]; break;
          case KIND_OPEN: sw = tb.openSw[h]; lw = tb.openLw[h]; break;
          default: lw = air;
        }
        const tg = tauGlass[d];
        if (tg > 0) {
          switch (kind2[d]) {
            case KIND_SKY: if (d < P) skyE += tg * s.diffuse[h * P + d]; break;
            case KIND_CELL: sw += tg * tb.cellSw[ref2[d] * H + h]; break;
            case KIND_OPEN: sw += tg * tb.openSw[h]; break;
          }
        }
        // A crown passes τ of what is behind it and radiates at air temperature over the rest.
        skyE *= tau; sw *= tau;
        lw = tau * lw + (1 - tau) * air;
        const b = 6 * d;
        for (let i = 0; i < 6; i++) {
          const wi = w[b + i];
          if (wi === 0) continue;
          K[i] += skyE * cos[b + i] + sw * wi;
          L[i] += lw * wi;
        }
      }
      // Direct sun on the cylinder and the up plane, if the person sees the sun (through crowns at τ).
      for (let k = 0; k < S; k++) {
        if (s.sunHour[k] !== h) continue;
        const dx = s.sunVectors[3 * k], dy = s.sunVectors[3 * k + 1], dz = s.sunVectors[3 * k + 2];
        if (hit(ox, oy, oz, dx, dy, dz) !== Infinity) continue;
        let tau = glassTransmit(glass, ox, oy, oz, dx, dy, dz);
        if (tau > 0 && trees) { traceTrees(trees.index, trees.scratch, ox, oy, oz, dx, dy, dz); tau *= s.leafOff[h] ? trees.scratch.off : trees.scratch.on; }
        const b = s.dni[k] * tau;
        beam += b * Math.hypot(dx, dy);
        if (dz > 0) K[4] += b * dz;
      }
      tmrt[p * H + h] = tmrtFromPlanes(K, L, beam);
    }
  }
  return { tmrt, skyView, unmatched, rays: n * D };
}
