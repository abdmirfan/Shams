/**
 * Legend range control (Ladybug "Legend Parameters": custom range and number of segments), shared by
 * the Sun Hours, Radiation and PV result maps. "auto" keeps the legend made from the results; "fixed"
 * uses the user's min and max so two runs can be compared on one scale. Values outside the range take
 * the end colours. `steps` is the number of colour bands (0 = continuous).
 */
import { niceTicks, type Legend } from "./colors";

export interface LegendRangeSetting {
  mode: "auto" | "fixed";
  min: number;
  max: number;
  /** Colour bands, 0 = continuous ramp. */
  steps: number;
}

export const LEGEND_STEPS_MAX = 20;
export const DEFAULT_LEGEND_RANGE: LegendRangeSetting = { mode: "auto", min: 0, max: 1, steps: 0 };

/** Saved or typed settings (any junk) to a valid LegendRangeSetting; a fixed range with max <= min falls back to automatic. */
export function cleanLegendRange(x: unknown): LegendRangeSetting {
  if (!x || typeof x !== "object") return { ...DEFAULT_LEGEND_RANGE };
  const o = x as Record<string, unknown>;
  const fin = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  const min = fin(o.min, 0), max = fin(o.max, 1);
  const steps = typeof o.steps === "number" && Number.isFinite(o.steps) ? Math.min(LEGEND_STEPS_MAX, Math.max(0, Math.round(o.steps))) : 0;
  const fixed = o.mode === "fixed" && max > min;
  return { mode: fixed ? "fixed" : "auto", min: fixed ? min : 0, max: fixed ? max : 1, steps: steps === 1 ? 0 : steps };
}

function round(v: number, span: number): number {
  const d = Math.min(12, Math.max(0, 3 - Math.floor(Math.log10(span))));
  return Number(v.toFixed(d));
}

/** `count` evenly spaced values from min to max, rounded for display. */
function evenTicks(min: number, max: number, count: number): number[] {
  const span = max - min;
  return Array.from({ length: count }, (_, i) => (i === 0 ? min : i === count - 1 ? max : round(min + (span * i) / (count - 1), span)));
}

/**
 * The legend to draw: `auto` (as made from the results) or the user's range and bands.
 * Ticks are always evenly spaced from min to max, because the on-screen legends space their labels
 * evenly along the ramp: with bands they are the band edges; without, the "nice" ticks when they
 * start and end exactly on min and max (0 to 1000 gives 0, 200, ... 1000), else `maxTicks` even values.
 */
export function applyLegendRange<L extends Legend & { ticks: number[] }>(auto: L, s: LegendRangeSetting, maxTicks = 6): L {
  const steps = s.steps >= 2 ? s.steps : 0;
  if (s.mode !== "fixed" || !(s.max > s.min)) return { ...auto, steps: steps || undefined };
  let ticks: number[];
  if (steps) ticks = evenTicks(s.min, s.max, steps + 1);
  else {
    const nice = niceTicks(s.min, s.max, maxTicks);
    const exact = nice.length >= 2 && Math.abs(nice[0] - s.min) < 1e-9 * (s.max - s.min) && Math.abs(nice[nice.length - 1] - s.max) < 1e-9 * (s.max - s.min);
    ticks = exact ? nice : evenTicks(s.min, s.max, Math.max(2, maxTicks));
  }
  return { ...auto, min: s.min, max: s.max, ticks, steps: steps || undefined };
}
