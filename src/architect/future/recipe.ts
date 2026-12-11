/**
 * Deterministic recipe of a future weather file. Other analyses store the recipe (not the file)
 * and call futureEpwText to rebuild the same text from the base file and the delta file.
 */
import { checkChoice, ensembleDeltas, morphLabel, type DeltaFile, type EnsembleKind, type Horizon, type Scenario } from "./cmip6";
import { morphEpw } from "./morph";
import type { FutureSettings } from "./settings";

/**
 * Bump when morph.ts or the ensemble rules change the output.
 * v2: TCR from IPCC AR6 Table 7.SM.5 first (FGOALS-g3 joins the screened set), cloud cover morphed with
 * CMIP6 clt, dew point recomputed from morphed T and RH, land-fraction weighted deltas, new header text.
 */
export const MORPH_METHOD = "belcher2005-v2";

export interface FutureClimateRecipe {
  kind: "cmip6-morph";
  site: string;
  baseRelease: string;
  scenario: Scenario;
  horizon: Horizon;
  ensemble: EnsembleKind;
  /** Content hash (SHA-256) of the delta file, as stored in it by tools/future-climate/cmip6_deltas.py. */
  deltaVersion: string;
  method: string;
  /** The models averaged (source_ids, sorted). */
  models: string[];
}

/** The delta file's stored content hash; files without one (pre-v2) cannot back a recipe. */
export function deltaVersionOf(f: DeltaFile): string {
  if (!f.sha256 || !/^[0-9a-f]{64}$/.test(f.sha256)) throw new RangeError("future-climate delta file has no content hash");
  return `sha256:${f.sha256}`;
}

export function makeRecipe(s: FutureSettings, site: string, baseRelease: string, f: DeltaFile): FutureClimateRecipe {
  const { models } = ensembleDeltas(f, site, s.scenario, s.horizon, s.ensemble);
  return { kind: "cmip6-morph", site, baseRelease, scenario: s.scenario, horizon: s.horizon, ensemble: s.ensemble, deltaVersion: deltaVersionOf(f), method: MORPH_METHOD, models };
}

export function futureEpwText(recipe: FutureClimateRecipe, baseText: string, f: DeltaFile): { text: string; label: string; models: string[] } {
  if (recipe.kind !== "cmip6-morph") throw new RangeError(`unknown future-climate recipe kind ${String(recipe.kind)}`);
  if (recipe.method !== MORPH_METHOD) throw new RangeError(`future-climate method ${recipe.method} differs from ${MORPH_METHOD}`);
  checkChoice(recipe.scenario, recipe.horizon, recipe.ensemble);
  if (recipe.deltaVersion !== deltaVersionOf(f)) throw new RangeError(`future-climate delta file ${deltaVersionOf(f)} differs from the recipe's ${recipe.deltaVersion}`);
  if (!f.cities.some((c) => c.key === recipe.site)) throw new RangeError(`no future-climate signals for ${recipe.site}`);
  const { deltas, models } = ensembleDeltas(f, recipe.site, recipe.scenario, recipe.horizon, recipe.ensemble);
  if (!Array.isArray(recipe.models) || recipe.models.join(",") !== models.join(","))
    throw new RangeError(`future-climate models ${models.join(", ")} differ from the recipe's ${Array.isArray(recipe.models) ? recipe.models.join(", ") : "(none)"}`);
  const label = morphLabel(f, recipe.scenario, recipe.horizon, models, recipe.ensemble);
  return { text: morphEpw(baseText, deltas, label).text, label: label.description, models };
}
