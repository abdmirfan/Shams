/**
 * Future weather files by morphing a typical year (Belcher, Hacker & Powell 2005, "Constructing
 * design weather data for future climates", BSERT 26(1):49-61), with monthly change signals from
 * CMIP6 (cmip6.ts). Where the paper's per-field details were not available to us, the per-field
 * choices follow epwshiftr's "legacy" Belcher profile (Jia et al., github.com/ideas-lab-nus/epwshiftr,
 * R/backend-original-morphing.R, commit 9daaca1), as noted below.
 *
 * Per calendar month m, for every hourly record of the base file:
 *   dry bulb    T  = T0 + dT_m + a_m (T0 - <T0>_m),
 *               a_m = (dTmax_m - dTmin_m) / (<T0max>_m - <T0min>_m)
 *               (<T0max>, <T0min>: monthly means of the daily max / min of the base file)
 *   RH          RH = clamp(RH0 + dRH_m, 0, 100)                  (shift, percentage points)
 *   dew point   recomputed from the morphed T and morphed RH, as epwshiftr (dew point "derived"
 *               from morphed dry bulb and RH): Td = Td(pw), pw = RH'/100 * pws(T), with
 *               RH' = clamp(RH0' + dRH_m, 0, 100) and RH0' = 100 pws(Td0) / pws(T0), the base hour's
 *               humidity from its own T0 and Td0 (its RH column is rounded to whole percent, which
 *               at 10 % RH is up to ~1 K of dew point). pws: ASHRAE Fundamentals 2017 ch. 1 eqs. 5-6
 *               (Hyland & Wexler 1983); Td by inverting that curve (src/climate/psychro.ts
 *               dewPointFromPw); RH' floored at 0.5 %; Td <= T.
 *               A zero change gives the base Td back.
 *   pressure    P  = P0 + dPsl_m                                  (shift; sea-level change applied to
 *               station pressure, fine for |dPsl| of a few hundred Pa)
 *   GHI, DNI, DHI and the three illuminances: x r_m, r_m = rsds ratio (stretch). The diffuse
 *               fraction of each hour is kept, as epwshiftr's legacy profile ("preserve_fraction");
 *               CCWorldWeatherGen v1.9 instead recomputes diffuse with Boland-Ridley-Lauret (manual
 *               sect. 8). GHI capped at the extraterrestrial horizontal value of the record.
 *   total sky cover: N = clamp(N0 + dClt_m / 10, 0, 10) tenths (shift by the change of CMIP6 clt, as
 *               epwshiftr's legacy profile), written as whole tenths with the rounding error carried
 *               from hour to hour within the month, so the monthly mean moves by the full change.
 *   opaque sky cover: N x (O0 / N0) of the hour (the month's sum O0 / sum N0 where N0 = 0), at most N.
 *   wind speed  x w_m (sfcWind ratio)
 *   horizontal infrared: x (eps' T'^4) / (eps T^4), eps from the dew point and opaque sky
 *               cover (Clark & Allen 1978, as EnergyPlus), so the base file's own IR is kept
 *               and only its change is modelled
 * Everything else (wind direction, visibility, flags...) is copied unchanged.
 * Records that are missing in the base stay missing.
 */
import { satPressure, dewPointFromPw } from "../../climate/psychro";

export interface MonthlyDeltas {
  /** 12 values each (Jan..Dec). Differences in K / percentage points / Pa; ratios for rsds and sfcWind. */
  tas: number[]; tasmax: number[]; tasmin: number[];
  hurs: number[]; psl: number[]; rsds: number[]; sfcWind: number[];
  /** Total cloud cover change, percentage points (0-100 scale). */
  clt: number[];
}

export interface MorphLabel {
  /** e.g. "SSP2-4.5 2050s (2041-2070), 11-model screened CMIP6 ensemble mean" */
  description: string;
  /** Short suffix for the LOCATION source field and file names, e.g. "CMIP6-SSP245-2050". */
  tag: string;
  /** Licence/credit lines to add as COMMENTS. */
  credits: string[];
}

const COL = { month: 1, day: 2, hour: 3, T: 6, Td: 7, RH: 8, P: 9, extHor: 10, IR: 12, GHI: 13, DNI: 14, DHI: 15, GHIl: 16, DNIl: 17, DHIl: 18, wind: 21, total: 22, opaque: 23 } as const;
const MISSING = { T: 99.9, Td: 99.9, RH: 999, P: 999999, IR: 9999, rad: 9999, illum: 999999, wind: 999, cover: 99 };
const SIGMA = 5.6697e-8;

/** Dew point (°C) of dry bulb t (°C) and relative humidity rh (%), at most t. */
const dewPoint = (t: number, rh: number) => Math.min(t, dewPointFromPw((Math.max(rh, 0.5) / 100) * satPressure(t)));
const num = (s: string | undefined) => (s == null || s.trim() === "" ? NaN : Number(s));
const ok = (v: number, missing: number) => Number.isFinite(v) && v < missing;

/** Sky emissivity used by EnergyPlus when horizontal IR is missing (Clark & Allen 1978 with the cloud term). */
export function skyEmissivity(dewPointC: number, opaqueTenths: number): number {
  const N = Number.isFinite(opaqueTenths) && opaqueTenths < 99 ? opaqueTenths : 0;
  const clear = 0.787 + 0.764 * Math.log((dewPointC + 273.15) / 273.0);
  return clear * (1 + 0.0224 * N - 0.0035 * N * N + 0.00028 * N * N * N);
}

function fmt(v: number, decimals: number): string {
  const s = v.toFixed(decimals);
  return s === "-0" || /^-0\.0*$/.test(s) ? s.slice(1) : s;
}

/** Write a value, keeping the base file's own text when the number is unchanged (e.g. its "-0.0"). */
function put(c: string[], col: number, v: number, decimals: number) {
  const s = fmt(v, decimals);
  if (Number(s) !== num(c[col])) c[col] = s;
}

/** Monthly means of daily max and min dry bulb, and monthly mean dry bulb, of the base rows. */
function baseStats(rows: string[][]) {
  const sum = new Array(12).fill(0), n = new Array(12).fill(0);
  const days = new Map<string, { m: number; max: number; min: number }>();
  for (const c of rows) {
    const m = Math.round(num(c[COL.month])) - 1, T = num(c[COL.T]);
    if (!ok(T, MISSING.T)) continue;
    sum[m] += T; n[m]++;
    const key = `${m}-${c[COL.day]}`;
    const d = days.get(key);
    if (!d) days.set(key, { m, max: T, min: T });
    else { d.max = Math.max(d.max, T); d.min = Math.min(d.min, T); }
  }
  const mx = new Array(12).fill(0), mn = new Array(12).fill(0), nd = new Array(12).fill(0);
  for (const d of days.values()) { mx[d.m] += d.max; mn[d.m] += d.min; nd[d.m]++; }
  return {
    mean: sum.map((s, i) => (n[i] ? s / n[i] : NaN)),
    dmax: mx.map((s, i) => (nd[i] ? s / nd[i] : NaN)),
    dmin: mn.map((s, i) => (nd[i] ? s / nd[i] : NaN)),
  };
}

/** a_m of the Belcher stretch for each month. */
export function stretchFactors(d: MonthlyDeltas, dmax: number[], dmin: number[]): number[] {
  return d.tas.map((_, m) => {
    const range = dmax[m] - dmin[m];
    return range > 0.1 ? (d.tasmax[m] - d.tasmin[m]) / range : 0;
  });
}

/** Per month, sum of opaque over sum of total sky cover where both are known (1 when there is no cloud). */
function opaqueShares(rows: string[][]): number[] {
  const so = new Array(12).fill(0), sn = new Array(12).fill(0);
  for (const c of rows) {
    const m = Math.round(num(c[COL.month])) - 1, N = num(c[COL.total]), O = num(c[COL.opaque]);
    if (m >= 0 && m < 12 && ok(N, MISSING.cover) && ok(O, MISSING.cover)) { so[m] += O; sn[m] += N; }
  }
  return so.map((o, i) => (sn[i] > 0 ? Math.min(1, o / sn[i]) : 1));
}

export interface MorphResult {
  text: string;
  /** Per month, the applied factors (for the report / Methods page). */
  applied: { dT: number[]; alpha: number[]; dRH: number[]; dCloud: number[]; dP: number[]; rRad: number[]; rWind: number[] };
}

/** Morph EPW text. Only the data rows' listed fields change; the header gets the label and credits. */
export function morphEpw(text: string, d: MonthlyDeltas, label: MorphLabel): MorphResult {
  for (const k of ["tas", "tasmax", "tasmin", "hurs", "clt", "psl", "rsds", "sfcWind"] as const) {
    if (d[k].length !== 12 || !d[k].every(Number.isFinite)) throw new RangeError(`delta ${k} must have 12 finite monthly values`);
  }
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.replace(/^﻿/, "").split(/\r\n|\n|\r/);
  if (!/^LOCATION\s*,/i.test(lines[0] ?? "")) throw new RangeError("not an EPW file");
  const header = lines.slice(0, 8);
  const rows: string[][] = [];
  for (let i = 8; i < lines.length; i++) if (lines[i].trim()) rows.push(lines[i].split(","));
  const st = baseStats(rows);
  const alpha = stretchFactors(d, st.dmax, st.dmin);
  const carry = new Array(12).fill(0);
  const opaqueShare = opaqueShares(rows);
  for (const c of rows) {
    const m = Math.round(num(c[COL.month])) - 1;
    if (!(m >= 0 && m < 12)) throw new RangeError("data row with a bad month");
    const T0 = num(c[COL.T]), RH0 = num(c[COL.RH]), P0 = num(c[COL.P]), Td0 = num(c[COL.Td]);
    let T = T0, RH = RH0;
    if (ok(T0, MISSING.T)) {
      T = T0 + d.tas[m] + alpha[m] * (T0 - st.mean[m]);
      put(c, COL.T, T, 1);
    }
    if (ok(RH0, MISSING.RH)) {
      RH = Math.min(100, Math.max(0, RH0 + d.hurs[m]));
      put(c, COL.RH, Math.round(RH), 0);
    }
    let Td = Td0;
    if (ok(T0, MISSING.T) && ok(RH0, MISSING.RH) && ok(Td0, MISSING.Td)) {
      // The base hour's humidity from its own T0 and Td0 (the RH column is rounded to whole percent),
      // shifted by dRH like the RH column; the dew point is then recomputed from the morphed T.
      const rhBase = (100 * satPressure(Math.min(Td0, T0))) / satPressure(T0);
      Td = dewPoint(T, Math.min(100, Math.max(0, rhBase + d.hurs[m])));
      put(c, COL.Td, Td, 1);
    }
    if (ok(P0, MISSING.P)) put(c, COL.P, Math.round(P0 + d.psl[m]), 0);
    const r = d.rsds[m];
    const ghi0 = num(c[COL.GHI]), ext = num(c[COL.extHor]);
    let rr = r;
    if (ok(ghi0, MISSING.rad) && ghi0 > 0 && ok(ext, MISSING.rad) && ext > 0 && ghi0 * r > ext) rr = ext / ghi0;
    for (const k of [COL.GHI, COL.DNI, COL.DHI] as const) {
      const v = num(c[k]);
      if (ok(v, MISSING.rad)) put(c, k, Math.round(v * rr), 0);
    }
    for (const k of [COL.GHIl, COL.DNIl, COL.DHIl] as const) {
      const v = num(c[k]);
      if (ok(v, MISSING.illum)) put(c, k, Math.round(v * rr), 0);
    }
    const w = num(c[COL.wind]);
    if (ok(w, MISSING.wind)) put(c, COL.wind, w * d.sfcWind[m], 1);
    const N0 = num(c[COL.total]), O0 = num(c[COL.opaque]);
    let O = O0;
    if (ok(N0, MISSING.cover)) {
      const x = Math.min(10, Math.max(0, N0 + d.clt[m] / 10));
      const N = Math.min(10, Math.max(0, Math.round(x + carry[m])));
      carry[m] += x - N;
      put(c, COL.total, N, 0);
      if (ok(O0, MISSING.cover)) {
        const frac = N0 > 0 ? O0 / N0 : opaqueShare[m];
        O = Math.min(N, Math.round(N * frac));
        put(c, COL.opaque, O, 0);
      }
    }
    const ir = num(c[COL.IR]);
    if (ok(ir, MISSING.IR) && ok(T0, MISSING.T) && ok(Td0, MISSING.Td) && ok(Td, MISSING.Td)) {
      const before = skyEmissivity(Td0, O0) * SIGMA * (T0 + 273.15) ** 4;
      const after = skyEmissivity(Td, O) * SIGMA * (T + 273.15) ** 4;
      if (before > 0) put(c, COL.IR, Math.round(ir * (after / before)), 0);
    }
  }
  // Header: LOCATION source gets the tag; credits and the description go into COMMENTS 1/2.
  const loc = header[0].split(",");
  loc[4] = `${(loc[4] ?? "").trim()}-${label.tag}`;
  header[0] = loc.join(",");
  const clean = (s: string) => s.replace(/,/g, ";").replace(/[\r\n]+/g, " ");
  const i1 = header.findIndex((l) => /^COMMENTS 1/i.test(l));
  const i2 = header.findIndex((l) => /^COMMENTS 2/i.test(l));
  const morphNote = `Future climate by Noor: ${label.description}; morphed with Belcher et al. (2005). ${label.credits.join(" ")}`;
  if (i1 >= 0) header[i1] = `${header[i1]} ${clean(morphNote)}`;
  if (i2 >= 0) header[i2] = `${header[i2]} ${clean(`Future file: the base typical year above, morphed by Noor (${label.tag}); a projection, not a forecast.`)}`;
  const text2 = [...header, ...rows.map((c) => c.join(","))].join(nl) + nl;
  return {
    text: text2,
    applied: { dT: [...d.tas], alpha, dRH: [...d.hurs], dCloud: [...d.clt], dP: [...d.psl], rRad: [...d.rsds], rWind: [...d.sfcWind] },
  };
}
