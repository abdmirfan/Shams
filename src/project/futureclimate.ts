/**
 * The project's future weather file. The project stores the recipe (src/architect/future/recipe.ts)
 * and the SHA-256 of the file it gave, never the file: on open the file is rebuilt in the
 * future-climate worker from the shipped base EPW and the shipped CMIP6 delta table, and checked
 * against that hash. While it applies, every reader of the project's climate (charts, radiation,
 * the analysis and report panels, engines through projectClimateText) gets the future file, through
 * the transform hook of src/climate/builtin.ts.
 *
 * It applies only to the recipe's own city and base release. If the recipe cannot be rebuilt here
 * (another delta-table or morph version, a different result hash), the plain file is used and the
 * Site panel says why; the recipe stays in the project, so a Noor that can rebuild it gets it back.
 */
import { builtinClimateText, ClimateMissingError, setClimateTransform } from "../climate/builtin";
import { CancelledError, FutureClient } from "../architect/future/client";
import type { FutureClimateRecipe } from "../architect/future/recipe";
import type { ProjectFutureResult } from "../architect/future/run";
import type { FutureSettings } from "../architect/future/settings";
import { CMIP6_CREDIT_SHORT } from "../export/credits";
import { cleanSavedFutureClimate, futureShortLabel, type SavedFutureClimate } from "./futurerecipe";

export { cleanSavedFutureClimate, futureShortLabel, type SavedFutureClimate };

/**
 * building: the file is being made (first use after open); applied: in use; notApplied: the project
 * now uses another city or release, so the plain file is used; failed: cannot be rebuilt here.
 */
export type FutureStatus = "building" | "applied" | "notApplied" | "failed";

export interface FutureClimateInfo {
  recipe: FutureClimateRecipe;
  /** Short label for headers, e.g. "SSP2-4.5 2050s". */
  label: string;
  status: FutureStatus;
  /** Long description (after it was built): scenario, periods, number of models, screening. */
  description?: string;
  /** Per-model CMIP6 attribution for exports (after it was built). */
  attribution?: string;
  /** Why it failed (status "failed"). */
  error?: string;
}

export interface FutureClimateDeps {
  siteId(): string;
  /** The project's climate release (null when its city has no built-in file). */
  release(): string | null;
  /** The climate the project uses changed (applied, removed or failed): reset climate results, redraw. */
  changed(): void;
  /** The file finished building after open (status building -> applied): redraw notes only. */
  built?(): void;
}

export class ProjectFutureClimate {
  private readonly client = new FutureClient();
  private saved: SavedFutureClimate | null = null;
  private result: ProjectFutureResult | null = null;
  private error: string | null = null;
  /** Bumped by every open/use: work of an earlier one is ignored. */
  private gen = 0;
  private building: Promise<ProjectFutureResult | null> | null = null;

  constructor(private readonly deps: FutureClimateDeps) {}

  /** What the project has (null: the plain present-day file). */
  info(): FutureClimateInfo | null {
    const s = this.saved;
    if (!s) return null;
    const base = { recipe: s.recipe, label: futureShortLabel(s.recipe) };
    if (this.error != null) return { ...base, status: "failed", error: this.error };
    if (s.recipe.site !== this.deps.siteId() || s.recipe.baseRelease !== this.deps.release()) return { ...base, status: "notApplied" };
    if (!this.result) return { ...base, status: "building" };
    return { ...base, status: "applied", description: this.result.description, attribution: this.result.attribution };
  }

  /** The future file is what the project's climate readers get now. */
  applied(): FutureClimateInfo | null {
    const i = this.info();
    return i?.status === "applied" ? i : null;
  }

  /** For ProjectState.futureClimate. */
  toSaved(): SavedFutureClimate | undefined {
    return this.saved ? JSON.parse(JSON.stringify(this.saved)) : undefined;
  }

  /**
   * A project was opened (or reset, with undefined). Does not call changed(): the app resets every
   * climate result on open anyway. The file is rebuilt now, so a recipe that fails says so at once.
   */
  open(saved: SavedFutureClimate | undefined) {
    this.saved = saved ? cleanSavedFutureClimate(saved) : null;
    this.result = null;
    this.error = null;
    this.install();
    if (this.saved && this.saved.recipe.site === this.deps.siteId() && this.saved.recipe.baseRelease === this.deps.release()) {
      const g = this.gen;
      void builtinClimateText(this.saved.recipe.site, this.saved.recipe.baseRelease).then(
        (base) => this.build(base, g),
        () => undefined, // a missing file is the Site panel's own note
      );
    }
  }

  /**
   * Use the future file made with these panel settings for the project's city and release (null:
   * back to the present-day file). Rejects (and changes nothing) when it cannot be made.
   */
  async use(settings: FutureSettings | null): Promise<FutureClimateInfo | null> {
    if (!settings) {
      if (!this.saved) return null;
      this.saved = null;
      this.result = null;
      this.error = null;
      this.install();
      this.deps.changed();
      return null;
    }
    const site = this.deps.siteId(), release = this.deps.release();
    if (!release) throw new ClimateMissingError(site);
    const base = await builtinClimateText(site, release);
    const g = ++this.gen; // an open() or use() after this one wins
    this.building = null;
    const r = await this.client.runProject({ kind: "project", baseText: base, site, baseRelease: release, settings: { ...settings } });
    if (g !== this.gen) throw new CancelledError();
    this.saved = r.sha256 ? { recipe: r.recipe, sha256: r.sha256 } : { recipe: r.recipe };
    this.result = r;
    this.error = null;
    this.install(Promise.resolve(r));
    this.deps.changed();
    return this.info();
  }

  dispose() {
    this.gen++;
    this.client.dispose();
    setClimateTransform(null);
  }

  /** Installs the transform of the current recipe (or none). `ready`: an already built result. */
  private install(ready?: Promise<ProjectFutureResult>) {
    const g = ++this.gen;
    this.building = ready ?? null;
    const s = this.saved;
    if (!s || this.error != null) {
      setClimateTransform(null);
      return;
    }
    setClimateTransform({
      site: s.recipe.site,
      release: s.recipe.baseRelease,
      key: `future${g}`,
      apply: async (base) => {
        const r = await this.build(base, g);
        return r ? { text: r.text, label: futureShortLabel(r.recipe), credit: CMIP6_CREDIT_SHORT } : null;
      },
    });
  }

  /** The built file of generation g (built once); null when it failed or g is stale. */
  private build(base: string, g: number): Promise<ProjectFutureResult | null> {
    if (g !== this.gen) return Promise.resolve(null);
    const s = this.saved!;
    this.building ??= this.client
      .runProject({ kind: "project", baseText: base, site: s.recipe.site, baseRelease: s.recipe.baseRelease, recipe: s.recipe })
      .then((r) => {
        if (s.sha256 && r.sha256 && r.sha256 !== s.sha256)
          throw new RangeError(`the rebuilt file (sha256 ${r.sha256.slice(0, 12)}) differs from the one saved with the project (${s.sha256.slice(0, 12)})`);
        if (g === this.gen) {
          this.result = r;
          this.deps.built?.();
        }
        return r;
      })
      .catch((e: unknown) => {
        if (e instanceof CancelledError || g !== this.gen) return null;
        // Cannot be rebuilt here: the plain file is used from now on, and the Site panel says why.
        console.warn("future climate not applied", e);
        this.error = e instanceof Error ? e.message : String(e);
        this.install();
        this.deps.changed();
        return null;
      });
    return this.building;
  }
}
