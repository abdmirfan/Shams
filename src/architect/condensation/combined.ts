/**
 * Per-layer thermal resistances that add up to ISO 6946's total resistance R_T (the combined
 * method for bridged layers), for tools that need a temperature profile through the layers
 * (the condensation check's Glaser profile and f_Rsi, the thermal-bridge tool's model layers).
 *
 * uvalue.ts (src/materials) gives each layer's lower-limit, equivalent-layer resistance
 * (layerR, summing to R''_T - Rsi - Rse) and the combined-method total R_T = (R'_T + R''_T) / 2.
 * The difference R_T - R''_T is shared among the bridged layers in proportion to their
 * lower-limit resistance, the same rule as src/materials/energy.ts (layerEquivalent) uses for the
 * energy engine. Then the layers sum to R_T - Rsi - Rse exactly, and a profile or a surface
 * factor computed from them agrees with the U-value shown (1 / R_T).
 */
import type { ConstructionLayer } from "../../materials/types";
import type { UValueResult } from "../../materials/uvalue";

export function combinedLayerR(layers: ConstructionLayer[], u: Pick<UValueResult, "layerR" | "rTotal" | "rLower">): number[] {
  const extra = u.rTotal - u.rLower;
  const bridgedR = layers.reduce((s, l, i) => s + (l.bridge ? u.layerR[i] : 0), 0);
  return layers.map((l, i) => (l.bridge && bridgedR > 0 ? u.layerR[i] + (extra * u.layerR[i]) / bridgedR : u.layerR[i]));
}
