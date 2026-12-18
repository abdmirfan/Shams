/**
 * Thermal comfort models.
 *
 * PMV / PPD: Fanger's heat-balance model as standardised in ISO 7730:2005
 * section 4 (equations 1-5), which ASHRAE 55-2020 also uses (its Normative
 * Appendix B gives the program). Written from the published equations. The
 * clothing surface temperature is found by the fixed-point iteration the
 * standard describes (convergence 1.5e-4 on tcl/100). In `pmv` air speed
 * enters only through the forced-convection coefficient 12.1·√v, as in
 * ISO 7730.
 *
 * Elevated air speed: ASHRAE 55-2020 section 5.3.3 and Normative Appendix D
 * replace plain PMV above 0.1 m/s by the SET cooling-effect method: the
 * cooling effect CE is the drop of air and radiant temperature that gives, in
 * still air (0.1 m/s), the same Standard Effective Temperature as the actual
 * air speed; PMV is then Fanger's at ta − CE, tr − CE and 0.1 m/s
 * (`pmvAshrae55`). SET is Gagge's two-node model (Gagge, Fobelets & Berglund
 * 1986) as the standard's Appendix D program states it (`standardEffectiveTemperature`).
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

// ---------------------------------------------------------------- SET and elevated air speed (ASHRAE 55-2020 App. D)

/** Saturation vapour pressure in torr (mmHg), the form of the two-node model: exp(18.6686 − 4030.183/(t + 235)). */
function psatTorr(t: number): number {
  return Math.exp(18.6686 - 4030.183 / (t + 235));
}

/**
 * Standard Effective Temperature °C: Gagge's two-node model run for 60 one-minute steps from a
 * neutral person (core 36.8 °C, skin 33.7 °C, 69.9 kg, 1.8258 m²), then the temperature of the
 * standard environment (50 % RH, still air, standard clothing for the activity) with the same
 * skin heat loss at the same skin temperature and wettedness. As ASHRAE 55-2020 Normative
 * Appendix D (and Gagge et al. 1986): regulatory sweating 170·warm_body·e^(warm_skin/10.7) g/m²h
 * up to 500, skin blood flow (6.3 + 120·warm_core)/(1 + 0.5·cold_skin) L/m²h within 0.5–90, shivering
 * 19.4·cold_skin·cold_core W/m², radiative coefficient with 0.72 of the body radiating.
 * `vel` is the air speed relative to the body; `patm` the air pressure in Pa.
 */
export function standardEffectiveTemperature(i: PmvInput & { patm?: number }): number {
  const { ta, tr, vel, rh, met, clo } = i;
  const wme = (i.work ?? 0) * 58.2;
  const atm = (i.patm ?? 101325) / 101325;
  const SBC = 5.6697e-8, weight = 69.9, area = 1.8258;
  const tSkN = 33.7, tCrN = 36.8, tBN = 36.49, skbfN = 6.3;
  const pa = (rh * psatTorr(ta)) / 100; // torr
  const v = Math.max(vel, 0.1);
  let tsk = tSkN, tcr = tCrN, skbf = skbfN, alfa = 0.1;
  const rm = met * 58.2;
  let m = rm, esk = 0.1 * m;
  const rcl = 0.155 * clo, facl = 1 + 0.15 * clo, lr = 2.2 / atm;
  const icl = clo <= 0 ? 1 : 0.45;
  const wcrit = clo <= 0 ? 0.38 * v ** -0.29 : 0.59 * v ** -0.08;
  const chc = Math.max(3 * atm ** 0.53, 8.600001 * (v * atm) ** 0.53);
  let chr = 4.7, ctc = chr + chc, ra = 1 / (facl * ctc), top = (chr * tr + chc * ta) / ctc;
  let dry = 0, pwet = 0;
  for (let minute = 0; minute < 60; minute++) {
    let tcl = top + (tsk - top) / (ctc * (ra + rcl));
    for (let n = 0; n < 150; n++) {
      chr = 4 * 0.72 * SBC * ((tcl + tr) / 2 + 273.15) ** 3;
      ctc = chr + chc;
      ra = 1 / (facl * ctc);
      top = (chr * tr + chc * ta) / ctc;
      const next = (ra * tsk + rcl * top) / (ra + rcl);
      const done = Math.abs(next - tcl) <= 0.01;
      tcl = next;
      if (done) break;
    }
    dry = (tsk - top) / (ra + rcl);
    const hfcs = (tcr - tsk) * (5.28 + 1.163 * skbf);
    const eres = 0.0023 * m * (44 - pa);
    const cres = 0.0014 * m * (34 - ta);
    const scr = m - hfcs - eres - cres - wme;
    const ssk = hfcs - dry - esk;
    const tcsk = 0.97 * alfa * weight, tccr = 0.97 * (1 - alfa) * weight;
    tsk += (ssk * area) / (tcsk * 60);
    tcr += (scr * area) / (tccr * 60);
    const tb = alfa * tsk + (1 - alfa) * tcr;
    const warms = Math.max(0, tsk - tSkN), colds = Math.max(0, tSkN - tsk);
    const warmc = Math.max(0, tcr - tCrN), coldc = Math.max(0, tCrN - tcr);
    const warmb = Math.max(0, tb - tBN);
    skbf = Math.min(90, Math.max(0.5, (skbfN + 120 * warmc) / (1 + 0.5 * colds)));
    const regsw = Math.min(500, 170 * warmb * Math.exp(warms / 10.7));
    let ersw = 0.68 * regsw;
    const rea = 1 / (lr * facl * chc), recl = rcl / (lr * icl);
    const emax = (psatTorr(tsk) - pa) / (rea + recl);
    let prsw = ersw / emax;
    pwet = 0.06 + 0.94 * prsw;
    let edif = pwet * emax - ersw;
    if (pwet > wcrit) {
      pwet = wcrit;
      prsw = wcrit / 0.94;
      ersw = prsw * emax;
      edif = 0.06 * (1 - prsw) * emax;
    }
    if (emax < 0) { edif = 0; ersw = 0; pwet = wcrit; }
    esk = ersw + edif;
    m = rm + 19.4 * colds * coldc;
    alfa = 0.0417737 + 0.7451833 / (skbf + 0.585417);
  }
  // Standard environment.
  const hsk = dry + esk;
  const pssk = psatTorr(tsk);
  const chrs = chr;
  const chcs = Math.max(3, met < 0.85 ? 3 : 5.66 * (met - 0.85) ** 0.39);
  const ctcs = chcs + chrs;
  const rclos = 1.52 / (met - wme / 58.2 + 0.6944) - 0.1835; // standard clothing for the activity (shivering not included)
  const rcls = 0.155 * rclos;
  const facls = 1 + 0.25 * rclos;
  const fcls = 1 / (1 + 0.155 * facls * ctcs * rclos);
  const ims = 0.45;
  const icls = ((ims * chcs) / ctcs) * (1 - fcls) / (chcs / ctcs - fcls * ims);
  const ras = 1 / (facls * ctcs), reas = 1 / (lr * facls * chcs), recls = rcls / (lr * icls);
  const hds = 1 / (ras + rcls), hes = 1 / (reas + recls);
  // Solve hsk = hds·(tsk − SET) + w·hes·(pssk − 0.5·psat(SET)) for SET (secant steps).
  const err = (x: number) => hsk - hds * (tsk - x) - pwet * hes * (pssk - 0.5 * psatTorr(x));
  let x = tsk - hsk / hds;
  for (let n = 0; n < 100; n++) {
    const e1 = err(x), e2 = err(x + 1e-4);
    const dx = (-1e-4 * e1) / (e2 - e1);
    x += dx;
    if (Math.abs(dx) <= 0.01) break;
  }
  return x;
}

/** Still air of ASHRAE 55-2020 (m/s): above it PMV takes the SET cooling effect. */
export const STILL_AIR = 0.1;

/**
 * Cooling effect K of the air speed (ASHRAE 55-2020 Normative Appendix D): the CE ≥ 0 with
 * SET(ta − CE, tr − CE, 0.1 m/s) = SET(ta, tr, v). 0 at or below 0.1 m/s. Bisection to 0.0005 K.
 */
export function coolingEffect(i: PmvInput & { patm?: number }): number {
  if (!(i.vel > STILL_AIR)) return 0;
  const target = standardEffectiveTemperature(i);
  const f = (ce: number) => standardEffectiveTemperature({ ...i, ta: i.ta - ce, tr: i.tr - ce, vel: STILL_AIR }) - target;
  let lo = 0, hi = 40;
  if (f(lo) <= 0) return 0;
  if (f(hi) > 0) return hi;
  while (hi - lo > 5e-4) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Applicability of the elevated-air-speed (SET) path, inputs as given: ASHRAE 55-2020 section 5.3
 * (activity 1.0 to 2.0 met, clothing up to 1.5 clo, air speed below 2 m/s) with air and radiant
 * temperature 10 to 40 °C (the standard gives no temperature limit; this is the range its CBE
 * Comfort Tool and pythermalcomfort accept), vapour pressure up to 2700 Pa as ISO 7730.
 */
export function inAshrae55Range(i: PmvInput): boolean {
  const pa = vapourPressure(i.ta, i.rh);
  return i.met >= 1 && i.met <= 2 && i.clo >= 0 && i.clo <= 1.5 && i.ta >= 10 && i.ta <= 40 && i.tr >= 10 && i.tr <= 40 && i.vel >= 0 && i.vel < 2 && pa >= 0 && pa <= 2700;
}

export interface Pmv55Result extends PmvResult {
  /** Cooling effect of the air speed, K (0 at or below 0.1 m/s). */
  ce: number;
}

/**
 * PMV / PPD as ASHRAE 55-2020 computes it: plain Fanger PMV at or below 0.1 m/s; above it the SET
 * cooling-effect method (section 5.3.3, Normative Appendix D), PMV at ta − CE, tr − CE and 0.1 m/s.
 * The range flag: ISO 7730's limits in still air (`pmv`), ASHRAE 55-2020's above it (`inAshrae55Range`).
 */
export function pmvAshrae55(i: PmvInput): Pmv55Result {
  if (!(i.vel > STILL_AIR)) return { ...pmv(i), ce: 0 };
  const ce = coolingEffect(i);
  const r = pmv({ ...i, ta: i.ta - ce, tr: i.tr - ce, vel: STILL_AIR });
  return { ...r, inRange: inAshrae55Range(i), ce };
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
  /** ASHRAE 55-2020 limits the method to 10 °C ≤ t_pma(out) ≤ 33.5 °C. Outside, the values are still computed but flagged; the chart hatches such a month and draws no band. */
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
