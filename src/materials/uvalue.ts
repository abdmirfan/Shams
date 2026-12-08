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
 */
import type { ConstructionLayer, SurfaceKind } from "./types";

export const RSE = 0.04;
export const RSI: Record<SurfaceKind, number> = { wall: 0.13, roof: 0.10, floor: 0.17 };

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

export function constructionUValue(kind: SurfaceKind, layers: ConstructionLayer[], conductivityOf: (material: string) => number | undefined): UValueResult {
  const k = (id: string) => {
    const v = conductivityOf(id);
    if (!(typeof v === "number" && v > 0)) throw new Error(`no conductivity for material "${id}"`);
    return v;
  };
  const rs = RSI[kind] + RSE;
  // Lower limit: equivalent conductivity per layer.
  const layerR = layers.map((l) => {
    if (!l.bridge) return l.thickness / k(l.material);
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
      if (b < 0) { r += l.thickness / k(l.material); return; }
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
