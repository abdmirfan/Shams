/**
 * The facts that make an exported result reproducible: which model file
 * (SHA-256), which sun-position formula, which colour set, whether glass lets
 * sunlight through, which material library and materials. CSV comments are always English; the PDF line is
 * translated (i18n export.sheet.repro*).
 */
export type SunFormula = "noaa" | "radiance";

export interface ReproInfo {
  sha256?: string;
  /** Model + companion files (hash.ts combinedSha256), when files were opened with the model. */
  sha256Combined?: string;
  companionFiles?: string[];
  sunFormula: SunFormula;
  colourSet: string;
  glassTransmits: boolean;
  /** The calculation uses the materials (daylight): glass passes its own visible transmittance, whatever the glass setting. */
  materialsUsed?: boolean;
  /** Material library version and one line per material in use (materials/scene.ts materialsStamp). */
  materials?: string[];
}

export const SUN_FORMULA_EN: Record<SunFormula, string> = {
  noaa: "NOAA solar position algorithm",
  radiance: "short sun formula of Radiance gendaymtx (as Ladybug)",
};

/** First 12 hex digits, for the sheet. */
export const shortHash = (h?: string) => (h ? h.slice(0, 12) : "");

export function csvReproComments(r: ReproInfo): string[] {
  return [
    `Model SHA-256: ${r.sha256 ?? "not available"}`,
    ...(r.sha256Combined ? [`Model + companion files (${(r.companionFiles ?? []).join(", ")}) SHA-256: ${r.sha256Combined}`] : []),
    `Sun position: ${SUN_FORMULA_EN[r.sunFormula]}`,
    `Colour set: ${r.colourSet}`,
    r.materialsUsed
      ? "Glass: each glazing passes its own visible transmittance (the model's 'Glass lets sunlight through' setting does not apply)"
      : `Glass lets sunlight through: ${r.glassTransmits ? "on (glass is left out and passes 100 % of the sun, not Honeybee's visible transmittance of 0.64)" : "off (glass blocks like any other surface)"}`,
    ...(r.materials?.length ? [r.materials[0], ...(r.materials.length > 1 ? [r.materialsUsed ? "Materials in the model (used by this calculation):" : "Materials in the model (recorded for reference; this calculation does not use them):", ...r.materials.slice(1)] : [])] : []),
  ];
}
