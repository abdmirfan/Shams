/**
 * Condensation check of a library construction (src/materials) at a site, from
 * the project's weather file: layers get R from the ISO 6946 equivalent-layer
 * method (as uvalue.ts) and s_d = mu x d (bridged layers: area-weighted mu, a
 * screening assumption stated on the Methods page); the surface check uses the
 * construction's ISO 6946 U-value.
 */
import type { Construction, PropertyKey } from "../../materials/types";
import { constructionUValue, RSE, RSI } from "../../materials/uvalue";
import { glaser, type Climate12, type GLayer, type GlaserResult, type InteriorRules } from "./glaser";
import { MONTH_START } from "../../climate/epw";

export type PropOf = (material: string, key: PropertyKey) => number | undefined;

export interface ConstructionCheck {
  result: GlaserResult | null;
  /** Materials without a sourced vapour resistance factor: no result until the user gives one. */
  missingMu: string[];
  uValue: number;
}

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

export function checkConstruction(c: Construction, prop: PropOf, climate: Climate12, rules: InteriorRules): ConstructionCheck {
  const u = constructionUValue(c.kind, c.layers, (id) => prop(id, "conductivity"));
  const missing = new Set<string>();
  const mu = (id: string) => {
    const v = prop(id, "mu");
    if (!(typeof v === "number" && v > 0)) missing.add(id);
    return v ?? NaN;
  };
  const layers: GLayer[] = c.layers.map((l, i) => {
    const m = l.bridge ? (1 - l.bridge.fraction) * mu(l.material) + l.bridge.fraction * mu(l.bridge.material) : mu(l.material);
    return { name: l.material, R: u.layerR[i], sd: m * l.thickness };
  });
  if (missing.size) return { result: null, missingMu: [...missing], uValue: u.uValue };
  return { result: glaser(layers, climate, rules, RSI[c.kind], RSE, u.uValue), missingMu: [], uValue: u.uValue };
}
