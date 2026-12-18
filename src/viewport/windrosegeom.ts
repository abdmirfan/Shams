/**
 * Geometry of the site wind rose (windrose3d.ts), free of three.js and the
 * DOM so it can be tested: compass directions, the radial scale and the
 * stacked wedges. Azimuths are degrees clockwise from true north; the wind
 * direction is where the wind comes FROM, and a petal points that way.
 */
import type { RoseLayout } from "../climate/charts/windrose";
import type { WindRose } from "../climate/stats";
import { toModelAxes } from "../solar/time";
import { linearToSrgb, oklabLightness, paletteFor, paletteRgb, srgbToLinear, type RGB } from "../analysis/colors";

/** Gap between petals, as in the chart: a wedge spans 86 % of its sector. */
export const PETAL_FILL = 0.86;

/** Point at compass azimuth `az` (deg clockwise from true north) and radius r, true-north axes (x east, y north). */
export function compassPoint(az: number, r: number): [number, number] {
  const a = (az * Math.PI) / 180;
  return [r * Math.sin(a), r * Math.cos(a)];
}

/** The same point in model axes for a north angle (deg counter-clockwise from +Y), i.e. where it lands on screen. */
export function compassToModel(az: number, r: number, northDeg: number): [number, number] {
  const [x, y] = compassPoint(az, r);
  const v = toModelAxes([x, y, 0], northDeg);
  return [v[0], v[1]];
}

/** Radius of a frequency (% of hours) on the rose: linear from the calm circle r0 (0 %) to R (the outermost ring). */
export function roseRadius(pct: number, L: Pick<RoseLayout, "ringMax">, R: number, r0: number): number {
  return r0 + ((R - r0) * pct) / L.ringMax;
}

export interface Wedge {
  sector: number;
  band: number;
  /** Centre azimuth, deg clockwise from north (the direction the wind comes from). */
  az: number;
  /** Half the angular width, deg. */
  half: number;
  rIn: number;
  rOut: number;
  /** % of the filtered hours in this sector and band. */
  pct: number;
}

/** The stacked wedges of a rose (gentle wind innermost), as the chart draws them. */
export function roseWedges(rose: WindRose, L: RoseLayout, R: number, r0: number): Wedge[] {
  const n = rose.sectors, nb = rose.limits.length - 1;
  const out: Wedge[] = [];
  const half = (180 / n) * PETAL_FILL;
  for (let s = 0; s < n; s++) {
    let cum = 0;
    for (let b = 0; b < nb; b++) {
      const p = L.bandPct[s][b];
      if (p <= 0) continue;
      out.push({ sector: s, band: b, az: (s * 360) / n, half, rIn: roseRadius(cum, L, R, r0), rOut: roseRadius(cum + p, L, R, r0), pct: p });
      cum += p;
    }
  }
  return out;
}


/**
 * Bearing for the ring labels: the middle of the quietest sector, moved to the
 * nearest bearing half-way between two of the sun path's 30° azimuth labels
 * (15°, 45°, ...), so the two sets of labels never sit on the same line.
 */
export function ringLabelBearing(quiet: number, sectors: number): number {
  const qa = ((quiet + 0.5) * 360) / sectors;
  return ((Math.round((qa - 15) / 30) * 30 + 15) % 360 + 360) % 360;
}

/**
 * Speed-band colour of the 3D rose: the chart's colour (same palette and
 * steps), with its lightness pulled into a range that stands out from the
 * viewport background, at most 0.78 (OKLab) on the light backdrop and at least
 * 0.5 on the dark one, by mixing with black or white. Hue order is kept, so
 * the bands still read as the chart's.
 */
export function roseBandRgb(b: number, nb: number, dark: boolean): RGB {
  const base = paletteRgb(b / Math.max(1, nb - 1), paletteFor("windRose"));
  const L0 = oklabLightness(base);
  const ok = (L: number) => (dark ? L >= 0.5 : L <= 0.78);
  if (ok(L0)) return base;
  const target: RGB = dark ? [1, 1, 1] : [0, 0, 0];
  const mix = (t: number): RGB => base.map((v, i) => linearToSrgb(srgbToLinear(v) * (1 - t) + srgbToLinear(target[i]) * t)) as RGB;
  let lo = 0, hi = 1;
  for (let k = 0; k < 30; k++) {
    const m = (lo + hi) / 2;
    if (ok(oklabLightness(mix(m)))) hi = m; else lo = m;
  }
  return mix(hi);
}
