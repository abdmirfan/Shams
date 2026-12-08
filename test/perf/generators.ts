/**
 * Synthetic large models for performance runs (test/perf/perf.test.ts).
 * Pure typed arrays: no THREE objects, no per-triangle allocations.
 */

export interface Soup {
  position: Float32Array;
  index: Uint32Array;
  triangles: number;
}

const FACES = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];

class BoxWriter {
  position: Float32Array;
  index: Uint32Array;
  boxes = 0;
  constructor(capacity: number) {
    this.position = new Float32Array(capacity * 24);
    this.index = new Uint32Array(capacity * 36);
  }
  /** Closed box, outward winding (12 triangles, 8 vertices). */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) {
    const b = this.boxes++, p = b * 24, v0 = b * 8, ix = b * 36;
    const P = this.position;
    const xs = [x0, x1, x1, x0], ys = [y0, y0, y1, y1];
    for (let k = 0; k < 4; k++) {
      P[p + 3 * k] = xs[k]; P[p + 3 * k + 1] = ys[k]; P[p + 3 * k + 2] = z0;
      P[p + 12 + 3 * k] = xs[k]; P[p + 12 + 3 * k + 1] = ys[k]; P[p + 12 + 3 * k + 2] = z1;
    }
    for (let k = 0; k < 36; k++) this.index[ix + k] = v0 + FACES[k];
  }
  done(): Soup {
    return { position: this.position.subarray(0, this.boxes * 24), index: this.index.subarray(0, this.boxes * 36), triangles: this.boxes * 12 };
  }
}

/** Deterministic pseudo-random numbers (mulberry32). */
function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A block city on ONE layer (worst case for splitting): rows of houses that
 * touch along party walls (one closed box per house), streets between blocks.
 * About `triangles` triangles (12 per house).
 */
export function blockCity(triangles = 500_000, seed = 1): Soup {
  const houses = Math.ceil(triangles / 12);
  const w = new BoxWriter(houses);
  const r = rng(seed);
  const perRow = 10, rowsPerBlock = 2, houseW = 8, houseD = 12, street = 14;
  const blocksX = Math.ceil(Math.sqrt(houses / (perRow * rowsPerBlock)));
  for (let i = 0; w.boxes < houses; i++) {
    const bx = i % blocksX, by = Math.floor(i / blocksX);
    const ox = bx * (perRow * houseW + street), oy = by * (rowsPerBlock * houseD + street);
    for (let row = 0; row < rowsPerBlock && w.boxes < houses; row++) {
      for (let k = 0; k < perRow && w.boxes < houses; k++) {
        const h = 6 + Math.floor(r() * 4) * 3;
        w.box(ox + k * houseW, oy + row * houseD, 0, ox + (k + 1) * houseW, oy + (row + 1) * houseD, h);
      }
    }
  }
  return w.done();
}

/**
 * A hospital-like campus on ONE layer: wings of stacked floors (each floor a
 * closed slab-to-slab box touching the next: stacked solids) with interior
 * clutter (beds, cabinets, ducts as small boxes floating inside each floor).
 * About `triangles` triangles.
 */
export function hospital(triangles = 5_000_000, seed = 2): Soup {
  const boxes = Math.ceil(triangles / 12);
  const w = new BoxWriter(boxes);
  const r = rng(seed);
  const floors = 8, wingL = 120, wingW = 18, floorH = 4;
  const clutterPerFloor = 400;
  const perWing = floors * (1 + clutterPerFloor);
  const wings = Math.ceil(boxes / perWing);
  const across = Math.ceil(Math.sqrt(wings));
  for (let wi = 0; wi < wings && w.boxes < boxes; wi++) {
    const ox = (wi % across) * (wingL + 30), oy = Math.floor(wi / across) * (wingW + 30);
    for (let f = 0; f < floors && w.boxes < boxes; f++) {
      w.box(ox, oy, f * floorH, ox + wingL, oy + wingW, (f + 1) * floorH);
      for (let c = 0; c < clutterPerFloor && w.boxes < boxes; c++) {
        const x = ox + 1 + r() * (wingL - 3), y = oy + 1 + r() * (wingW - 3), z = f * floorH + 0.3;
        w.box(x, y, z, x + 0.6 + r(), y + 0.6 + r(), z + 0.5 + r() * 1.5);
      }
    }
  }
  return w.done();
}

/** OBJ text of a soup (one group, no objects: the importer must split it). */
export function soupToObj(s: Soup): string {
  const parts: string[] = ["g City\n"];
  const p = s.position;
  let chunk = "";
  for (let i = 0; i < p.length; i += 3) {
    chunk += `v ${p[i]} ${p[i + 2]} ${-p[i + 1]}\n`; // OBJ is Y-up
    if (chunk.length > 1 << 20) { parts.push(chunk); chunk = ""; }
  }
  const ix = s.index;
  for (let i = 0; i < ix.length; i += 3) {
    chunk += `f ${ix[i] + 1} ${ix[i + 1] + 1} ${ix[i + 2] + 1}\n`;
    if (chunk.length > 1 << 20) { parts.push(chunk); chunk = ""; }
  }
  parts.push(chunk);
  return parts.join("");
}
