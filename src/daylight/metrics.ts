/**
 * Annual climate-based daylight metrics from hourly illuminance.
 *
 *  - Daylight autonomy DA(E) (Reinhart & Walkenhorst 2001): share of occupied hours with E ≥ E_t (default 300 lx).
 *  - Continuous DA (Rogers 2006): occupied-hour mean of min(1, E / E_t).
 *  - Useful daylight illuminance (Nabil & Mardaljevic 2005, 2006; bands as Honeybee's defaults):
 *    share of occupied hours below 100 lx, between 100 and 3000 lx, above 3000 lx.
 *  - Spatial daylight autonomy sDA300/50% (IES LM-83-12): share of the floor area (cells weighted
 *    by area) with DA(300) ≥ 50 %.
 *  - Annual sunlight exposure ASE1000,250 (IES LM-83-12): share of the floor area receiving at
 *    least 1000 lx of DIRECT sunlight (no reflections, no blinds) for more than 250 occupied hours.
 *
 * Occupied hours: records whose start hour (local standard time) lies in [start, end); LM-83 and
 * LEED v4.1 use 8 am to 6 pm every day of the year (3650 hours). The LM-83 operable-blind rule for
 * sDA (blinds closed in hours when more than 2 % of the points get direct sun above 1000 lx) needs a
 * second, blinds-closed simulation; it is reported as not applied until that state exists.
 */

export interface Occupancy {
  /** First and last+1 hour of the day (local standard time), default 8 and 18. */
  start: number;
  end: number;
}
export const LM83_OCCUPANCY: Occupancy = { start: 8, end: 18 };

export function occupiedHours(o: Occupancy = LM83_OCCUPANCY): Int32Array {
  const out: number[] = [];
  for (let h = 0; h < 8760; h++) {
    const hod = h % 24;
    if (o.start <= o.end ? hod >= o.start && hod < o.end : hod >= o.start || hod < o.end) out.push(h);
  }
  return Int32Array.from(out);
}

export interface PointMetrics {
  da: Float32Array;
  cda: Float32Array;
  udiLow: Float32Array;
  udiUseful: Float32Array;
  udiHigh: Float32Array;
  /** Occupied hours with direct sun ≥ aseLux. */
  aseHours: Float32Array;
}

export interface MetricSettings {
  daLux: number;
  udiLow: number;
  udiHigh: number;
  aseLux: number;
}
export const DEFAULT_METRICS: MetricSettings = { daLux: 300, udiLow: 100, udiHigh: 3000, aseLux: 1000 };

/** Per-point metrics for one chunk (hourly arrays are count × 8760). Writes into `out` at `first`. */
export function pointMetrics(hourly: { total: Float32Array; sun: Float32Array }, first: number, count: number, occ: Int32Array, s: MetricSettings, out: PointMetrics): void {
  const N = occ.length;
  for (let i = 0; i < count; i++) {
    const row = i * 8760;
    let da = 0, cda = 0, lo = 0, use = 0, hi = 0, ase = 0;
    for (let k = 0; k < N; k++) {
      const h = occ[k], e = hourly.total[row + h];
      if (e >= s.daLux) da++;
      cda += Math.min(1, e / s.daLux);
      if (e < s.udiLow) lo++; else if (e > s.udiHigh) hi++; else use++;
      if (hourly.sun[row + h] >= s.aseLux) ase++;
    }
    const p = first + i;
    out.da[p] = da / N; out.cda[p] = cda / N;
    out.udiLow[p] = lo / N; out.udiUseful[p] = use / N; out.udiHigh[p] = hi / N;
    out.aseHours[p] = ase;
  }
}

export function emptyMetrics(n: number): PointMetrics {
  return { da: new Float32Array(n), cda: new Float32Array(n), udiLow: new Float32Array(n), udiUseful: new Float32Array(n), udiHigh: new Float32Array(n), aseHours: new Float32Array(n) };
}

/** Area-weighted sDA (share of area with DA ≥ 50 %) and ASE (share of area with more than 250 h). */
export function spatialMetrics(m: PointMetrics, areas: ArrayLike<number>, daShare = 0.5, aseHours = 250): { sda: number; ase: number } {
  let a = 0, sda = 0, ase = 0;
  for (let i = 0; i < m.da.length; i++) {
    const w = areas[i];
    a += w;
    if (m.da[i] >= daShare) sda += w;
    if (m.aseHours[i] > aseHours) ase += w;
  }
  return { sda: a > 0 ? sda / a : 0, ase: a > 0 ? ase / a : 0 };
}
