/**
 * Condensation and mould risk of a layered construction, by the monthly
 * method of ISO 13788:2012 (Glaser diagram), with Noor's interior-condition
 * rules for Iraqi buildings (heated in winter, air-conditioned in summer).
 *
 * Interstitial condensation (ISO 13788 section 6):
 *   - steady one-dimensional heat flow: interface temperatures linear in the
 *     cumulative thermal resistance (Rsi 0.13 wall / 0.10 roof / 0.17 floor, Rse 0.04);
 *   - vapour flow by diffusion only: vapour pressure linear in the cumulative
 *     diffusion-equivalent air layer thickness s_d = mu x d;
 *   - saturation pressure (ISO 13788 eq. E.7/E.8): 610.5 exp(17.269 t / (237.3 + t)) for t >= 0,
 *     610.5 exp(21.875 t / (265.5 + t)) below 0;
 *   - the vapour-pressure line is the tightest string from p_i to p_e that
 *     nowhere exceeds saturation (lower convex hull of the saturation points),
 *     passing through every interface that still holds water (wet interfaces
 *     sit at saturation); flow rate g = delta0 dp / s_d, delta0 = 2.0e-10 kg/(m s Pa);
 *   - net flow into an interface condenses (or, if negative, evaporates)
 *     over the month; accumulation is tracked for 12 months from the first
 *     month with condensation, and the year-end balance tells whether it dries out.
 * Surface mould / condensation (ISO 13788 section 5): the temperature factor
 * f_Rsi = 1 - U' Rsi with Rsi = 0.25 (ISO 13788 4.3.3) is compared with the
 * required f_Rsi,min = (t_si,min - t_e) / (t_i - t_e) for surface RH 80 % (mould)
 * and 100 % (condensation), in heated months.
 * Interior vapour: ISO 13788 Annex A humidity classes, vapour excess
 * dv(t_e) = dv0 for t_e <= 0 C falling linearly to 0 at 20 C; dp = dv R_v (T_i + T_e)/2,
 * times the 1.10 safety factor of ISO 13788 4.2.4 for the condensation checks.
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

/** ISO 13788 Annex A, Table A.1: vapour excess at t_e <= 0 C (kg/m3). */
export const HUMIDITY_CLASS: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0.004, 2: 0.006, 3: 0.008, 4: 0.010, 5: 0.012 };

export interface Climate12 {
  /** Monthly mean outdoor temperature (C) and relative humidity (%), Jan..Dec. */
  te: number[];
  rhe: number[];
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
  /** Month (0-11) the cycle starts (first month with condensation), or -1 if none. */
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

export function interiorFor(te: number, rhe: number, r: InteriorRules): { mode: MonthState["mode"]; ti: number; pi: number; pe: number } {
  const pe = (rhe / 100) * psat(te);
  const heatBelow = r.heatBelow ?? 20, heatTo = r.heatTo ?? 20;
  const coolTo = r.coolTo === undefined ? 24 : r.coolTo, coolAbove = r.coolAbove ?? 26;
  const dv0 = HUMIDITY_CLASS[r.humidityClass];
  const dv = te <= 0 ? dv0 : te >= 20 ? 0 : dv0 * (1 - te / 20);
  if (coolTo != null && te > coolAbove) return { mode: "cooled", ti: coolTo, pi: ((r.coolRh ?? 50) / 100) * psat(coolTo), pe };
  const mode = te < heatBelow ? "heated" : "free";
  const ti = mode === "heated" ? heatTo : te;
  const dp = dv * RV * ((ti + 273.15 + te + 273.15) / 2) * 1.1;
  return { mode, ti, pi: Math.min(pe + dp, psat(ti)), pe };
}

/**
 * @param layers inside -> outside order is NOT assumed: pass them OUTSIDE FIRST (Noor's construction order);
 *               they are reversed here so index 0 is the inside surface.
 */
export function glaser(layersOutsideFirst: GLayer[], climate: Climate12, rules: InteriorRules, rsi: number, rse = 0.04, uForSurface?: number): GlaserResult {
  const L = [...layersOutsideFirst].reverse();
  if (L.length === 0) throw new RangeError("construction has no layers");
  for (const l of L) if (!(l.R >= 0 && l.sd >= 0)) throw new RangeError(`layer ${l.name}: R and s_d must be >= 0`);
  const RT = rsi + L.reduce((s, l) => s + l.R, 0) + rse;
  // Interfaces: 0 = inside surface, k = after layer k-1 (inside -> outside); last = outside surface.
  const n = L.length + 1;
  const Rcum = [rsi], sdCum = [0];
  for (const l of L) { Rcum.push(Rcum[Rcum.length - 1] + l.R); sdCum.push(sdCum[sdCum.length - 1] + l.sd); }
  const interfaces = ["inside surface", ...L.map((l, i) => (i === L.length - 1 ? "outside surface" : `${l.name} | ${L[i + 1].name}`))];
  const st = climate.te.map((te, m) => ({ m, ...interiorFor(te, climate.rhe[m], rules), te }));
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
  // Start month: the first month (from October, ISO practice for the northern hemisphere: any order works
  // as long as the cycle starts dry) with condensation on a dry construction.
  let start = -1;
  for (let k = 0; k < 12; k++) {
    const m = (9 + k) % 12;
    if (solveMonth(m, new Array(n).fill(0)).gc.some((g) => g > 1e-12)) { start = m; break; }
  }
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
    const U = uForSurface ?? 1 / RT;
    const fRsi = 1 - U * 0.25;
    let fMinMould = -Infinity, fMinCond = -Infinity, critical = -1;
    for (const s of heated) {
      const fm = (dewTemp(s.pi / 0.8) - s.te) / (s.ti - s.te);
      const fc = (dewTemp(s.pi) - s.te) / (s.ti - s.te);
      if (fm > fMinMould) { fMinMould = fm; critical = s.m; }
      fMinCond = Math.max(fMinCond, fc);
    }
    surface = { fRsi, fMinMould, fMinCond, criticalMonth: critical, mouldOk: fRsi > fMinMould, condOk: fRsi > fMinCond };
  }
  return { months, maxAccum, maxAt, remaining: Ma.reduce((a, b) => a + b, 0), startMonth: start, surface, interfaces };
}
