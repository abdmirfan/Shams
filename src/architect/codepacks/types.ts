/**
 * Code-pack data types (DESIGN.md §3). Plain data: no DOM, no THREE.
 */

export type Status = "verified" | "needs-purchase" | "not-transcribed";
export const STATUSES: readonly Status[] = ["verified", "needs-purchase", "not-transcribed"];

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
  /** The row applies when the pack option `id` is one of `values`. */
  option?: { id: string; values: string[] };
  /** Window-to-wall ratio range, % (either bound optional). */
  wwr?: { min?: number; max?: number };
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
  /** Only on verified rows (null otherwise, and on verified "info" rows). */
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
