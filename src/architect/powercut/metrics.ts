/**
 * Heat exposure of each room during the study window, from hourly operative
 * temperatures (pure, tested in node).
 *
 * Series are window slices (scenario.ts sliceWindow): index 0 = the hour before
 * the window, index o + 1 = window offset o.
 *
 * Time convention. Noor's hourly value at offset o is EnergyPlus's hourly
 * report for the hour [o, o + 1) (EnergyPlus labels it "hour o + 1", the hour
 * ending then; src/energy/results.ts shifts it to the hour it covers). For a
 * temperature that report is the mean of the hour's time steps, not the value
 * at its end. The mean of a steady rise equals the value in the middle of the
 * hour, so each hourly value is placed at mid-hour (o + 0.5); placing it at the
 * end of the hour would report every crossing late (up to about an hour, more
 * for a fast rise), which on a survival panel flatters the building.
 *
 * Time to a threshold is interpolated linearly between those mid-hour points.
 * The first point is the cut's start (time 0) with the mean of the hour before
 * the cut: the AC holds the room steady until then, so that mean is the room's
 * temperature when the power goes. A steady rise is then found exactly; a rise
 * that is fast at first and slows (the usual shape once the AC stops) is found
 * slightly early, the safe direction. Without an hour before the cut (1 January
 * 00:00) a crossing in the first hour counts as 0.
 */
import type { Cut } from "./scenario";

export interface ThresholdMetrics {
  /** °C */
  threshold: number;
  /** Hours of the window whose mean operative temperature is above the threshold. */
  hoursAbove: number;
  /** Sum over the window of (T - threshold) for the hours above it, K·h. */
  degreeHours: number;
  /**
   * Shortest time from the start of a cut to the interpolated moment the room passes the threshold
   * during that cut, h (fractional; see the time convention above); 0 when the room was already above
   * it in the hour before the cut; null when no cut reaches it or the room has no AC to lose.
   */
  hoursToCross: number | null;
  /** Index (in the cut list) of the cut that gave `hoursToCross`. */
  cutIndex: number | null;
  /** True when hoursToCross is 0 because the room was already above the threshold when the cut began. */
  alreadyAbove: boolean;
}

export interface RoomMetrics {
  roomId: string;
  name: string;
  /** Highest hourly operative temperature in the window, °C, and its offset from the window's start. */
  peak: number;
  peakAt: number;
  /** Lowest one too (for the chart's scale). */
  min: number;
  byThreshold: ThresholdMetrics[];
  /** True when the room is not air-conditioned even with power (no cut affects it). */
  noAc?: boolean;
}

/** When a cut's temperature first passes `th`, h from the cut's start, or null (see the time convention). */
export function crossingTime(ws: ArrayLike<number>, c: Cut, th: number): number | null {
  let pt = 0, pv = ws[c.from]; // the hour before the cut, at the cut's start
  for (let o = c.from; o < c.to; o++) {
    const v = ws[o + 1], t = o - c.from + 0.5;
    if (!Number.isFinite(v)) continue;
    if (v > th) {
      if (!Number.isFinite(pv)) return 0;
      return Math.max(0, pt + ((th - pv) / (v - pv)) * (t - pt));
    }
    pt = t; pv = v;
  }
  return null;
}

/**
 * Metrics of one room. `ws` is its window slice (`hours` + 1 values, the hour before the window
 * first). A room with `noAc` gets no time to a threshold (no cut changes it).
 */
export function roomMetrics(roomId: string, name: string, ws: ArrayLike<number>, hours: number, cuts: Cut[], thresholds: number[], noAc = false): RoomMetrics {
  let peak = -Infinity, peakAt = -1, min = Infinity;
  for (let o = 0; o < hours; o++) {
    const v = ws[o + 1];
    if (!Number.isFinite(v)) continue;
    if (v > peak) { peak = v; peakAt = o; }
    if (v < min) min = v;
  }
  const byThreshold = thresholds.map((th): ThresholdMetrics => {
    let hoursAbove = 0, degreeHours = 0;
    for (let o = 0; o < hours; o++) {
      const v = ws[o + 1];
      if (v > th) { hoursAbove++; degreeHours += v - th; }
    }
    let best: number | null = null, cutIndex: number | null = null, alreadyAbove = false;
    if (!noAc) cuts.forEach((c, i) => {
      const before = ws[c.from] > th; // the hour before the cut (index c.from = offset c.from - 1)
      const time = before ? 0 : crossingTime(ws, c, th);
      if (time !== null && (best === null || time < best)) { best = time; cutIndex = i; alreadyAbove = before; }
    });
    return { threshold: th, hoursAbove, degreeHours, hoursToCross: best, cutIndex, alreadyAbove };
  });
  return { roomId, name, peak: peak === -Infinity ? NaN : peak, peakAt, min: min === Infinity ? NaN : min, byThreshold, ...(noAc ? { noAc } : {}) };
}

/**
 * The room most at risk: the most degree-hours above the highest threshold, then above the
 * lowest, then the highest peak. -1 for no rooms.
 */
export function worstRoom(rooms: RoomMetrics[]): number {
  // Rooms without AC are not put at risk by the cut: ranked only when no room has AC.
  const pool = rooms.some((r) => !r.noAc) ? (r: RoomMetrics) => !r.noAc : () => true;
  let best = -1;
  const key = (r: RoomMetrics) => [r.byThreshold.at(-1)?.degreeHours ?? 0, r.byThreshold[0]?.degreeHours ?? 0, Number.isFinite(r.peak) ? r.peak : -Infinity];
  for (let i = 0; i < rooms.length; i++) {
    if (!pool(rooms[i])) continue;
    if (best < 0) { best = i; continue; }
    const a = key(rooms[i]), b = key(rooms[best]);
    for (let k = 0; k < a.length; k++) { if (a[k] > b[k]) { best = i; break; } if (a[k] < b[k]) break; }
  }
  return best;
}
