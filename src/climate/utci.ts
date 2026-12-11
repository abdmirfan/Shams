/**
 * Universal Thermal Climate Index (UTCI), operational polynomial.
 *
 * Source of the coefficients: Bröde P, Fiala D, Błażejczyk K, Holmér I, Jendritzky G, Kampmann B,
 * Tinz B, Havenith G (2012), "Deriving the operational procedure for the Universal Thermal
 * Climate Index (UTCI)", Int J Biometeorol 56:481-494, as implemented in the official program
 * UTCI_a002.f90 (version a 0.002, October 2009): UTCI = Ta + a 210-term polynomial in Ta, the
 * 10 m wind va, D = Tmrt - Ta and the vapour pressure Pa (kPa).
 *
 * Transcription: the coefficients below were read out of pythermalcomfort 4.8.1 (MIT licence)
 * with a script (symbolic expansion of its expression into monomials, term order preserved), and
 * are checked against it, not copied from it: test/utci.test.ts compares this module to
 * pythermalcomfort over a 4500-point grid (tools/validation/utci_reference.py). The remaining
 * code is Noor's own.
 *
 * Inputs and units: Ta and Tmrt in °C, va in m/s at 10 m (the weather file's wind, never a
 * pedestrian-height wind), rh in %. All functions are pure and allocate nothing per call.
 *
 * Input limits (official program's input checks): see UTCI_LIMITS. Values outside them are not
 * extrapolated silently: `utciValid` / `utciLimitFailed` say so and callers hatch those cells.
 */

/** Official applicability limits of the operational procedure (UTCI_a002.f90 input checks). */
export const UTCI_LIMITS = {
  taMin: -50,
  taMax: 50,
  /** D = Tmrt - Ta, K */
  dMin: -30,
  dMax: 70,
  /** 10 m wind, m/s */
  vaMin: 0.5,
  vaMax: 17,
  rhMin: 0,
  rhMax: 100,
  /** Vapour pressure, kPa */
  paMin: 0,
  paMax: 5,
} as const;

/** Which limit an input broke, for UI messages. */
export type UtciLimit = "ta" | "tmrt-ta" | "va" | "rh" | "pa";

/** Stress category bounds, °C. Category i holds u <= UTCI_CATEGORY_BOUNDS[i] (upper edge inclusive). */
export const UTCI_CATEGORY_BOUNDS: readonly number[] = [-40, -27, -13, 0, 9, 26, 32, 38, 46];
/** 0 extreme cold stress ... 9 extreme heat stress. English and Arabic labels come with the UI. */
export const UTCI_CATEGORY_COUNT = 10;

/**
 * Coefficient table: [coefficient, power of Ta, power of va, power of D, power of Pa], in the
 * order of the official polynomial. The leading "Ta +" of the polynomial is not in the table
 * (it is added separately); term 0 is the constant.
 */
const UTCI_TERMS: readonly (readonly [number, number, number, number, number])[] = [
  [0.607562052, 0, 0, 0, 0],
  [-0.0227712343, 1, 0, 0, 0],
  [0.000806470249, 2, 0, 0, 0],
  [-0.000154271372, 3, 0, 0, 0],
  [-3.24651735e-06, 4, 0, 0, 0],
  [7.32602852e-08, 5, 0, 0, 0],
  [1.35959073e-09, 6, 0, 0, 0],
  [-2.2583652, 0, 1, 0, 0],
  [0.0880326035, 1, 1, 0, 0],
  [0.00216844454, 2, 1, 0, 0],
  [-1.53347087e-05, 3, 1, 0, 0],
  [-5.72983704e-07, 4, 1, 0, 0],
  [-2.55090145e-09, 5, 1, 0, 0],
  [-0.751269505, 0, 2, 0, 0],
  [-0.00408350271, 1, 2, 0, 0],
  [-5.21670675e-05, 2, 2, 0, 0],
  [1.94544667e-06, 3, 2, 0, 0],
  [1.14099531e-08, 4, 2, 0, 0],
  [0.158137256, 0, 3, 0, 0],
  [-6.57263143e-05, 1, 3, 0, 0],
  [2.22697524e-07, 2, 3, 0, 0],
  [-4.16117031e-08, 3, 3, 0, 0],
  [-0.0127762753, 0, 4, 0, 0],
  [9.66891875e-06, 1, 4, 0, 0],
  [2.52785852e-09, 2, 4, 0, 0],
  [0.000456306672, 0, 5, 0, 0],
  [-1.74202546e-07, 1, 5, 0, 0],
  [-5.91491269e-06, 0, 6, 0, 0],
  [0.398374029, 0, 0, 1, 0],
  [0.000183945314, 1, 0, 1, 0],
  [-0.00017375451, 2, 0, 1, 0],
  [-7.60781159e-07, 3, 0, 1, 0],
  [3.77830287e-08, 4, 0, 1, 0],
  [5.43079673e-10, 5, 0, 1, 0],
  [-0.0200518269, 0, 1, 1, 0],
  [0.000892859837, 1, 1, 1, 0],
  [3.45433048e-06, 2, 1, 1, 0],
  [-3.77925774e-07, 3, 1, 1, 0],
  [-1.69699377e-09, 4, 1, 1, 0],
  [0.000169992415, 0, 2, 1, 0],
  [-4.99204314e-05, 1, 2, 1, 0],
  [2.47417178e-07, 2, 2, 1, 0],
  [1.07596466e-08, 3, 2, 1, 0],
  [8.49242932e-05, 0, 3, 1, 0],
  [1.35191328e-06, 1, 3, 1, 0],
  [-6.21531254e-09, 2, 3, 1, 0],
  [-4.99410301e-06, 0, 4, 1, 0],
  [-1.89489258e-08, 1, 4, 1, 0],
  [8.15300114e-08, 0, 5, 1, 0],
  [0.00075504309, 0, 0, 2, 0],
  [-5.65095215e-05, 1, 0, 2, 0],
  [-4.52166564e-07, 2, 0, 2, 0],
  [2.46688878e-08, 3, 0, 2, 0],
  [2.42674348e-10, 4, 0, 2, 0],
  [0.00015454725, 0, 1, 2, 0],
  [5.2411097e-06, 1, 1, 2, 0],
  [-8.75874982e-08, 2, 1, 2, 0],
  [-1.50743064e-09, 3, 1, 2, 0],
  [-1.56236307e-05, 0, 2, 2, 0],
  [-1.33895614e-07, 1, 2, 2, 0],
  [2.49709824e-09, 2, 2, 2, 0],
  [6.51711721e-07, 0, 3, 2, 0],
  [1.94960053e-09, 1, 3, 2, 0],
  [-1.00361113e-08, 0, 4, 2, 0],
  [-1.21206673e-05, 0, 0, 3, 0],
  [-2.1820366e-07, 1, 0, 3, 0],
  [7.51269482e-09, 2, 0, 3, 0],
  [9.79063848e-11, 3, 0, 3, 0],
  [1.25006734e-06, 0, 1, 3, 0],
  [-1.81584736e-09, 1, 1, 3, 0],
  [-3.52197671e-10, 2, 1, 3, 0],
  [-3.3651463e-08, 0, 2, 3, 0],
  [1.35908359e-10, 1, 2, 3, 0],
  [4.1703262e-10, 0, 3, 3, 0],
  [-1.30369025e-09, 0, 0, 4, 0],
  [4.13908461e-10, 1, 0, 4, 0],
  [9.22652254e-12, 2, 0, 4, 0],
  [-5.08220384e-09, 0, 1, 4, 0],
  [-2.24730961e-11, 1, 1, 4, 0],
  [1.17139133e-10, 0, 2, 4, 0],
  [6.62154879e-10, 0, 0, 5, 0],
  [4.0386326e-13, 1, 0, 5, 0],
  [1.95087203e-12, 0, 1, 5, 0],
  [-4.73602469e-12, 0, 0, 6, 0],
  [5.12733497, 0, 0, 0, 1],
  [-0.312788561, 1, 0, 0, 1],
  [-0.0196701861, 2, 0, 0, 1],
  [0.00099969087, 3, 0, 0, 1],
  [9.51738512e-06, 4, 0, 0, 1],
  [-4.66426341e-07, 5, 0, 0, 1],
  [0.548050612, 0, 1, 0, 1],
  [-0.00330552823, 1, 1, 0, 1],
  [-0.0016411944, 2, 1, 0, 1],
  [-5.16670694e-06, 3, 1, 0, 1],
  [9.52692432e-07, 4, 1, 0, 1],
  [-0.0429223622, 0, 2, 0, 1],
  [0.00500845667, 1, 2, 0, 1],
  [1.00601257e-06, 2, 2, 0, 1],
  [-1.81748644e-06, 3, 2, 0, 1],
  [-0.00125813502, 0, 3, 0, 1],
  [-0.000179330391, 1, 3, 0, 1],
  [2.34994441e-06, 2, 3, 0, 1],
  [0.000129735808, 0, 4, 0, 1],
  [1.2906487e-06, 1, 4, 0, 1],
  [-2.28558686e-06, 0, 5, 0, 1],
  [-0.0369476348, 0, 0, 1, 1],
  [0.00162325322, 1, 0, 1, 1],
  [-3.1427968e-05, 2, 0, 1, 1],
  [2.59835559e-06, 3, 0, 1, 1],
  [-4.77136523e-08, 4, 0, 1, 1],
  [0.0086420339, 0, 1, 1, 1],
  [-0.000687405181, 1, 1, 1, 1],
  [-9.13863872e-06, 2, 1, 1, 1],
  [5.15916806e-07, 3, 1, 1, 1],
  [-3.59217476e-05, 0, 2, 1, 1],
  [3.28696511e-05, 1, 2, 1, 1],
  [-7.10542454e-07, 2, 2, 1, 1],
  [-1.243823e-05, 0, 3, 1, 1],
  [-7.385844e-09, 1, 3, 1, 1],
  [2.20609296e-07, 0, 4, 1, 1],
  [-0.00073246918, 0, 0, 2, 1],
  [-1.87381964e-05, 1, 0, 2, 1],
  [4.80925239e-06, 2, 0, 2, 1],
  [-8.7549204e-08, 3, 0, 2, 1],
  [2.7786293e-05, 0, 1, 2, 1],
  [-5.06004592e-06, 1, 1, 2, 1],
  [1.14325367e-07, 2, 1, 2, 1],
  [2.53016723e-06, 0, 2, 2, 1],
  [-1.72857035e-08, 1, 2, 2, 1],
  [-3.95079398e-08, 0, 3, 2, 1],
  [-3.59413173e-07, 0, 0, 3, 1],
  [7.04388046e-07, 1, 0, 3, 1],
  [-1.89309167e-08, 2, 0, 3, 1],
  [-4.79768731e-07, 0, 1, 3, 1],
  [7.96079978e-09, 1, 1, 3, 1],
  [1.62897058e-09, 0, 2, 3, 1],
  [3.94367674e-08, 0, 0, 4, 1],
  [-1.18566247e-09, 1, 0, 4, 1],
  [3.34678041e-10, 0, 1, 4, 1],
  [-1.15606447e-10, 0, 0, 5, 1],
  [-2.80626406, 0, 0, 0, 2],
  [0.548712484, 1, 0, 0, 2],
  [-0.0039942841, 2, 0, 0, 2],
  [-0.000954009191, 3, 0, 0, 2],
  [1.93090978e-05, 4, 0, 0, 2],
  [-0.308806365, 0, 1, 0, 2],
  [0.0116952364, 1, 1, 0, 2],
  [0.000495271903, 2, 1, 0, 2],
  [-1.90710882e-05, 3, 1, 0, 2],
  [0.00210787756, 0, 2, 0, 2],
  [-0.000698445738, 1, 2, 0, 2],
  [2.30109073e-05, 2, 2, 0, 2],
  [0.00041785659, 0, 3, 0, 2],
  [-1.27043871e-05, 1, 3, 0, 2],
  [-3.04620472e-06, 0, 4, 0, 2],
  [0.0514507424, 0, 0, 1, 2],
  [-0.00432510997, 1, 0, 1, 2],
  [8.99281156e-05, 2, 0, 1, 2],
  [-7.14663943e-07, 3, 0, 1, 2],
  [-0.000266016305, 0, 1, 1, 2],
  [0.000263789586, 1, 1, 1, 2],
  [-7.01199003e-06, 2, 1, 1, 2],
  [-0.000106823306, 0, 2, 1, 2],
  [3.61341136e-06, 1, 2, 1, 2],
  [2.29748967e-07, 0, 3, 1, 2],
  [0.000304788893, 0, 0, 2, 2],
  [-6.42070836e-05, 1, 0, 2, 2],
  [1.16257971e-06, 2, 0, 2, 2],
  [7.68023384e-06, 0, 1, 2, 2],
  [-5.47446896e-07, 1, 1, 2, 2],
  [-3.5993791e-08, 0, 2, 2, 2],
  [-4.36497725e-06, 0, 0, 3, 2],
  [1.68737969e-07, 1, 0, 3, 2],
  [2.67489271e-08, 0, 1, 3, 2],
  [3.23926897e-09, 0, 0, 4, 2],
  [-0.0353874123, 0, 0, 0, 3],
  [-0.22120119, 1, 0, 0, 3],
  [0.0155126038, 2, 0, 0, 3],
  [-0.000263917279, 3, 0, 0, 3],
  [0.0453433455, 0, 1, 0, 3],
  [-0.00432943862, 1, 1, 0, 3],
  [0.000145389826, 2, 1, 0, 3],
  [0.00021750861, 0, 2, 0, 3],
  [-6.66724702e-05, 1, 2, 0, 3],
  [3.3321714e-05, 0, 3, 0, 3],
  [-0.00226921615, 0, 0, 1, 3],
  [0.000380261982, 1, 0, 1, 3],
  [-5.45314314e-09, 2, 0, 1, 3],
  [-0.000796355448, 0, 1, 1, 3],
  [2.53458034e-05, 1, 1, 1, 3],
  [-6.31223658e-06, 0, 2, 1, 3],
  [0.000302122035, 0, 0, 2, 3],
  [-4.77403547e-06, 1, 0, 2, 3],
  [1.73825715e-06, 0, 1, 2, 3],
  [-4.09087898e-07, 0, 0, 3, 3],
  [0.614155345, 0, 0, 0, 4],
  [-0.0616755931, 1, 0, 0, 4],
  [0.00133374846, 2, 0, 0, 4],
  [0.00355375387, 0, 1, 0, 4],
  [-0.000513027851, 1, 1, 0, 4],
  [0.000102449757, 0, 2, 0, 4],
  [-0.00148526421, 0, 0, 1, 4],
  [-4.11469183e-05, 1, 0, 1, 4],
  [-6.80434415e-06, 0, 1, 1, 4],
  [-9.77675906e-06, 0, 0, 2, 4],
  [0.0882773108, 0, 0, 0, 5],
  [-0.00301859306, 1, 0, 0, 5],
  [0.00104452989, 0, 1, 0, 5],
  [0.000247090539, 0, 0, 1, 5],
  [0.00148348065, 0, 0, 0, 6],
];

/** Number of terms in the table (the official polynomial has 210 besides the leading Ta). */
export const UTCI_TERM_COUNT = UTCI_TERMS.length;
if (UTCI_TERM_COUNT !== 210) throw new Error(`UTCI table has ${UTCI_TERM_COUNT} terms, expected 210`);

const N = UTCI_TERM_COUNT;
const COEF = new Float64Array(N);
const PA_ = new Uint8Array(N); // power of Ta
const PV_ = new Uint8Array(N); // power of va
const PD_ = new Uint8Array(N); // power of D
const PP_ = new Uint8Array(N); // power of Pa
for (let i = 0; i < N; i++) {
  const t = UTCI_TERMS[i]!;
  COEF[i] = t[0];
  PA_[i] = t[1];
  PV_[i] = t[2];
  PD_[i] = t[3];
  PP_[i] = t[4];
}

// Highest power of any variable is 6; scratch power tables 0..6 are reused by every call.
const TA_P = new Float64Array(7);
const VA_P = new Float64Array(7);
const D_P = new Float64Array(7);
const PA_P = new Float64Array(7);

function fillPowers(p: Float64Array, x: number): void {
  p[0] = 1;
  p[1] = x;
  p[2] = x * x;
  p[3] = p[2]! * x;
  p[4] = p[2]! * p[2]!;
  p[5] = p[4]! * x;
  p[6] = p[3]! * p[3]!;
}

/**
 * Wind used in the polynomial. The polynomial was fitted for 0.5 <= va <= 17 m/s and is not
 * meaningful below. Pythermalcomfort's notes describe the official program (UTCI_a002.f90) as
 * rejecting va < 0.5 as invalid; they do not say it clamps, and the Fortran
 * source was not available offline, so that is the only source for the official behaviour. Noor flags such values
 * as out of range (`utciValid` is false) but a map still needs a number, so calmer wind is
 * evaluated at 0.5 m/s, the nearest point where the fit holds. This is Noor's choice, not a
 * claim about the official program. Wind above 17 m/s is not clamped (flagged only).
 */
export function utciWindForPolynomial(va: number): number {
  return va < UTCI_LIMITS.vaMin ? UTCI_LIMITS.vaMin : va;
}

/**
 * Water vapour pressure in kPa at dry-bulb Ta (°C) and relative humidity rh (%): saturation
 * pressure with the Hardy (ITS-90) polynomial in T (K) plus 2.7150305·ln T, as UTCI_a002 does,
 * times rh/100. This is not the Magnus-type formula of comfort.ts (ISO 7730, in Pa); the UTCI
 * polynomial was fitted with this one, so do not mix them.
 */
export function utciVapourPressureKPa(ta: number, rh: number): number {
  const t = ta + 273.15;
  const es =
    2.7150305 * Math.log(t) +
    -2836.5744 / (t * t) +
    -6028.076559 / t +
    19.54263612 +
    -0.02737830188 * t +
    0.000016261698 * t * t +
    7.0229056e-10 * t * t * t +
    -1.8680009e-13 * t * t * t * t;
  return (Math.exp(es) / 1000) * (rh / 100); // Pa -> kPa
}

/** Direct evaluation of UTCI, °C. Wind below 0.5 m/s is evaluated at 0.5 (see utciWindForPolynomial). */
export function utci(ta: number, tmrt: number, va10: number, rh: number): number {
  const pa = utciVapourPressureKPa(ta, rh);
  fillPowers(TA_P, ta);
  fillPowers(VA_P, utciWindForPolynomial(va10));
  fillPowers(D_P, tmrt - ta);
  fillPowers(PA_P, pa);
  let s = 0;
  for (let i = 0; i < N; i++) {
    s += COEF[i]! * TA_P[PA_[i]!]! * VA_P[PV_[i]!]! * D_P[PD_[i]!]! * PA_P[PP_[i]!]!;
  }
  return ta + s;
}

/** The first limit the inputs break, or null when all hold (NaN counts as broken). */
export function utciLimitFailed(ta: number, tmrt: number, va10: number, rh: number): UtciLimit | null {
  const L = UTCI_LIMITS;
  if (!(ta >= L.taMin && ta <= L.taMax)) return "ta";
  const d = tmrt - ta;
  if (!(d >= L.dMin && d <= L.dMax)) return "tmrt-ta";
  if (!(va10 >= L.vaMin && va10 <= L.vaMax)) return "va";
  if (!(rh >= L.rhMin && rh <= L.rhMax)) return "rh";
  const pa = utciVapourPressureKPa(ta, rh);
  if (!(pa >= L.paMin && pa <= L.paMax)) return "pa";
  return null;
}

export function utciValid(ta: number, tmrt: number, va10: number, rh: number): boolean {
  return utciLimitFailed(ta, tmrt, va10, rh) === null;
}

/**
 * Collapse one hour to a polynomial in D = Tmrt - Ta: UTCI = Σ c[k]·D^k, k = 0..6, the leading Ta
 * included in c[0]. Ta, wind and Pa are shared by every cell in an hour, so a map costs one call
 * of this per hour and one `utciFromPoly` per cell. Wind below 0.5 m/s is evaluated at 0.5.
 */
export function utciHourPoly(ta: number, va10: number, rh: number, out: Float64Array = new Float64Array(7)): Float64Array {
  fillPowers(TA_P, ta);
  fillPowers(VA_P, utciWindForPolynomial(va10));
  fillPowers(PA_P, utciVapourPressureKPa(ta, rh));
  out[0] = ta;
  for (let k = 1; k < 7; k++) out[k] = 0;
  for (let i = 0; i < N; i++) {
    out[PD_[i]!] += COEF[i]! * TA_P[PA_[i]!]! * VA_P[PV_[i]!]! * PA_P[PP_[i]!]!;
  }
  return out;
}

/** Horner evaluation of the 7 coefficients from `utciHourPoly` at D = Tmrt - Ta. */
export function utciFromPoly(c: Float64Array, d: number): number {
  return c[0]! + d * (c[1]! + d * (c[2]! + d * (c[3]! + d * (c[4]! + d * (c[5]! + d * c[6]!)))));
}

/**
 * Stress category index 0..9 (extreme cold, very strong cold, strong cold, moderate cold, slight
 * cold, none, moderate heat, strong heat, very strong heat, extreme heat), Bröde/Błażejczyk
 * bounds -40, -27, -13, 0, 9, 26, 32, 38, 46 °C with the upper edge inclusive (as pythermalcomfort
 * bins them). NaN gives -1.
 */
export function utciCategory(u: number): number {
  if (u !== u) return -1;
  const b = UTCI_CATEGORY_BOUNDS;
  for (let i = 0; i < b.length; i++) if (u <= b[i]!) return i;
  return b.length;
}
