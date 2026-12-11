/**
 * Library constructions (src/materials) as homogeneous layers for the 2-D model.
 *
 * Each layer gets an equivalent conductivity lambda = d / R. R is the layer's ISO 6946
 * resistance (uvalue.ts): d / lambda for plain layers, the ISO 6946 table value for an
 * unventilated air layer (AIR_GAP), and for a bridged layer (brick with mortar joints) the
 * lower-limit equivalent-layer value plus its share of the combined-method correction
 * (R_T - R''_T, shared among the bridged layers in proportion to their resistance;
 * condensation/combined.ts, shared with the condensation check). So the
 * one-dimensional U of the modelled layers equals constructionUValue()'s ISO 6946 U exactly,
 * and psi = L2D - sum(U l) is free of any mismatch between the 2-D model and the U values.
 */
import type { Construction, ConstructionLayer, SurfaceKind } from "../../materials/types";
import { AIR_GAP, constructionUValue, RSE, RSI } from "../../materials/uvalue";
import { combinedLayerR } from "../condensation/combined";

export type Conductivity = (material: string) => number | undefined;

export interface ModelLayer {
  /** Material id (the main material of a bridged layer). */
  material: string;
  thickness: number;
  lambda: number;
  /** Layer resistance d / lambda (m²K/W). */
  R: number;
}

/** Layers outside first, with the equivalent conductivities described above. */
export function modelLayers(layers: ConstructionLayer[], kind: SurfaceKind, k: Conductivity): ModelLayer[] {
  const R = combinedLayerR(layers, constructionUValue(kind, layers, k, "exterior"));
  return layers.map((l, i) => ({ material: l.material, thickness: l.thickness, lambda: l.thickness / R[i], R: R[i] }));
}

/** A construction's layers, with optional EPS/XPS added: inserted behind an outer render, or outermost. */
export function withInsulation(c: Construction, material: string, thickness: number): ConstructionLayer[] {
  if (!(thickness > 0)) return c.layers.slice();
  const L = c.layers.slice();
  const at = L.length > 1 && /^plaster-|^render/.test(L[0].material) ? 1 : 0;
  L.splice(at, 0, { material, thickness });
  return L;
}

/** U of a layer stack with the given surface resistances (W/m²K). */
export function uOf(layers: ModelLayer[], rsi: number, rse: number): number {
  return 1 / (rsi + layers.reduce((s, l) => s + l.R, 0) + rse);
}

/**
 * ISO 6946 interior surface resistances (uvalue.ts) by the way the surface faces: a wall
 * (horizontal heat flow) 0.13, a ceiling seen from below (surface facing down, heat flowing up
 * in winter) 0.10, a floor seen from above (facing up, heat flowing down) 0.17. Outside 0.04.
 */
export const RSI_SIDE = RSI.wall, RSI_CEILING = RSI.roof, RSI_FLOOR = RSI.floor;
export { RSE };
/** ISO 13788 4.4.1 / ISO 10211: interior surface resistance for the surface-temperature (mould) check. */
export const RSI_MOULD = 0.25;
/**
 * Interior surface resistance on glazing and frames in that check: 0.13 m²K/W, ISO 13788
 * (2001 edition, clause 4.3.1, Table 2: "on glazing and frames" 0.13, "all other internal
 * surfaces" 0.25). Used on the dummy window panel's inside face.
 */
export const RSI_MOULD_GLAZING = 0.13;

export const thicknessOf = (layers: { thickness: number }[]) => layers.reduce((s, l) => s + l.thickness, 0);

export { AIR_GAP };
