/**
 * The facts that make an exported result reproducible: which model file
 * (SHA-256), which sun-position formula, which colour set, whether glass lets
 * sunlight through. CSV comments are always English; the PDF line is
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
    `Glass lets sunlight through: ${r.glassTransmits ? "on (glass is left out and passes 100 % of the sun, not Radiance's 0.6 transmittance)" : "off (glass blocks like any other surface)"}`,
  ];
}
