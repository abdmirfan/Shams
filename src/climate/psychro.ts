/**
 * Moist-air psychrometrics, SI units, from ASHRAE Handbook — Fundamentals
 * (2017), chapter 1 "Psychrometrics". Equation numbers below are that
 * chapter's. Saturation pressure: Hyland and Wexler (1983), ASHRAE eqs. 5-6.
 * Our own implementation of the published formulas.
 *
 * Units: temperatures °C, pressure Pa, humidity ratio W in kg water / kg dry
 * air, RH as a fraction 0..1, enthalpy kJ/kg dry air.
 */

export const P_STD = 101325;
/** Ratio of molecular masses water/dry air used by ASHRAE 2017 (eq. 20). */
const EPS = 0.621945;
const T_TRIPLE = 273.16; // K

/** Standard atmospheric pressure at an elevation, Pa (ASHRAE 2017 ch. 1 eq. 3). */
export function pressureAtElevation(z: number): number {
  return 101325 * Math.pow(1 - 2.25577e-5 * z, 5.2559);
}

/** Saturation vapour pressure over ice (t < 0.01 °C) or liquid water, Pa. ASHRAE 2017 eqs. 5 and 6. */
export function satPressure(t: number): number {
  const T = t + 273.15;
  let ln: number;
  if (T <= T_TRIPLE) {
    // eq. 5, over ice, −100 to 0 °C
    ln = -5.6745359e3 / T + 6.3925247 - 9.677843e-3 * T + 6.2215701e-7 * T * T + 2.0747825e-9 * T ** 3 - 9.484024e-13 * T ** 4 + 4.1635019 * Math.log(T);
  } else {
    // eq. 6, over liquid water, 0 to 200 °C
    ln = -5.8002206e3 / T + 1.3914993 - 4.8640239e-2 * T + 4.1764768e-5 * T * T - 1.4452093e-8 * T ** 3 + 6.5459673 * Math.log(T);
  }
  return Math.exp(ln);
}

/** Humidity ratio from vapour partial pressure (eq. 20). */
export function wFromPw(pw: number, p = P_STD): number {
  return (EPS * pw) / (p - pw);
}
/** Vapour partial pressure from humidity ratio (eq. 20 inverted). */
export function pwFromW(w: number, p = P_STD): number {
  return (p * w) / (EPS + w);
}

/** Saturation humidity ratio at t (eq. 23). */
export function satW(t: number, p = P_STD): number {
  return wFromPw(satPressure(t), p);
}

/** Humidity ratio from dry bulb and RH (fraction). RH is pw/pws (eq. 24). */
export function wFromRh(t: number, rh: number, p = P_STD): number {
  return wFromPw(rh * satPressure(t), p);
}

/** RH (fraction) from dry bulb and humidity ratio. */
export function rhFromW(t: number, w: number, p = P_STD): number {
  return pwFromW(w, p) / satPressure(t);
}

/** Moist-air specific enthalpy, kJ/kg dry air (eq. 30). */
export function enthalpy(t: number, w: number): number {
  return 1.006 * t + w * (2501 + 1.86 * t);
}

/** Dry bulb on a constant-enthalpy line at humidity ratio w (eq. 30 inverted). */
export function tFromEnthalpy(h: number, w: number): number {
  return (h - 2501 * w) / (1.006 + 1.86 * w);
}

/** Specific volume, m³/kg dry air (eq. 26). */
export function specificVolume(t: number, w: number, p = P_STD): number {
  return (287.042 * (t + 273.15) * (1 + 1.607858 * w)) / p;
}

/** Dew point from vapour pressure: the saturation curve inverted by bisection (to 1e-6 K). */
export function dewPointFromPw(pw: number): number {
  if (!(pw > 0)) return NaN;
  let lo = -100, hi = 200;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (satPressure(mid) < pw) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
export function dewPoint(_t: number, w: number, p = P_STD): number {
  return dewPointFromPw(pwFromW(w, p));
}

/**
 * Humidity ratio of air at dry bulb t whose thermodynamic wet bulb is tw
 * (eq. 33 for tw above freezing, eq. 35 below).
 */
export function wFromWetBulb(t: number, tw: number, p = P_STD): number {
  const wsStar = satW(tw, p);
  if (tw >= 0) return ((2501 - 2.326 * tw) * wsStar - 1.006 * (t - tw)) / (2501 + 1.86 * t - 4.186 * tw);
  return ((2830 - 0.24 * tw) * wsStar - 1.006 * (t - tw)) / (2830 + 1.86 * t - 2.1 * tw);
}

/** Thermodynamic wet bulb by bisection between dew point and dry bulb (eqs. 33/35), to 1e-6 K. */
export function wetBulb(t: number, w: number, p = P_STD): number {
  let lo = dewPoint(t, w, p), hi = t;
  if (!Number.isFinite(lo)) lo = -100;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    // W(t, tw) rises with tw: too low a guess gives too small a W.
    if (wFromWetBulb(t, mid, p) < w) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Everything at once, for readouts. */
export function stateFromRh(t: number, rh: number, p = P_STD) {
  const w = wFromRh(t, rh, p);
  return { t, rh, p, w, pws: satPressure(t), h: enthalpy(t, w), dewPoint: dewPoint(t, w, p), wetBulb: wetBulb(t, w, p), v: specificVolume(t, w, p) };
}
