/**
 * The three headline numbers of the shading designer (research §4.1 UX):
 * summer direct sun blocked, winter direct sun kept, and cut-off met or not.
 * Beam only: diffuse and reflected light still reach shaded glass (said on the result).
 */
import type { WindowFrame } from "./frame";
import type { Element } from "./devices";
import { beamOnGlass, checkCutoff, cutoffSamples, periodHours, type BeamResult, type CutoffCheck, type CutoffPeriod, type Site } from "./period";

export interface DesignSummary {
  cutoff: CutoffCheck;
  summer: BeamResult;
  winter: BeamResult;
  /** Share of winter beam on the glass that the device keeps (1 - blocked); null when no winter beam reaches the glass at all. */
  winterKept: number | null;
  /** Share of the cut-off period's beam on the glass that the device blocks; null when no beam reaches the glass in that period. */
  summerBlocked: number | null;
}

export function designSummary(frame: WindowFrame, elements: Element[], site: Site, dni: ArrayLike<number>, cutoff: CutoffPeriod, winter: CutoffPeriod): DesignSummary {
  const c = checkCutoff(frame, elements, cutoffSamples(site, cutoff));
  const s = beamOnGlass(frame, elements, site, dni, periodHours(site, cutoff));
  const w = beamOnGlass(frame, elements, site, dni, periodHours(site, winter));
  return { cutoff: c, summer: s, winter: w, winterKept: w.unshaded > 0 ? 1 - w.blocked : null, summerBlocked: s.unshaded > 0 ? s.blocked : null };
}
