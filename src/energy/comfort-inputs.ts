/**
 * Outdoor inputs that comfort and overheating checks share, so every part of
 * Noor uses one definition.
 *
 * Running mean outdoor temperature (EN 16798-1:2019 clause B.2.2, same as
 * EN 15251:2007 and CIBSE TM52:2013):
 *   θrm,n = (1 − α)·θed,n−1 + α·θrm,n−1,   α = 0.8,
 * where θed is the daily mean outdoor dry-bulb temperature. The recursion
 * starts from the standard's seven-day approximation
 *   θrm = (θed−1 + 0.8θed−2 + 0.6θed−3 + 0.5θed−4 + 0.4θed−5 + 0.3θed−6 + 0.2θed−7) / 3.8.
 * A typical-year climate file is one year that repeats, so day 1 uses the
 * last days of December (the year wraps). The value is constant over each day.
 *
 * ASHRAE 55's prevailing mean (src/climate/comfort.ts) is a different
 * quantity: the plain mean of the previous 7 days.
 */

export const RUNNING_MEAN_ALPHA = 0.8;

/**
 * Daily means of an hourly series (length 24·n). Missing hours (NaN) are left out of their day's
 * mean; a day with no hour at all is NaN.
 */
export function dailyMeans(hourly: ArrayLike<number>): Float64Array {
  const days = Math.floor(hourly.length / 24);
  const out = new Float64Array(days);
  for (let d = 0; d < days; d++) {
    let s = 0, k = 0;
    for (let h = 0; h < 24; h++) { const v = hourly[d * 24 + h]; if (Number.isFinite(v)) { s += v; k++; } }
    out[d] = k ? s / k : NaN;
  }
  return out;
}

/**
 * Running mean per day (index = day of year), from daily means of a typical year. A day with no
 * data (NaN) leaves the running mean unchanged; the start uses the days of the seven that have data.
 */
export function runningMeanDaily(daily: ArrayLike<number>, alpha = RUNNING_MEAN_ALPHA): Float64Array {
  const n = daily.length;
  const at = (i: number) => daily[((i % n) + n) % n];
  // Day 0: seven-day approximation over the wrapped end of the year. With α = 0.8 the
  // weights 1, .8, .6, .5, .4, .3, .2 (sum 3.8) are the standard's rounded α^k.
  const w = [1, 0.8, 0.6, 0.5, 0.4, 0.3, 0.2];
  const out = new Float64Array(n);
  let rm = 0, ws = 0;
  for (let k = 0; k < 7; k++) { const v = at(-1 - k); if (Number.isFinite(v)) { rm += w[k] * v; ws += w[k]; } }
  if (ws > 0) rm /= ws;
  else {
    // No data in the last week of the year: start from the mean of the days that have data.
    let s = 0, c = 0;
    for (let d = 0; d < n; d++) { const v = daily[d]; if (Number.isFinite(v)) { s += v; c++; } }
    rm = c ? s / c : NaN;
  }
  out[0] = rm;
  for (let d = 1; d < n; d++) {
    const v = at(d - 1);
    if (Number.isFinite(v)) rm = (1 - alpha) * v + alpha * rm;
    out[d] = rm;
  }
  return out;
}

/** Hourly running mean outdoor temperature (8760 values) from the hourly dry-bulb. */
export function runningMeanOutdoor(dryBulb: ArrayLike<number>): Float32Array {
  const rmDaily = runningMeanDaily(dailyMeans(dryBulb));
  const out = new Float32Array(dryBulb.length);
  for (let i = 0; i < out.length; i++) out[i] = rmDaily[Math.min(rmDaily.length - 1, Math.floor(i / 24))];
  return out;
}
