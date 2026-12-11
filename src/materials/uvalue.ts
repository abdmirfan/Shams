/**
 * Thermal transmittance of layered constructions, ISO 6946:2017.
 *
 *  - Conventional surface resistances (Table 7): Rse 0.04; Rsi 0.13 for walls
 *    (horizontal heat flow), 0.10 for roofs (upward), 0.17 for floors
 *    (downward). Roofs follow the standard's convention of upward heat flow
 *    even though in an Iraqi summer the flow through a roof is downward.
 *  - Homogeneous layers: R = d / λ.
 *  - Inhomogeneous layers (mortar joints in brickwork) by the combined method
 *    (section 6.7): upper limit R'T from parallel heat-flow paths, lower limit
 *    R''T from an equivalent layer conductivity; RT = (R'T + R''T) / 2. With
 *    more than one bridged layer the paths are every combination of bridged
 *    and unbridged parts, weighted by the product of their fractions
 *    (the bridging patterns are taken as independent).
 *  - Unventilated air layers (material id AIR_GAP) between high-emissivity
 *    surfaces: ISO 6946:2007 Table 2 (= ISO 6946:2017 Table 8), linear
 *    interpolation as the standard allows; heat flow direction as for Rsi
 *    (walls horizontal, roofs upward, floors downward).
 *  - Exposure: exterior Rsi + Rse; interior (partitions, intermediate floors)
 *    Rsi on both faces; ground Rsi only (the ground is ISO 13370's part).
 */
import type { ConstructionLayer, Exposure, SurfaceKind } from "./types";

export const RSE = 0.04;
export const RSI: Record<SurfaceKind, number> = { wall: 0.13, roof: 0.10, floor: 0.17 };

/** Material id of an unventilated air layer. */
export const AIR_GAP = "air-gap";

/** ISO 6946:2007 Table 2 / ISO 6946:2017 Table 8: thickness (mm) and R (m²K/W) for heat flow upwards, horizontal, downwards. */
const AIR_TABLE: [number, number, number, number][] = [
  [0, 0, 0, 0], [5, 0.11, 0.11, 0.11], [7, 0.13, 0.13, 0.13], [10, 0.15, 0.15, 0.15], [15, 0.16, 0.17, 0.17],
  [25, 0.16, 0.18, 0.19], [50, 0.16, 0.18, 0.21], [100, 0.16, 0.18, 0.22], [300, 0.16, 0.18, 0.23],
];
const FLOW_COLUMN: Record<SurfaceKind, 1 | 2 | 3> = { roof: 1, wall: 2, floor: 3 };

/** Thermal resistance of an unventilated air layer of the given thickness (m), heat flow as for the surface kind. */
export function airGapR(thickness: number, kind: SurfaceKind): number {
  const mm = thickness * 1000, col = FLOW_COLUMN[kind];
  if (!(mm >= 0)) throw new Error("air layer thickness must be ≥ 0");
  if (mm > 300) throw new Error("air layers over 300 mm are outside ISO 6946 (treat as an unheated space)");
  for (let i = 1; i < AIR_TABLE.length; i++) {
    const a = AIR_TABLE[i - 1], b = AIR_TABLE[i];
    if (mm <= b[0]) return a[col] + ((mm - a[0]) / (b[0] - a[0])) * (b[col] - a[col]);
  }
  return AIR_TABLE[AIR_TABLE.length - 1][col];
}

/** Sum of the surface resistances for a construction of this kind and exposure. */
export function surfaceResistances(kind: SurfaceKind, exposure: Exposure = "exterior"): number {
  return exposure === "interior" ? 2 * RSI[kind] : exposure === "ground" ? RSI[kind] : RSI[kind] + RSE;
}

export interface UValueResult {
  /** Total resistance including surface resistances (m²K/W). */
  rTotal: number;
  /** Upper and lower limits (equal for homogeneous constructions). */
  rUpper: number;
  rLower: number;
  uValue: number;
  /** Resistance of each layer by the lower-limit (equivalent layer) method, for display. */
  layerR: number[];
}

export function constructionUValue(kind: SurfaceKind, layers: ConstructionLayer[], conductivityOf: (material: string) => number | undefined, exposure: Exposure = "exterior"): UValueResult {
  for (const l of layers) if (l.bridge && (l.material === AIR_GAP || l.bridge.material === AIR_GAP)) throw new Error("an air layer cannot be bridged (model the frame as its own layer)");
  const k = (id: string) => {
    const v = conductivityOf(id);
    if (!(typeof v === "number" && v > 0)) throw new Error(`no conductivity for material "${id}"`);
    return v;
  };
  // An air layer only exists between two solid layers (ISO 6946 6.9; EnergyPlus Material:AirGap).
  if (layers.length && (layers[0].material === AIR_GAP || layers[layers.length - 1].material === AIR_GAP))
    throw new Error("an air layer must lie between two solid layers, not on a face");
  const rs = surfaceResistances(kind, exposure);
  const homogeneousR = (l: ConstructionLayer) => (l.material === AIR_GAP ? airGapR(l.thickness, kind) : l.thickness / k(l.material));
  // Lower limit: equivalent conductivity per layer.
  const layerR = layers.map((l) => {
    if (!l.bridge) return homogeneousR(l);
    const f = l.bridge.fraction;
    return l.thickness / ((1 - f) * k(l.material) + f * k(l.bridge.material));
  });
  const rLower = rs + layerR.reduce((a, b) => a + b, 0);
  // Upper limit: parallel paths.
  const bridged = layers.map((l, i) => (l.bridge ? i : -1)).filter((i) => i >= 0);
  let conductance = 0;
  for (let mask = 0; mask < 1 << bridged.length; mask++) {
    let weight = 1;
    let r = rs;
    layers.forEach((l, i) => {
      const b = bridged.indexOf(i);
      if (b < 0) { r += homogeneousR(l); return; }
      const useBridge = (mask >> b) & 1;
      weight *= useBridge ? l.bridge!.fraction : 1 - l.bridge!.fraction;
      r += l.thickness / k(useBridge ? l.bridge!.material : l.material);
    });
    conductance += weight / r;
  }
  const rUpper = 1 / conductance;
  const rTotal = (rUpper + rLower) / 2;
  return { rTotal, rUpper, rLower, uValue: 1 / rTotal, layerR };
}

/** Areal heat capacity of the layers (J/m²K), Σ ρ c d; undefined when a layer lacks density or specific heat. */
export function arealHeatCapacity(layers: ConstructionLayer[], prop: (material: string, key: "density" | "specificHeat") => number | undefined): number | undefined {
  let sum = 0;
  for (const l of layers) {
    if (l.material === AIR_GAP) continue; // the air's heat capacity is negligible (ISO 13786 ignores it)
    const part = (id: string) => {
      const rho = prop(id, "density"), c = prop(id, "specificHeat");
      return rho != null && c != null ? rho * c : undefined;
    };
    const a = part(l.material);
    if (a == null) return undefined;
    if (l.bridge) {
      const b = part(l.bridge.material);
      if (b == null) return undefined;
      sum += l.thickness * ((1 - l.bridge.fraction) * a + l.bridge.fraction * b);
    } else sum += l.thickness * a;
  }
  return sum;
}
