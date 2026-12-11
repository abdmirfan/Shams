/**
 * Photovoltaic and solar-thermal collector models: the per-hour physics behind
 * Noor's PV yield and solar hot-water potential. Pure functions, no geometry.
 *
 * Chain per hour (all public, peer-reviewed or NREL-published methods; own code):
 * 1. Plane-of-array irradiance, split into what reaches the cells after
 *    reflection at the cover (effective) and the total before it (global).
 *    Computed elsewhere (pvgrid.ts) from the sky, the sun and the shading.
 * 2. Reflection at the cover: the physical incidence-angle modifier of
 *    De Soto, Klein and Beckman (2006), with an optional anti-reflective
 *    coating layer (Fresnel equations at both interfaces, Bouguer absorption
 *    in 2 mm of glass with K = 4 /m). Applied per sky patch, so diffuse light
 *    gets the angle it really arrives at.
 * 3. Cell temperature: the NOCT model of NREL's System Advisor Model
 *    (Gilman et al. 2018, NREL/TP-6A20-67399, section 10.6), the model PVWatts
 *    version 8 uses, with T_NOCT 45 °C for open racks and 49 °C for
 *    roof-mounted / flush modules (PVWatts v8 documentation), chosen per cell.
 *    Wind from the climate file (10 m) scaled to array height above the model's
 *    lowest point: x0.51 for one storey or lower, x0.61 for two or higher.
 * 4. DC power: the PVWatts DC model (Dobos 2014, NREL/TP-6A20-62641):
 *    P = G_eff / 1000 x P_dc0 x (1 + gamma (T_cell - 25 °C)).
 * 5. System losses: the PVWatts multiplicative loss list (Dobos 2014), with
 *    soiling from Baghdad field measurements (Saidan et al. 2016) instead of
 *    PVWatts' 2 %, and shading set to 0 because Noor traces the shading.
 * 6. Inverter: the PVWatts part-load curve and clipping at the AC rating
 *    (P_ac0 = kWp / DC-AC ratio; DC rating P_ac0 / 0.96).
 *
 * Module types are PVWatts v8's (SAM help, "PVWatts"): standard 19 %,
 * -0.37 %/°C; premium 21 %, -0.35 %/°C; thin film 18 %, -0.32 %/°C; all
 * with an anti-reflective cover.
 */

export type ModuleType = "standard" | "premium" | "thinFilm";
export type Mounting = "openRack" | "roofMount";

export interface ModuleSpec {
  /** Efficiency at STC (1000 W/m2, 25 °C). */
  efficiency: number;
  /** Temperature coefficient of power, 1/°C (negative). */
  gamma: number;
  /** Refractive index of the anti-reflective coating; undefined = plain glass. */
  arIndex?: number;
}

/** PVWatts v8 module types. AR index 1.29: the typical effective index of a porous-silica AR coating (pvlib, iam.physical). */
export const MODULES: Record<ModuleType, ModuleSpec> = {
  standard: { efficiency: 0.19, gamma: -0.0037, arIndex: 1.29 },
  premium: { efficiency: 0.21, gamma: -0.0035, arIndex: 1.29 },
  thinFilm: { efficiency: 0.18, gamma: -0.0032, arIndex: 1.29 },
};

/** PVWatts v8 nominal operating cell temperatures, °C. */
export const T_NOCT: Record<Mounting, number> = { openRack: 45, roofMount: 49 };

// ---------------------------------------------------------------- reflection

const GLASS_N = 1.526; // De Soto et al. 2006
const GLASS_K = 4; // 1/m, "water white" glass
const GLASS_L = 0.002; // m

/**
 * Physical incidence-angle modifier (transmittance at angle theta relative to
 * normal incidence) of a glass cover, optionally AR-coated. cosTheta = cos of
 * the angle between the ray and the module normal (<= 0 gives 0).
 */
export function iamPhysical(cosTheta: number, arIndex?: number, n = GLASS_N, K = GLASS_K, L = GLASS_L): number {
  if (!(cosTheta > 0)) return 0;
  const n1 = 1, n3 = n;
  const n2 = arIndex !== undefined && Math.abs(arIndex - 1) > 1e-12 ? arIndex : n;
  const cos1 = Math.min(1, cosTheta);
  const sin1 = Math.sqrt(Math.max(0, 1 - cos1 * cos1));
  // first interface (air -> coating or glass)
  const sin2 = (n1 / n2) * sin1;
  const cos2 = Math.sqrt(Math.max(0, 1 - sin2 * sin2));
  const r12s = sq((n1 * cos1 - n2 * cos2) / (n1 * cos1 + n2 * cos2));
  const r12p = sq((n1 * cos2 - n2 * cos1) / (n1 * cos2 + n2 * cos1));
  const r120 = sq((n1 - n2) / (n1 + n2));
  let ts = 1 - r12s, tp = 1 - r12p, t0 = 1 - r120;
  let cosGlass = cos2;
  if (Math.abs(n3 - n2) > 1e-12) {
    // second interface (coating -> glass), with multiple reflections inside the coating
    const sin3 = (n2 / n3) * sin2;
    const cos3 = Math.sqrt(Math.max(0, 1 - sin3 * sin3));
    const r23s = sq((n2 * cos2 - n3 * cos3) / (n2 * cos2 + n3 * cos3));
    const r23p = sq((n2 * cos3 - n3 * cos2) / (n2 * cos3 + n3 * cos2));
    const r230 = sq((n2 - n3) / (n2 + n3));
    ts *= (1 - r23s) / (1 - r23s * r12s);
    tp *= (1 - r23p) / (1 - r23p * r12p);
    t0 *= (1 - r230) / (1 - r230 * r120);
    cosGlass = cos3;
  }
  // absorption along the slanted path through the glass
  const att = Math.exp((-K * L) / cosGlass);
  ts *= att;
  tp *= att;
  t0 *= Math.exp(-K * L);
  return (ts + tp) / 2 / t0;
}

function sq(x: number): number {
  return x * x;
}

// ---------------------------------------------------------------- temperature

/**
 * Height above ground (m) from which the array counts as "two stories or
 * higher" for the wind factor. SAM / pvlib noct_sam: array height 1 = "one story
 * building height or lower", 2 = "two stories or higher"; one story is about 3 m,
 * two about 6 m. The class changes at 5 m so that an ordinary one-storey roof
 * (floor-to-roof 3.5-4.5 m with the parapet) stays in the one-storey class.
 */
export const WIND_TWO_STORY_M = 5;

/** Wind speed factor from the 10 m climate-file wind to the array (SAM): 0.51 for one storey or lower, 0.61 for two or higher. */
export function windFactor(heightAboveGround: number): number {
  return heightAboveGround > WIND_TWO_STORY_M ? 0.61 : 0.51;
}

/**
 * Cell temperature rise per W/m2 of plane-of-array (global, before reflection)
 * irradiance, SAM NOCT model: T_cell = T_air + G x k, with
 * k = (T_NOCT - 20) / 800 x (1 - eta / tau_alpha) x 9.5 / (5.7 + 3.8 v_array).
 */
export function noctRisePerWm2(tNoct: number, efficiency: number, windArray: number, tauAlpha = 0.9): number {
  return ((tNoct - 20) / 800) * (1 - efficiency / tauAlpha) * (9.5 / (5.7 + 3.8 * windArray));
}

// ---------------------------------------------------------------- losses

/** PVWatts loss categories, percent. Shading is 0: Noor traces it. */
export interface Losses {
  soiling: number;
  shading: number;
  snow: number;
  mismatch: number;
  wiring: number;
  connections: number;
  lid: number;
  nameplate: number;
  age: number;
  availability: number;
}

/** PVWatts defaults (Dobos 2014), except shading (traced) and soiling (preset). */
export const PVWATTS_LOSSES: Losses = { soiling: 2, shading: 3, snow: 0, mismatch: 2, wiring: 2, connections: 0.5, lid: 1.5, nameplate: 1, age: 0, availability: 3 };

export type SoilingPreset = "daily" | "weekly" | "monthly" | "pvwatts";

/**
 * Mean soiling loss (%) for a cleaning interval, from the Baghdad field test of
 * Saidan et al. (2016, Renewable Energy 92): efficiency losses of 6.24 % after
 * 1 day, 11.8 % after 1 week and 18.74 % after 1 month without cleaning. The
 * mean over a cleaning cycle is the time average of that curve, linear
 * between the measured points from 0 % just after cleaning:
 *   daily   = 6.24 / 2                                         = 3.1 %
 *   weekly  = (6.24/2 x 1 + (6.24+11.8)/2 x 6) / 7             = 8.2 %
 *   monthly = (3.12 + 54.12 + (11.8+18.74)/2 x 23) / 30        = 13.6 %
 * "pvwatts" = PVWatts' 2 % (frequent rain or cleaning; not typical of Iraq).
 */
export function soilingLoss(p: SoilingPreset): number {
  const d1 = 6.24, d7 = 11.8, d30 = 18.74;
  switch (p) {
    case "daily": return d1 / 2;
    case "weekly": return (d1 / 2 + ((d1 + d7) / 2) * 6) / 7;
    case "monthly": return (d1 / 2 + ((d1 + d7) / 2) * 6 + ((d7 + d30) / 2) * 23) / 30;
    case "pvwatts": return 2;
  }
}

/** Total loss fraction: 1 - product(1 - L_i / 100) (PVWatts). */
export function totalLoss(l: Losses): number {
  let keep = 1;
  for (const v of Object.values(l)) keep *= 1 - v / 100;
  return 1 - keep;
}

// ---------------------------------------------------------------- inverter

/** PVWatts inverter defaults (Dobos 2014). */
export const INVERTER = { nominal: 0.96, reference: 0.9637, dcAcRatio: 1.2 };

/** Inverter DC rating P_dc0 = P_ac0 / eta_nom, with P_ac0 = array kWp / DC-AC ratio (Dobos 2014). */
export function inverterDcRating(kWp: number, dcAcRatio: number, nominal = INVERTER.nominal): number {
  return kWp / dcAcRatio / nominal;
}

/**
 * AC power from DC power (same unit as pdc0) with the PVWatts part-load curve
 * eta = eta_nom / eta_ref x (-0.0162 z - 0.0059 / z + 0.9858), z = P_dc / P_dc0,
 * clipped at eta_nom x P_dc0. P_dc0 is the inverter's DC rating, P_ac0 / eta_nom, with
 * the AC nameplate P_ac0 = array kWp / DC-AC ratio (PVWatts, Dobos 2014; pvlib
 * inverter.pvwatts): see `inverterDcRating`.
 */
export function inverterAc(pdc: number, pdc0: number, nominal = INVERTER.nominal, reference = INVERTER.reference): number {
  if (!(pdc > 0) || !(pdc0 > 0)) return 0;
  const z = pdc / pdc0;
  const eta = (nominal / reference) * (-0.0162 * z - 0.0059 / z + 0.9858);
  return Math.max(0, Math.min(nominal * pdc0, eta * pdc));
}

// ---------------------------------------------------------------- solar thermal

/**
 * Solar collector (ISO 9806 / EN 12975 quasi-steady-state, simplified to the
 * hemispherical efficiency curve): eta = eta0 - a1 dT / G - a2 dT^2 / G,
 * dT = mean fluid temperature - air temperature, G = plane-of-array global
 * irradiance (W/m2). Useful heat per m2 of aperture = max(0, eta x G).
 * Beam incidence losses use the effective irradiance in place of G in the
 * eta0 term (eta0 x G_eff), as the collector's b0 curve would. Dust on the
 * cover lowers its transmittance (Hegazy 2001, Renewable Energy 22), so the
 * soiling fraction s multiplies the optical term only: q = eta0 (1 - s) G_eff
 * - a1 dT - a2 dT^2; the heat-loss terms do not shrink with dust.
 */
export interface CollectorSpec { eta0: number; a1: number; a2: number }

/** Useful heat (W per m2 aperture) of a collector for one hour. */
export function collectorHeat(c: CollectorSpec, gGlobal: number, gEff: number, tAir: number, tFluid: number, soiling = 0): number {
  if (!(gGlobal > 0)) return 0;
  const dT = tFluid - tAir;
  const q = c.eta0 * (1 - soiling) * gEff - c.a1 * dT - c.a2 * dT * dT;
  return q > 0 ? q : 0;
}

export type CollectorType = "glazedFlatPlate" | "evacuatedTube" | "unglazed";

/**
 * Typical collectors, per m2 aperture: IEA SHC Programme with ESTIF and partner
 * associations, "Converting solar thermal collector area into installed
 * capacity (m2 to kWth)", agreed Gleisdorf 2004, section 3.3.
 * Mean fluid temperature defaults: 50 °C (glazed, evacuated: domestic hot
 * water), 30 °C (unglazed: pools), as in its section 3.4.
 */
export const COLLECTORS: Record<CollectorType, CollectorSpec & { tFluid: number }> = {
  glazedFlatPlate: { eta0: 0.78, a1: 3.2, a2: 0.015, tFluid: 50 },
  evacuatedTube: { eta0: 0.76, a1: 1.2, a2: 0.008, tFluid: 50 },
  unglazed: { eta0: 0.9, a1: 20, a2: 0, tFluid: 30 },
};
