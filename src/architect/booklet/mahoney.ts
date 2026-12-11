/**
 * Mahoney tables: climate indicators and the schedule of design recommendations.
 *
 * Sources (the method, its tables and every threshold below):
 *  - United Nations, Department of Economic and Social Affairs (1971). "Climate and House
 *    Design". Design of Low-Cost Housing and Community Facilities, Vol. 1. New York: UN
 *    (ST/SOA/93, sales no. E.69.IV.11; Part 2 by O. Koenigsberger, C. Mahoney and M. Evans).
 *    Tables 1-5 (the "Mahoney tables").
 *  - Koenigsberger, O.H., Ingersoll, T.G., Mayhew, A., Szokolay, S.V. (1973). "Manual of Tropical
 *    Housing and Building, Part 1: Climatic Design". London: Longman. Appendix on the Mahoney
 *    tables (same tables and thresholds).
 *  The comfort limits, humidity groups, indicator conditions and recommendation ranges were
 *  checked against the reproduction of the UN 1971 tables in the University of Wisconsin-Milwaukee
 *  exercise "Mahoney Tables" (ARCH 455/555, sites.uwm.edu/mds), whose "Middle City" data is the
 *  worked case in test/architect-booklet.test.ts (the solution there is our own hand derivation;
 *  the handout gives the data, not the answer).
 *
 * Inputs are monthly: mean of the daily maximum and minimum temperature, mean of the daily
 * maximum and minimum relative humidity (the UN tables use early-morning and afternoon readings,
 * which in hourly data are the daily extremes), and monthly rainfall.
 *
 * Boundaries the tables state only as bands are read as follows (our reading, stated so it can
 * be checked): annual mean temperature (AMT) "over 20" is > 20 °C, "15-20" is 15 to 20 °C, "below
 * 15" is < 15 °C. Humidity group from the average RH: < 30 % → 1, 30-50 % → 2, > 50-70 % → 3,
 * > 70 % → 4. Monthly mean range: H1 needs a range below 10 K, A1 a range of 10 K or more (the
 * UWM reproduction: "10 °C or more"), A2's second condition a range above 10 K.
 */

export interface MahoneyMonth {
  /** Mean daily maximum / minimum air temperature, °C. */
  tMax: number;
  tMin: number;
  /** Mean daily maximum / minimum relative humidity, %. */
  rhMax: number;
  rhMin: number;
  /** Rainfall, mm in the month. */
  rain: number;
}

export type Stress = "H" | "O" | "C";
export type MahoneyIndicator = "H1" | "H2" | "H3" | "A1" | "A2" | "A3";
export const INDICATORS: MahoneyIndicator[] = ["H1", "H2", "H3", "A1", "A2", "A3"];

/** Comfort limits [day low, day high, night low, night high] °C by AMT band (rows) and humidity group 1-4 (columns). UN 1971 Table 3. */
export const COMFORT_LIMITS: Record<"over20" | "15to20" | "below15", [number, number, number, number][]> = {
  over20: [[26, 34, 17, 25], [25, 31, 17, 24], [23, 29, 17, 23], [22, 27, 17, 21]],
  "15to20": [[23, 32, 14, 23], [22, 30, 14, 22], [21, 28, 14, 21], [20, 25, 14, 20]],
  below15: [[21, 30, 12, 21], [20, 27, 12, 20], [19, 26, 12, 19], [18, 24, 12, 18]],
};

export function amtBand(amt: number): keyof typeof COMFORT_LIMITS {
  return amt > 20 ? "over20" : amt >= 15 ? "15to20" : "below15";
}

/** Humidity group 1-4 from the average relative humidity, %. UN 1971 Table 2. */
export function humidityGroup(rhAvg: number): 1 | 2 | 3 | 4 {
  return rhAvg < 30 ? 1 : rhAvg <= 50 ? 2 : rhAvg <= 70 ? 3 : 4;
}

export interface MahoneyMonthResult {
  range: number;
  rhAvg: number;
  hg: 1 | 2 | 3 | 4;
  limits: [number, number, number, number];
  day: Stress;
  night: Stress;
  indicators: Record<MahoneyIndicator, boolean>;
}

/** The 17 recommendations of the schedule (UN 1971 Table 5), by number. */
export type RecId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17;
export type RecGroup = "layout" | "spacing" | "air" | "openings" | "walls" | "roofs" | "sleeping" | "rain";
export const REC_GROUP: Record<RecId, RecGroup> = {
  1: "layout", 2: "layout", 3: "spacing", 4: "spacing", 5: "spacing", 6: "air", 7: "air", 8: "air",
  9: "openings", 10: "openings", 11: "openings", 12: "walls", 13: "walls", 14: "roofs", 15: "roofs", 16: "sleeping", 17: "rain",
};

export interface MahoneyResult {
  amt: number;
  amr: number;
  band: keyof typeof COMFORT_LIMITS;
  months: MahoneyMonthResult[];
  totals: Record<MahoneyIndicator, number>;
  /** Recommendations that apply, in table order (one per group at most, none for sleeping/rain when not indicated). */
  recs: RecId[];
}

const stress = (v: number, lo: number, hi: number): Stress => (v > hi ? "H" : v < lo ? "C" : "O");
const within = (v: number, lo: number, hi: number) => v >= lo && v <= hi;

/** The schedule of recommendations from the indicator totals (UN 1971 Table 5). */
export function recommendations(t: Record<MahoneyIndicator, number>): RecId[] {
  const { H1, H2, H3, A1, A2, A3 } = t;
  const r: RecId[] = [];
  // Layout
  if (within(A1, 0, 10) || (within(A1, 11, 12) && within(A3, 5, 12))) r.push(1);
  else r.push(2); // A1 11-12 and A3 0-4
  // Spacing
  r.push(H1 >= 11 ? 3 : H1 >= 2 ? 4 : 5);
  // Air movement
  if (H1 >= 3 || (within(H1, 1, 2) && within(A1, 0, 5))) r.push(6);
  else if ((within(H1, 1, 2) && within(A1, 6, 12)) || (H1 === 0 && H2 >= 2)) r.push(7);
  else r.push(8);
  // Openings
  if (within(A1, 0, 1) && A3 === 0) r.push(9);
  else if (within(A1, 11, 12) && within(A3, 0, 1)) r.push(10);
  else r.push(11);
  // Walls
  r.push(A1 <= 2 ? 12 : 13);
  // Roofs
  r.push(A1 <= 5 ? 14 : 15);
  // Outdoor sleeping
  if (A2 >= 2) r.push(16);
  // Rain protection
  if (H3 >= 3) r.push(17);
  return r;
}

export function mahoney(months: MahoneyMonth[]): MahoneyResult {
  if (months.length !== 12) throw new RangeError("Mahoney tables need 12 months");
  let hi = -Infinity, lo = Infinity;
  for (const m of months) { hi = Math.max(hi, m.tMax); lo = Math.min(lo, m.tMin); }
  // UN 1971 Table 1: AMT = (highest monthly mean maximum + lowest monthly mean minimum) / 2; AMR = their difference.
  const amt = (hi + lo) / 2, amr = hi - lo;
  const band = amtBand(amt);
  const totals: Record<MahoneyIndicator, number> = { H1: 0, H2: 0, H3: 0, A1: 0, A2: 0, A3: 0 };
  const res = months.map((m): MahoneyMonthResult => {
    const range = m.tMax - m.tMin;
    const rhAvg = (m.rhMax + m.rhMin) / 2;
    const hg = humidityGroup(rhAvg);
    const limits = COMFORT_LIMITS[band][hg - 1];
    const day = stress(m.tMax, limits[0], limits[1]);
    const night = stress(m.tMin, limits[2], limits[3]);
    // UN 1971 Table 4.
    const ind: Record<MahoneyIndicator, boolean> = {
      H1: day === "H" && (hg === 4 || ((hg === 2 || hg === 3) && range < 10)),
      H2: day === "O" && hg === 4,
      H3: m.rain > 200,
      A1: range >= 10 && hg <= 3,
      A2: (night === "H" && hg <= 2) || (day === "H" && night === "O" && hg <= 2 && range > 10),
      A3: day === "C",
    };
    for (const k of INDICATORS) if (ind[k]) totals[k]++;
    return { range, rhAvg, hg, limits, day, night, indicators: ind };
  });
  return { amt, amr, band, months: res, totals, recs: recommendations(totals) };
}
