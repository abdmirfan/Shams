/**
 * Givoni building bioclimatic chart, hot developing countries.
 *
 * Primary source: B. Givoni, "Comfort, climate analysis and building design
 * guidelines", Energy and Buildings 18 (1992) 11-23 (cited below as G92 and
 * its section numbers). G92 gives two sets of limits: for people in developed
 * countries and for acclimatised people in hot developing countries. Noor
 * uses the developing-country set, which fits Iraq.
 *
 * G92 states some boundaries in the text and draws others only in its
 * figures. Where the text has no number we say which other source or
 * assumption we used:
 *  - Lamberts, Dutra and Pereira, "Eficiência Energética na Arquitetura",
 *    3rd ed. (2014): tabulates Givoni's 1992 developing-country chart as used
 *    in Brazil (ABNT NBR 15220-3). Cited as LDP14.
 *  - Other versions exist (Milne and Givoni 1979, used by Climate
 *    Consultant; Givoni 1969). Where they disagree with G92 we follow G92.
 *
 * Zones are polygons in (dry bulb °C, humidity ratio g/kg) space, drawn at the
 * pressure passed in (the charts pass the climate file's mean station pressure;
 * the default is standard pressure). Every polygon is also limited by the saturation curve
 * (RH ≤ 100 %), so its upper-left corner may lie above saturation on paper.
 *
 * Hours: a point may sit in several strategy zones (they overlap). The
 * table reports, for each strategy, the hours it covers that are NOT already
 * comfortable, plus the hours covered by any selected strategy.
 */
import { P_STD, satW, wFromWetBulb } from "./psychro";

export type GivoniZoneId = "comfort" | "ventilation" | "mass" | "massNight" | "evapDirect" | "evapIndirect" | "passiveSolar";
export const GIVONI_ZONES: GivoniZoneId[] = ["comfort", "ventilation", "mass", "massNight", "evapDirect", "evapIndirect", "passiveSolar"];

/** Shape shared by the comfort zone and the cooling zones that extend it. */
export const GIVONI_LIMITS = {
  // Comfort, still air. G92 §4.3: developed countries 18-25 °C (winter) and
  // 20-27 °C (summer); "elevations of 2 °C in the upper temperature limit and
  // 2 g/kg in the upper vapor content" for hot developing countries. So
  // winter 18-27, summer 20-29; the zone drawn is their union, 18-29 °C
  // (as LDP14). The 20 °C summer lower limit is not drawn as a line of its own; it
  // only bounds the natural-ventilation zone on the left above the comfort zone.
  comfortTmin: 18,
  comfortTminSummer: 20,
  comfortTmax: 29,
  // G92 §4.3: the upper temperature limits apply "below a vapor content of
  // 10 and 12 g/kg" (developed / hot developing countries).
  comfortWbreak: 12,
  // G92 §4.3: upper humidity limit 15 g/kg, +2 g/kg for developing countries.
  comfortWmax: 17,
  // G92 §4.3 only says that above the break "the upper temperature limit
  // decreases progressively". ASSUMPTION (ours): a straight line falling 2 K
  // over the 5 g/kg from the break to the humidity limit, i.e. 29 °C at
  // 12 g/kg to 27 °C at 17 g/kg. The same slope (0.4 K per g/kg) is used for
  // the cooling zones below, as G92 §4.6.1 says their limits also fall "with
  // higher humidity".
  slope: 0.4,
  // Lower humidity limit. G92's building chart states none; G92 §1.1 quotes
  // the ASHRAE comfort zone's 4 g/kg, and LDP14 also uses 4 g/kg.
  comfortWmin: 4,
  // Comfort ventilation, indoor air speed about 2 m/s. G92 §4.5/§5.1: the
  // upper limit "would be higher, at 32 °C" for hot developing countries.
  ventTmax: 32,
  // Upper humidity of the ventilation zone: G92 shows it only in Fig. 4.
  // LDP14: 20.5 g/kg.
  ventWmax: 20.5,
  // High mass, closed day and night. G92 §5.2: indoor max ≈ outdoor mean
  // + 1.5 + 0.075 × outdoor swing. For the indoor max to stay at the 29 °C
  // comfort limit with a desert diurnal swing of 15 K (G92 §4.6: 15-20 K),
  // the outdoor mean may be 27.5 − 0.075·15 = 26.4 °C, i.e. an outdoor
  // maximum of 26.4 + 7.5 ≈ 34 °C. DERIVED (ours) from G92's equation.
  massTmax: 34,
  // High mass with night ventilation. G92 §4.6.1: applicable "where the
  // maximum temperature is below about 36 °C".
  massNightTmax: 36,
  // Direct evaporative cooling. G92 §4.7.1, hot dry developing countries:
  // "24 °C (WBT) and 44 °C (DBT)".
  evapWbMax: 24,
  evapTmax: 44,
  // Indirect evaporative cooling (roof ponds). G92 §4.7.2: for developing
  // countries the limits "are also a maximum WBT of 24 °C and a maximum DBT
  // of 44 °C" — the same as direct cooling. They differ only in that an
  // indirect system does not humidify, so it gives nothing for dry air at
  // comfortable temperatures (left of 29 °C).
  // Passive solar heating. G92 gives no numbers (Figs. 8-9 only). LDP14:
  // passive solar heating 10.5-14 °C and thermal mass + solar 14-20 °C; we
  // use 10.5 °C up to the comfort zone's 18 °C (LDP14's 18-20 °C overlap
  // with comfort is left to the comfort zone).
  solarTmin: 10.5,
} as const;

export type Pt = [number, number]; // [dry bulb °C, humidity ratio g/kg]

const L = GIVONI_LIMITS;
/** The comfort zone's right edge, shared by the cooling zones (top to bottom). */
const COMFORT_RIGHT: Pt[] = [[L.comfortTmax - L.slope * (L.comfortWmax - L.comfortWbreak), L.comfortWmax], [L.comfortTmax, L.comfortWbreak]];

/** Points along a constant wet-bulb line from dry bulb t0 down to where it reaches humidity w1 (g/kg). */
function wetBulbLine(wb: number, t0: number, w1: number, p: number): Pt[] {
  const pts: Pt[] = [];
  let t = t0;
  for (; t > wb; t -= 0.5) {
    const w = wFromWetBulb(t, wb, p) * 1000;
    if (w >= w1) break;
    pts.push([t, w]);
  }
  // Exact end point at w1, by bisection on t.
  let lo = wb, hi = t0;
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2;
    if (wFromWetBulb(mid, wb, p) * 1000 > w1) lo = mid; else hi = mid;
  }
  pts.push([(lo + hi) / 2, w1]);
  return pts;
}

const cache = new Map<number, Record<GivoniZoneId, Pt[]>>();

/** Zone polygons (°C, g/kg) at a pressure (default standard). */
export function givoniPolygons(p = P_STD): Record<GivoniZoneId, Pt[]> {
  const key = Math.round(p);
  const hit = cache.get(key);
  if (hit) return hit;
  const s = L.slope;
  const edge = (tmax: number): Pt[] => [[tmax, 0], [tmax, L.comfortWbreak], [tmax - s * (L.comfortWmax - L.comfortWbreak), L.comfortWmax]];
  const wb = wetBulbLine(L.evapWbMax, L.evapTmax, L.comfortWmax, p);
  const polys: Record<GivoniZoneId, Pt[]> = {
    comfort: [[L.comfortTmin, L.comfortWmin], [L.comfortTmax, L.comfortWmin], ...COMFORT_RIGHT.slice().reverse(), [L.comfortTmin, L.comfortWmax]],
    ventilation: [
      [L.comfortTmax, L.comfortWmin], [L.ventTmax, L.comfortWmin], [L.ventTmax, L.comfortWbreak],
      [L.ventTmax - s * (L.ventWmax - L.comfortWbreak), L.ventWmax], [L.comfortTminSummer, L.ventWmax], [L.comfortTminSummer, L.comfortWmax],
      ...COMFORT_RIGHT,
    ],
    mass: [[L.comfortTmax, 0], ...edge(L.massTmax), ...COMFORT_RIGHT],
    massNight: [[L.comfortTmax, 0], ...edge(L.massNightTmax), ...COMFORT_RIGHT],
    evapDirect: [[L.comfortTmin, 0], [L.evapTmax, 0], ...wb, [L.comfortTmin, L.comfortWmax]],
    evapIndirect: [[L.comfortTmax, 0], [L.evapTmax, 0], ...wb, ...COMFORT_RIGHT],
    passiveSolar: [[L.solarTmin, 0], [L.comfortTmin, 0], [L.comfortTmin, L.comfortWmax], [L.solarTmin, L.comfortWmax]],
  };
  cache.set(key, polys);
  return polys;
}

export function pointInPolygon(x: number, y: number, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Zones containing a state point (dry bulb °C, humidity ratio kg/kg). */
export function givoniZonesAt(t: number, w: number, p = P_STD): GivoniZoneId[] {
  const wg = w * 1000;
  if (wg > satW(t, p) * 1000 * 1.0001 + 1e-9) return [];
  const polys = givoniPolygons(p);
  return GIVONI_ZONES.filter((z) => pointInPolygon(t, wg, polys[z]));
}

export type GivoniOutside = "heating" | "cooling" | "dry";
export interface GivoniHours {
  total: number;
  /** Hours in the comfort zone. */
  comfort: number;
  /** Per strategy: hours it covers outside the comfort zone. */
  strategy: Record<Exclude<GivoniZoneId, "comfort">, number>;
  /** Hours comfortable or covered by at least one selected strategy. */
  covered: number;
  /** Not covered: too cold (conventional heating), too hot or humid (conventional cooling / dehumidification), too dry. */
  outside: Record<GivoniOutside, number>;
}

/** Mask value of an hour with no valid state (skipped by the counts). */
const NO_STATE = 0xff;

/**
 * The zones of every hour, once: bit k set when the hour lies in GIVONI_ZONES[k] (0 above
 * saturation; NO_STATE when T or W is not a number). This is the expensive part (seven polygon
 * tests per hour, ~40-60 ms a year); the counts below are a cheap loop over it, so the chart
 * computes this once per climate file and pressure (psychro.ts) and reuses it (review S9).
 */
export function givoniZoneMask(t: ArrayLike<number>, w: ArrayLike<number>, p = P_STD): Uint8Array {
  const polys = givoniPolygons(p);
  const out = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) {
    const ti = t[i], wi = w[i];
    if (!Number.isFinite(ti) || !Number.isFinite(wi)) { out[i] = NO_STATE; continue; }
    const wg = wi * 1000;
    if (wg > satW(ti, p) * 1000 * 1.0001 + 1e-9) continue;
    let m = 0;
    for (let k = 0; k < GIVONI_ZONES.length; k++) if (pointInPolygon(ti, wg, polys[GIVONI_ZONES[k]])) m |= 1 << k;
    out[i] = m;
  }
  return out;
}

/**
 * Count hours per zone from a zone mask (givoniZoneMask). `t`, `w` are the same hours (for the
 * outside classification); `include` optionally selects hours (1 = counted). Under 1 ms a year.
 */
export function givoniHoursFromMask(mask: Uint8Array, t: ArrayLike<number>, w: ArrayLike<number>, enabled: Iterable<GivoniZoneId> = GIVONI_ZONES, include?: ArrayLike<number | boolean>): GivoniHours {
  let onBits = 0;
  for (const z of enabled) onBits |= 1 << GIVONI_ZONES.indexOf(z);
  const comfortBit = 1 << GIVONI_ZONES.indexOf("comfort");
  const res: GivoniHours = {
    total: 0, comfort: 0, covered: 0,
    strategy: { ventilation: 0, mass: 0, massNight: 0, evapDirect: 0, evapIndirect: 0, passiveSolar: 0 },
    outside: { heating: 0, cooling: 0, dry: 0 },
  };
  for (let i = 0; i < mask.length; i++) {
    if (include && !include[i]) continue;
    const m = mask[i];
    if (m === NO_STATE) continue;
    res.total++;
    if (m & comfortBit) { res.comfort++; res.covered++; continue; }
    for (let k = 0; k < GIVONI_ZONES.length; k++) if (m & (1 << k)) res.strategy[GIVONI_ZONES[k] as Exclude<GivoniZoneId, "comfort">]++;
    if (m & onBits) { res.covered++; continue; }
    const wg = w[i] * 1000;
    if (t[i] < L.comfortTmin) res.outside.heating++;
    else if (t[i] > L.comfortTmax - L.slope * Math.max(0, wg - L.comfortWbreak) || wg > L.comfortWmax) res.outside.cooling++;
    else res.outside.dry++;
  }
  return res;
}

/**
 * Count hours per zone. `points` are (dry bulb °C, humidity ratio kg/kg)
 * pairs; `enabled` the strategies that count towards "covered".
 * (One pass; for repeated counts of the same hours use givoniZoneMask once + givoniHoursFromMask.)
 */
export function givoniHours(t: ArrayLike<number>, w: ArrayLike<number>, enabled: Iterable<GivoniZoneId> = GIVONI_ZONES, p = P_STD): GivoniHours {
  return givoniHoursFromMask(givoniZoneMask(t, w, p), t, w, enabled);
}
