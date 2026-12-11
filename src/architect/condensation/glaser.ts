/**
 * Condensation and mould risk of a layered construction, by the monthly
 * method of ISO 13788:2012 (Glaser diagram), with Noor's interior-condition
 * rules for Iraqi buildings (heated in winter, air-conditioned in summer).
 * Clause numbers below are those of ISO 13788:2012.
 *
 * Interstitial condensation (clause 6):
 *   - steady one-dimensional heat flow: interface temperatures linear in the
 *     cumulative thermal resistance (Rsi from Table 2: 0.13 wall / 0.10 roof / 0.17 floor, Rse 0.04);
 *   - vapour flow by diffusion only: vapour pressure linear in the cumulative
 *     diffusion-equivalent air layer thickness s_d = mu x d (air layers s_d = 0.01 m, 4.1);
 *   - saturation pressure (Annex E, E.1/E.2): 610.5 exp(17.269 t / (237.3 + t)) for t >= 0,
 *     610.5 exp(21.875 t / (265.5 + t)) below 0;
 *   - the vapour-pressure line is the tightest string from p_i to p_e that
 *     nowhere exceeds saturation (lower convex hull of the saturation points),
 *     passing through every interface that still holds water (wet interfaces
 *     sit at saturation); flow rate g = delta0 dp / s_d, delta0 = 2.0e-10 kg/(m s Pa);
 *   - net flow into an interface condenses (or, if negative, evaporates)
 *     over the month; accumulation is tracked for 12 months from the starting
 *     month of 6.4.3 (see startingMonth), and the year-end balance tells whether it dries out.
 * Surface mould (clause 5, 4.4.1): the temperature factor
 * f_Rsi = 1 - 0.25 / R'_T, R'_T = 0.25 + sum(R) + Rse (Rsi = 0.25 for opaque surfaces, 4.4.1),
 * is compared with the required f_Rsi,min = (t_si,min - t_e) / (t_i - t_e) for a surface
 * RH of 0.8 (5.3, phi_si,cr = 0.8), in heated months; the month with the highest f_Rsi,min is critical.
 * Interior vapour (4.3.2, formula 2): p_i = p_e + dp, with dp the upper limit of the Annex A
 * humidity class (see HUMIDITY_CLASS_DP). No safety factor: the 1.10 factor on dp was in
 * ISO 13788:2001 4.2.4 c) 1) and is not in the 2012 edition.
 * Limits (said on the result): no liquid transport, no solar or night-sky
 * radiation on the outside surface, no moisture capacity: a screening method,
 * as ISO 13788 itself states.
 */

export const DELTA0 = 2.0e-10; // kg/(m s Pa), water-vapour permeability of still air (ISO 13788)
export const RV = 462; // J/(kg K)
const SECONDS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31].map((d) => d * 86400);

export function psat(t: number): number {
  return t >= 0 ? 610.5 * Math.exp((17.269 * t) / (237.3 + t)) : 610.5 * Math.exp((21.875 * t) / (265.5 + t));
}

/** Temperature at which psat(t) = p. */
export function dewTemp(p: number): number {
  if (!(p > 0)) return -Infinity;
  const L = Math.log(p / 610.5);
  return p >= 610.5 ? (237.3 * L) / (17.269 - L) : (265.5 * L) / (21.875 - L);
}

export interface GLayer {
  name: string;
  /** Thermal resistance (m2K/W). */
  R: number;
  /** Diffusion-equivalent air layer thickness s_d = mu d (m). */
  sd: number;
}

/**
 * Internal humidity classes, ISO 13788:2012 Annex A (Table A.1 building types, Figure A.2 curves):
 * the upper limit of each class's internal-external vapour pressure difference at t_e <= 0 C (Pa).
 * The limit is constant for t_e <= 0 C and falls linearly to 0 at t_e = 20 C:
 *   dp(t_e) = DP0 (1 - t_e / 20), i.e. 270 - 13.5 t_e, 540 - 27 t_e, 810 - 40.5 t_e, 1080 - 54 t_e Pa.
 * Source of the numbers: the class limits of EN ISO 13788 Annex A as tabulated by Janssens et al.,
 * "Development of indoor climate classes to assess humidity in dwellings", AIVC 2003, Table 2 (CEN 2001);
 * Annex A says the upper limit of each class is used (class 4 uses the 4/5 border, Physibel B18).
 * The licensed Figure A.2 itself was not readable here; in vapour-excess terms these are
 * 0.002 / 0.004 / 0.006 / 0.008 kg/m3 (dp / (R_v T_i), formula 3, T_i = 293 K).
 * Class 5 has no upper limit; Annex A draws a suggested (dotted) curve for it. 1350 Pa
 * (one more 270 Pa step, 0.010 kg/m3) is Noor's reading of that curve and is the least certain value.
 */
export const HUMIDITY_CLASS_DP: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 270, 2: 540, 3: 810, 4: 1080, 5: 1350 };

/** Upper-limit dp of a humidity class at monthly mean outdoor temperature t_e (Pa), ISO 13788 Annex A. */
export function classDp(humidityClass: 1 | 2 | 3 | 4 | 5, te: number): number {
  const dp0 = HUMIDITY_CLASS_DP[humidityClass];
  return te <= 0 ? dp0 : te >= 20 ? 0 : dp0 * (1 - te / 20);
}

export interface Climate12 {
  /** Monthly mean outdoor temperature (C) and relative humidity (%), Jan..Dec. */
  te: number[];
  rhe: number[];
  /**
   * Monthly mean outdoor vapour pressure (Pa), the mean of the hourly vapour pressures
   * (ISO 13788 4.2.2: monthly means per ISO 15927-1). When absent, p_e = rhe psat(te)
   * (ISO 13788 4.2.4.1, formula 1).
   */
  pe?: number[];
}

export interface InteriorRules {
  humidityClass: 1 | 2 | 3 | 4 | 5;
  /** Heated to this in months colder than heatBelow (C). Default 20 / 20. */
  heatTo?: number;
  heatBelow?: number;
  /** Air-conditioned to coolTo at coolRh (%) in months warmer than coolAbove. Defaults 24 C, 50 %, 26 C; null = never cooled. */
  coolTo?: number | null;
  coolRh?: number;
  coolAbove?: number;
  /** Critical surface relative humidity for mould (ISO 13788 5.3), 0-1. Default 0.8; a code pack may supply it. */
  phiSiCr?: number;
}

export interface MonthState {
  month: number;
  mode: "heated" | "cooled" | "free";
  ti: number;
  pi: number;
  te: number;
  pe: number;
  /** Interface temperatures and saturation pressures, outside surface first? No: inside surface first (index 0 = inside surface, last = outside surface). */
  temps: number[];
  psats: number[];
  /** Vapour pressure at each interface. */
  p: number[];
  /** Net condensation (+) / evaporation (-) per interface this month (kg/m2). */
  gc: number[];
  /** Accumulated water per interface at the end of the month (kg/m2). */
  Ma: number[];
}

export interface GlaserResult {
  months: MonthState[];
  /** Largest total accumulated water in the year (kg/m2) and the interface where it sits. */
  maxAccum: number;
  maxAt: number;
  /** Water left at the end of the 12-month cycle (kg/m2): > 0 means it does not dry out. */
  remaining: number;
  /** Month (0-11) the cycle starts (ISO 13788 6.4.3), or -1 if no month has condensation. */
  startMonth: number;
  /** Surface checks for heated months. */
  surface: { fRsi: number; fMinMould: number; fMinCond: number; criticalMonth: number; mouldOk: boolean; condOk: boolean } | null;
  /** Interface names: "inside surface", then after each layer. */
  interfaces: string[];
}

/** Lower convex hull through (x, y) points between fixed first and last; returns the y of the string at each x. */
function tautString(x: number[], cap: number[], fixed: boolean[]): number[] {
  // Cut into spans between fixed points; inside each span the string is the lower convex hull.
  const n = x.length, y = new Array(n).fill(NaN);
  let a = 0;
  for (let b = 1; b < n; b++) {
    if (!fixed[b]) continue;
    const hull: number[] = [a];
    for (let k = a + 1; k <= b; k++) {
      const pk = k === b ? cap[b] : cap[k];
      while (hull.length >= 2) {
        const i = hull[hull.length - 2], j = hull[hull.length - 1];
        const yi = cap[i], yj = cap[j];
        // keep convex from below: slope(i,j) <= slope(j,k)
        if ((yj - yi) * (x[k] - x[j]) > (pk - yj) * (x[j] - x[i])) hull.pop();
        else break;
      }
      hull.push(k);
    }
    for (let h = 0; h + 1 < hull.length; h++) {
      const i = hull[h], j = hull[h + 1];
      for (let k = i; k <= j; k++) {
        const t = x[j] === x[i] ? 0 : (x[k] - x[i]) / (x[j] - x[i]);
        y[k] = cap[i] + t * (cap[j] - cap[i]);
      }
    }
    a = b;
  }
  return y;
}

/**
 * Interior conditions of one month. Heated (t_e < heatBelow): t_i = heatTo. Cooled (t_e > coolAbove,
 * when cooling is on): t_i = coolTo at coolRh (ISO 13788 4.3.2 c), constant phi_i under air conditioning).
 * Otherwise free-running: t_i = t_e. In heated and free-running months p_i = p_e + dp (4.3.2 a), formula 2),
 * dp from the humidity class (Annex A), capped at saturation at t_i.
 * @param pe monthly mean outdoor vapour pressure (Pa); default rhe psat(te) (4.2.4.1, formula 1).
 */
export function interiorFor(te: number, rhe: number, r: InteriorRules, pe = (rhe / 100) * psat(te)): { mode: MonthState["mode"]; ti: number; pi: number; pe: number } {
  const heatBelow = r.heatBelow ?? 20, heatTo = r.heatTo ?? 20;
  const coolTo = r.coolTo === undefined ? 24 : r.coolTo, coolAbove = r.coolAbove ?? 26;
  if (coolTo != null && te > coolAbove) return { mode: "cooled", ti: coolTo, pi: ((r.coolRh ?? 50) / 100) * psat(coolTo), pe };
  const mode = te < heatBelow ? "heated" : "free";
  const ti = mode === "heated" ? heatTo : te;
  return { mode, ti, pi: Math.min(pe + classDp(r.humidityClass, te), psat(ti)), pe };
}

/**
 * Starting month of the 12-month cycle, ISO 13788:2012 6.4.3. `condenses(m)` tells whether month m
 * gives condensation on a dry construction. From a trial month: if it has condensation, step back
 * until a month without is found, and start in the month after it (every month with condensation:
 * start at the trial month, the cycle then cannot dry out); if it has none, step forward to the first
 * month with condensation (none in the year: -1, free of condensation).
 * @param trial the trial month (0-11); 6.4.3 suggests two or three months before the coldest.
 */
export function startingMonth(condenses: (m: number) => boolean, trial: number): number {
  const c = Array.from({ length: 12 }, (_, m) => condenses(m));
  if (c[trial]) {
    for (let k = 1; k < 12; k++) {
      const m = (trial - k + 12) % 12;
      if (!c[m]) return (m + 1) % 12;
    }
    return trial;
  }
  for (let k = 1; k < 12; k++) {
    const m = (trial + k) % 12;
    if (c[m]) return m;
  }
  return -1;
}

/**
 * @param layers inside -> outside order is NOT assumed: pass them OUTSIDE FIRST (Noor's construction order);
 *               they are reversed here so index 0 is the inside surface.
 */
export function glaser(layersOutsideFirst: GLayer[], climate: Climate12, rules: InteriorRules, rsi: number, rse = 0.04): GlaserResult {
  const L = [...layersOutsideFirst].reverse();
  if (L.length === 0) throw new RangeError("construction has no layers");
  for (const l of L) if (!(l.R >= 0 && l.sd >= 0)) throw new RangeError(`layer ${l.name}: R and s_d must be >= 0`);
  const RT = rsi + L.reduce((s, l) => s + l.R, 0) + rse;
  // Interfaces: 0 = inside surface, k = after layer k-1 (inside -> outside); last = outside surface.
  const n = L.length + 1;
  const Rcum = [rsi], sdCum = [0];
  for (const l of L) { Rcum.push(Rcum[Rcum.length - 1] + l.R); sdCum.push(sdCum[sdCum.length - 1] + l.sd); }
  const interfaces = ["inside surface", ...L.map((l, i) => (i === L.length - 1 ? "outside surface" : `${l.name} | ${L[i + 1].name}`))];
  const st = climate.te.map((te, m) => ({ m, ...interiorFor(te, climate.rhe[m], rules, climate.pe?.[m]), te }));
  const solveMonth = (m: number, Ma: number[]): MonthState => {
    const s = st[m];
    const temps = Rcum.map((r) => s.ti - (r / RT) * (s.ti - s.te));
    const ps = temps.map(psat);
    // Nodes: inside air (s_d 0, p_i) ... interfaces ... outside air (s_d total, p_e). Interfaces 0 and n-1 are surfaces.
    const x = [0, ...sdCum, sdCum[sdCum.length - 1]];
    const cap = [s.pi, ...ps, s.pe];
    const fixed = [true, ...Ma.map((w) => w > 0), true];
    // Surfaces are at s_d 0 and s_d total, same as the air nodes: diffusion has no surface resistance in ISO 13788.
    const y = tautString(x, cap, fixed);
    // Air nodes may be above saturation of a surface (fog / dew on the surface): the string handles it as a cap.
    const p = y.slice(1, n + 1);
    const gc = new Array(n).fill(0);
    for (let k = 0; k < n; k++) {
      const xi = k + 1;
      const touching = Math.abs(y[xi] - cap[xi]) < 1e-6 * Math.max(1, cap[xi]) || fixed[xi];
      if (!touching) continue;
      // previous / next node with distinct s_d
      let a = xi - 1; while (a > 0 && x[a] === x[xi]) a--;
      let b = xi + 1; while (b < x.length - 1 && x[b] === x[xi]) b++;
      if (x[a] === x[xi] || x[b] === x[xi]) continue;
      const inflow = (y[a] - y[xi]) / (x[xi] - x[a]);
      const outflow = (y[xi] - y[b]) / (x[b] - x[xi]);
      gc[k] = DELTA0 * (inflow - outflow) * SECONDS[m];
    }
    return { month: m, mode: s.mode, ti: s.ti, pi: s.pi, te: s.te, pe: s.pe, temps, psats: ps, p, gc, Ma: [] };
  };
  // Starting month, ISO 13788 6.4.3; trial month two months before the coldest month.
  const coldest = st.reduce((a, b) => (b.te < a.te ? b : a)).m;
  const start = startingMonth((m) => solveMonth(m, new Array(n).fill(0)).gc.some((g) => g > 1e-12), (coldest + 10) % 12);
  const months: MonthState[] = [];
  let Ma = new Array(n).fill(0), maxAccum = 0, maxAt = -1;
  const order = start < 0 ? [...Array(12).keys()] : [...Array(12).keys()].map((k) => (start + k) % 12);
  for (const m of order) {
    const ms = solveMonth(m, Ma);
    Ma = Ma.map((w, k) => Math.max(0, w + ms.gc[k]));
    ms.Ma = Ma.slice();
    const tot = Ma.reduce((a, b) => a + b, 0);
    if (tot > maxAccum) { maxAccum = tot; maxAt = Ma.indexOf(Math.max(...Ma)); }
    months.push(ms);
  }
  months.sort((a, b) => a.month - b.month);
  // Surface checks in heated months.
  let surface: GlaserResult["surface"] = null;
  const heated = st.filter((s) => s.mode === "heated" && s.ti - s.te > 0.5);
  if (heated.length) {
    // ISO 13788 4.4.1: Rsi = 0.25 m2K/W for the surface check of opaque elements (corners, furniture).
    const fRsi = 1 - 0.25 / (RT - rsi + 0.25);
    const phiCr = rules.phiSiCr ?? 0.8;
    let fMinMould = -Infinity, fMinCond = -Infinity, critical = -1;
    for (const s of heated) {
      const fm = (dewTemp(s.pi / phiCr) - s.te) / (s.ti - s.te);
      const fc = (dewTemp(s.pi) - s.te) / (s.ti - s.te);
      if (fm > fMinMould) { fMinMould = fm; critical = s.m; }
      fMinCond = Math.max(fMinCond, fc);
    }
    surface = { fRsi, fMinMould, fMinCond, criticalMonth: critical, mouldOk: fRsi > fMinMould, condOk: fRsi > fMinCond };
  }
  return { months, maxAccum, maxAt, remaining: Ma.reduce((a, b) => a + b, 0), startMonth: start, surface, interfaces };
}
