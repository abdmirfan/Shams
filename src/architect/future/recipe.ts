/**
 * Deterministic recipe of a future weather file. Other analyses store the recipe (not the file)
 * and call futureEpwText to rebuild the same text from the base file and the delta file.
 */
import { ensembleDeltas, morphLabel, type DeltaFile, type EnsembleKind, type Horizon, type Scenario } from "./cmip6";
import { morphEpw } from "./morph";
import type { FutureSettings } from "./settings";

/** Bump when morph.ts or the ensemble rules change the output. */
export const MORPH_METHOD = "belcher2005-v1";

export interface FutureClimateRecipe {
  kind: "cmip6-morph";
  site: string;
  baseRelease: string;
  scenario: Scenario;
  horizon: Horizon;
  ensemble: EnsembleKind;
  /** `${f.version}:${f.created}` of the delta file. */
  deltaVersion: string;
  method: string;
}

export const deltaVersionOf = (f: DeltaFile) => `${f.version}:${f.created}`;

export function makeRecipe(s: FutureSettings, site: string, baseRelease: string, f: DeltaFile): FutureClimateRecipe {
  return { kind: "cmip6-morph", site, baseRelease, scenario: s.scenario, horizon: s.horizon, ensemble: s.ensemble, deltaVersion: deltaVersionOf(f), method: MORPH_METHOD };
}

export function futureEpwText(recipe: FutureClimateRecipe, baseText: string, f: DeltaFile): { text: string; label: string; models: string[] } {
  if (recipe.kind !== "cmip6-morph") throw new RangeError(`unknown future-climate recipe kind ${String(recipe.kind)}`);
  if (recipe.method !== MORPH_METHOD) throw new RangeError(`future-climate method ${recipe.method} differs from ${MORPH_METHOD}`);
  if (recipe.deltaVersion !== deltaVersionOf(f)) throw new RangeError(`future-climate delta file ${deltaVersionOf(f)} differs from the recipe's ${recipe.deltaVersion}`);
  if (!f.cities.some((c) => c.key === recipe.site)) throw new RangeError(`no future-climate signals for ${recipe.site}`);
  const { deltas, models } = ensembleDeltas(f, recipe.site, recipe.scenario, recipe.horizon, recipe.ensemble);
  const label = morphLabel(f, recipe.scenario, recipe.horizon, models, recipe.ensemble);
  return { text: morphEpw(baseText, deltas, label).text, label: label.description, models };
}
