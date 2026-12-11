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
import type { DeviceSpec } from "./devices";
import { elementsFor } from "./devices";
import { checkCutoff, type SunSample } from "./period";

const DEG = 180 / Math.PI;

/** Horizontal and vertical shadow angles (deg) of a local sun direction. HSA > 0 = sun to the right seen from outside. */
export function shadowAngles(s: Vec3): { hsa: number; vsa: number } {
  return { hsa: Math.atan2(s[0], s[1]) * DEG, vsa: Math.atan2(s[2], s[1]) * DEG };
}

/** Overhang depth (horizontal, full window width or longer) that shades the sill for every sample: (H + gap) / tan(VSA). */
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
 * for every sample: W / |tan(HSA)|, using the fin on the sun's side.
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
  /** Allowed largest sunlit fraction over the cut-off samples (0 = full cut-off). Default 0.001 (0.1 % of the glass). */
  maxSunlit?: number;
}

export interface SizeResult {
  value: number;
  /** False when even maxValue does not meet the goal; value is then maxValue. */
  met: boolean;
  worst: number;
}

/**
 * Smallest value v in [0, maxValue] for which build(v) meets the goal, to `tol` (m).
 */
export function sizeParameter(frame: WindowFrame, build: (v: number) => DeviceSpec[], samples: SunSample[], maxValue: number, goal: SizeGoal = {}, tol = 1e-4): SizeResult {
  const limit = goal.maxSunlit ?? 0.001;
  const worstAt = (v: number) => checkCutoff(frame, elementsFor(build(v), frame.width, frame.height), samples).worst;
  const top = worstAt(maxValue);
  if (top > limit) return { value: maxValue, met: false, worst: top };
  let lo = 0, hi = maxValue;
  if (worstAt(0) <= limit) return { value: 0, met: true, worst: worstAt(0) };
  while (hi - lo > tol) {
    const mid = (lo + hi) / 2;
    if (worstAt(mid) <= limit) hi = mid;
    else lo = mid;
  }
  return { value: hi, met: true, worst: worstAt(hi) };
}
