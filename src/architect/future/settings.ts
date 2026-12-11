/** Settings of the future-climate panel (saved in the project under ProjectState.analyses). */
import type { EnsembleKind, Horizon, Scenario } from "./cmip6";

export interface FutureSettings {
  v: 1;
  scenario: Scenario;
  horizon: Horizon;
  ensemble: EnsembleKind;
}

export const defaultSettings = (): FutureSettings => ({ v: 1, scenario: "ssp245", horizon: "2050", ensemble: "screened" });

/** Bounds-checked settings from anything: bad fields fall back to the default. */
export function normalizeSettings(s: unknown): FutureSettings {
  const d = defaultSettings();
  const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
  return {
    v: 1,
    scenario: o.scenario === "ssp245" || o.scenario === "ssp585" ? o.scenario : d.scenario,
    horizon: o.horizon === "2050" || o.horizon === "2080" ? o.horizon : d.horizon,
    ensemble: o.ensemble === "screened" || o.ensemble === "all" ? o.ensemble : d.ensemble,
  };
}
