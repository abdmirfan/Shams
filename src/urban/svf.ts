/**
 * Sky view factor (SVF) and sky exposure on analysis cells (urban track U2).
 *
 * SVF (the radiative, cosine-weighted definition of Oke 1981 and Johnson &
 * Watson 1984): the share of the radiation leaving the cell's face that
 * reaches the sky, i.e. (1/pi) x integral over the visible sky of
 * cos(theta) d(omega), theta measured from the cell's normal. An open
 * horizontal cell has 1; an open vertical wall 0.5 (it sees half the sky,
 * the rest is ground). This is the number used for longwave exchange, MRT
 * and night cooling.
 *
 * Sky exposure (Advanced): the plain share of the sky hemisphere's solid
 * angle that is visible, without cosine weighting (Ladybug's "sky exposure").
 * For a canyon of H/W 0.5 it is 0.50 where SVF is 0.71.
 *
 * Directions: N points of a Fibonacci (golden-angle) lattice on the upper
 * hemisphere with equal solid angle 2 pi / N each (z uniform in (0, 1)), so
 * the integrals are plain sums. With N = 2048 the quadrature error for the
 * analytic canyon floor (H/W 0.25-4) is at most 0.006 at any north angle (worst
 * 0.0053, H/W 2, north 37.5 deg); a 145-patch (Tregenza) sky would give up to
 * 0.041 and a 577-patch (Reinhart) sky up to 0.015 (test/urban/svf.test.ts).
 * Rays are cast with the shared visibility code (radiation.ts), two-sided as
 * the radiation map (a free-standing wall reports its brighter face).
 */
import type { AnalysisGrid } from "../analysis/grid";
import type { SunHoursPool } from "../analysis/pool";
import { toModelAxes } from "../solar/time";
import type { Tree } from "./trees";
import { integrateWithTrees } from "./treerun";

export const SVF_RAYS = 2048;

/** Upper-hemisphere directions (model axes: z up; azimuth rotation is irrelevant but north is applied for consistency). */
export function hemisphereDirections(n = SVF_RAYS, northDeg = 0): { count: number; vectors: Float32Array } {
  const v = new Float32Array(3 * n);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const z = (i + 0.5) / n;
    const r = Math.sqrt(1 - z * z);
    const phi = i * golden;
    const m = toModelAxes([r * Math.sin(phi), r * Math.cos(phi), z], northDeg);
    v[3 * i] = m[0]; v[3 * i + 1] = m[1]; v[3 * i + 2] = m[2];
  }
  return { count: n, vectors: v };
}

export type SkyMeasure = "svf" | "exposure";

/**
 * Per-direction weights for integrateRadiation (sum of visible weight x |cos| per face):
 * SVF: (2 pi / N) / pi = 2 / N with the cosine applied by the integrator.
 * Exposure needs no cosine, so it is computed by countExposure instead.
 */
export function svfWeights(n = SVF_RAYS): Float64Array {
  return new Float64Array(n).fill(2 / n);
}

/**
 * Sky exposure per cell: visible sky solid angle / 2 pi, on the face that sees more sky
 * (directions in front of that face only). Bits as computeVisibility (one word per 32 directions).
 */
export function skyExposure(bits: Uint32Array, normals: Float32Array, dirs: { count: number; vectors: Float32Array }, twoSided: boolean): Float32Array {
  const nd = dirs.count, W = Math.ceil(nd / 32), cells = Math.floor(normals.length / 3);
  const out = new Float32Array(cells);
  const v = dirs.vectors;
  for (let c = 0; c < cells; c++) {
    const nx = normals[3 * c], ny = normals[3 * c + 1], nz = normals[3 * c + 2];
    let f = 0, b = 0;
    for (let j = 0; j < nd; j++) {
      if (!(bits[c * W + (j >>> 5)] & (1 << (j & 31)))) continue;
      const d = nx * v[3 * j] + ny * v[3 * j + 1] + nz * v[3 * j + 2];
      if (d > 0) f++; else if (d < 0) b++;
    }
    out[c] = (twoSided ? Math.max(f, b) : f) / nd;
  }
  return out;
}

export interface SvfRunInput {
  pool: SunHoursPool;
  grids: AnalysisGrid[];
  north: number;
  measure: SkyMeasure;
  rays?: number;
  /** Ground cells are lifted by this much (m) before casting: 0 = at the ground (+ ray offset), 1.1 = pedestrian (MRT). */
  groundHeight?: number;
  offset?: number;
  /** Trees (U3): crowns filter the sky by their transmittance; trunks block. */
  trees?: readonly Tree[];
  /** Crowns with leaves (default) or deciduous crowns leafless. */
  treeSeason?: "leaf" | "bare";
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
}

/** SVF (or sky exposure) per cell for every grid. */
export async function runSvf(input: SvfRunInput): Promise<Float32Array[]> {
  const dirs = hemisphereDirections(input.rays ?? SVF_RAYS, input.north);
  const total = input.grids.reduce((a, g) => a + g.count, 0);
  let doneBefore = 0;
  const out: Float32Array[] = [];
  for (const g of input.grids) {
    const ground = g.kind === "ground";
    let points = g.centroids;
    if (ground && input.groundHeight) {
      points = g.centroids.slice();
      for (let c = 0; c < g.count; c++) points[3 * c + 2] += input.groundHeight;
    }
    const bits = await input.pool.runVisibility({ points, normals: g.normals, dirs, twoSided: !ground, offset: input.offset },
      { signal: input.signal, onProgress: (f) => input.onProgress?.((doneBefore + f * g.count) / Math.max(1, total)) });
    if (input.trees?.length) {
      const nd = dirs.count, w = input.measure === "svf" ? svfWeights(nd) : new Float64Array(nd).fill(1 / nd), zero = new Float64Array(nd);
      const bare = input.treeSeason === "bare";
      out.push(await integrateWithTrees({
        pool: input.pool, trees: input.trees, points, normals: g.normals, bits, dirs,
        valsOn: bare ? zero : w, valsOff: bare ? w : zero, cosine: input.measure === "svf", twoSided: !ground, offset: input.offset, rayOffset: input.pool.lastStats?.offset, signal: input.signal,
      }));
    } else if (input.measure === "svf") {
      const [v] = await input.pool.call<Float32Array[]>("integrate", {
        bits: [bits], normals: [g.normals], twoSided: [!ground], dirs, vals: svfWeights(dirs.count), scale: 1,
      }, { signal: input.signal, transfer: [bits.buffer] });
      out.push(v);
    } else {
      out.push(await input.pool.call<Float32Array>("skyExposure", { bits, normals: g.normals, dirs, twoSided: !ground }, { signal: input.signal, transfer: [bits.buffer] }));
    }
    doneBefore += g.count;
  }
  return out;
}

/** Analytic SVF at the centre of the floor of an infinite street canyon (Oke 1981): cos(atan(2H/W)). */
export function canyonFloorSvf(hOverW: number): number {
  return Math.cos(Math.atan(2 * hOverW));
}
