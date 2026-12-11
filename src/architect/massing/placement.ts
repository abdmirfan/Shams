/**
 * Where the massing sits in Noor's world. On import every model is centred in plan with its
 * base on z = 0 (src/import/importer.ts applyPlacement): the collector subtracts the
 * geometry's centre (report.sourceOrigin) and the holder adds report.shift. A .noorlink file is
 * metres and Z up, so the holder has no scale or rotation and
 *   world = massing + shift - sourceOrigin.
 * Before the massing is the model (no model, or another one), the massing is drawn in its own
 * coordinates (offset 0).
 */
import type { ImportReport } from "../../import/types";
import { MASSING_FILE } from "./mesh";

export type Vec3 = [number, number, number];

export function worldOffset(report: Pick<ImportReport, "shift" | "sourceOrigin">): Vec3 {
  const s = report.shift ?? [0, 0, 0], o = report.sourceOrigin ?? [0, 0, 0];
  return [s[0] - o[0], s[1] - o[1], s[2] - o[2]];
}

/** The model on screen is the massing (its file name and format). */
export function isMassingReport(report: Partial<ImportReport> | undefined | null): boolean {
  return !!report && report.fileName === MASSING_FILE && report.format === "noorlink" && report.units === "m";
}
