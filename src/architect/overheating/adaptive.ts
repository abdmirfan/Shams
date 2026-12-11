/**
 * EN 16798-1 adaptive comfort limits and the running mean outdoor temperature,
 * as CIBSE TM52 (2013) and TM59 (2017) use them.
 *
 *  - Running mean (EN 16798-1:2019 Annex B, clause B.2.2; same as EN 15251:2007
 *    and CIBSE TM52:2013 section 6.1.1):
 *      θrm,n = (1 − α)·θed,n−1 + α·θrm,n−1, α = 0.8,
 *    started from the standard's seven-day approximation
 *      (θed−1 + 0.8θed−2 + 0.6θed−3 + 0.5θed−4 + 0.4θed−5 + 0.3θed−6 + 0.2θed−7) / 3.8.
 *    A typical year repeats, so 1 January looks back at the end of December.
 *  - Comfort temperature θcomf = 0.33·θrm + 18.8 °C (EN 16798-1:2019 B.2.2).
 *  - Upper limit Tmax = θcomf + 2 / 3 / 4 K for Category I / II / III
 *    (TM52's Tmax = 0.33·θrm + 21.8 for Category II).
 *  - Validity of the upper limit: 10 °C ≤ θrm ≤ 30 °C (EN 16798-1:2019 B.2.2; the
 *    same bounds pythermalcomfort's adaptive_en applies). Outside this range the
 *    adaptive limit is undefined: Noor does not extrapolate it.
 *
 * The energy thread defines the same running mean in src/energy/comfort-inputs.ts
 * (branch claude/project-thread-9imgcm, not merged here). This copy follows the same
 * formula so that results agree; when that file is merged, an EnergyResult's own
 * outdoor.runningMean is used (adapter.ts) and this is only the fallback.
 */

export const RUNNING_MEAN_ALPHA = 0.8;
export const COMFORT_SLOPE = 0.33;
export const COMFORT_INTERCEPT = 18.8;
/** Category upper offsets, K (EN 16798-1:2019 B.2.2; TM52 uses Category II). */
export const CATEGORY_UPPER = { I: 2, II: 3, III: 4 } as const;
export type Category = keyof typeof CATEGORY_UPPER;
/** Range of the running mean in which the upper adaptive limit is defined, °C. */
export const TRM_MIN = 10;
export const TRM_MAX = 30;

/** Daily means of an hourly series (24 values per day). */
export function dailyMeans(hourly: ArrayLike<number>): Float64Array {
  const days = Math.floor(hourly.length / 24);
  const out = new Float64Array(days);
  for (let d = 0; d < days; d++) {
    let s = 0;
    for (let h = 0; h < 24; h++) s += hourly[d * 24 + h];
    out[d] = s / 24;
  }
  return out;
}

/** Running mean per day of a typical (wrapping) year. */
export function runningMeanDaily(daily: ArrayLike<number>, alpha = RUNNING_MEAN_ALPHA): Float64Array {
  const n = daily.length;
  const out = new Float64Array(n);
  if (!n) return out;
  const at = (i: number) => daily[((i % n) + n) % n];
  const w = [1, 0.8, 0.6, 0.5, 0.4, 0.3, 0.2];
  let rm = 0;
  for (let k = 0; k < 7; k++) rm += w[k] * at(-1 - k);
  rm /= 3.8;
  out[0] = rm;
  for (let d = 1; d < n; d++) {
    rm = (1 - alpha) * at(d - 1) + alpha * rm;
    out[d] = rm;
  }
  return out;
}

/** Hourly running mean (constant over each day) from hourly outdoor dry-bulb. */
export function runningMeanHourly(dryBulb: ArrayLike<number>): Float32Array {
  const d = runningMeanDaily(dailyMeans(dryBulb));
  const out = new Float32Array(dryBulb.length);
  for (let i = 0; i < out.length; i++) out[i] = d[Math.min(d.length - 1, Math.floor(i / 24))];
  return out;
}

export const comfortTemp = (trm: number) => COMFORT_SLOPE * trm + COMFORT_INTERCEPT;
export const tMax = (trm: number, cat: Category = "II") => comfortTemp(trm) + CATEGORY_UPPER[cat];
/** True when the adaptive upper limit is defined for this running mean. */
export const adaptiveValid = (trm: number) => Number.isFinite(trm) && trm >= TRM_MIN && trm <= TRM_MAX;
