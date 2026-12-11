/**
 * Physiological Equivalent Temperature (PET), steady state.
 *
 * Model: Munich Energy-balance Model for Individuals (MEMI) of Höppe (1984, 1999), in the
 * corrected form of Walther E, Goestchel Q (2018), "The P.E.T. comfort index: Questioning the
 * model", Building and Environment 137:1-10. Their correction solves the three node balances
 * (core, skin, clothing) as one vector problem and uses a state-of-the-art vapour diffusion
 * model through the clothing (Woodcock ratio, Burton efficiency factor). The equations below are
 * the ones published with that paper; the code is Noor's own (own solver, own structure) and is
 * checked against pythermalcomfort 4.8.1 `pet_steady` (MIT), which implements the same paper:
 * test/pet.test.ts over a 2184-point grid (tools/validation/pet_reference.py).
 *
 * PET definition: the air temperature of a reference room (T_mrt = T_a, v = 0.1 m/s, vapour
 * pressure 12 hPa, the same person in 0.9 clo doing 80 W of light activity) in which the person's
 * heat balance holds with the core, skin and clothing temperatures found outdoors.
 *
 * Inputs: T_a and T_mrt in °C, v in m/s AT BODY HEIGHT (not the 10 m weather-file wind; see
 * windAtBodyHeight), RH in %, pressure in hPa. Results in °C.
 *
 * Known properties of the published model that are kept on purpose, so that Noor's PET equals the
 * corrected PET used in the literature:
 *  - when skin wettedness reaches 1 the sweat evaporation is not capped at the evaporative
 *    capacity of the air (only the wettedness is). This only matters in uncompensable heat.
 *  - the clothing node uses the bare/clothed split of Höppe's clothing area factor.
 * Where no steady state exists (very hot and humid air: the body cannot reach a balance at any
 * core temperature) the solver reports `converged: false` and `pet` is NaN; callers show those
 * points as "beyond the steady model", never a made-up number.
 */
import { satPressure } from "./psychro";

const SIGMA = 5.67e-8;
const E_SKIN = 0.99;
const E_CLO = 0.95;
/** Latent heat of evaporation, J/kg (the paper's value). */
const H_VAP = 2.42e6;
/** Blood specific heat, J/(kg K). */
const C_BLOOD = 3640;
/** Lewis ratio, K/hPa. */
const LEWIS = 1.67;
/** Woodcock vapour permeability index of clothing. */
const I_M = 0.38;
const T_CORE_SET = 36.6;
const T_SKIN_SET = 34;
const T_BODY_SET = 0.1 * T_SKIN_SET + 0.9 * T_CORE_SET;
const KELVIN = 273.15;

/** The reference room of the PET definition. */
export const PET_REFERENCE = { v: 0.1, vapourHPa: 12, activityW: 80, clo: 0.9 } as const;

export interface PetPerson {
  age: number;
  sex: "male" | "female";
  /** kg */
  weight: number;
  /** m */
  height: number;
  /** Activity heat, W, added to the basal metabolism (Höppe's "80 W" light activity). */
  activityW: number;
  /** Clothing insulation, clo (0.1 to 2). */
  clo: number;
  posture: "standing" | "sitting";
  /** Mechanical efficiency, 0 to 1 (0 for walking about). */
  work: number;
}

/** Höppe's standard person (also RayMan's defaults): 35 years, male, 1.75 m, 75 kg, 80 W, 0.9 clo, standing. */
export const PET_STANDARD_PERSON: Readonly<PetPerson> = Object.freeze({
  age: 35, sex: "male", weight: 75, height: 1.75, activityW: 80, clo: 0.9, posture: "standing", work: 0,
});

/** Clothing constants of one clo value. */
interface Clothing {
  /** Burton surface increase 1 + 0.31 clo */
  fcl: number;
  /** clothed fraction of the body, capped at 1 */
  fCovered: number;
  /** clothed area / Du Bois area */
  aClo: number;
  /** clothing resistance, m2K/W */
  rCl: number;
  /** conductance skin -> clothing surface, W/(m2 K) of Du Bois area */
  hTcl: number;
}

function clothing(clo: number): Clothing {
  const fcl = 1 + 0.31 * clo;
  // Höppe's clothed-area fraction (a cubic fit in clo).
  const f = (173.51 * clo - 2.36 - 100.76 * clo * clo + 19.28 * clo ** 3) / 100;
  const aClo = f + (fcl - 1);
  const fCovered = Math.min(f, 1);
  const rCl = clo / 6.45;
  // Cylindrical clothing layer: inner radius from the covered area, outer from covered + Burton
  // increase. Conductance per Du Bois area = A (fcl - 1) / (R_cl ln(r2/r1) A_clo); the cylinder's
  // length and the 2 pi of its circumference cancel out.
  const ratio = (fcl - 1 + fCovered) / fCovered;
  const hTcl = (fcl - 1) / (rCl * Math.log(ratio) * aClo);
  return { fcl, fCovered, aClo, rCl, hTcl };
}

/** Everything about a person that does not change from hour to hour. */
export interface PetBody {
  person: PetPerson;
  /** Du Bois area, m2 */
  area: number;
  /** basal metabolism, W */
  basalW: number;
  /** effective radiating fraction of the body */
  fEff: number;
  actual: Clothing;
  reference: Clothing;
}

export function petBody(person: PetPerson = PET_STANDARD_PERSON): PetBody {
  const { weight: m, height: h, age } = person;
  const area = 0.202 * m ** 0.425 * h ** 0.725;
  const shape = (h * 100) / Math.cbrt(m);
  const basalW = person.sex === "female"
    ? 3.19 * m ** 0.75 * (1 + 0.004 * (30 - age) + 0.018 * (shape - 42.1))
    : 3.45 * m ** 0.75 * (1 + 0.004 * (30 - age) + 0.01 * (shape - 43.4));
  return {
    person,
    area,
    basalW,
    fEff: person.posture === "standing" ? 0.696 : 0.725,
    actual: clothing(person.clo),
    reference: clothing(PET_REFERENCE.clo),
  };
}

/** Environment of one balance evaluation. */
interface Env {
  ta: number;
  tr: number;
  /** convective coefficient, W/(m2 K), pressure-corrected */
  hc: number;
  /** air vapour pressure, hPa */
  vpa: number;
  /** pressure, hPa */
  p: number;
  /** metabolic heat per Du Bois area, W/m2 (before efficiency) */
  he: number;
  clo: Clothing;
}

function convection(v: number, posture: PetPerson["posture"], p: number): number {
  const vp = Math.pow(v, 0.67);
  const hc = posture === "standing" ? 2.26 + 7.42 * vp : 2.67 + 6.5 * vp;
  const floor = 3 * Math.pow(p / 1013.25, 0.53);
  return Math.max(hc, floor) * Math.pow(p / 1013.25, 0.55);
}

/**
 * Heat balance residuals, W/m2: out[0] core, out[1] skin, out[2] clothing, out[3] whole body.
 */
function balance(b: PetBody, e: Env, tc: number, tsk: number, tcl: number, out: Float64Array): void {
  const c = e.clo;
  const h = e.he * (1 - b.person.work);
  // respiration
  const tExp = 0.47 * e.ta + 21;
  const vent = e.he * 1.44e-6;
  const ere = 1010 * (e.ta - tExp) * vent
    + ((0.623 * H_VAP) / e.p) * (e.vpa - satPressure(tExp) / 100) * vent;
  // vasomotion
  const sigCore = Math.max(tc - T_CORE_SET, 0);
  const sigSkin = Math.max(T_SKIN_SET - tsk, 0);
  const blood = Math.min((6.3 + 75 * sigCore) / (1 + 0.5 * sigSkin), 90);
  const alpha = 0.0417737 + 0.7451833 / (blood + 0.585417);
  const tBody = alpha * tsk + (1 - alpha) * tc;
  // sweating
  const sweatGph = Math.min(304.94 * Math.max(tBody - T_BODY_SET, 0), 500);
  let esw = ((H_VAP / 1000) * sweatGph) / 3600;
  const pSkin = satPressure(tsk) / 100;
  let eMax = e.hc * LEWIS * (1 / (1 + 0.92 * e.hc * c.rCl)) * (pSkin - e.vpa);
  if (eMax === 0) eMax = 0.001;
  let w = esw / eMax;
  if (w > 1) w = 1; // sweat beyond the air's capacity is not capped (published model; see header)
  if (esw < 0) esw = 0;
  const rEcl = (1 / (c.fcl * e.hc) + c.rCl) / (LEWIS * I_M);
  const evap = -((1 - w) * (pSkin - e.vpa) / rEcl + esw);
  // radiation and convection, bare and clothed parts
  const tr4 = (e.tr + KELVIN) ** 4;
  const bare = 1 - c.fCovered;
  const rBare = b.fEff * bare * E_SKIN * SIGMA * (tr4 - (tsk + KELVIN) ** 4);
  const rClo = b.fEff * c.aClo * E_CLO * SIGMA * (tr4 - (tcl + KELVIN) ** 4);
  const cBare = e.hc * (e.ta - tsk) * bare;
  const cClo = e.hc * (e.ta - tcl) * c.aClo;
  const coreToSkin = ((blood / 3600) * C_BLOOD + 5.28) * (tc - tsk);
  const skinToClo = c.hTcl * (tsk - tcl);
  out[0] = h + ere - coreToSkin;
  out[1] = rBare + cBare + evap + coreToSkin - skinToClo;
  out[2] = cClo + rClo + skinToClo;
  out[3] = h + ere + rBare + rClo + cBare + cClo + evap;
}

const F = new Float64Array(4);
const F2 = new Float64Array(4);
const J = new Float64Array(9);

/** Solves the 3x3 system J d = -F in place (Gaussian elimination, partial pivoting). Returns false if singular. */
function solve3(a: Float64Array, rhs: Float64Array, d: Float64Array): boolean {
  const m = [a[0]!, a[1]!, a[2]!, -rhs[0]!, a[3]!, a[4]!, a[5]!, -rhs[1]!, a[6]!, a[7]!, a[8]!, -rhs[2]!];
  for (let col = 0; col < 3; col++) {
    let piv = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs(m[r * 4 + col]!) > Math.abs(m[piv * 4 + col]!)) piv = r;
    if (Math.abs(m[piv * 4 + col]!) < 1e-14) return false;
    if (piv !== col) for (let k = 0; k < 4; k++) { const t = m[col * 4 + k]!; m[col * 4 + k] = m[piv * 4 + k]!; m[piv * 4 + k] = t; }
    for (let r = col + 1; r < 3; r++) {
      const f = m[r * 4 + col]! / m[col * 4 + col]!;
      for (let k = col; k < 4; k++) m[r * 4 + k] = m[r * 4 + k]! - f * m[col * 4 + k]!;
    }
  }
  for (let r = 2; r >= 0; r--) {
    let s = m[r * 4 + 3]!;
    for (let k = r + 1; k < 3; k++) s -= m[r * 4 + k]! * d[k]!;
    d[r] = s / m[r * 4 + r]!;
  }
  return true;
}

const norm3 = (f: Float64Array): number => Math.hypot(f[0]!, f[1]!, f[2]!);

/** Balance residual tolerance, W/m2. */
const TOL = 1e-9;

/**
 * Damped Newton on the three node balances. Returns false when no steady state was found.
 * `t` holds the initial guess and receives the solution.
 */
function solveNodes(b: PetBody, e: Env, t: Float64Array): boolean {
  const d = new Float64Array(3);
  balance(b, e, t[0]!, t[1]!, t[2]!, F);
  let fn = norm3(F);
  for (let it = 0; it < 100; it++) {
    if (fn < TOL) return true;
    // forward-difference Jacobian
    for (let j = 0; j < 3; j++) {
      const hstep = 1e-6 * Math.max(1, Math.abs(t[j]!));
      const keep = t[j]!;
      t[j] = keep + hstep;
      balance(b, e, t[0]!, t[1]!, t[2]!, F2);
      t[j] = keep;
      for (let i = 0; i < 3; i++) J[i * 3 + j] = (F2[i]! - F[i]!) / hstep;
    }
    if (!solve3(J, F, d)) return false;
    // backtracking line search on the residual norm
    let lam = 1;
    let accepted = false;
    for (let ls = 0; ls < 30; ls++) {
      const a0 = t[0]! + lam * d[0]!, a1 = t[1]! + lam * d[1]!, a2 = t[2]! + lam * d[2]!;
      balance(b, e, a0, a1, a2, F2);
      const n2 = norm3(F2);
      if (Number.isFinite(n2) && n2 < fn * (1 - 1e-4 * lam)) {
        t[0] = a0; t[1] = a1; t[2] = a2;
        F.set(F2); fn = n2; accepted = true;
        break;
      }
      lam *= 0.5;
    }
    if (!accepted) return fn < 1e-6;
  }
  return fn < 1e-6;
}

/** Newton starts: core, skin (-1 = max(T_a, 34)), clothing (0 = mean of T_a and T_mrt, 1 = T_a, 2 = T_mrt). */
const STARTS: ReadonlyArray<readonly [number, number, number]> = [
  [36.7, 34, 0], [37.5, -1, 0], [38.5, -1, 1], [37, 36, 2], [39, -1, 2], [36.6, -1, 1],
];

export interface PetResult {
  /** PET, °C (NaN when no steady state) */
  pet: number;
  tCore: number;
  tSkin: number;
  tClo: number;
  converged: boolean;
}

/** Wind at body height (1.1 m) from the 10 m weather-station wind, log profile over open terrain (z0 = 0.03 m). */
export function windAtBodyHeight(v10: number, z = 1.1, z0 = 0.03): number {
  return (v10 * Math.log(z / z0)) / Math.log(10 / z0);
}

/**
 * Steady PET with node temperatures. `body` from petBody() (reuse it: it holds the per-person
 * constants). v is the wind at body height, m/s; rh in %; pressure in hPa.
 */
export function petDetail(ta: number, tmrt: number, v: number, rh: number, pHpa: number, body: PetBody): PetResult {
  const vpa = ((rh / 100) * satPressure(ta)) / 100;
  const actual: Env = {
    ta, tr: tmrt, hc: convection(v, body.person.posture, pHpa), vpa, p: pHpa,
    he: (body.person.activityW + body.basalW) / body.area, clo: body.actual,
  };
  const t = new Float64Array(3);
  let found = false;
  // Newton from the classic start; the balances have kinks (sweating onset, blood-flow cap, skin
  // wettedness 1), so in extreme heat a few other starts are tried before giving up.
  for (const [c0, s0, k0] of STARTS) {
    t[0] = c0; t[1] = s0 < 0 ? Math.max(ta, 34) : s0;
    t[2] = k0 === 0 ? 0.5 * (ta + tmrt) : k0 === 1 ? ta : tmrt;
    if (solveNodes(body, actual, t)) { found = true; break; }
  }
  if (!found) return { pet: NaN, tCore: t[0]!, tSkin: t[1]!, tClo: t[2]!, converged: false };
  const tc = t[0]!, tsk = t[1]!, tcl = t[2]!;
  // Reference room at temperature x: whole-body balance with the outdoor node temperatures.
  const ref: Env = {
    ta: 0, tr: 0, hc: convection(PET_REFERENCE.v, body.person.posture, pHpa), vpa: PET_REFERENCE.vapourHPa, p: pHpa,
    he: (PET_REFERENCE.activityW + body.basalW) / body.area, clo: body.reference,
  };
  const g = (x: number): number => { ref.ta = x; ref.tr = x; balance(body, ref, tc, tsk, tcl, F); return F[3]!; };
  const pet = rootBalance(g, tcl);
  return { pet, tCore: tc, tSkin: tsk, tClo: tcl, converged: Number.isFinite(pet) };
}

/** PET, °C, for the standard person unless a body is given; NaN when no steady state exists. */
export function pet(ta: number, tmrt: number, v: number, rh: number, pHpa = 1013.25, body: PetBody = STANDARD_BODY): number {
  return petDetail(ta, tmrt, v, rh, pHpa, body).pet;
}

const STANDARD_BODY = petBody();

/**
 * Root of the whole-body balance in the reference room. The balance falls as the room warms
 * (more heat gained by radiation and convection), so it is monotone: secant from the clothing
 * temperature, falling back to bisection on a wide bracket.
 */
function rootBalance(g: (x: number) => number, guess: number): number {
  let x0 = guess, x1 = guess + 1;
  let g0 = g(x0), g1 = g(x1);
  for (let it = 0; it < 50; it++) {
    if (Math.abs(g1) < 1e-10) return x1;
    const den = g1 - g0;
    if (den === 0 || !Number.isFinite(den)) break;
    const x2 = x1 - (g1 * (x1 - x0)) / den;
    if (!Number.isFinite(x2) || Math.abs(x2 - x1) > 200) break;
    x0 = x1; g0 = g1; x1 = x2; g1 = g(x1);
    if (Math.abs(x1 - x0) < 1e-11) return x1;
  }
  // bisection fallback
  let lo = -100, hi = 150;
  let glo = g(lo), ghi = g(hi);
  if (glo * ghi > 0) return NaN;
  for (let it = 0; it < 200 && hi - lo > 1e-10; it++) {
    const mid = 0.5 * (lo + hi);
    const gm = g(mid);
    if (gm * glo > 0) { lo = mid; glo = gm; } else { hi = mid; ghi = gm; }
  }
  return 0.5 * (lo + hi);
}

/**
 * Thermal perception classes of PET for the standard person (Matzarakis A, Mayer H (1996),
 * WHO Newsletter 18:7-10; also VDI 3787 Part 2 (2008)). Index 0 = extreme cold stress, 4 = no
 * thermal stress, 8 = extreme heat stress.
 */
export const PET_CLASS_BOUNDS = [4, 8, 13, 18, 23, 29, 35, 41] as const;

export function petClass(p: number, bounds: readonly number[] = PET_CLASS_BOUNDS): number {
  if (!Number.isFinite(p)) return -1;
  let k = 0;
  while (k < bounds.length && p >= bounds[k]!) k++;
  return k;
}

/**
 * Class lower bounds a user entered (a local field study): exactly 8 finite values, strictly rising,
 * within -50..70 °C. Anything else is null, so the published scale is used.
 */
export function cleanPetBounds(raw: unknown): number[] | null {
  if (!Array.isArray(raw) || raw.length !== PET_CLASS_BOUNDS.length) return null;
  const v = raw.map((x) => (typeof x === "number" ? x : typeof x === "string" && x.trim() !== "" ? Number(x) : NaN));
  for (let i = 0; i < v.length; i++) {
    if (!Number.isFinite(v[i]) || v[i]! < -50 || v[i]! > 70) return null;
    if (i > 0 && !(v[i]! > v[i - 1]!)) return null;
  }
  return v.map((x) => Math.round(x * 100) / 100);
}

/** Parses "4, 8, 13, …" (commas, semicolons, spaces or Arabic commas between the numbers). */
export function parsePetBounds(text: string): number[] | null {
  const parts = text.replace(/[\u060C;]/g, ",").split(/[,\s]+/).filter((x) => x !== "");
  return cleanPetBounds(parts);
}
