/**
 * Heat exposure of each room during the study window, from hourly operative
 * temperatures (pure, tested in node).
 *
 * Each hourly value is the mean over that hour (EnergyPlus hourly output), so
 * times are whole hours: "time to a threshold" is the number of hours from the
 * start of a cut to the end of the first hour whose mean is above it.
 */
import { HOURS, hourAt, type Cut, type StudyWindow } from "./scenario";

export interface ThresholdMetrics {
  /** °C */
  threshold: number;
  /** Hours of the window whose mean operative temperature is above the threshold. */
  hoursAbove: number;
  /** Sum over the window of (T - threshold) for the hours above it, K·h. */
  degreeHours: number;
  /**
   * Shortest time from the start of a cut to the end of the first hour above the threshold
   * during that cut, h; 0 when the room was already above it in the hour before the cut;
   * null when no cut reaches it.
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
}

/**
 * Metrics of one room. `t` is the year's hourly series (8760 values); only the window is read,
 * plus the hour before each cut (whenever that hour is in the file: not before 1 January 00:00).
 */
export function roomMetrics(roomId: string, name: string, t: ArrayLike<number>, w: StudyWindow, cuts: Cut[], thresholds: number[]): RoomMetrics {
  let peak = -Infinity, peakAt = -1, min = Infinity;
  for (let o = 0; o < w.hours; o++) {
    const v = t[hourAt(w, o)];
    if (!Number.isFinite(v)) continue;
    if (v > peak) { peak = v; peakAt = o; }
    if (v < min) min = v;
  }
  const byThreshold = thresholds.map((th): ThresholdMetrics => {
    let hoursAbove = 0, degreeHours = 0;
    for (let o = 0; o < w.hours; o++) {
      const v = t[hourAt(w, o)];
      if (v > th) { hoursAbove++; degreeHours += v - th; }
    }
    let best: number | null = null, cutIndex: number | null = null, alreadyAbove = false;
    cuts.forEach((c, i) => {
      let time: number | null = null, before = false;
      const abs = w.start + c.from; // absolute hour, before any wrap
      if (abs > 0 && t[(abs - 1) % HOURS] > th) { time = 0; before = true; }
      else {
        for (let o = c.from; o < c.to; o++) if (t[hourAt(w, o)] > th) { time = o - c.from + 1; break; }
      }
      if (time !== null && (best === null || time < best)) { best = time; cutIndex = i; alreadyAbove = before; }
    });
    return { threshold: th, hoursAbove, degreeHours, hoursToCross: best, cutIndex, alreadyAbove };
  });
  return { roomId, name, peak: peak === -Infinity ? NaN : peak, peakAt, min: min === Infinity ? NaN : min, byThreshold };
}

/**
 * The room most at risk: the most degree-hours above the highest threshold, then above the
 * lowest, then the highest peak. -1 for no rooms.
 */
export function worstRoom(rooms: RoomMetrics[]): number {
  let best = -1;
  const key = (r: RoomMetrics) => [r.byThreshold.at(-1)?.degreeHours ?? 0, r.byThreshold[0]?.degreeHours ?? 0, Number.isFinite(r.peak) ? r.peak : -Infinity];
  for (let i = 0; i < rooms.length; i++) {
    if (best < 0) { best = i; continue; }
    const a = key(rooms[i]), b = key(rooms[best]);
    for (let k = 0; k < a.length; k++) { if (a[k] > b[k]) { best = i; break; } if (a[k] < b[k]) break; }
  }
  return best;
}
