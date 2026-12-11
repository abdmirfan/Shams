/**
 * Condensation check of a library construction (src/materials) at a site, from
 * the project's weather file: layers get R from the ISO 6946 equivalent-layer
 * method (as uvalue.ts) and s_d = mu x d (bridged layers: parallel vapour paths,
 * permeances added by area, stated on the Methods page); the surface check uses the
 * construction's ISO 6946 U-value.
 */
import type { Construction, PropertyKey } from "../../materials/types";
import { AIR_GAP, constructionUValue, RSE, RSI } from "../../materials/uvalue";
import { glaser, type Climate12, type GLayer, type GlaserResult, type InteriorRules } from "./glaser";
import { MONTH_START } from "../../climate/epw";

export type PropOf = (material: string, key: PropertyKey) => number | undefined;

export interface ConstructionCheck {
  result: GlaserResult | null;
  /** Materials without a sourced vapour resistance factor: "not checked" until a value is sourced (never guessed). */
  missingMu: string[];
  uValue: number;
  /**
   * Why no check was run although every mu is known: "interior" (partition or intermediate
   * floor, no outdoor face) or "ground" (ground contact: ISO 13788's monthly method needs an
   * outdoor climate on the outer face, the ground is handled by ISO 13370 / the energy engine).
   */
  skipped?: "interior" | "ground";
}

/**
 * s_d given to a vapour-tight layer (metal sheet). ISO 10456 lists metals as mu = infinity;
 * the Glaser method needs a finite number, and 10 000 m is several orders above any building
 * membrane (polyethylene ~ 50-100 m), so the layer passes no vapour in practice.
 */
export const VAPOUR_TIGHT_SD = 1e4;
/** Still air in an unventilated cavity (ISO 10456 Table 3 / ISO 13788: mu = 1). */
export const AIR_MU = 1;

export function monthlyClimate(dryBulb: ArrayLike<number>, rh: ArrayLike<number>): Climate12 {
  const te: number[] = [], rhe: number[] = [];
  for (let m = 0; m < 12; m++) {
    let st = 0, sr = 0, n = 0;
    for (let h = MONTH_START[m]; h < MONTH_START[m + 1]; h++) {
      const t = Number(dryBulb[h]), r = Number(rh[h]);
      if (!Number.isFinite(t) || !Number.isFinite(r)) continue;
      st += t; sr += r; n++;
    }
    if (n === 0) throw new RangeError(`no weather data in month ${m + 1}`);
    te.push(st / n); rhe.push(sr / n);
  }
  return { te, rhe };
}

/**
 * @param vapourTight true for materials with no finite mu by nature (metals); their layers get
 *   s_d = VAPOUR_TIGHT_SD. A missing mu of any other material is reported, never substituted.
 */
export function checkConstruction(c: Construction, prop: PropOf, climate: Climate12, rules: InteriorRules, vapourTight: (material: string) => boolean = () => false): ConstructionCheck {
  const exposure = c.exposure ?? "exterior";
  const u = constructionUValue(c.kind, c.layers, (id) => prop(id, "conductivity"), exposure);
  if (exposure !== "exterior") return { result: null, missingMu: [], uValue: u.uValue, skipped: exposure };
  const { layers, missing } = vapourLayers(c, u.layerR, prop, vapourTight);
  if (missing.length) return { result: null, missingMu: missing, uValue: u.uValue };
  return { result: glaser(layers, climate, rules, RSI[c.kind], RSE, u.uValue), missingMu: [], uValue: u.uValue };
}

/** The Glaser layers (R from ISO 6946, s_d from mu) and the materials whose mu is missing. */
export function vapourLayers(c: Construction, layerR: number[], prop: PropOf, vapourTight: (material: string) => boolean = () => false): { layers: GLayer[]; missing: string[] } {
  const missing = new Set<string>();
  const mu = (id: string) => {
    if (id === AIR_GAP) return AIR_MU;
    if (vapourTight(id)) return Infinity;
    const v = prop(id, "mu");
    if (!(typeof v === "number" && v > 0)) missing.add(id);
    return v ?? NaN;
  };
  const layers: GLayer[] = c.layers.map((l, i) => {
    // A bridge (mortar joints) is a parallel vapour path: permeances add over the area,
    // 1/mu_eff = (1-f)/mu_main + f/mu_bridge (a tight material contributes 0).
    const m = l.bridge
      ? 1 / ((1 - l.bridge.fraction) / mu(l.material) + l.bridge.fraction / mu(l.bridge.material))
      : mu(l.material);
    return { name: l.material, R: layerR[i], sd: Number.isFinite(m) ? m * l.thickness : Number.isNaN(m) ? NaN : VAPOUR_TIGHT_SD };
  });
  return { layers, missing: [...missing] };
}
