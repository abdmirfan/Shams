/**
 * Thermal comfort models.
 *
 * PMV / PPD: Fanger's heat-balance model as standardised in ISO 7730:2005
 * section 4 (equations 1-5) and ASHRAE 55-2020 Normative Appendix B. Written
 * from the published equations. The clothing surface temperature is found by
 * the fixed-point iteration the standard describes (convergence 1.5e-4 on
 * tcl/100). Air speed enters through the forced-convection coefficient
 * 12.1·√v, as in ISO 7730 (no SET elevated-air-speed correction; ISO 7730
 * covers air speed up to 1 m/s with plain PMV).
 *
 * Adaptive: ASHRAE 55-2020 section 5.4, from the prevailing mean outdoor
 * air temperature.
 *
 * Givoni bioclimatic zones live in givoni.ts and are re-exported here.
 */
import { HOURS, MONTH_START, type EpwData } from "./epw";

export * from "./givoni";

export interface PmvInput {
  /** Air temperature °C */
  ta: number;
  /** Mean radiant temperature °C */
  tr: number;
  /** Relative air speed m/s */
  vel: number;
  /** Relative humidity % */
  rh: number;
  /** Metabolic rate, met (1 met = 58.15 W/m²) */
  met: number;
  /** Clothing insulation, clo (1 clo = 0.155 m²K/W) */
  clo: number;
  /** External work, met (normally 0) */
  work?: number;
}

export interface PmvResult {
  pmv: number;
  ppd: number;
  /** Clothing surface temperature °C */
  tcl: number;
  /** True when every input is within ISO 7730 section 4's applicability range. */
  inRange: boolean;
}

/** Water vapour partial pressure, Pa, as ISO 7730 computes it from RH: pa = RH·10·exp(16.6536 − 4030.183/(ta + 235)). */
function vapourPressure(ta: number, rh: number): number {
  return rh * 10 * Math.exp(16.6536 - 4030.183 / (ta + 235));
}

export function pmv(i: PmvInput): PmvResult {
  const { ta, tr, vel, rh, met, clo } = i;
  const pa = vapourPressure(ta, rh);
  const icl = 0.155 * clo; // m²K/W
  const m = met * 58.15; // W/m²
  const w = (i.work ?? 0) * 58.15;
  const mw = m - w;
  // Clothing area factor fcl (ISO 7730 eq. 4).
  const fcl = icl <= 0.078 ? 1 + 1.29 * icl : 1.05 + 0.645 * icl;
  const hcf = 12.1 * Math.sqrt(vel); // forced convection
  const taa = ta + 273, tra = tr + 273;
  // Iterate tcl (ISO 7730 eq. 2 with eq. 3 for hc), in units of 100 K.
  const p1 = icl * fcl, p2 = p1 * 3.96, p3 = p1 * 100, p4 = p1 * taa;
  const p5 = 308.7 - 0.028 * mw + p2 * (tra / 100) ** 4;
  let xn = (taa + (35.5 - ta) / (3.5 * icl + 0.1)) / 100;
  let xf = xn;
  let hc = hcf;
  for (let n = 0; n < 200; n++) {
    xf = (xf + xn) / 2;
    const hcn = 2.38 * Math.abs(100 * xf - taa) ** 0.25; // natural convection
    hc = Math.max(hcf, hcn);
    xn = (p5 + p4 * hc - p2 * xf ** 4) / (100 + p3 * hc);
    if (Math.abs(xn - xf) <= 1.5e-4) break;
  }
  const tcl = 100 * xn - 273;
  // Heat losses (ISO 7730 eq. 1), W/m².
  const hl1 = 3.05e-3 * (5733 - 6.99 * mw - pa); // skin diffusion
  const hl2 = mw > 58.15 ? 0.42 * (mw - 58.15) : 0; // sweating
  const hl3 = 1.7e-5 * m * (5867 - pa); // latent respiration
  const hl4 = 0.0014 * m * (34 - ta); // dry respiration
  const hl5 = 3.96 * fcl * (xn ** 4 - (tra / 100) ** 4); // radiation
  const hl6 = fcl * hc * (tcl - ta); // convection
  const ts = 0.303 * Math.exp(-0.036 * m) + 0.028;
  const v = ts * (mw - hl1 - hl2 - hl3 - hl4 - hl5 - hl6);
  const inRange = met >= 0.8 && met <= 4 && clo >= 0 && clo <= 2 && ta >= 10 && ta <= 30 && tr >= 10 && tr <= 40 && vel >= 0 && vel <= 1 && pa >= 0 && pa <= 2700;
  return { pmv: v, ppd: ppd(v), tcl, inRange };
}

/** PPD from PMV (ISO 7730 eq. 5). */
export function ppd(pmvValue: number): number {
  return 100 - 95 * Math.exp(-0.03353 * pmvValue ** 4 - 0.2179 * pmvValue ** 2);
}

/** ASHRAE 55 seven-point thermal sensation scale, for labels: −3 cold … +3 hot. */
export function sensationIndex(pmvValue: number): number {
  return Math.max(-3, Math.min(3, Math.round(pmvValue)));
}

// ---------------------------------------------------------------- adaptive (ASHRAE 55-2020 §5.4)

export interface AdaptiveResult {
  /** Neutral (comfort) operative temperature, °C: 0.31·t_pma + 17.8 (ASHRAE 55-2020 §5.4.2.2). */
  neutral: number;
  /** 80 % acceptability: ±3.5 K. */
  lo80: number; hi80: number;
  /** 90 % acceptability: ±2.5 K. */
  lo90: number; hi90: number;
  /** ASHRAE 55-2020 limits the method to 10 °C ≤ t_pma(out) ≤ 33.5 °C. Outside, values are shown but flagged. */
  inRange: boolean;
}

export function adaptiveAshrae55(tPrevailing: number): AdaptiveResult {
  const n = 0.31 * tPrevailing + 17.8;
  return { neutral: n, lo80: n - 3.5, hi80: n + 3.5, lo90: n - 2.5, hi90: n + 2.5, inRange: tPrevailing >= 10 && tPrevailing <= 33.5 };
}

/** Daily mean dry-bulb temperatures (365 values) from an EPW. */
export function dailyMeans(d: EpwData): Float64Array {
  const out = new Float64Array(HOURS / 24);
  for (let day = 0; day < out.length; day++) {
    let s = 0, n = 0;
    for (let h = 0; h < 24; h++) {
      const v = d.dryBulb[day * 24 + h];
      if (!Number.isNaN(v)) { s += v; n++; }
    }
    out[day] = n ? s / n : NaN;
  }
  return out;
}

/**
 * Prevailing mean outdoor air temperature for each day of the year.
 * ASHRAE 55-2020 §5.4.2.1 allows the arithmetic mean of the daily mean
 * temperatures over 7 to 30 sequential days before the day in question; we
 * use 7 days by default (CBE Comfort Tool default too). A typical year wraps
 * around: 1 January looks back to late December.
 */
export function prevailingMeans(d: EpwData, days = 7): Float64Array {
  const daily = dailyMeans(d);
  const N = daily.length;
  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    let s = 0;
    for (let k = 1; k <= days; k++) s += daily[(i - k + N) % N];
    out[i] = s / days;
  }
  return out;
}

export interface MonthlyAdaptive extends AdaptiveResult {
  month: number;
  /** Mean prevailing outdoor temperature over the month's days. */
  tPrevailing: number;
  /** Mean outdoor dry bulb of the month. */
  tOutMean: number;
}

/** Adaptive comfort band per month, from the month's average prevailing mean temperature. */
export function monthlyAdaptive(d: EpwData, days = 7): MonthlyAdaptive[] {
  const prev = prevailingMeans(d, days);
  const daily = dailyMeans(d);
  const res: MonthlyAdaptive[] = [];
  for (let m = 0; m < 12; m++) {
    const d0 = MONTH_START[m] / 24, d1 = MONTH_START[m + 1] / 24;
    let s = 0, so = 0;
    for (let i = d0; i < d1; i++) { s += prev[i]; so += daily[i]; }
    const tp = s / (d1 - d0);
    res.push({ month: m + 1, tPrevailing: tp, tOutMean: so / (d1 - d0), ...adaptiveAshrae55(tp) });
  }
  return res;
}
