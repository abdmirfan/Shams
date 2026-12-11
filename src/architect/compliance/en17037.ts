/**
 * EN 17037:2018 daylight provision (clause 5.1, Annex A) per space, with the values printed in
 * EN 17037:2018 (whether A1:2021 changed Table A.1 or A.3 was not checked).
 *
 * Table A.1 (vertical and inclined openings), for 50 % of daylight hours:
 *   Minimum: E_T 300 lx on 50 % of the reference plane and E_TM 100 lx on 95 %
 *   Medium:  E_T 500 lx on 50 %,                     E_TM 300 lx on 95 %
 *   High:    E_T 750 lx on 50 %,                     E_TM 500 lx on 95 %
 * Table A.2 (horizontal openings, rooflights): E_T 300 / 500 / 750 lx on 95 % of the plane.
 *
 * Two ways to check (Annex B):
 *  - Daylight factor (B.3): D_T = E_T / E_v,d,med × 100 %, D_TM = E_TM / E_v,d,med × 100 %,
 *    with E_v,d,med the median diffuse horizontal illuminance over the year's daylight
 *    hours. Table A.3 lists E_v,d,med and the D values for CEN national capitals only.
 *    Baghdad (and Iraq) is not listed. The standard's own rule (B.4) is used instead:
 *    the daylight hours are the 4380 hours with the highest diffuse horizontal values of
 *    the site's climate file, E_v,d,med is their median; when the file has no diffuse
 *    illuminance, diffuse irradiance × 110 lm/W (B.4 Note 1). The nearest Table A.3
 *    capital by latitude is shown for comparison only, with the daylight-factor targets it would
 *    give as a sensitivity check: ERA5 diffuse irradiance is likely low in dusty, aerosol-laden
 *    air (ERA5 uses an aerosol climatology), which makes an ERA5-derived E_v,d,med low and the
 *    targets too strict.
 *  - Climate-based (B.2): per sensor, the fraction of daylight hours with E ≥ E_T (or
 *    E_TM); a sensor meets a target when that fraction is at least 50 %.
 */

export type Level = "high" | "medium" | "minimum";
export const LEVELS: Level[] = ["high", "medium", "minimum"];
export const TABLE_A1: Record<Level, { target: number; minimum: number }> = {
  minimum: { target: 300, minimum: 100 },
  medium: { target: 500, minimum: 300 },
  high: { target: 750, minimum: 500 },
};
/** Fplane: target on 50 %, minimum target on 95 % (vertical); horizontal openings: target on 95 %. */
export const F_PLANE_TARGET = 0.5;
export const F_PLANE_MIN = 0.95;
export const F_PLANE_HORIZONTAL = 0.95;
export const F_TIME = 0.5;
export const DAYLIGHT_HOURS = 4380;
export const LUMINOUS_EFFICACY = 110;

/** Table A.3 rows used for comparison (southern capitals; values as printed). */
export const TABLE_A3_SOUTH = [
  { city: "Nicosia", country: "Cyprus", lat: 34.88, evMed: 18100 },
  { city: "Valletta", country: "Malta", lat: 35.54, evMed: 16500 },
  { city: "Athens", country: "Greece", lat: 37.9, evMed: 19400 },
  { city: "Lisbon", country: "Portugal", lat: 38.73, evMed: 18220 },
  { city: "Ankara", country: "Turkey", lat: 40.12, evMed: 19000 },
  { city: "Madrid", country: "Spain", lat: 40.45, evMed: 16900 },
];

export function nearestTableA3(lat: number) {
  return TABLE_A3_SOUTH.reduce((a, b) => (Math.abs(b.lat - lat) < Math.abs(a.lat - lat) ? b : a));
}

export interface EvMed { lux: number; from: "illuminance" | "irradiance"; hours: number }

/** EPW "missing" codes: diffuse illuminance 999999 lux, diffuse irradiance 9999 W/m². Values at or above are rejected. */
export const EPW_MISSING_ILLUM = 999900;
export const EPW_MISSING_IRR = 9999;

/**
 * E_v,d,med from a year of hourly diffuse horizontal illuminance (lux) or, when that has no
 * usable values, diffuse horizontal irradiance (W/m²) × 110 lm/W. NaN entries and EPW missing
 * codes are skipped (the EPW parser already turns them into NaN; this is a second guard).
 */
export function evMed(dhIllum: ArrayLike<number> | null, dhi: ArrayLike<number> | null): EvMed | null {
  const use = (a: ArrayLike<number> | null, k: number, missing: number) => {
    if (!a) return null;
    const v: number[] = [];
    for (let i = 0; i < a.length; i++) if (Number.isFinite(a[i]) && a[i] >= 0 && a[i] < missing) v.push(a[i] * k);
    return v.some((x) => x > 0) ? v : null;
  };
  let from: EvMed["from"] = "illuminance";
  let v = use(dhIllum, 1, EPW_MISSING_ILLUM);
  if (!v) { v = use(dhi, LUMINOUS_EFFICACY, EPW_MISSING_IRR); from = "irradiance"; }
  if (!v || v.length < 2) return null;
  v.sort((a, b) => b - a);
  const n = Math.min(DAYLIGHT_HOURS, v.length);
  const top = v.slice(0, n);
  const lux = n % 2 ? top[(n - 1) / 2] : (top[n / 2 - 1] + top[n / 2]) / 2;
  return { lux, from, hours: n };
}

export const dfTargets = (ev: number) => Object.fromEntries(LEVELS.map((l) => [l, { target: (100 * TABLE_A1[l].target) / ev, minimum: (100 * TABLE_A1[l].minimum) / ev }])) as Record<Level, { target: number; minimum: number }>;

export interface ProvisionSpace {
  id: string;
  name: string;
  openings: "vertical" | "horizontal";
  area: ArrayLike<number>;
  /** Daylight factor per sensor, % (CIE overcast sky). */
  df?: ArrayLike<number> | null;
  /** Per sensor, fraction (0-1) of daylight hours at or above 100/300/500/750 lx. */
  fraction?: Partial<Record<100 | 300 | 500 | 750, ArrayLike<number>>> | null;
}

export interface ProvisionResult {
  id: string;
  name: string;
  method: "df" | "climate" | "none";
  openings: "vertical" | "horizontal";
  /** Best level met, or null (below minimum). */
  level: Level | null;
  /** Share of the plane meeting each target (target and minimum target) per level. */
  shares: Record<Level, { target: number; minimum: number }>;
}

function areaShare(area: ArrayLike<number>, ok: (i: number) => boolean): number {
  let a = 0, hit = 0;
  for (let i = 0; i < area.length; i++) { a += area[i]; if (ok(i)) hit += area[i]; }
  return a > 0 ? hit / a : 0;
}

/** Level achieved by one space. ev is needed for the daylight-factor method. */
export function provision(s: ProvisionSpace, ev: number | null): ProvisionResult {
  const fr = s.fraction;
  const lux = [100, 300, 500, 750] as const;
  const climate = !!fr && lux.every((l) => fr[l] && fr[l]!.length === s.area.length);
  const df = !climate && !!s.df && s.df.length === s.area.length && ev != null && ev > 0;
  const shares = {} as ProvisionResult["shares"];
  const meets = (E: number) => (i: number) => (climate ? fr![E as 100]![i] >= F_TIME : df ? s.df![i] >= (100 * E) / ev! : false);
  let level: Level | null = null;
  for (const l of [...LEVELS].reverse()) {
    const t = areaShare(s.area, meets(TABLE_A1[l].target));
    const m = areaShare(s.area, meets(TABLE_A1[l].minimum));
    shares[l] = { target: t, minimum: m };
  }
  if (climate || df) {
    for (const l of LEVELS) {
      const sh = shares[l];
      const ok = s.openings === "horizontal" ? sh.target >= F_PLANE_HORIZONTAL : sh.target >= F_PLANE_TARGET && sh.minimum >= F_PLANE_MIN;
      if (ok) { level = l; break; }
    }
  }
  return { id: s.id, name: s.name, method: climate ? "climate" : df ? "df" : "none", openings: s.openings, level, shares };
}
