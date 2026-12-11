/**
 * The bundled CLF North American Material Baselines (data/carbon/clf-baselines, CC BY-SA 4.0,
 * a separately licensed data file made by tools/carbon/clf-pdf-convert.mjs from the 2025 report,
 * or by tools/carbon/clf-convert.mjs from a CLF spreadsheet). Read-only here.
 */
import clfFile from "../../../data/carbon/clf-baselines/clf-baselines.json";
import type { CarbonFactor, DeclaredUnit } from "./types";

export interface ClfEntry {
  id: string;
  category: string;
  productType: string;
  description: string;
  geography: string;
  gwpA1A3: number;
  declaredUnit: string;
  unit: DeclaredUnit | null;
  kgPerUnit: number | null;
  gwpPerKg: number | null;
  notes: string;
  /** Where the value is: a report table and printed page (PDF conversion) or a spreadsheet sheet and row. */
  source: { table: string; page?: number; row?: number };
}

export interface ClfFile {
  dataset: string;
  publisher: string;
  version: string | null;
  revision: string | null;
  status: "converted" | "not-converted";
  statusNote?: string;
  sourcePage: string;
  licence: { name: string; url: string };
  attribution: string;
  changes: string;
  entries: ClfEntry[];
}

export const CLF = clfFile as unknown as ClfFile;

export const clfEntry = (id: string, file: ClfFile = CLF): ClfEntry | undefined => file.entries.find((e) => e.id === id);

/** CLF entries whose category, product type or description contains every word of one of the patterns. */
export function clfMatches(patterns: readonly string[], file: ClfFile = CLF, preferId?: string): ClfEntry[] {
  const fold = (s: string) => s.toLowerCase();
  const hits = file.entries.filter((e) => {
    const hay = fold(`${e.category} ${e.productType} ${e.description}`);
    return patterns.some((p) => fold(p).split(/\s+/).filter(Boolean).every((w) => hay.includes(w)));
  });
  const pref = preferId ? file.entries.find((e) => e.id === preferId) : undefined;
  return pref ? [pref, ...hits.filter((e) => e !== pref)] : hits;
}

/** "Table ES.1, p. 9" or "Sheet1, row 4". */
export const clfWhere = (e: ClfEntry): string =>
  [e.source.table, e.source.page != null ? `p. ${e.source.page}` : "", e.source.row != null ? `row ${e.source.row}` : ""].filter(Boolean).join(", ");

/** The entry as a factor (null when its declared unit could not be parsed: the user must enter it). */
export function clfFactor(e: ClfEntry, file: ClfFile = CLF): CarbonFactor | null {
  if (!e.unit) return null;
  return {
    unit: e.unit,
    values: { "A1-A3": e.gwpA1A3 },
    ...(e.kgPerUnit ? { kgPerUnit: e.kgPerUnit } : {}),
    source: {
      kind: "clf",
      label: `CLF ${file.version ?? ""} · ${e.productType || e.category} (${clfWhere(e)})`.replace(/\s+/g, " "),
      version: `${file.publisher}, ${file.version ?? "?"} (rev. ${file.revision ?? "?"})`,
      region: e.geography,
      attribution: "CLF North American Material Baselines, CC BY-SA 4.0",
      ref: clfWhere(e),
      url: file.sourcePage,
    },
  };
}
