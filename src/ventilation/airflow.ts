/**
 * Natural ventilation of one room, hour by hour, without EnergyPlus (docs/cross-ventilation.md).
 *
 * - Wind at a height: the weather file's 10 m wind brought to the height by the power law of
 *   ASHRAE Fundamentals (2005, ch. 16, eq. 4), as EnergyPlus's WindSpeedAt with its defaults:
 *   U(z) = U_met (δ_met / z_met)^α_met (z / δ)^α.
 * - Wind-pressure coefficients: surface-averaged per façade of a rectangular block, as the
 *   EnergyPlus AirflowNetwork "SurfaceAverageCalculation": low-rise walls Swami & Chandra (1988),
 *   high-rise walls and roofs the Akins et al. (1979) tables, evaluated every 30° of wind direction
 *   and linear in between.
 * - Flow: every opening is a large vertical opening; the pressure difference across it varies
 *   linearly with height (wind, indoor pressure and the stack of the two air densities):
 *     Δp(z) = p_w − p_in − (ρ_o − ρ_i) g z,
 *   and the mass flow is ∫ C_d w √(2 ρ_up |Δp(z)|) dz over its height, ρ_up the density of the side the
 *   air comes from (two-way flow within an opening when the neutral level lies inside it). The indoor
 *   pressure p_in makes the room's mass balance zero (regula falsi with bisection steps). Single-sided rooms also get the
 *   wind-turbulence flow of Warren & Parkins (1985), 0.025 A U, and keep the larger of the two.
 *
 * Plain data, no DOM (runs in workers and tests). Angles: degrees, azimuth clockwise from north
 * (true north), the direction an outward normal points to; wind direction: where the wind comes from.
 */

const G = 9.81;
const R_AIR = 287.055;

// ------------------------------------------------------------------ wind

/** Terrain of the site: power-law exponent and boundary-layer thickness (m), EnergyPlus Building "Terrain". */
export const TERRAINS = {
  country: { exp: 0.14, delta: 270 },
  suburbs: { exp: 0.22, delta: 370 },
  city: { exp: 0.33, delta: 460 },
  ocean: { exp: 0.10, delta: 210 },
} as const;
export type Terrain = keyof typeof TERRAINS;

/** The weather station: wind measured at 10 m over open country (EnergyPlus Site:WeatherStation defaults). */
export const MET = { height: 10, exp: 0.14, delta: 270 } as const;

/** Wind speed at height z (m) above the ground from the file's wind at the station. */
export function windAt(uMet: number, z: number, terrain: Terrain): number {
  if (!(z > 0)) return 0;
  const t = TERRAINS[terrain];
  return uMet * (MET.delta / MET.height) ** MET.exp * (z / t.delta) ** t.exp;
}

// ------------------------------------------------------------------ wind-pressure coefficients

/** Akins et al. (1979) surface-averaged Cp of high-rise walls: rows side ratio 0.25, 1, 4; columns incidence 0, 30, …, 330°. */
const CP_HIGH_WALL = [
  [0.60, 0.54, 0.23, -0.25, -0.61, -0.55, -0.51, -0.55, -0.61, -0.25, 0.23, 0.54],
  [0.60, 0.48, 0.04, -0.56, -0.56, -0.42, -0.37, -0.42, -0.56, -0.56, 0.04, 0.48],
  [0.60, 0.44, -0.26, -0.70, -0.53, -0.32, -0.22, -0.32, -0.53, -0.70, -0.26, 0.44],
];
/** Akins et al. (1979) roofs (low- and high-rise): rows side ratio 0.25, 0.5, 1. */
const CP_ROOF = [
  [-0.28, -0.69, -0.72, -0.76, -0.72, -0.69, -0.28, -0.69, -0.72, -0.76, -0.72, -0.69],
  [-0.47, -0.52, -0.70, -0.76, -0.70, -0.52, -0.47, -0.52, -0.70, -0.76, -0.70, -0.52],
  [-0.70, -0.55, -0.55, -0.70, -0.55, -0.55, -0.70, -0.55, -0.55, -0.70, -0.55, -0.55],
];

/** Swami & Chandra (1988): surface-averaged Cp of a low-rise wall at incidence θ (rad), G = ln(side ratio). */
export function swamiChandra(theta: number, G: number): number {
  const c = Math.cos(theta / 2), s = Math.sin(theta / 2);
  return 0.6 * Math.log(1.248 - 0.703 * s - 1.175 * Math.sin(theta) ** 2 + 0.131 * Math.sin(2 * theta * G) ** 3 + 0.769 * c + 0.07 * (G * s) ** 2 + 0.717 * c ** 2);
}

export type BuildingType = "lowRise" | "highRise";

/**
 * The block the coefficients belong to: the azimuth of its long axis (deg) and the ratio of its
 * short to its long plan width (0 < ratio ≤ 1). Façade 1 faces the long-axis azimuth (a short side),
 * 2, 3, 4 follow at 90° steps clockwise; 5 is the roof.
 */
export interface Block { type: BuildingType; azimuth: number; aspect: number }

/** Outward azimuth of façades 1–4. */
export const facadeAzimuth = (b: Block, f: number) => (((b.azimuth + 90 * (f - 1)) % 360) + 360) % 360;

/** Façade of a surface: the roof (5) when tilted less than 45° from horizontal, else the façade nearest its outward azimuth. */
export function facadeOf(b: Block, azimuth: number, tilt: number): number {
  if (tilt < 45) return 5;
  let best = 1, bd = Infinity;
  for (let f = 1; f <= 4; f++) {
    let d = Math.abs(azimuth - facadeAzimuth(b, f)) % 360;
    if (d > 180) d = 360 - d;
    if (d < bd - 1e-9) { bd = d; best = f; }
  }
  return best;
}

/** Cp of a façade at wind directions 0, 30, …, 360° (13 values, the last equal to the first). */
export function cpTable(b: Block, f: number): Float64Array {
  let sideRatio = f === 2 || f === 4 ? 1 / b.aspect : b.aspect;
  if (b.type === "highRise" && f !== 5) sideRatio = 1 / sideRatio;
  const G = Math.log(sideRatio);
  const out = new Float64Array(13);
  const fa = f === 5 ? facadeAzimuth(b, 2) : facadeAzimuth(b, f);
  for (let k = 0; k < 12; k++) {
    let inc = Math.abs(30 * k - fa);
    if (inc > 180) inc = 360 - inc;
    const ia = Math.floor(inc / 30), wa = 1 - (inc % 30) / 30;
    const col = (row: number[]) => wa * row[ia] + (1 - wa) * row[Math.min(11, ia + 1)];
    if (f <= 4 && b.type === "lowRise") out[k] = swamiChandra((inc * Math.PI) / 180, G);
    else if (f <= 4) {
      const sr = Math.min(Math.max(sideRatio, 0.25), 4);
      const [i, w] = sr < 1 ? [0, (1 - sr) / 0.75] : [1, (4 - sr) / 3];
      out[k] = w * col(CP_HIGH_WALL[i]) + (1 - w) * col(CP_HIGH_WALL[i + 1]);
    } else {
      const sr = Math.min(Math.max(sideRatio, 0.25), 1);
      const [i, w] = sr < 0.5 ? [0, (0.5 - sr) / 0.25] : [1, (1 - sr) / 0.5];
      out[k] = w * col(CP_ROOF[i]) + (1 - w) * col(CP_ROOF[i + 1]);
    }
  }
  out[12] = out[0];
  return out;
}

/** Cp from a façade's table at a wind direction (deg), linear between the 30° points. */
export function cpAt(table: Float64Array, windDir: number): number {
  const a = ((windDir % 360) + 360) % 360;
  const i = Math.min(11, Math.floor(a / 30)), f = (a - 30 * i) / 30;
  return table[i] + f * (table[i + 1] - table[i]);
}

// ------------------------------------------------------------------ flow

/** An opening as the flow model sees it. */
export interface Opening {
  /** Open area (m²): the aperture's area × its open fraction. */
  area: number;
  /** Bottom and top of the open part above the ground (m); equal for a horizontal opening. */
  z0: number;
  z1: number;
  /** Façade (1–5 of the block) and its outward azimuth. */
  facade: number;
  azimuth: number;
}

export interface HourState {
  /** Outdoor and indoor air temperature (°C). */
  tOut: number;
  tIn: number;
  /** Wind speed at the station (m/s) and its direction (deg from north, where it comes from). */
  wind: number;
  windDir: number;
  /** Air pressure (Pa); 101 325 when absent. */
  pressure?: number;
}

export interface FlowSetup {
  block: Block;
  terrain: Terrain;
  /** Discharge coefficient of the openings. */
  cd: number;
  /** Cp tables of façades 1–5 (index 0 unused). */
  tables: Float64Array[];
}

/** Discharge coefficient of a sharp-edged opening (BS 5925, CIBSE AM10). */
export const CD_OPENING = 0.6;

export function flowSetup(block: Block, terrain: Terrain, cd = CD_OPENING): FlowSetup {
  return { block, terrain, cd, tables: [new Float64Array(13), ...[1, 2, 3, 4, 5].map((f) => cpTable(block, f))] };
}

/**
 * Mass flow (kg/s, positive inwards) through an opening of width w from z0 to z1 where the pressure
 * difference outside − inside is a − b z: ∫ C_d w √(2 ρ_up |a − b z|) dz, ρ_up = ρo inwards, ρi outwards.
 */
function openingFlow(cd: number, w: number, z0: number, z1: number, a: number, b: number, rhoO: number, rhoI: number): number {
  const part = (za: number, zb: number) => {
    // Within [za, zb] u keeps one sign.
    const ua = a - b * za, ub = a - b * zb, mid = (ua + ub) / 2;
    const rho = mid >= 0 ? rhoO : rhoI;
    const k = cd * w * Math.sqrt(2 * rho);
    if (Math.abs(b) < 1e-12 || Math.abs(ua - ub) < 1e-12 * (Math.abs(ua) + Math.abs(ub) + 1e-30)) return k * Math.sign(mid) * Math.sqrt(Math.abs(mid)) * (zb - za);
    // ∫ sign(u) √|u| dz with u = a − b z (one sign of u over the part): F(u) = −(2/3)|u|^{3/2} / b.
    const F = (u: number) => (-(2 / 3) * Math.abs(u) ** 1.5) / b;
    return k * (F(ub) - F(ua));
  };
  if (z1 - z0 < 1e-6) {
    // Horizontal opening: the whole area at one height.
    const u = a - b * z0;
    return cd * w * Math.sign(u) * Math.sqrt(2 * (u >= 0 ? rhoO : rhoI) * Math.abs(u));
  }
  if (Math.abs(b) > 1e-12) {
    const zn = a / b; // neutral level
    if (zn > z0 && zn < z1) return part(z0, zn) + part(zn, z1);
  }
  return part(z0, z1);
}

export interface HourFlow {
  /** Air entering the room (m³/s at outdoor density). */
  inflow: number;
  /** Of it, by the pressure model (wind and stack) and by single-sided wind turbulence (m³/s). */
  driven: number;
  turbulence: number;
  /** The indoor pressure at floor level (z = 0) over the outdoor static pressure there (Pa). */
  pIn: number;
}

/** Air density (kg/m³) of dry air at a temperature (°C) and pressure (Pa). */
export const airDensity = (t: number, p = 101325) => p / (R_AIR * (t + 273.15));

/**
 * One hour of one room. `singleSided`: all openings face one façade (no cross flow), so the
 * wind-turbulence flow is added as the larger of the two.
 */
export function hourFlow(s: FlowSetup, openings: Opening[], h: HourState, singleSided: boolean): HourFlow {
  if (!openings.length) return { inflow: 0, driven: 0, turbulence: 0, pIn: 0 };
  const p = h.pressure ?? 101325;
  const rhoO = airDensity(h.tOut, p), rhoI = airDensity(h.tIn, p);
  const b = (rhoO - rhoI) * G;
  const n = openings.length;
  const pw = new Float64Array(n), w = new Float64Array(n);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    const o = openings[i];
    const zRef = o.z1 > o.z0 ? (o.z0 + o.z1) / 2 : o.z0;
    const u = windAt(h.wind, zRef, s.terrain);
    pw[i] = cpAt(s.tables[o.facade], h.windDir) * 0.5 * rhoO * u * u;
    w[i] = o.z1 - o.z0 > 1e-6 ? o.area / (o.z1 - o.z0) : o.area;
    for (const z of [o.z0, o.z1]) { lo = Math.min(lo, pw[i] - b * z); hi = Math.max(hi, pw[i] - b * z); }
  }
  const net = (pin: number) => {
    let m = 0;
    for (let i = 0; i < n; i++) m += openingFlow(s.cd, w[i], openings[i].z0, openings[i].z1, pw[i] - pin, b, rhoO, rhoI);
    return m;
  };
  // net() falls as p_in rises: all air enters below lo, all leaves above hi. Root by the Illinois
  // variant of regula falsi (keeps the bracket, converges superlinearly), with a bisection step
  // whenever it stalls.
  if (!Number.isFinite(lo + hi)) return { inflow: NaN, driven: NaN, turbulence: NaN, pIn: NaN }; // a missing input
  let a = lo - 1, c = hi + 1, fa = net(a), fc = net(c), side = 0;
  const scale = Math.max(Math.abs(fa), Math.abs(fc));
  let pin = (a + c) / 2;
  for (let it = 0; it < 200; it++) {
    const width = c - a;
    let m = fa === fc ? (a + c) / 2 : (a * fc - c * fa) / (fc - fa);
    if (!(m > a && m < c)) m = (a + c) / 2;
    const fm = net(m);
    pin = m;
    if (fm === 0 || Math.abs(fm) < 1e-13 * scale || width < 1e-14 * (1 + Math.abs(a) + Math.abs(c))) break;
    if (fm > 0) { a = m; fa = fm; if (side === 1) fc /= 2; side = 1; }
    else { c = m; fc = fm; if (side === -1) fa /= 2; side = -1; }
    if (c - a > 0.5 * width && it % 4 === 3) {
      // Slow shrink: bisect once.
      const b2 = (a + c) / 2, fb = net(b2);
      if (fb > 0) { a = b2; fa = fb; } else { c = b2; fc = fb; }
      side = 0;
    }
  }
  let inMass = 0;
  for (let i = 0; i < n; i++) {
    const o = openings[i];
    // Inflow of an opening: the inward part of its flow (both parts when the neutral level is inside).
    const A = pw[i] - pin;
    if (Math.abs(b) > 1e-12) {
      const zn = A / b;
      if (zn > o.z0 && zn < o.z1) {
        const lower = openingFlow(s.cd, w[i], o.z0, zn, A, b, rhoO, rhoI), upper = openingFlow(s.cd, w[i], zn, o.z1, A, b, rhoO, rhoI);
        inMass += Math.max(0, lower) + Math.max(0, upper);
        continue;
      }
    }
    inMass += Math.max(0, openingFlow(s.cd, w[i], o.z0, o.z1, A, b, rhoO, rhoI));
  }
  const driven = inMass / rhoO;
  let turbulence = 0;
  if (singleSided) {
    let area = 0, zTop = 0;
    for (const o of openings) { area += o.area; zTop = Math.max(zTop, o.z1); }
    turbulence = WARREN * area * windAt(h.wind, Math.max(zTop, 0.1), s.terrain);
  }
  return { inflow: Math.max(driven, turbulence), driven, turbulence, pIn: pin };
}

/** Warren & Parkins (1985) single-sided wind-turbulence coefficient (CIBSE AM10: Q = 0.025 A U). */
export const WARREN = 0.025;
