/**
 * Embodied carbon of constructions and of a bill of quantities (pure, tested).
 *
 * Per m² of a construction, each layer gives a quantity in the factor's declared unit
 * (mass = thickness × area fraction × density, volume = thickness × area fraction, ...),
 * times the factor per module. A bridge (mortar joints) takes its area fraction from the
 * layer; the main material keeps the rest. Air gaps carry no material.
 *
 * A4 is computed from the layer mass and the transport legs (kgCO2e per tonne·km × km).
 * C1-C4 and D come only from the material's factor, where its source gives them. A module no
 * source gives is null ("–", not declared); a module some materials lack is "incomplete", with
 * the materials named, and its totals are lower bounds ("≥"). Nothing missing is ever read as
 * zero. D is kept beside the total (EN 15978). A5 and B1-B7 are not counted.
 */
import type { Construction } from "../../materials/types";
import { MODULES, type CarbonFactor, type DeclaredUnit, type Module, type TransportLeg } from "./types";

export const AIR_GAP_ID = "air-gap";

export type PropFn = (id: string, key: "density" | "conductivity") => number | undefined;
export type FactorFn = (materialId: string) => CarbonFactor | null;

export type LayerIssue =
  | "noFactor" // no factor chosen for this material
  | "noDensity" // factor per kg, material has no density
  | "noConductivity" // factor per m²·RSI, material has no conductivity
  | "perArea"; // factor per m² of product: thickness not taken into account

export interface LayerPart {
  material: string;
  /** Area fraction of the construction face (1 without a bridge). */
  fraction: number;
  thickness: number;
  /** kg per m² of construction, or null without a density. */
  mass: number | null;
  /** m³ per m² of construction. */
  volume: number;
  /** Quantity in the factor's declared units per m² of construction (null when it cannot be expressed). */
  quantity: number | null;
  factor: CarbonFactor | null;
  /** kgCO2e per m² of construction per module (only modules the factor gives; A4 from transport). */
  values: Partial<Record<Module, number>>;
  issues: LayerIssue[];
}

/** Values per module; null where no part of the construction (or no line) has the module: "–", never 0. */
export type ModuleValues = Record<Module, number | null>;

export interface ConstructionCarbon {
  construction: string;
  parts: LayerPart[];
  /** kgCO2e per m², summed over the parts that have the module; null when none has it. */
  perM2: ModuleValues;
  /** Modules some part lacks while it counts (shown as incomplete, totals as "≥"). */
  incomplete: Module[];
  /** Per module, the materials that lack it while it counts (for the incomplete note). */
  missing: Partial<Record<Module, string[]>>;
  massPerM2: number;
}

const emptyValues = (): ModuleValues => Object.fromEntries(MODULES.map((m) => [m, null])) as ModuleValues;

/** Quantity of `unit` in a layer part; null when the conversion needs a property the material lacks. */
export function quantityIn(unit: DeclaredUnit, p: { fraction: number; thickness: number; mass: number | null; conductivity?: number }): number | null {
  const n = unit.amount > 0 ? unit.amount : 1;
  switch (unit.kind) {
    case "kg": return p.mass == null ? null : p.mass / n;
    case "m3": return (p.thickness * p.fraction) / n;
    case "m2": return p.fraction / n;
    case "m2RSI": return p.conductivity && p.conductivity > 0 ? (p.fraction * (p.thickness / p.conductivity)) / n : null;
  }
}

/** kgCO2e per tonne·km × km summed over legs (legs without a factor are skipped). */
export function transportPerTonne(legs: readonly TransportLeg[]): number | null {
  let sum = 0, any = false;
  for (const l of legs) if (l.factor != null && Number.isFinite(l.factor) && l.km > 0) { sum += l.factor * l.km; any = true; }
  return any ? sum : null;
}

export function constructionCarbon(c: Construction, prop: PropFn, factorOf: FactorFn, legs: readonly TransportLeg[] = []): ConstructionCarbon {
  const parts: LayerPart[] = [];
  const perTonne = transportPerTonne(legs);
  for (const layer of c.layers) {
    if (layer.material === AIR_GAP_ID) continue;
    const bridge = layer.bridge && layer.bridge.fraction > 0 && layer.bridge.fraction < 1 ? layer.bridge : null;
    const pieces = bridge
      ? [{ material: layer.material, fraction: 1 - bridge.fraction }, { material: bridge.material, fraction: bridge.fraction }]
      : [{ material: layer.material, fraction: 1 }];
    for (const pc of pieces) {
      const density = prop(pc.material, "density");
      const volume = layer.thickness * pc.fraction;
      const mass = density != null ? volume * density : null;
      const factor = factorOf(pc.material);
      const issues: LayerIssue[] = [];
      const values: Partial<Record<Module, number>> = {};
      let quantity: number | null = null;
      if (!factor) issues.push("noFactor");
      else {
        quantity = quantityIn(factor.unit, { fraction: pc.fraction, thickness: layer.thickness, mass, conductivity: prop(pc.material, "conductivity") });
        if (quantity == null) issues.push(factor.unit.kind === "kg" ? "noDensity" : "noConductivity");
        if (factor.unit.kind === "m2") issues.push("perArea");
        if (quantity != null) for (const [m, v] of Object.entries(factor.values) as [Module, number][]) if (m !== "A4" && Number.isFinite(v)) values[m] = quantity * v;
      }
      if (perTonne != null && mass != null) values.A4 = (mass / 1000) * perTonne;
      else if (mass == null && perTonne != null && !issues.includes("noDensity")) issues.push("noDensity");
      parts.push({ material: pc.material, fraction: pc.fraction, thickness: layer.thickness, mass, volume, quantity, factor, values, issues });
    }
  }
  const perM2 = emptyValues();
  const missing: Partial<Record<Module, string[]>> = {};
  const lack = (m: Module, id: string) => { const l = (missing[m] ??= []); if (!l.includes(id)) l.push(id); };
  for (const m of MODULES) {
    const has = parts.filter((p) => p.values[m] != null);
    if (has.length) perM2[m] = has.reduce((a, p) => a + p.values[m]!, 0);
    // A1-A3 counts for every part. A4 counts for every part once a transport factor is given.
    // C1-C4 and D count once any material's source gives them (else the module is "not declared").
    const counts = m === "A1-A3" || (m === "A4" ? perTonne != null : has.length > 0);
    if (counts) for (const p of parts) if (p.values[m] == null) lack(m, p.material);
  }
  const incomplete = MODULES.filter((m) => missing[m]?.length);
  return { construction: c.id, parts, perM2, incomplete, missing, massPerM2: parts.reduce((a, p) => a + (p.mass ?? 0), 0) };
}

/** Modules added in the life-cycle total (D is reported beside it, EN 15978). */
export const SUMMED: readonly Module[] = ["A1-A3", "A4", "C1", "C2", "C3", "C4"];

/** Sum of the given modules that have a value; null when none has one. */
export function lifeCycleTotal(v: ModuleValues, modules: readonly Module[] = SUMMED): number | null {
  let s = 0, any = false;
  for (const m of modules) if (v[m] != null) { s += v[m]!; any = true; }
  return any ? s : null;
}

export interface BoqLine { construction: string; area: number }
export interface BoqLineResult { line: BoqLine; carbon: ConstructionCarbon; total: ModuleValues }
export interface BoqResult {
  lines: BoqLineResult[];
  total: ModuleValues;
  /** Total per m² of floor area, when a floor area is given. */
  perFloorM2: ModuleValues | null;
  /** Modules that lack data for some material (their totals are lower bounds). */
  incomplete: Module[];
  /** Per incomplete module, the materials without a value. */
  missing: Partial<Record<Module, string[]>>;
  /** Modules of SUMMED that have a value somewhere: what the total column adds up. */
  summed: Module[];
  unknownConstructions: string[];
}

export function boqCarbon(
  lines: readonly BoqLine[], getConstruction: (id: string) => Construction | undefined,
  prop: PropFn, factorOf: FactorFn, legs: readonly TransportLeg[] = [], floorArea: number | null = null,
): BoqResult {
  const total = emptyValues();
  const out: BoqLineResult[] = [];
  const missing: Partial<Record<Module, string[]>> = {};
  const unknown: string[] = [];
  for (const line of lines) {
    const c = getConstruction(line.construction);
    if (!c) { unknown.push(line.construction); continue; }
    const carbon = constructionCarbon(c, prop, factorOf, legs);
    const t = emptyValues();
    for (const m of MODULES) {
      const v = carbon.perM2[m];
      if (v == null) continue;
      t[m] = v * line.area;
      total[m] = (total[m] ?? 0) + t[m]!;
    }
    out.push({ line, carbon, total: t });
  }
  // A module that counts on one line counts on all: a line without it is then missing it too.
  for (const m of MODULES) {
    const counts = out.some((l) => l.carbon.perM2[m] != null || l.carbon.missing[m]?.length);
    if (!counts) continue;
    for (const l of out) {
      const ids = l.carbon.missing[m] ?? (l.carbon.perM2[m] == null ? l.carbon.parts.map((p) => p.material) : []);
      for (const id of ids) { const a = (missing[m] ??= []); if (!a.includes(id)) a.push(id); }
    }
  }
  let perFloorM2: ModuleValues | null = null;
  if (floorArea != null && floorArea > 0) {
    perFloorM2 = emptyValues();
    for (const m of MODULES) perFloorM2[m] = total[m] == null ? null : total[m]! / floorArea;
  }
  const incomplete = MODULES.filter((m) => missing[m]?.length);
  const summed = SUMMED.filter((m) => total[m] != null);
  return { lines: out, total, perFloorM2, incomplete, missing, summed, unknownConstructions: unknown };
}
