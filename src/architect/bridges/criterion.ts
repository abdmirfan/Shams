/**
 * The site's required temperature factor f_Rsi,min (ISO 13788:2012 clause 5, surface RH 80 %),
 * taken from the condensation check (src/architect/condensation/glaser.ts) rather than written
 * again: glaser() computes it from the monthly climate and the interior rules alone, so a probe
 * construction gives exactly the condensation panel's value and critical month.
 */
import { glaser, type Climate12, type InteriorRules } from "../condensation/glaser";

export interface Required {
  /** Required f_Rsi,min (mould, 80 % surface RH) and the month (0-11) that sets it. */
  fMin: number;
  month: number;
  /** f needed to avoid surface condensation (100 % RH) in that climate, shown for reference. */
  fCond: number;
}

/** null when no month needs heating (no winter criterion at this site). */
export function requiredFRsi(climate: Climate12, rules: InteriorRules): Required | null {
  // The probe's layers do not enter f_Rsi,min (it depends only on the climate and the interior).
  const s = glaser([{ name: "probe", R: 1, sd: 1 }], climate, rules, 0.13).surface;
  return s ? { fMin: s.fMinMould, month: s.criticalMonth, fCond: s.fMinCond } : null;
}
