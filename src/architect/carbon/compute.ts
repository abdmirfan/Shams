/**
 * Embodied carbon of constructions and of a bill of quantities (pure, tested).
 *
 * Per m² of a construction, each layer gives a quantity in the factor's declared unit
 * (mass = thickness × area fraction × density, volume = thickness × area fraction, ...),
 * times the factor per module. A bridge (mortar joints) takes its area fraction from the
 * layer; the main material keeps the rest. Air gaps carry no material.
 *
 * A4 is computed from the layer mass and the transport legs (kgCO2e per tonne·km × km).
 * C3, C4 and D come only from the material's factor, where its source gives them; a missing
 * module is reported as missing, never as zero. D is kept beside the total (EN 15978).
 */
import type { Construction } from "../../materials/types";
import type { CarbonFactor, DeclaredUnit, Module, TransportLeg } from "./types";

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

export interface ConstructionCarbon {
  construction: string;
  parts: LayerPart[];
  /** kgCO2e per m², summed over parts that have the module. */
  perM2: Record<Module, number>;
  /** Modules some part lacks (shown as incomplete). */
  incomplete: Module[];
  massPerM2: number;
}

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
  const perM2 = { "A1-A3": 0, A4: 0, C3: 0, C4: 0, D: 0 } as Record<Module, number>;
  const incomplete = new Set<Module>();
  for (const p of parts) {
    for (const m of Object.keys(perM2) as Module[]) {
      const v = p.values[m];
      if (v != null) perM2[m] += v;
      else if (m === "A1-A3" || (m === "A4" && perTonne != null)) incomplete.add(m);
    }
  }
  // C3 / C4 / D are incomplete only when some material gives them and others do not.
  for (const m of ["C3", "C4", "D"] as Module[]) {
    const has = parts.filter((p) => p.values[m] != null).length;
    if (has > 0 && has < parts.length) incomplete.add(m);
  }
  return { construction: c.id, parts, perM2, incomplete: [...incomplete], massPerM2: parts.reduce((a, p) => a + (p.mass ?? 0), 0) };
}

/** A1-A3 + A4 + C3 + C4 (D reported separately). */
export const lifeCycleTotal = (v: Record<Module, number>) => v["A1-A3"] + v.A4 + v.C3 + v.C4;

export interface BoqLine { construction: string; area: number }
export interface BoqLineResult { line: BoqLine; carbon: ConstructionCarbon; total: Record<Module, number> }
export interface BoqResult {
  lines: BoqLineResult[];
  total: Record<Module, number>;
  /** Total per m² of floor area, when a floor area is given. */
  perFloorM2: Record<Module, number> | null;
  incomplete: Module[];
  unknownConstructions: string[];
}

export function boqCarbon(
  lines: readonly BoqLine[], getConstruction: (id: string) => Construction | undefined,
  prop: PropFn, factorOf: FactorFn, legs: readonly TransportLeg[] = [], floorArea: number | null = null,
): BoqResult {
  const total = { "A1-A3": 0, A4: 0, C3: 0, C4: 0, D: 0 } as Record<Module, number>;
  const out: BoqLineResult[] = [];
  const incomplete = new Set<Module>();
  const unknown: string[] = [];
  for (const line of lines) {
    const c = getConstruction(line.construction);
    if (!c) { unknown.push(line.construction); continue; }
    const carbon = constructionCarbon(c, prop, factorOf, legs);
    const t = {} as Record<Module, number>;
    for (const m of Object.keys(total) as Module[]) { t[m] = carbon.perM2[m] * line.area; total[m] += t[m]; }
    carbon.incomplete.forEach((m) => incomplete.add(m));
    out.push({ line, carbon, total: t });
  }
  let perFloorM2: Record<Module, number> | null = null;
  if (floorArea != null && floorArea > 0) {
    perFloorM2 = {} as Record<Module, number>;
    for (const m of Object.keys(total) as Module[]) perFloorM2[m] = total[m] / floorArea;
  }
  return { lines: out, total, perFloorM2, incomplete: [...incomplete], unknownConstructions: unknown };
}
