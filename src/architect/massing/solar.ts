/**
 * Quick incident solar radiation on the massing blocks, for live feedback while editing.
 * Runs in the massing worker (worker.ts), never on the UI thread.
 *
 * Method: the cumulative all-weather sky of the period (src/analysis/sky.ts cumulativeSky:
 * Perez 1990/1993 sky, Tregenza 145 patches, the direct sun shared among the 4 nearest patches
 * (as src/analysis/sky.ts and the booklet describe it), validated in test/sky.test.ts) is summed at the centre of
 * every cell of every face: patch energy x cos(incidence) for each patch the point sees,
 * where a patch is hidden when the ray towards its centre hits another block
 * (ray-box slab test). The ground-reflected part (albedo 0.2) is added unobstructed, as
 * if the ground were open: a small overestimate between close blocks.
 * Cells inside another block (party walls, a podium roof under a tower) get nothing and are
 * left out of the means and of the "lost to neighbours" share: they are reported apart.
 * Broad phase: for each face only the blocks with some corner in front of the face's plane
 * are tested (a block wholly behind a face can neither shade it nor bury its cells).
 * The full Radiation tool (more patches, the whole model, smooth cells) gives the numbers
 * for a report; this one is for comparing options while dragging.
 */
import { cumulativeSky, type SkyMatrix, type SkyPeriod, type SkyWeather } from "../../analysis/sky";
import { toModelAxes } from "../../solar/time";
import { blockFaces, type FaceKind } from "./mesh";
import { heightOf, type Block } from "./model";

export type MassPeriod = "year" | "summer" | "winter";

/** Periods: the year; summer June-August; winter December-February (meteorological seasons, northern hemisphere). */
export const PERIODS: Record<MassPeriod, SkyPeriod> = {
  year: { startMonth: 1, startDay: 1, endMonth: 12, endDay: 31 },
  summer: { startMonth: 6, startDay: 1, endMonth: 8, endDay: 31 },
  winter: { startMonth: 12, startDay: 1, endMonth: 2, endDay: 28 },
};

export type Compass = "N" | "E" | "S" | "W";

export interface FaceResult {
  block: number;
  kind: FaceKind;
  /** Compass direction of a wall's outward normal (true north); null for the roof. */
  compass: Compass | null;
  area: number;
  /** Cells: nu x nv, centres xyz interleaved (model axes), and their values kWh/m2. */
  nu: number;
  nv: number;
  centres: Float32Array;
  values: Float32Array;
  /** Area-weighted mean over the exposed cells (not inside another block), kWh/m2. */
  mean: number;
  /** Area of the face's cells that are inside another block (party wall, covered roof), m2. */
  buried: number;
  /** The same face with nothing around it (unobstructed), kWh/m2, for the "shaded by neighbours" share. */
  open: number;
}

export interface SolarResult {
  period: MassPeriod;
  cell: number;
  faces: FaceResult[];
  /** Highest cell value (legend top). */
  max: number;
  ms: number;
}

/** Cell size so that the total number of cells stays near `budget`. */
export function cellSize(blocks: Block[], wanted: number, budget = 6000): number {
  let area = 0;
  for (const b of blocks) if (b.role === "analysis") area += 2 * (b.w + b.d) * heightOf(b) + b.w * b.d;
  const c = Math.max(wanted, Math.sqrt(area / budget));
  return Math.round(c * 100) / 100;
}

/** Compass direction (true north) of a horizontal normal given in model axes. */
export function compassOf(nx: number, ny: number, north: number): Compass {
  // Model -> true axes: the inverse of toModelAxes (rotate by -north).
  const [tx, ty] = toModelAxes([nx, ny, 0], -north);
  const az = ((Math.atan2(tx, ty) * 180) / Math.PI + 360) % 360;
  if (az >= 315 || az < 45) return "N";
  if (az < 135) return "E";
  if (az < 225) return "S";
  return "W";
}

/** Boxes prepared for ray tests: centre, half sizes, plan rotation. */
interface Occluder { cx: number; cy: number; cz: number; hx: number; hy: number; hz: number; c: number; s: number; id: number }

const occluder = (b: Block): Occluder => {
  const a = (b.rot * Math.PI) / 180;
  const h = heightOf(b);
  return { cx: b.x, cy: b.y, cz: b.base + h / 2, hx: b.w / 2, hy: b.d / 2, hz: h / 2, c: Math.cos(a), s: Math.sin(a), id: b.id };
};

/** The ray p + t v (t > 0) hits the box (slab test in the box's own frame). */
export function rayHitsBox(o: Occluder, px: number, py: number, pz: number, vx: number, vy: number, vz: number): boolean {
  const dx = px - o.cx, dy = py - o.cy, dz = pz - o.cz;
  // Into the box frame: rotate by -rot.
  const lx = dx * o.c + dy * o.s, ly = -dx * o.s + dy * o.c;
  const wx = vx * o.c + vy * o.s, wy = -vx * o.s + vy * o.c;
  let t0 = -Infinity, t1 = Infinity;
  const slab = (p: number, w: number, h: number) => {
    if (Math.abs(w) < 1e-12) return p >= -h && p <= h;
    let a = (-h - p) / w, b = (h - p) / w;
    if (a > b) { const t = a; a = b; b = t; }
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    return t0 <= t1;
  };
  return slab(lx, wx, o.hx) && slab(ly, wy, o.hy) && slab(dz, vz, o.hz) && t1 > 1e-9;
}

/** Sky patch directions in model axes, with their energy (direct + diffuse, kWh/m2 facing the patch). */
function patchesInModel(sky: SkyMatrix, north: number) {
  const { vectors, count } = sky.patches;
  const dirs = new Float64Array(3 * count);
  const energy = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const m = toModelAxes([vectors[3 * i], vectors[3 * i + 1], vectors[3 * i + 2]], north);
    dirs.set(m, 3 * i);
    energy[i] = sky.direct[i] + sky.diffuse[i];
  }
  return { dirs, energy, count };
}

/**
 * Ground-reflected energy on a plane with model normal n: the ground below the horizon as the
 * sky patches mirrored, with the uniform ground radiance (as unobstructedPlane does, in true
 * axes, so a lone face gives exactly the unobstructed value).
 */
function groundPart(sky: SkyMatrix, n: [number, number, number], north: number): number {
  const { vectors: v, solidAngle: om, count } = sky.patches;
  const [tx, ty, tz] = toModelAxes(n, -north);
  let s = 0;
  for (let i = 0; i < count; i++) {
    const cg = v[3 * i] * tx + v[3 * i + 1] * ty - v[3 * i + 2] * tz;
    if (cg > 0) s += cg * sky.groundRadiance * om[i];
  }
  return s;
}

/**
 * Radiation on every face (walls and roof) of the analysis blocks. Context blocks only cast
 * shadows. `sky` is the period's cumulative sky (true-north axes); `north` the project's
 * north angle (degrees counter-clockwise from +Y to true north).
 */
export function massingRadiation(blocks: Block[], sky: SkyMatrix, north: number, period: MassPeriod, wantedCell = 2): SolarResult {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const cell = cellSize(blocks, wantedCell);
  const occ = blocks.map(occluder);
  const { dirs, energy, count } = patchesInModel(sky, north);
  const faces: FaceResult[] = [];
  let max = 0;
  for (const b of blocks) {
    if (b.role !== "analysis") continue;
    const all = occ.filter((o) => o.id !== b.id);
    for (const f of blockFaces(b)) {
      if (f.kind === "bottom") continue;
      const q = f.quad;
      const others = all.filter((o) => inFront(o, q[0], q[1], q[2], f.normal));
      const e1 = [q[3] - q[0], q[4] - q[1], q[5] - q[2]];
      const e2 = [q[9] - q[0], q[10] - q[1], q[11] - q[2]];
      const l1 = Math.hypot(e1[0], e1[1], e1[2]), l2 = Math.hypot(e2[0], e2[1], e2[2]);
      const nu = Math.max(1, Math.round(l1 / cell)), nv = Math.max(1, Math.round(l2 / cell));
      const [nx, ny, nz] = f.normal;
      // Patches facing the face (cosine > 0), the same for every cell.
      const vis: number[] = [];
      let open = 0;
      for (let i = 0; i < count; i++) {
        const c = dirs[3 * i] * nx + dirs[3 * i + 1] * ny + dirs[3 * i + 2] * nz;
        if (c > 1e-9 && energy[i] > 0) { vis.push(i); open += c * energy[i]; }
      }
      const ground = groundPart(sky, f.normal, north);
      open += ground;
      const centres = new Float32Array(3 * nu * nv);
      const values = new Float32Array(nu * nv);
      let sum = 0, nBuried = 0;
      for (let j = 0; j < nv; j++) {
        for (let i = 0; i < nu; i++) {
          const a = (i + 0.5) / nu, bb = (j + 0.5) / nv;
          // 1 cm off the face so the ray does not start on a touching neighbour's face.
          const px = q[0] + a * e1[0] + bb * e2[0] + nx * 0.01;
          const py = q[1] + a * e1[1] + bb * e2[1] + ny * 0.01;
          const pz = q[2] + a * e1[2] + bb * e2[2] + nz * 0.01;
          // Inside another block (blocks that overlap): no sun at all.
          let buried = false;
          for (const o of others) if (insideBox(o, px, py, pz)) { buried = true; break; }
          let s = 0;
          if (!buried) {
            for (const k of vis) {
              const vx = dirs[3 * k], vy = dirs[3 * k + 1], vz = dirs[3 * k + 2];
              let hit = false;
              for (const o of others) if (rayHitsBox(o, px, py, pz, vx, vy, vz)) { hit = true; break; }
              if (!hit) s += (vx * nx + vy * ny + vz * nz) * energy[k];
            }
            s += ground;
          } else nBuried++;
          const c = j * nu + i;
          centres[3 * c] = px; centres[3 * c + 1] = py; centres[3 * c + 2] = pz;
          values[c] = s;
          sum += s;
          if (s > max) max = s;
        }
      }
      faces.push({
        block: b.id, kind: f.kind, compass: f.kind === "top" ? null : compassOf(nx, ny, north),
        area: f.area, nu, nv, centres, values, mean: nBuried < nu * nv ? sum / (nu * nv - nBuried) : 0,
        buried: (f.area * nBuried) / (nu * nv), open,
      });
    }
  }
  const t1 = typeof performance !== "undefined" ? performance.now() : Date.now();
  return { period, cell, faces, max, ms: t1 - t0 };
}

/** Some corner of the box lies in front of the plane through (px, py, pz) with normal n. */
export function inFront(o: Occluder, px: number, py: number, pz: number, n: readonly number[]): boolean {
  const d0 = (o.cx - px) * n[0] + (o.cy - py) * n[1] + (o.cz - pz) * n[2];
  // Largest reach of the box along n: half sizes projected on n (box axes rotated by rot).
  const ax = Math.abs(o.hx * (o.c * n[0] + o.s * n[1])) + Math.abs(o.hy * (-o.s * n[0] + o.c * n[1])) + Math.abs(o.hz * n[2]);
  return d0 + ax > 1e-6;
}

function insideBox(o: Occluder, px: number, py: number, pz: number): boolean {
  const dx = px - o.cx, dy = py - o.cy, dz = pz - o.cz;
  const lx = dx * o.c + dy * o.s, ly = -dx * o.s + dy * o.c;
  return Math.abs(lx) < o.hx && Math.abs(ly) < o.hy && Math.abs(dz) < o.hz;
}

/** The period's sky (worker side; cached by the worker per climate and period). */
export function periodSky(weather: SkyWeather, period: MassPeriod): SkyMatrix {
  return cumulativeSky(weather, PERIODS[period]);
}

// ------------------------------------------------------------------ summary

export interface OrientationSummary {
  compass: Compass | "roof";
  /** Exposed area (not inside another block), m2. */
  area: number;
  /** Area inside other blocks (party walls, covered roofs), m2: no sun, left out of mean and shaded. */
  buried: number;
  /** Area-weighted mean over the exposed area, kWh/m2. */
  mean: number;
  /** Total energy on these faces, MWh. */
  total: number;
  /** Share of the unobstructed energy that neighbouring blocks take away, 0-1. */
  shaded: number;
}

/** Totals by orientation (walls N/E/S/W and roofs) over all analysis blocks. */
export function summarize(r: SolarResult): OrientationSummary[] {
  const order: (Compass | "roof")[] = ["N", "E", "S", "W", "roof"];
  return order.map((k) => {
    let area = 0, energy = 0, open = 0, buried = 0;
    for (const f of r.faces) {
      if ((f.compass ?? "roof") !== k) continue;
      const exposed = f.area - f.buried;
      area += exposed;
      buried += f.buried;
      energy += f.mean * exposed;
      open += f.open * exposed;
    }
    return { compass: k, area, buried, mean: area > 0 ? energy / area : 0, total: energy / 1000, shaded: open > 0 ? Math.max(0, 1 - energy / open) : 0 };
  });
}
