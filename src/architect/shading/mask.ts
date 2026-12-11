/**
 * Shading mask (Olgyay): for each sky direction, the share of the glass
 * shaded by the device. Computed with the exact coverage (coverage.ts) on a
 * regular altitude/azimuth grid, so masks of any device combination are drawn
 * the same way, not from per-type formulas.
 */
import type { WindowFrame } from "./frame";
import { toLocalDir } from "./frame";
import type { Element } from "./devices";
import { coverageLocal } from "./coverage";
import { sunVector } from "../../solar/noaa";
import { toModelAxes } from "../../solar/time";

export interface ShadingMask {
  /** Grid step (deg). */
  step: number;
  /** Altitude rows (cell centres), from step/2 up to 90 - step/2. */
  rows: number;
  /** Azimuth columns (cell centres), clockwise from true north. */
  cols: number;
  /**
   * Shaded share of the glass per cell, row-major (row = altitude band):
   * 0 = sun would reach all the glass, 1 = fully shaded by the device,
   * NaN = sun behind the glass (the wall itself shades).
   */
  shaded: Float32Array;
}

/** @param northDeg model north angle (only for model windows; typed-in windows use 0). */
export function shadingMask(frame: WindowFrame, elements: Element[], step = 2, northDeg = 0): ShadingMask {
  const rows = Math.round(90 / step), cols = Math.round(360 / step);
  const shaded = new Float32Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const alt = (r + 0.5) * step;
    for (let c = 0; c < cols; c++) {
      const az = (c + 0.5) * step;
      const v = toModelAxes(sunVector(alt, az), northDeg);
      const cov = coverageLocal(elements, toLocalDir(frame, v), frame.width, frame.height);
      shaded[r * cols + c] = cov.front ? 1 - cov.sunlit : NaN;
    }
  }
  return { step, rows, cols, shaded };
}
