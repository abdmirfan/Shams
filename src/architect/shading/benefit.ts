/**
 * Radiation-benefit shade cells (early-design proxy of SHADERADE / Ladybug's
 * temperature-based shade benefit; urban-analysis-part2 §4.1).
 *
 * A candidate shade surface (a quad in window-local coordinates, e.g. a deep
 * overhang plane) is split into cells. For every EPW hour with direct sun on
 * the glass, the glass is sampled on an n x n grid of points; the ray from
 * each point towards the sun is followed to the candidate surface, and the
 * cell it crosses collects that point's share of the beam on the glass
 * (DNI x cos(incidence) x point area, Wh):
 *   + when the outdoor air is above the hot threshold (sun through this cell is unwanted),
 *   - when it is below the cool threshold (sun through this cell is wanted),
 *   ignored in between.
 * Cells with a positive net value are worth keeping as shade.
 * The method is radiation only: it ignores diffuse light, daylight and the
 * building's own thermal response (that is stage 2, after the energy engine).
 */
import type { Vec3, WindowFrame } from "./frame";
import { toLocalDir } from "./frame";
import { sunPosition, sunVector } from "../../solar/noaa";
import { REF_YEAR, fromDayOfYear, toModelAxes } from "../../solar/time";
import type { Site } from "./period";

type Quad = [Vec3, Vec3, Vec3, Vec3];

export interface BenefitOptions {
  /** Candidate surface corners (local): a, b, c, d in order; cells split a->b in `cu` and a->d in `cv`. Must be a parallelogram. */
  quad: Quad;
  /** Further candidate surfaces (e.g. the second jamb plane); a ray counts for the nearest one it crosses. */
  more?: Quad[];
  cu: number;
  cv: number;
  /** Outdoor dry-bulb above this = shade wanted (deg C). Default 28 (research default, a design choice). */
  hot?: number;
  /** Below this = sun wanted (deg C). Default 18. */
  cool?: number;
  /** Glass sample points per side (default 12), each jittered inside its square (stratified, fixed seed) so cells do not alias. */
  samples?: number;
  /** Only hours where include[h] != 0 (default all). */
  include?: ArrayLike<number>;
}

export interface BenefitResult {
  cu: number;
  cv: number;
  /** Net benefit per cell, Wh (positive = shade wanted), row-major (v rows, u columns). */
  net: Float64Array;
  /** Unwanted (hot) and wanted (cool) parts per cell, Wh. */
  hot: Float64Array;
  cool: Float64Array;
  /** Beam on the glass that misses the candidate surface(s) entirely, Wh, hot and cool. */
  missHot: number;
  missCool: number;
  /** Per surface (quad first, then `more`): net, hot and cool per cell. net/hot/cool above are planes[0]'s. */
  planes: { net: Float64Array; hot: Float64Array; cool: Float64Array }[];
}

export function shadeBenefit(frame: WindowFrame, site: Site, dni: ArrayLike<number>, dryBulb: ArrayLike<number>, o: BenefitOptions): BenefitResult {
  const quads = [o.quad, ...(o.more ?? [])];
  const geo = quads.map(([a, b, , d]) => {
    const eu: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ev: Vec3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const nrm: Vec3 = [eu[1] * ev[2] - eu[2] * ev[1], eu[2] * ev[0] - eu[0] * ev[2], eu[0] * ev[1] - eu[1] * ev[0]];
    const g11 = eu[0] ** 2 + eu[1] ** 2 + eu[2] ** 2, g22 = ev[0] ** 2 + ev[1] ** 2 + ev[2] ** 2, g12 = eu[0] * ev[0] + eu[1] * ev[1] + eu[2] * ev[2];
    const det = g11 * g22 - g12 * g12;
    if (!(det > 0)) throw new RangeError("candidate surface has no area");
    return { a, eu, ev, nrm, g11, g22, g12, det };
  });
  const hotT = o.hot ?? 28, coolT = o.cool ?? 18, n = o.samples ?? 12;
  const cells = o.cu * o.cv;
  const planes = quads.map(() => ({ net: new Float64Array(cells), hot: new Float64Array(cells), cool: new Float64Array(cells) }));
  let missHot = 0, missCool = 0;
  const W = frame.width, H = frame.height, pointArea = (W * H) / (n * n);
  const north = site.northDeg ?? 0;
  // Fixed jitter pattern (stratified sampling): the same for every hour, so results are reproducible.
  let seed = 0x2545f491;
  const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const px = new Float64Array(n * n), pz = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { px[i * n + j] = ((i + rnd()) / n) * W; pz[i * n + j] = ((j + rnd()) / n) * H; }
  for (let h = 0; h < 8760; h++) {
    if (o.include && !o.include[h]) continue;
    const T = Number(dryBulb[h]), I = Number(dni[h]);
    if (!(I > 0) || !Number.isFinite(T)) continue;
    const sign = T > hotT ? 1 : T < coolT ? -1 : 0;
    if (sign === 0) continue;
    const md = fromDayOfYear(Math.floor(h / 24));
    const pos = sunPosition(Date.UTC(REF_YEAR, md.month - 1, md.day) - site.tz * 3_600_000 + ((h % 24) + 0.5) * 3_600_000, site.lat, site.lon);
    if (!(pos.altitude > 0)) continue;
    const s = toLocalDir(frame, toModelAxes(sunVector(pos.altitude, pos.azimuth), north));
    if (!(s[1] > 1e-9)) continue;
    const w = I * s[1] * pointArea; // Wh through one glass point's area
    const dens = geo.map((g) => g.nrm[0] * s[0] + g.nrm[1] * s[1] + g.nrm[2] * s[2]);
    for (let k = 0; k < n * n; k++) {
      const p: Vec3 = [px[k], 0, pz[k]];
      let cell = -1, plane = -1, best = Infinity;
      for (let gi = 0; gi < geo.length; gi++) {
        const g = geo[gi], den = dens[gi];
        if (!(Math.abs(den) > 1e-12)) continue;
        const a = g.a;
        const t = (g.nrm[0] * (a[0] - p[0]) + g.nrm[1] * (a[1] - p[1]) + g.nrm[2] * (a[2] - p[2])) / den;
        if (!(t > 1e-9) || t >= best) continue;
        const q: Vec3 = [p[0] + t * s[0] - a[0], p[1] + t * s[1] - a[1], p[2] + t * s[2] - a[2]];
        const r1 = q[0] * g.eu[0] + q[1] * g.eu[1] + q[2] * g.eu[2], r2 = q[0] * g.ev[0] + q[1] * g.ev[1] + q[2] * g.ev[2];
        const u = (r1 * g.g22 - r2 * g.g12) / g.det, v = (r2 * g.g11 - r1 * g.g12) / g.det;
        if (u >= 0 && u < 1 && v >= 0 && v < 1) { best = t; plane = gi; cell = Math.floor(v * o.cv) * o.cu + Math.floor(u * o.cu); }
      }
      if (cell < 0) { if (sign > 0) missHot += w; else missCool += w; }
      else if (sign > 0) planes[plane].hot[cell] += w;
      else planes[plane].cool[cell] += w;
    }
  }
  for (const pl of planes) for (let c = 0; c < cells; c++) pl.net[c] = pl.hot[c] - pl.cool[c];
  return { cu: o.cu, cv: o.cv, net: planes[0].net, hot: planes[0].hot, cool: planes[0].cool, missHot, missCool, planes };
}
