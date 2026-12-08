/**
 * Centre-of-glass performance of single and double glazing from the glass
 * layers' spectral averages (LBNL IGDB data), by our own implementation of
 *  - EN 410:2011 (light and solar transmittance, total solar energy
 *    transmittance g = SHGC, with multiple reflections between the panes and
 *    the secondary heat transfer factor qi), and
 *  - EN 673:2011 (U value: radiation and convection across the gap, vertical
 *    glazing, 15 K across the unit, mean temperature 283 K).
 * Frames are not included (centre-of-glass values).
 *
 * Simplification (stated on the Methods page): EN 410 integrates spectral
 * data; here the solar and visible averages of each pane are combined, which
 * is how EnergyPlus's spectral-average glass works. For clear and tinted float
 * glass the difference is below about 0.01 in g.
 */
import type { GlassLayer, GlazingSpec } from "./types";

export const SIGMA = 5.67e-8;
/** EN 673: thermal conductivity of soda-lime glass. */
export const GLASS_CONDUCTIVITY = 1.0;
/** EN 673 conditions. */
export const EN673 = { he: 25, tMean: 283, deltaT: 15, A: 0.035, n: 0.38 } as const;
/** EN 673 Table: air at 10 °C. */
export const AIR_10C = { density: 1.232, viscosity: 1.761e-5, conductivity: 2.496e-2, specificHeat: 1.008e3 } as const;
/** EN 410 conditions for the secondary heat transfer factor. */
export const EN410 = { he: 23, hi: 8 } as const;

/** EN 673: internal surface coefficient from the corrected emissivity of the indoor glass face. */
export const insideCoefficient = (emissivity: number) => 3.6 + (4.4 * emissivity) / 0.837;

/** EN 673 gas conductance across one air gap (W/m²K): radiation + convection/conduction. */
export function gapConductance(width: number, e1: number, e2: number, deltaT = EN673.deltaT): { hr: number; hg: number; hs: number; nusselt: number } {
  const T = EN673.tMean;
  const hr = 4 * SIGMA * T ** 3 / (1 / e1 + 1 / e2 - 1);
  const { density: rho, viscosity: mu, conductivity: k, specificHeat: c } = AIR_10C;
  const gr = (9.81 * width ** 3 * deltaT * rho * rho) / (T * mu * mu);
  const pr = (mu * c) / k;
  const nusselt = Math.max(1, EN673.A * (gr * pr) ** EN673.n);
  const hg = (nusselt * k) / width;
  return { hr, hg, hs: hr + hg, nusselt };
}

export interface GlazingResult {
  uValue: number;
  shgc: number;
  vt: number;
  solTrans: number;
  solReflOut: number;
  visReflOut: number;
  /** Solar absorptance of each pane in the unit (outside first). */
  paneAbs: number[];
}

export function glazingPerformance(spec: GlazingSpec): GlazingResult {
  const p = spec.panes;
  if (p.length < 1 || p.length > 2 || spec.gaps.length !== p.length - 1) throw new Error("glazing: one or two panes with one gap are supported");
  const glassR = p.reduce((s, g) => s + g.thickness / GLASS_CONDUCTIVITY, 0);
  const hi = insideCoefficient(p[p.length - 1].irBack);
  let gapR = 0;
  if (p.length === 2) gapR = 1 / gapConductance(spec.gaps[0], p[0].irBack, p[1].irFront).hs;
  const uValue = 1 / (1 / EN673.he + glassR + gapR + 1 / hi);

  if (p.length === 1) {
    const g = p[0];
    const a = 1 - g.solTrans - g.solReflFront;
    const qi = (a * EN410.hi) / (EN410.hi + EN410.he);
    return { uValue, shgc: g.solTrans + qi, vt: g.visTrans, solTrans: g.solTrans, solReflOut: g.solReflFront, visReflOut: g.visReflFront, paneAbs: [a] };
  }
  const [o, i] = p;
  const den = 1 - o.solReflBack * i.solReflFront;
  const solTrans = (o.solTrans * i.solTrans) / den;
  const solReflOut = o.solReflFront + (o.solTrans ** 2 * i.solReflFront) / den;
  const a1 = 1 - o.solTrans - o.solReflFront;
  const a1b = 1 - o.solTrans - o.solReflBack;
  const a2 = 1 - i.solTrans - i.solReflFront;
  const ae1 = a1 + (o.solTrans * a1b * i.solReflFront) / den;
  const ae2 = (o.solTrans * a2) / den;
  // EN 410: Λ is the conductance between the outer and inner pane (gap + glass).
  const lambda = 1 / (gapR + glassR);
  const qi = ((ae1 + ae2) / EN410.he + ae2 / lambda) / (1 / EN410.hi + 1 / EN410.he + 1 / lambda);
  const vden = 1 - o.visReflBack * i.visReflFront;
  return {
    uValue,
    shgc: solTrans + qi,
    vt: (o.visTrans * i.visTrans) / vden,
    solTrans,
    solReflOut,
    visReflOut: o.visReflFront + (o.visTrans ** 2 * i.visReflFront) / vden,
    paneAbs: [ae1, ae2],
  };
}

/** Glass layers from LBNL IGDB (via the EnergyPlus / OpenStudio Standards glass data). */
export const IGDB: Record<string, GlassLayer> = {
  clear6: { name: "CLEAR 6MM", thickness: 0.006, conductivity: 0.9, solTrans: 0.775, solReflFront: 0.071, solReflBack: 0.071, visTrans: 0.881, visReflFront: 0.08, visReflBack: 0.08, irFront: 0.84, irBack: 0.84 },
  bronze6: { name: "BRONZE 6MM", thickness: 0.006, conductivity: 0.9, solTrans: 0.482, solReflFront: 0.054, solReflBack: 0.054, visTrans: 0.534, visReflFront: 0.057, visReflBack: 0.057, irFront: 0.84, irBack: 0.84 },
  green6: { name: "GREEN 6MM", thickness: 0.006, conductivity: 0.9, solTrans: 0.487, solReflFront: 0.056, solReflBack: 0.056, visTrans: 0.749, visReflFront: 0.07, visReflBack: 0.07, irFront: 0.84, irBack: 0.84 },
  /** Low-e (pyrolytic, ε 0.10) coating on the back face: used as the outer pane, coating on face 2. */
  lowe6: { name: "LoE CLEAR 6MM", thickness: 0.006, conductivity: 0.9, solTrans: 0.6, solReflFront: 0.17, solReflBack: 0.22, visTrans: 0.84, visReflFront: 0.055, visReflBack: 0.078, irFront: 0.84, irBack: 0.1 },
};
