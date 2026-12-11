/**
 * Code-pack data types (DESIGN.md §3). Plain data: no DOM, no THREE.
 */

/**
 * verified: checked by a person (or verify-pdf.mjs) against the official PDF itself: plain verdict.
 * transcribed-pending: transcribed from an official free text by an automated extraction, not yet checked
 *   against the PDF: a verdict is shown, labelled provisional; never used to change an existing check.
 * needs-purchase / not-transcribed / source-unavailable (the official copy is no longer published where it
 *   was found): no value used, no verdict.
 */
export type Status = "verified" | "transcribed-pending" | "needs-purchase" | "not-transcribed" | "source-unavailable";
export const STATUSES: readonly Status[] = ["verified", "transcribed-pending", "needs-purchase", "not-transcribed", "source-unavailable"];
/** Statuses whose rows carry a transcribed limit. */
export const HAS_VALUE: readonly Status[] = ["verified", "transcribed-pending"];

export type Comparison = "max" | "min" | "info";

/** Envelope elements a requirement can apply to. Noor computes U for the first six. */
export type Element = "wall" | "roof" | "exposedFloor" | "groundFloor" | "window" | "rooflight" | "door" | "partyWall" | "roofPitched";
export const ELEMENTS: readonly Element[] = ["wall", "roof", "exposedFloor", "groundFloor", "window", "rooflight", "door", "partyWall", "roofPitched"];

export type BuildingType = "dwelling" | "nonDwelling";
export const BUILDING_TYPES: readonly BuildingType[] = ["dwelling", "nonDwelling"];

export type ZoneSystem = "ashrae169";

export interface Bilingual { en: string; ar: string }

export interface Applicability {
  element?: Element;
  buildingTypes?: BuildingType[];
  zones?: { system: ZoneSystem; list: string[] };
  /** The row applies when, for every entry, the pack option `id` is one of `values`. */
  options?: { id: string; values: string[] }[];
  /** Window-to-wall ratio range, % (either bound optional). */
  /**
   * Window-to-wall ratio range in %. Bounds are inclusive unless flagged exclusive, e.g. "> 20 %" is
   * { min: 20, minExclusive: true } and "≤ 20 %" is { max: 20 }.
   */
  wwr?: { min?: number; max?: number; minExclusive?: boolean; maxExclusive?: boolean };
  /** ISO dates (YYYY-MM-DD): in force from (inclusive) / until (exclusive). */
  effectiveFrom?: string;
  effectiveUntil?: string;
  jurisdiction?: string;
}

export interface SourceRef {
  title: string;
  url: string;
  page?: string;
  accessed: string;
}

export interface Requirement {
  id: string;
  /** What Noor evaluates: "envelope.u", "leed.sda.avg1", "info"... (bind.ts CHECK_DEFAULTS, envelope.ts). */
  check: string;
  code: string;
  edition: string;
  clause: string;
  label: Bilingual;
  quantity: string;
  unit: string;
  comparison: Comparison;
  /** Only on verified / transcribed-pending rows (null otherwise, and on "info" rows). */
  limit: number | null;
  /** An unconfirmed reading, never used for a verdict. */
  candidate?: { value: number | null; seen: string };
  applicability?: Applicability;
  status: Status;
  source: SourceRef;
  licence: string;
  verifiedBy: string | null;
  note?: string;
}

export interface PackOption {
  id: string;
  label: Bilingual;
  values: { id: string; label: Bilingual }[];
  default: string;
}

export interface CodePack {
  format: "noor-codepack";
  formatVersion: 1;
  id: string;
  packVersion: string;
  name: Bilingual;
  summary: Bilingual;
  climateZones?: ZoneSystem;
  options?: PackOption[];
  requirements: Requirement[];
}
