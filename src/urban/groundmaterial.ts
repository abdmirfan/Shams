/**
 * Ground surface temperature (U4): which material each ground cell stands on. The model's
 * upward-facing triangles near the ground level (paving, grass, water modelled as surfaces) are
 * put in a plan grid of buckets; each cell finds the highest such triangle that covers its centre
 * within `zTol` of the cell's height (-1: none, the panel's "open ground" build-up).
 */

/** Upward-facing triangles near the ground: 9 world coordinates each, and an index into `palette`. */
export interface GroundTriangles {
  positions: Float32Array;
  material: Uint16Array;
  palette: string[];
  /** 0 analysis, 1 context (as MaterialTriangles). */
  role: Uint8Array;
  count: number;
}

/** True when triangle t's own winding faces up (its analysis surface cells then exist on the upper side). */
export function facesUp(tris: GroundTriangles, t: number): boolean {
  const P = tris.positions, o = 9 * t;
  const ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1];
  return ux * vy - uy * vx > 0;
}

/** Triangle filter: faces up within `maxTiltDeg` and lies entirely within `above` m over `groundZ`. */
export function lowUpwardFilter(groundZ: number, above = 0.3, maxTiltDeg = 30): (c: ArrayLike<number>) => boolean {
  const cosMin = Math.cos((maxTiltDeg * Math.PI) / 180);
  const top = groundZ + above, bottom = groundZ - above;
  return (c) => {
    for (let k = 2; k < 9; k += 3) if (c[k] > top || c[k] < bottom) return false;
    const ux = c[3] - c[0], uy = c[4] - c[1], uz = c[5] - c[2];
    const vx = c[6] - c[0], vy = c[7] - c[1], vz = c[8] - c[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (!(len > 1e-12)) return false;
    // Either winding: a ground face modelled with its normal down is still the ground.
    return Math.abs(nz) / len >= cosMin;
  };
}

/**
 * Triangle index per cell centre, or -1. `points`: xyz per cell. A cell takes the highest triangle
 * covering its plan position whose height there is within `zTol` of the cell's own z.
 */
export function groundCellTriangles(points: Float32Array, tris: GroundTriangles, zTol = 0.3): Int32Array {
  const n = points.length / 3;
  const out = new Int32Array(n).fill(-1);
  const T = tris.count;
  if (!T || !n) return out;
  const P = tris.positions;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let t = 0; t < T; t++) for (let c = 0; c < 3; c++) {
    const x = P[9 * t + 3 * c], y = P[9 * t + 3 * c + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  // About one triangle per bucket, at most 1024 × 1024 buckets.
  const side = Math.max(1, Math.min(1024, Math.ceil(Math.sqrt(T))));
  const bw = Math.max((x1 - x0) / side, 1e-6), bh = Math.max((y1 - y0) / side, 1e-6);
  const bx = (x: number) => Math.min(side - 1, Math.max(0, Math.floor((x - x0) / bw)));
  const by = (y: number) => Math.min(side - 1, Math.max(0, Math.floor((y - y0) / bh)));
  // Two passes (count, fill) into one flat list: no array per bucket.
  const start = new Uint32Array(side * side + 1);
  const span = (t: number) => {
    let ax = Infinity, ay = Infinity, cx = -Infinity, cy = -Infinity;
    for (let c = 0; c < 3; c++) {
      const x = P[9 * t + 3 * c], y = P[9 * t + 3 * c + 1];
      if (x < ax) ax = x; if (x > cx) cx = x; if (y < ay) ay = y; if (y > cy) cy = y;
    }
    return [bx(ax), by(ay), bx(cx), by(cy)];
  };
  for (let t = 0; t < T; t++) {
    const [i0, j0, i1, j1] = span(t);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) start[j * side + i + 1]++;
  }
  for (let k = 0; k < side * side; k++) start[k + 1] += start[k];
  const list = new Uint32Array(start[side * side]);
  const fill = start.slice(0, side * side);
  for (let t = 0; t < T; t++) {
    const [i0, j0, i1, j1] = span(t);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) list[fill[j * side + i]++] = t;
  }
  const eps = 1e-9;
  for (let c = 0; c < n; c++) {
    const x = points[3 * c], y = points[3 * c + 1], z = points[3 * c + 2];
    if (x < x0 - eps || x > x1 + eps || y < y0 - eps || y > y1 + eps) continue;
    const b = by(y) * side + bx(x);
    let best = -1, bestZ = -Infinity;
    for (let k = start[b]; k < start[b + 1]; k++) {
      const t = list[k], o = 9 * t;
      const ax = P[o], ay = P[o + 1], az = P[o + 2];
      const ux = P[o + 3] - ax, uy = P[o + 4] - ay, vx = P[o + 6] - ax, vy = P[o + 7] - ay;
      const det = ux * vy - uy * vx;
      if (Math.abs(det) < 1e-14) continue;
      const px = x - ax, py = y - ay;
      const s = (px * vy - py * vx) / det, r = (ux * py - uy * px) / det;
      const tol = 1e-7;
      if (s < -tol || r < -tol || s + r > 1 + tol) continue;
      const zt = az + s * (P[o + 5] - az) + r * (P[o + 8] - az);
      if (Math.abs(zt - z) > zTol || zt <= bestZ) continue;
      bestZ = zt;
      best = t;
    }
    out[c] = best;
  }
  return out;
}
