/**
 * CMIP6 monthly change signals for the built-in cities (data/future/cmip6-deltas.json,
 * made by tools/future-climate/cmip6_deltas.py) and the ensemble Noor uses.
 *
 * Ensemble (default "screened"): one run per model, equal weights, only models
 * whose current data licence (CMIP6 controlled vocabulary) is CC BY 4.0 / CC0 AND whose transient climate response
 * (TCR) lies in the IPCC AR6 likely range 1.4-2.2 K, as Hausfather et al.
 * (2022, Nature 605:26-29, "Climate simulations: recognize the 'hot model'
 * problem") recommend for projections by date. TCR values: Meehl et al.
 * (2020, Sci. Adv. 6:eaba1981) Table 2. Models without a published TCR there
 * are left out of the screened set. "all" uses every licensed model.
 * Ratio variables (rsds, sfcWind) are averaged as ratios.
 */
import type { MonthlyDeltas } from "./morph";

export type Scenario = "ssp245" | "ssp585";
export type Horizon = "2050" | "2080";
export type EnsembleKind = "screened" | "all";

export interface ModelEntry {
  member: string;
  licence_ok: boolean;
  /** Current licence from the CMIP6 controlled vocabulary; it supersedes the files' own "license" attribute (CMIP6 terms of use 6.2). */
  licence?: { id: string; history: string; url: string; source: string };
  /** The "license" attributes found in the (older) files themselves, kept for the record. */
  licences: string[];
  deltas: Record<Scenario, Record<Horizon, Record<keyof MonthlyDeltas, number[][]>>>;
}

export interface DeltaFile {
  version: number;
  created: string;
  source: string;
  baseline: [number, number];
  horizons: Record<Horizon, [number, number]>;
  cities: { key: string; lat: number; lon: number }[];
  models: Record<string, ModelEntry>;
}

/** Meehl et al. (2020) Table 2 TCR (K), for the models in the archive mirror that have all variables. */
export const TCR: Record<string, number> = {
  "ACCESS-CM2": 2.1, "CNRM-CM6-1": 2.1, "CNRM-CM6-1-HR": 2.5, "CNRM-ESM2-1": 1.9, "CanESM5": 2.7,
  "EC-Earth3-Veg": 2.6, "GFDL-CM4": 2.1, "GFDL-ESM4": 1.6, "GISS-E2-1-G": 1.8, "HadGEM3-GC31-LL": 2.6,
  "INM-CM4-8": 1.3, "IPSL-CM6A-LR": 2.3, "KACE-1-0-G": 1.4, "MIROC6": 1.6, "MPI-ESM1-2-HR": 1.7,
  "MPI-ESM1-2-LR": 1.8, "MRI-ESM2-0": 1.6, "UKESM1-0-LL": 2.8,
};
export const TCR_LIKELY: [number, number] = [1.4, 2.2];

export function ensembleModels(f: DeltaFile, kind: EnsembleKind): string[] {
  return Object.entries(f.models)
    .filter(([name, m]) => m.licence_ok && (kind === "all" || (TCR[name] != null && TCR[name] >= TCR_LIKELY[0] && TCR[name] <= TCR_LIKELY[1])))
    .map(([name]) => name)
    .sort();
}

export const SCENARIO_LABEL: Record<Scenario, string> = { ssp245: "SSP2-4.5", ssp585: "SSP5-8.5" };

/** Ensemble-mean monthly deltas for one city. */
export function ensembleDeltas(f: DeltaFile, city: string, sc: Scenario, hz: Horizon, kind: EnsembleKind = "screened"): { deltas: MonthlyDeltas; models: string[] } {
  const ci = f.cities.findIndex((c) => c.key === city);
  if (ci < 0) throw new RangeError(`no future-climate signals for ${city}`);
  const models = ensembleModels(f, kind);
  if (models.length === 0) throw new RangeError("no models in the ensemble");
  const keys: (keyof MonthlyDeltas)[] = ["tas", "tasmax", "tasmin", "hurs", "psl", "rsds", "sfcWind"];
  const out = Object.fromEntries(keys.map((k) => [k, new Array(12).fill(0)])) as unknown as MonthlyDeltas;
  for (const name of models) {
    const d = f.models[name].deltas[sc][hz];
    for (const k of keys) for (let m = 0; m < 12; m++) out[k][m] += d[k][ci][m] / models.length;
  }
  return { deltas: out, models };
}

/** The attribution text (also shown in the panel and written into the EPW header COMMENTS 1). */
export function cmip6Attribution(f: DeltaFile, models: string[]): string {
  const cc0 = models.filter((m) => f.models[m]?.licence?.id.startsWith("CC0"));
  const note = cc0.length ? ` (${cc0.join(", ")}: CC0)` : "";
  return `Contains CMIP6 model output (Eyring et al. 2016) from ${models.join(", ")}, licensed CC BY 4.0${note}; changed by Noor (monthly change factors, Belcher et al. 2005 morphing).`;
}

export function morphLabel(f: DeltaFile, sc: Scenario, hz: Horizon, models: string[], kind: EnsembleKind) {
  const [a, b] = f.horizons[hz];
  return {
    description: `${SCENARIO_LABEL[sc]} ${hz}s (${a}-${b} vs ${f.baseline[0]}-${f.baseline[1]}), mean of ${models.length} CMIP6 models${kind === "screened" ? " screened by TCR 1.4-2.2 K" : ""}`,
    tag: `CMIP6-${sc.toUpperCase()}-${hz}`,
    credits: [cmip6Attribution(f, models)],
  };
}
