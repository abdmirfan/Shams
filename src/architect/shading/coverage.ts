/**
 * Exact sunlit fraction of a rectangular window behind thin shading elements,
 * for one sun direction.
 *
 * Every element is projected along the sun ray onto the glass plane (a
 * parallel projection, so quads stay convex), clipped to the glass rectangle,
 * and the glass area is integrated with each point weighted by the product of
 * the transmittances of the elements in front of it.
 *
 * The integral is exact (up to rounding): the x axis is cut at every vertex
 * and every crossing of two projected edges, so inside each slab the covered
 * intervals keep their order and each sub-area is linear in x; the midpoint
 * rule is then exact for each slab.
 *
 * Speed (review B1): a set of n equal opaque blades (louvres) projects to n
 * translated copies of one convex polygon Q. Their union is built exactly
 * before the slab sweep: along each line parallel to the translation t, the
 * copies overlap where Q's chord is at least |t| (there the union is the single
 * convex piece Q ⊕ [0, (n-1)t]) and are disjoint elsewhere. So a family gives
 * at most 2n + 1 pieces that never cross each other, and only crossings with
 * other elements are searched. Each slab is then a sorted sweep over the
 * interval ends, O(P log P), instead of the earlier O(P²) per slab. The result is
 * the same integral; test/architect-shading-perf.test.ts checks it against the
 * earlier implementation to 1e-9 on random cases.
 */
import type { Vec3 } from "./frame";
import type { Element } from "./devices";

type P2 = [number, number];

export interface Coverage {
  /** Sun in front of the glass (local y component > 0). */
  front: boolean;
  /** Fraction of the glass area in direct sun, weighted by transmittance (0-1). 0 when the sun is behind the glass. */
  sunlit: number;
  /** cos of the angle of incidence on the glass (0 when behind). */
  cosIncidence: number;
}

const EPS = 1e-12;

/** Sutherland-Hodgman clip of a convex polygon to [0,W] x [0,H]. */
function clipRect(poly: P2[], W: number, H: number): P2[] {
  let out = clipHalf(poly, 1, 0, 0); // x >= 0
  out = clipHalf(out, -1, 0, -W); // x <= W
  out = clipHalf(out, 0, 1, 0); // z >= 0
  return clipHalf(out, 0, -1, -H); // z <= H
}

/** Keep the part of a convex polygon with a*x + b*z >= c. */
function clipHalf(inp: P2[], a: number, b: number, c: number): P2[] {
  if (inp.length === 0) return inp;
  const out: P2[] = [];
  for (let i = 0; i < inp.length; i++) {
    const p = inp[i], q = inp[(i + 1) % inp.length];
    const fp = a * p[0] + b * p[1] - c, fq = a * q[0] + b * q[1] - c;
    if (fp >= 0) out.push(p);
    if ((fp >= 0) !== (fq >= 0)) {
      const t = fp / (fp - fq);
      out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
    }
  }
  return out;
}

function area2(p: P2[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s;
}

/** Convex hull (Andrew's monotone chain), counter-clockwise, collinear points dropped. */
function hull(points: P2[]): P2[] {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cr = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: P2[] = [], upper: P2[] = [];
  for (const q of p) {
    while (lower.length >= 2 && cr(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cr(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

export interface Poly { pts: P2[]; tau: number; xmin: number; xmax: number; zmin: number; zmax: number; fam: number }

/** Vertical extent of a convex polygon at x (assumes xmin < x < xmax). */
function spanAt(p: P2[], x: number): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const x0 = a[0] < b[0] ? a[0] : b[0], x1 = a[0] < b[0] ? b[0] : a[0];
    if (x < x0 || x > x1 || x1 - x0 < EPS) continue;
    const z = a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
    if (z < lo) lo = z;
    if (z > hi) hi = z;
  }
  return [lo, hi];
}

/**
 * Exact union of n translated copies Q + k t (k = 0..n-1) of a convex polygon, as convex
 * pieces with disjoint interiors that never cross each other: each `repeat` piece stands for
 * its n copies P + k t, each `once` piece for itself.
 */
export function familyParts(Q: P2[], t: P2, n: number): { repeat: P2[][]; once: P2[][] } {
  const len = Math.hypot(t[0], t[1]);
  if (n < 2 || !(len > 1e-12)) return { repeat: [Q], once: [] };
  const ax = t[0] / len, az = t[1] / len; // along t
  const bx = -az, bz = ax; // across t
  // Chord of Q along t at each vertex's cross coordinate (the chord is concave and piecewise linear between them).
  const cs = Q.map((p) => p[0] * bx + p[1] * bz);
  const order = cs.map((_, i) => i).sort((i, j) => cs[i] - cs[j]);
  const chordAt = (c: number) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < Q.length; i++) {
      const p = Q[i], q = Q[(i + 1) % Q.length];
      const cp = cs[i], cq = cs[(i + 1) % Q.length];
      if (c < Math.min(cp, cq) || c > Math.max(cp, cq)) continue;
      let s: number;
      if (Math.abs(cq - cp) < 1e-15) {
        const sp = p[0] * ax + p[1] * az, sq = q[0] * ax + q[1] * az;
        lo = Math.min(lo, sp, sq); hi = Math.max(hi, sp, sq);
        continue;
      }
      const u = (c - cp) / (cq - cp);
      s = (p[0] + u * (q[0] - p[0])) * ax + (p[1] + u * (q[1] - p[1])) * az;
      if (s < lo) lo = s;
      if (s > hi) hi = s;
    }
    return hi > lo ? hi - lo : 0;
  };
  const cv: number[] = [], ch: number[] = [];
  for (const i of order) {
    if (cv.length && cs[i] - cv[cv.length - 1] < 1e-15) continue;
    cv.push(cs[i]); ch.push(chordAt(cs[i]));
  }
  // Lowest and highest cross coordinate where chord >= len.
  let c1 = NaN, c2 = NaN;
  for (let i = 0; i < cv.length; i++) {
    if (ch[i] >= len) { c1 = i === 0 ? cv[0] : cv[i - 1] + ((len - ch[i - 1]) / (ch[i] - ch[i - 1])) * (cv[i] - cv[i - 1]); break; }
  }
  for (let i = cv.length - 1; i >= 0; i--) {
    if (ch[i] >= len) { c2 = i === cv.length - 1 ? cv[i] : cv[i + 1] + ((len - ch[i + 1]) / (ch[i] - ch[i + 1])) * (cv[i] - cv[i + 1]); break; }
  }
  if (Number.isNaN(c1)) return { repeat: [Q], once: [] }; // copies never overlap
  const repeat: P2[][] = [], once: P2[][] = [];
  const low = clipHalf(Q, -bx, -bz, -c1); // c <= c1
  const high = clipHalf(Q, bx, bz, c2); // c >= c2
  let mid = clipHalf(Q, bx, bz, c1);
  mid = clipHalf(mid, -bx, -bz, -c2);
  if (low.length >= 3) repeat.push(low);
  if (high.length >= 3) repeat.push(high);
  if (mid.length >= 2) {
    const far = mid.map((p) => [p[0] + (n - 1) * t[0], p[1] + (n - 1) * t[1]] as P2);
    const hm = hull(mid.concat(far));
    if (hm.length >= 3) once.push(hm);
  }
  return { repeat, once };
}

/** familyParts with every copy written out (tests). */
export function familyPieces(Q: P2[], t: P2, n: number): P2[][] {
  const { repeat, once } = familyParts(Q, t, n);
  const out: P2[][] = [...once];
  for (const P of repeat) for (let k = 0; k < n; k++) out.push(P.map((p) => [p[0] + k * t[0], p[1] + k * t[1]] as P2));
  return out;
}

/** Projected, clipped polygons for a local sun direction s (s[1] > 0). */
export function projectElements(elements: Element[], s: Vec3, W: number, H: number): Poly[] {
  const polys: Poly[] = [];
  const kx = s[0] / s[1], kz = s[2] / s[1];
  const proj = (p: Vec3): P2 => [p[0] - p[1] * kx, p[2] - p[1] * kz];
  const push = (pts: P2[], tau: number, fam: number) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const q of pts) {
      if (q[0] < x0) x0 = q[0];
      if (q[0] > x1) x1 = q[0];
      if (q[1] < z0) z0 = q[1];
      if (q[1] > z1) z1 = q[1];
    }
    if (x1 <= 0 || x0 >= W || z1 <= 0 || z0 >= H) return; // misses the glass
    const c = x0 >= 0 && x1 <= W && z0 >= 0 && z1 <= H ? pts : clipRect(pts, W, H);
    if (c.length < 3 || Math.abs(area2(c)) < EPS * Math.max(1, W * H)) return;
    let xmin = Infinity, xmax = -Infinity, zmin = Infinity, zmax = -Infinity;
    for (const q of c) {
      if (q[0] < xmin) xmin = q[0];
      if (q[0] > xmax) xmax = q[0];
      if (q[1] < zmin) zmin = q[1];
      if (q[1] > zmax) zmax = q[1];
    }
    polys.push({ pts: c, tau, xmin, xmax, zmin, zmax, fam });
  };
  // Opaque families of translated blades with every member present.
  const fams = new Map<number, Element[]>();
  for (const e of elements) {
    if (e.tau >= 1) continue;
    const f = e.family;
    if (f && e.tau === 0) {
      const list = fams.get(f.id);
      if (list) list.push(e);
      else fams.set(f.id, [e]);
      continue;
    }
    push(e.pts.map(proj), e.tau, -1);
  }
  for (const [id, list] of fams) {
    const f = list[0].family!;
    const base = list.find((e) => e.family!.k === 0);
    if (!base || list.length !== f.n) {
      for (const e of list) push(e.pts.map(proj), e.tau, -1);
      continue;
    }
    const st = f.step;
    const t: P2 = [st[0] - st[1] * kx, st[2] - st[1] * kz];
    const { repeat, once } = familyParts(base.pts.map(proj), t, f.n);
    for (const piece of once) push(piece, 0, id);
    for (const P of repeat) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const q of P) {
        if (q[0] < x0) x0 = q[0];
        if (q[0] > x1) x1 = q[0];
        if (q[1] < z0) z0 = q[1];
        if (q[1] > z1) z1 = q[1];
      }
      for (let k = 0; k < f.n; k++) {
        const dx = k * t[0], dz = k * t[1];
        if (x1 + dx <= 0 || x0 + dx >= W || z1 + dz <= 0 || z0 + dz >= H) continue; // this copy misses the glass
        push(P.map((q) => [q[0] + dx, q[1] + dz] as P2), 0, id);
      }
    }
  }
  return polys;
}

// Scratch buffers for the slab sweep (grown on demand; one sweep at a time per thread).
let evZ = new Float64Array(64), evI = new Int32Array(64), evOrd: number[] = [];

/** Glass-area integral of the product of transmittances, divided by the glass area. */
export function transmittedFraction(all: Poly[], W: number, H: number): number {
  if (all.length === 0) return 1;
  const xs: number[] = [0, W];
  // A polygon whose box overlaps no other polygon's box (pieces of one family are disjoint, so
  // they do not count for each other) shades exactly its own area times (1 - tau): it is taken
  // out of the slab sweep, with its vertices.
  const touched = new Uint8Array(all.length);
  // Crossings of edges of different polygons (pieces of one family never cross).
  for (let i = 0; i < all.length; i++) {
    const A = all[i];
    for (let j = i + 1; j < all.length; j++) {
      const B = all[j];
      if (A.fam >= 0 && A.fam === B.fam) continue;
      if (A.xmax <= B.xmin || B.xmax <= A.xmin || A.zmax <= B.zmin || B.zmax <= A.zmin) continue;
      touched[i] = touched[j] = 1;
      const na = A.pts.length, nb = B.pts.length;
      for (let a = 0; a < na; a++) {
        const p = A.pts[a], p2 = A.pts[(a + 1) % na];
        const r0 = p2[0] - p[0], r1 = p2[1] - p[1];
        for (let b = 0; b < nb; b++) {
          const q = B.pts[b], q2 = B.pts[(b + 1) % nb];
          const s0 = q2[0] - q[0], s1 = q2[1] - q[1];
          const den = r0 * s1 - r1 * s0;
          if (Math.abs(den) < EPS) continue;
          const qp0 = q[0] - p[0], qp1 = q[1] - p[1];
          const t = (qp0 * s1 - qp1 * s0) / den;
          const u = (qp0 * r1 - qp1 * r0) / den;
          if (t > 0 && t < 1 && u > 0 && u < 1) xs.push(p[0] + t * r0);
        }
      }
    }
  }
  let isolated = 0;
  const polys: Poly[] = [];
  for (let i = 0; i < all.length; i++) {
    const p = all[i];
    if (touched[i]) {
      polys.push(p);
      for (const q of p.pts) xs.push(q[0]);
    } else isolated += (Math.abs(area2(p.pts)) / 2) * (1 - p.tau);
  }
  xs.sort((a, b) => a - b);
  if (evZ.length < 2 * polys.length) {
    evZ = new Float64Array(4 * polys.length);
    evI = new Int32Array(4 * polys.length);
  }
  const zs = evZ, ids = evI, ord = evOrd;
  const byZ = (a: number, b: number) => zs[a] - zs[b];
  // Sweep in x: polygons enter in order of xmin and leave once past their xmax.
  const byX = polys.map((_, i) => i).sort((a, b) => polys[a].xmin - polys[b].xmin);
  const active: number[] = [];
  let next = 0;
  let total = 0;
  for (let k = 0; k + 1 < xs.length; k++) {
    const x0 = Math.max(0, xs[k]), x1 = Math.min(W, xs[k + 1]);
    const w = x1 - x0;
    if (!(w > EPS)) continue;
    const xm = (x0 + x1) / 2;
    while (next < byX.length && polys[byX[next]].xmin < xm) active.push(byX[next++]);
    let keep = 0;
    for (let a = 0; a < active.length; a++) if (polys[active[a]].xmax > xm) active[keep++] = active[a];
    active.length = keep;
    let m = 0;
    for (let q = 0; q < active.length; q++) {
      const i = active[q], p = polys[i];
      const [a, b] = spanAt(p.pts, xm);
      if (!(b > a)) continue;
      const lo = a > 0 ? a : 0, hi = b < H ? b : H;
      if (!(hi > lo)) continue;
      // Event ids: i + 1 opens, -(i + 1) closes.
      zs[m] = lo; ids[m++] = i + 1;
      zs[m] = hi; ids[m++] = -(i + 1);
    }
    if (m === 0) { total += w * H; continue; }
    ord.length = m;
    for (let e = 0; e < m; e++) ord[e] = e;
    ord.sort(byZ);
    // Sweep: open count of opaque intervals and product of the open partial transmittances.
    let line = zs[ord[0]]; // fully lit below the first interval
    let zeros = 0, partial = 0, prod = 1, z = zs[ord[0]];
    for (let e = 0; e < m; e++) {
      const ev = ord[e], ze = zs[ev];
      if (ze > z) {
        if (zeros === 0) line += (partial === 0 ? 1 : prod) * (ze - z);
        z = ze;
      }
      const id = ids[ev], tau = polys[(id > 0 ? id : -id) - 1].tau;
      if (tau === 0) zeros += id > 0 ? 1 : -1;
      else if (id > 0) { partial++; prod *= tau; }
      else if (--partial === 0) prod = 1;
      else prod /= tau;
    }
    line += H - z; // fully lit above the last interval
    total += line * w;
  }
  const f = (total - isolated) / (W * H);
  // Rounding residue of the slab sums (~1e-15) is not sun on the glass.
  return f < 1e-10 ? 0 : f > 1 - 1e-10 ? 1 : f;
}

/** Coverage for a sun direction given in LOCAL window axes (unit vector towards the sun). */
export function coverageLocal(elements: Element[], s: Vec3, W: number, H: number): Coverage {
  if (!(s[1] > 1e-9)) return { front: false, sunlit: 0, cosIncidence: 0 };
  const sunlit = transmittedFraction(projectElements(elements, s, W, H), W, H);
  return { front: true, sunlit, cosIncidence: s[1] };
}
