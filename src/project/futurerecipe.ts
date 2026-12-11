/**
 * The future weather file as a project saves it (ProjectState.futureClimate): pure, so the project
 * format (format.ts) can check it without loading the climate code. See futureclimate.ts.
 */
import { SCENARIO_LABEL, SCENARIOS, HORIZONS, ENSEMBLES } from "../architect/future/cmip6";
import type { FutureClimateRecipe } from "../architect/future/recipe";

/** As saved in ProjectState.futureClimate. */
export interface SavedFutureClimate {
  recipe: FutureClimateRecipe;
  /** SHA-256 (hex) of the file the recipe gave when it was chosen; absent where Web Crypto was missing. */
  sha256?: string;
}

/** "SSP2-4.5 2050s". */
export function futureShortLabel(r: FutureClimateRecipe): string {
  return `${SCENARIO_LABEL[r.scenario] ?? r.scenario} ${r.horizon}s`;
}

/** A saved future climate from anything (project file): null unless every field has the right type. */
export function cleanSavedFutureClimate(o: unknown): SavedFutureClimate | null {
  if (!o || typeof o !== "object") return null;
  const v = o as Record<string, unknown>;
  const r = v.recipe as Record<string, unknown> | undefined;
  if (!r || typeof r !== "object" || r.kind !== "cmip6-morph") return null;
  const str = (x: unknown, max = 64) => typeof x === "string" && x.length > 0 && x.length <= max;
  if (!str(r.site) || !str(r.baseRelease) || !str(r.method) || !str(r.deltaVersion, 80)) return null;
  if (!SCENARIOS.includes(r.scenario as never) || !HORIZONS.includes(r.horizon as never) || !ENSEMBLES.includes(r.ensemble as never)) return null;
  if (!Array.isArray(r.models) || r.models.length === 0 || r.models.length > 200 || !r.models.every((m) => str(m))) return null;
  const recipe: FutureClimateRecipe = {
    kind: "cmip6-morph",
    site: r.site as string,
    baseRelease: r.baseRelease as string,
    scenario: r.scenario as FutureClimateRecipe["scenario"],
    horizon: r.horizon as FutureClimateRecipe["horizon"],
    ensemble: r.ensemble as FutureClimateRecipe["ensemble"],
    deltaVersion: r.deltaVersion as string,
    method: r.method as string,
    models: [...(r.models as string[])],
  };
  const sha = typeof v.sha256 === "string" && /^[0-9a-f]{64}$/.test(v.sha256) ? v.sha256 : undefined;
  return sha ? { recipe, sha256: sha } : { recipe };
}

