/**
 * Device sizing.
 *
 * - Closed forms (Olgyay profile-angle method) for an infinitely long
 *   overhang and infinitely tall fins: used as test oracles and shown in the
 *   Methods page.
 * - General sizing: the smallest value of ONE parameter (usually depth) that
 *   meets the goal, found by bisection on the exact coverage (coverage.ts).
 *   The goal's measure is monotone in depth for every device type here
 *   (a deeper element's projection contains the shallower one's).
 */
import type { Vec3, WindowFrame } from "./frame";
import { toLocalDir } from "./frame";
import type { DeviceSpec, Element } from "./devices";
import { elementsFor } from "./devices";
import { checkCutoff, SHADED_TOL, type CutoffCheck, type SunSample } from "./period";
import { coverageLocal } from "./coverage";

const DEG = 180 / Math.PI;

/** Horizontal and vertical shadow angles (deg) of a local sun direction. HSA > 0 = sun to the right seen from outside. */
export function shadowAngles(s: Vec3): { hsa: number; vsa: number } {
  return { hsa: Math.atan2(s[0], s[1]) * DEG, vsa: Math.atan2(s[2], s[1]) * DEG };
}

/**
 * Overhang depth (horizontal, tilt 0, full window width or longer) that shades the sill for
 * every sample: (H + gap) / tan(VSA). Not valid for a tilted overhang.
 */
export function overhangDepthClosedForm(frame: WindowFrame, samples: SunSample[], gap = 0): number {
  let d = 0;
  for (const smp of samples) {
    const s = toLocalDir(frame, smp.vec);
    if (!(s[1] > 1e-9) || !(s[2] > 0)) continue;
    d = Math.max(d, ((frame.height + gap) * s[1]) / s[2]);
  }
  return d;
}

/**
 * Side extensions a horizontal overhang needs so the sill corners stay shaded for every
 * sample where the sun is in front and up: (H + gap) * max(s_x / s_z) to the right and
 * (H + gap) * max(-s_x / s_z) to the left. Together with overhangDepthClosedForm this is
 * an exact full cut-off (every other glass point has a shorter ray to the overhang plane).
 * Valid only for a horizontal overhang (tilt 0).
 */
export function overhangExtensionsClosedForm(frame: WindowFrame, samples: SunSample[], gap = 0): { left: number; right: number } {
  let left = 0, right = 0;
  for (const smp of samples) {
    const s = toLocalDir(frame, smp.vec);
    if (!(s[1] > 1e-9) || !(s[2] > 0)) continue;
    const k = (frame.height + gap) / s[2];
    if (s[0] > 0) right = Math.max(right, k * s[0]);
    else left = Math.max(left, -k * s[0]);
  }
  return { left, right };
}

/**
 * Depth of a pair of perpendicular full-height fins (at the jambs) that shades the far jamb
 * for every sample: W / |tan(HSA)|, using the fin on the sun's side. Valid only for fins AT the
 * jambs (gap 0), perpendicular to the wall (angle 0) and at least as tall as the glass.
 * Infinity when a sample has the sun straight ahead (HSA = 0) or on a side without a fin.
 */
export function finDepthClosedForm(frame: WindowFrame, samples: SunSample[], sides: "left" | "right" | "both" = "both"): number {
  let d = 0;
  for (const smp of samples) {
    const s = toLocalDir(frame, smp.vec);
    if (!(s[1] > 1e-9)) continue;
    // Sun to the right (s[0] > 0) is blocked by the right fin.
    const usable = s[0] > 0 ? sides !== "left" : s[0] < 0 ? sides !== "right" : false;
    if (!usable) return Infinity;
    d = Math.max(d, (frame.width * s[1]) / Math.abs(s[0]));
  }
  return d;
}

export interface SizeGoal {
  /**
   * Allowed largest sunlit fraction over the cut-off samples. Default 0: full cut-off, so the
   * bisection converges on the exact size (review should-fix 1). The panel uses its 0.1 %
   * tolerance only to show "met" for a design the user typed.
   */
  maxSunlit?: number;
}

export interface SizeResult {
  value: number;
  /** False when even maxValue does not meet the goal; value is then maxValue. */
  met: boolean;
  /** Largest sunlit fraction at `value`. */
  worst: number;
  /** The cut-off check at `value` (worst sample, share of samples with sun on the glass). */
  check: CutoffCheck;
}

/**
 * Smallest value v in [0, maxValue] for which build(v) meets the goal, to `tol` (m).
 *
 * The goal holds when every sample meets it, and each sample's sunlit fraction is monotone
 * in v (a larger device contains the smaller one). So the answer is the largest of the
 * per-sample answers. Samples are visited once at the running answer D; only a sample that
 * fails at D is bisected (on (D, maxValue]) and raises D; a sample that still fails at maxValue
 * ends the search (not met). In a shuffled order D rises about ln N times, so sizing costs about
 * one full check instead of one per bisection step (review B1). The result equals the plain bisection on the worst sample to within `tol`
 * (test/architect-shading-perf.test.ts).
 */
export function sizeParameter(frame: WindowFrame, build: (v: number) => DeviceSpec[], samples: SunSample[], maxValue: number, goal: SizeGoal = {}, tol = 1e-6): SizeResult {
  // A goal of 0 % sunlit means "fully shaded" in the sense of checkCutoff (sunlit <= SHADED_TOL).
  const limit = Math.max(goal.maxSunlit ?? 0, SHADED_TOL);
  const W = frame.width, H = frame.height;
  const cache = new Map<number, Element[]>();
  const elementsAt = (v: number) => {
    let e = cache.get(v);
    if (!e) {
      // v = 0 can be an invalid device (louvres need a depth > 0): use a vanishing one.
      try { e = elementsFor(build(v), W, H); } catch (err) { if (v === 0) e = elementsFor(build(1e-9), W, H); else throw err; }
      if (cache.size > 64) cache.clear();
      cache.set(v, e);
    }
    return e;
  };
  const local = samples.map((smp) => toLocalDir(frame, smp.vec));
  const sunlit = (v: number, i: number) => coverageLocal(elementsAt(v), local[i], W, H).sunlit;
  const notMet = (): SizeResult => {
    const top = checkCutoff(frame, elementsAt(maxValue), samples);
    return { value: maxValue, met: false, worst: top.worst, check: top };
  };
  // Deterministic shuffle of the front samples.
  const order: number[] = [];
  for (let i = 0; i < local.length; i++) if (local[i][1] > 1e-9) order.push(i);
  let seed = 0x9e3779b9;
  for (let i = order.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    const t = order[i]; order[i] = order[j]; order[j] = t;
  }
  let D = 0;
  for (const i of order) {
    if (sunlit(D, i) <= limit) continue;
    if (sunlit(maxValue, i) > limit) return notMet();
    let lo = D, hi = maxValue;
    while (hi - lo > tol) {
      const mid = (lo + hi) / 2;
      if (sunlit(mid, i) <= limit) hi = mid;
      else lo = mid;
    }
    D = hi;
  }
  // Every sample meets the goal at D (a sample that passed at a smaller D still passes: monotone).
  // With a full cut-off goal the check is known (all 0); otherwise measure the worst moment.
  const front = order.length;
  // Full cut-off goal: every sample is fully shaded (sunlit <= SHADED_TOL), so the check is known.
  const check: CutoffCheck = limit === SHADED_TOL ? { front, worst: 0, worstSample: null, sunlitShare: 0 } : checkCutoff(frame, elementsAt(D), samples);
  return { value: D, met: true, worst: check.worst, check };
}

/** The earlier plain bisection on the worst sample (kept as the reference for tests). */
export function sizeParameterBisect(frame: WindowFrame, build: (v: number) => DeviceSpec[], samples: SunSample[], maxValue: number, goal: SizeGoal = {}, tol = 1e-6): number | null {
  const limit = Math.max(goal.maxSunlit ?? 0, SHADED_TOL);
  const worstAt = (v: number) => {
    let els: Element[];
    try { els = elementsFor(build(v), frame.width, frame.height); } catch { els = elementsFor(build(1e-9), frame.width, frame.height); }
    return checkCutoff(frame, els, samples).worst;
  };
  if (worstAt(maxValue) > limit) return null;
  if (worstAt(0) <= limit) return 0;
  let lo = 0, hi = maxValue;
  while (hi - lo > tol) {
    const mid = (lo + hi) / 2;
    if (worstAt(mid) <= limit) hi = mid;
    else lo = mid;
  }
  return hi;
}
