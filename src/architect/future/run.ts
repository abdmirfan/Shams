/**
 * The job the future-climate worker runs (worker.ts) and the in-place fallback of client.ts.
 * It loads the delta file itself, so the 1.1 MB JSON never reaches the UI thread.
 */
import { checkChoice, cmip6Attribution, type DeltaFile } from "./cmip6";
import { sha256Hex } from "../../import/hash";
import { futureEpwText, makeRecipe, type FutureClimateRecipe } from "./recipe";
import { computeFuture, hasCity, type FutureResult } from "./compute";
import type { FutureSettings } from "./settings";

export interface FutureJob { baseText: string | null; siteId: string; settings: FutureSettings }
export type FutureOutcome = { status: "ok"; result: FutureResult } | { status: "unknownCity" } | { status: "noBase" };

let deltaP: Promise<DeltaFile> | null = null;
const loadDeltas = () => (deltaP ??= import("../../../data/future/cmip6-deltas.json").then((m) => m.default as unknown as DeltaFile));

export async function runFutureJob(job: FutureJob, file?: DeltaFile): Promise<FutureOutcome> {
  const f = file ?? (await loadDeltas());
  if (!hasCity(f, job.siteId)) return { status: "unknownCity" };
  if (job.baseText == null) return { status: "noBase" };
  return { status: "ok", result: computeFuture(job.baseText, f, job.siteId, job.settings) };
}

/**
 * The project's future weather file (src/project/futureclimate.ts): built from the panel's settings
 * (a new recipe) or rebuilt from a saved recipe. Either way the text comes from futureEpwText, so a
 * saved project gets the same bytes back; `sha256` lets the app check that.
 */
export interface ProjectFutureJob {
  kind: "project";
  baseText: string;
  site: string;
  baseRelease: string;
  /** Exactly one of settings (new recipe) and recipe (rebuild). */
  settings?: FutureSettings;
  recipe?: FutureClimateRecipe;
}
export interface ProjectFutureResult {
  recipe: FutureClimateRecipe;
  text: string;
  /** label.description of the morph, e.g. "SSP2-4.5 2050s (2041-2070 vs 2011-2025), mean of 12 CMIP6 models ...". */
  description: string;
  /** Per-model CMIP6 attribution (cmip6Attribution) for exports. */
  attribution: string;
  /** SHA-256 of the UTF-8 text, lower-case hex; null without Web Crypto. */
  sha256: string | null;
}

export async function runProjectJob(job: ProjectFutureJob, file?: DeltaFile): Promise<ProjectFutureResult> {
  const f = file ?? (await loadDeltas());
  if ((job.settings == null) === (job.recipe == null)) throw new RangeError("give either settings or a recipe");
  if (!hasCity(f, job.site)) throw new RangeError(`no future-climate signals for ${job.site}`);
  if (job.settings) checkChoice(job.settings.scenario, job.settings.horizon, job.settings.ensemble);
  const recipe = job.recipe ?? makeRecipe(job.settings!, job.site, job.baseRelease, f);
  if (recipe.site !== job.site || recipe.baseRelease !== job.baseRelease)
    throw new RangeError(`the recipe is for ${recipe.site} ${recipe.baseRelease}, the base file is ${job.site} ${job.baseRelease}`);
  const out = futureEpwText(recipe, job.baseText, f);
  return {
    recipe,
    text: out.text,
    description: out.label,
    attribution: cmip6Attribution(f, out.models, recipe.scenario, recipe.horizon),
    sha256: await sha256Hex(new TextEncoder().encode(out.text)),
  };
}
