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
  const planes: [(p: P2) => number][] = [[(p) => p[0]], [(p) => W - p[0]], [(p) => p[1]], [(p) => H - p[1]]];
  let out = poly;
  for (const [f] of planes) {
    if (out.length === 0) break;
    const inp = out;
    out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i], b = inp[(i + 1) % inp.length];
      const fa = f(a), fb = f(b);
      if (fa >= 0) out.push(a);
      if ((fa >= 0) !== (fb >= 0)) {
        const t = fa / (fa - fb);
        out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
      }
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

interface Poly { pts: P2[]; tau: number; xmin: number; xmax: number }

/** Vertical extent of a convex polygon at x (assumes xmin < x < xmax). */
function spanAt(p: P2[], x: number): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]);
    if (x < x0 || x > x1 || x1 - x0 < EPS) continue;
    const z = a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
    if (z < lo) lo = z;
    if (z > hi) hi = z;
  }
  return [lo, hi];
}

/** Projected, clipped polygons for a local sun direction s (s[1] > 0). */
export function projectElements(elements: Element[], s: Vec3, W: number, H: number): Poly[] {
  const polys: Poly[] = [];
  for (const e of elements) {
    if (e.tau >= 1) continue;
    const pts: P2[] = e.pts.map((p) => {
      const t = p[1] / s[1];
      return [p[0] - t * s[0], p[2] - t * s[2]];
    });
    const c = clipRect(pts, W, H);
    if (c.length < 3 || Math.abs(area2(c)) < EPS * Math.max(1, W * H)) continue;
    let xmin = Infinity, xmax = -Infinity;
    for (const q of c) { xmin = Math.min(xmin, q[0]); xmax = Math.max(xmax, q[0]); }
    polys.push({ pts: c, tau: e.tau, xmin, xmax });
  }
  return polys;
}

/** Glass-area integral of the product of transmittances, divided by the glass area. */
export function transmittedFraction(polys: Poly[], W: number, H: number): number {
  if (polys.length === 0) return 1;
  const xs: number[] = [0, W];
  for (const p of polys) for (const q of p.pts) xs.push(q[0]);
  // Crossings of edges of different polygons.
  for (let i = 0; i < polys.length; i++) {
    for (let j = i + 1; j < polys.length; j++) {
      const A = polys[i], B = polys[j];
      if (A.xmax < B.xmin || B.xmax < A.xmin) continue;
      for (let a = 0; a < A.pts.length; a++) {
        const p = A.pts[a], r: P2 = [A.pts[(a + 1) % A.pts.length][0] - p[0], A.pts[(a + 1) % A.pts.length][1] - p[1]];
        for (let b = 0; b < B.pts.length; b++) {
          const q = B.pts[b], sv: P2 = [B.pts[(b + 1) % B.pts.length][0] - q[0], B.pts[(b + 1) % B.pts.length][1] - q[1]];
          const den = r[0] * sv[1] - r[1] * sv[0];
          if (Math.abs(den) < EPS) continue;
          const qp: P2 = [q[0] - p[0], q[1] - p[1]];
          const t = (qp[0] * sv[1] - qp[1] * sv[0]) / den;
          const u = (qp[0] * r[1] - qp[1] * r[0]) / den;
          if (t > 0 && t < 1 && u > 0 && u < 1) xs.push(p[0] + t * r[0]);
        }
      }
    }
  }
  xs.sort((a, b) => a - b);
  let total = 0;
  const lo: number[] = [], hi: number[] = [], tau: number[] = [], cuts: number[] = [];
  for (let k = 0; k + 1 < xs.length; k++) {
    const x0 = Math.max(0, xs[k]), x1 = Math.min(W, xs[k + 1]);
    const w = x1 - x0;
    if (!(w > EPS)) continue;
    const xm = (x0 + x1) / 2;
    lo.length = hi.length = tau.length = cuts.length = 0;
    for (const p of polys) {
      if (p.xmin >= xm || p.xmax <= xm) continue;
      const [a, b] = spanAt(p.pts, xm);
      if (!(b > a)) continue;
      lo.push(Math.max(0, a)); hi.push(Math.min(H, b)); tau.push(p.tau);
      cuts.push(lo[lo.length - 1], hi[hi.length - 1]);
    }
    if (lo.length === 0) { total += w * H; continue; }
    cuts.push(0, H);
    cuts.sort((a, b) => a - b);
    let line = 0;
    for (let c = 0; c + 1 < cuts.length; c++) {
      const z0 = cuts[c], z1 = cuts[c + 1];
      if (!(z1 - z0 > 0)) continue;
      const zm = (z0 + z1) / 2;
      let prod = 1;
      for (let i = 0; i < lo.length && prod > 0; i++) if (lo[i] < zm && zm < hi[i]) prod *= tau[i];
      line += prod * (z1 - z0);
    }
    total += line * w;
  }
  const f = total / (W * H);
  // Rounding residue of the slab sums (~1e-15) is not sun on the glass.
  return f < 1e-10 ? 0 : f > 1 - 1e-10 ? 1 : f;
}

/** Coverage for a sun direction given in LOCAL window axes (unit vector towards the sun). */
export function coverageLocal(elements: Element[], s: Vec3, W: number, H: number): Coverage {
  if (!(s[1] > 1e-9)) return { front: false, sunlit: 0, cosIncidence: 0 };
  const sunlit = transmittedFraction(projectElements(elements, s, W, H), W, H);
  return { front: true, sunlit, cosIncidence: s[1] };
}
