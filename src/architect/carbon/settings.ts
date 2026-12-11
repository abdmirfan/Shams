/**
 * Settings of the carbon panel (saved in the project under ProjectState.analyses).
 *
 * ÖKOBAUDAT choices store only the dataset UUID, version and scenario; the values stay in
 * the user's local cache (Noor does not copy them into project files).
 */
import { DIESEL_DENSITY_DEFAULT, LITRES_PER_KWH_DEFAULT } from "./operational";
import { DESNZ_2026_TRANSPORT } from "./transport";
import { UNIT_KINDS, type TransportLeg, type TransportMode, type UnitKind } from "./types";

export type MaterialChoice =
  | { source: "auto" } // CLF when a mapped CLF row exists, else "no data"
  | { source: "clf"; id: string }
  | { source: "oekobaudat"; uuid: string; version: string; scenario?: string }
  /** value null until the user types one; usable only with value > 0 and a source note (resolve.ts). */
  | { source: "user"; value: number | null; unit: UnitKind; amount: number; note: string; region: string }
  | { source: "none" };

export interface CarbonSettings {
  v: 1;
  /** Bill of quantities: construction id × area (m²). */
  boq: { construction: string; area: number }[];
  /** Gross floor area (m²) for intensity per m² of floor; null = not given. */
  floorArea: number | null;
  choices: Record<string, MaterialChoice>;
  transport: TransportLeg[];
  operational: {
    annualKwh: number | null;
    /** Use the engines' simulated energy when available (hook), else annualKwh. */
    useSimulated: boolean;
    generatorShare: number;
    litresPerKwh: number;
    dieselDensity: number;
    includeLosses: boolean;
    includeUpstream: boolean;
    generatorSector: "energy" | "residential";
    gridOverride: number | null;
    studyYears: number;
  };
}

export const DEFAULT_BOQ = [
  { construction: "wall-brick-240", area: 100 },
  { construction: "roof-slab", area: 100 },
];

export function defaultSettings(): CarbonSettings {
  return {
    v: 1,
    boq: DEFAULT_BOQ.map((l) => ({ ...l })),
    floorArea: null,
    choices: {},
    transport: [{ mode: "road", km: 0, factor: DESNZ_2026_TRANSPORT.road.factor, factorSource: DESNZ_2026_TRANSPORT.road.source }],
    operational: {
      annualKwh: null, useSimulated: true, generatorShare: 0, litresPerKwh: LITRES_PER_KWH_DEFAULT, dieselDensity: DIESEL_DENSITY_DEFAULT,
      // Well-to-tank on by default: the grid factor (Ember/OWID) is a lifecycle intensity, so the
      // generator needs its fuel supply chain too for a like-for-like comparison.
      includeLosses: false, includeUpstream: true, generatorSector: "residential", gridOverride: null, studyYears: 50,
    },
  };
}

const n = (x: unknown, lo: number, hi: number): number | null => {
  const v = typeof x === "string" && x.trim() !== "" ? Number(x) : x;
  return typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
};
const str = (x: unknown, max = 300) => (typeof x === "string" ? x.slice(0, max) : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODES: TransportMode[] = ["road", "rail", "sea"];

export function normalizeChoice(x: unknown): MaterialChoice | null {
  const o = x && typeof x === "object" ? (x as Record<string, unknown>) : null;
  if (!o) return null;
  switch (o.source) {
    case "auto": return { source: "auto" };
    case "none": return { source: "none" };
    case "clf": return typeof o.id === "string" && o.id ? { source: "clf", id: o.id.slice(0, 120) } : null;
    case "oekobaudat":
      return typeof o.uuid === "string" && UUID.test(o.uuid)
        ? { source: "oekobaudat", uuid: o.uuid.toLowerCase(), version: str(o.version, 40), ...(typeof o.scenario === "string" ? { scenario: o.scenario.slice(0, 40) } : {}) }
        : null;
    case "user": {
      const value = o.value == null || o.value === "" ? null : n(o.value, -1e7, 1e7);
      const unit = UNIT_KINDS.includes(o.unit as UnitKind) ? (o.unit as UnitKind) : null;
      if ((value == null && o.value != null && o.value !== "") || !unit) return null;
      return { source: "user", value, unit, amount: n(o.amount, 1e-9, 1e9) ?? 1, note: str(o.note), region: str(o.region, 80) };
    }
  }
  return null;
}

/** Bounds-checked settings from anything (old project, hand-edited file): bad fields fall back to the default. */
export function normalizeSettings(s: unknown, known: (id: string) => boolean = () => true): CarbonSettings {
  const d = defaultSettings();
  const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
  const boq = Array.isArray(o.boq)
    ? o.boq.slice(0, 200).flatMap((l) => {
      const r = l && typeof l === "object" ? (l as Record<string, unknown>) : {};
      const area = n(r.area, 0, 1e7);
      return typeof r.construction === "string" && known(r.construction) && area != null ? [{ construction: r.construction, area }] : [];
    })
    : d.boq;
  const choices: Record<string, MaterialChoice> = {};
  if (o.choices && typeof o.choices === "object") {
    for (const [k, v] of Object.entries(o.choices as Record<string, unknown>).slice(0, 500)) {
      const c = normalizeChoice(v);
      if (c && k.length <= 80) choices[k] = c;
    }
  }
  const transport = Array.isArray(o.transport)
    ? o.transport.slice(0, 10).flatMap((l) => {
      const r = l && typeof l === "object" ? (l as Record<string, unknown>) : {};
      if (!MODES.includes(r.mode as TransportMode)) return [];
      return [{ mode: r.mode as TransportMode, km: n(r.km, 0, 1e5) ?? 0, factor: r.factor == null ? null : n(r.factor, 0, 10), factorSource: str(r.factorSource) }];
    })
    : d.transport;
  const op = o.operational && typeof o.operational === "object" ? (o.operational as Record<string, unknown>) : {};
  const dop = d.operational;
  return {
    v: 1,
    boq,
    floorArea: o.floorArea == null ? null : n(o.floorArea, 0.01, 1e7),
    choices,
    transport,
    operational: {
      annualKwh: op.annualKwh == null ? null : n(op.annualKwh, 0, 1e10),
      useSimulated: typeof op.useSimulated === "boolean" ? op.useSimulated : dop.useSimulated,
      generatorShare: n(op.generatorShare, 0, 1) ?? dop.generatorShare,
      litresPerKwh: n(op.litresPerKwh, 0.05, 2) ?? dop.litresPerKwh,
      dieselDensity: n(op.dieselDensity, 0.7, 1) ?? dop.dieselDensity,
      includeLosses: typeof op.includeLosses === "boolean" ? op.includeLosses : dop.includeLosses,
      includeUpstream: typeof op.includeUpstream === "boolean" ? op.includeUpstream : dop.includeUpstream,
      generatorSector: op.generatorSector === "energy" || op.generatorSector === "residential" ? op.generatorSector : dop.generatorSector,
      gridOverride: op.gridOverride == null ? null : n(op.gridOverride, 0, 3000),
      studyYears: n(op.studyYears, 1, 200) ?? dop.studyYears,
    },
  };
}
