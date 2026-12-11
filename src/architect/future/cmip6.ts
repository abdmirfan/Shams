/**
 * CMIP6 monthly change signals for the built-in cities (data/future/cmip6-deltas.json,
 * made by tools/future-climate/cmip6_deltas.py) and the ensemble Noor uses.
 *
 * Ensemble (default "screened"): one run per model, equal weights, only models
 * whose current data licence (CMIP6 controlled vocabulary) is CC BY 4.0 / CC0 AND whose transient
 * climate response (TCR) lies in the IPCC AR6 likely range 1.4-2.2 K, as Hausfather et al.
 * (2022, Nature 605:26-29, "Climate simulations: recognize the 'hot model' problem") recommend for
 * projections by date. The screen is on TCR only (not on equilibrium climate sensitivity, ECS).
 * TCR values: see TCR_SOURCES. "all" uses every licensed model.
 * Ratio variables (rsds, sfcWind) are averaged as ratios.
 */
import type { MonthlyDeltas } from "./morph";

export type Scenario = "ssp245" | "ssp585";
export type Horizon = "2050" | "2080";
export type EnsembleKind = "screened" | "all";

export const SCENARIOS: readonly Scenario[] = ["ssp245", "ssp585"];
export const HORIZONS: readonly Horizon[] = ["2050", "2080"];
export const ENSEMBLES: readonly EnsembleKind[] = ["screened", "all"];

export interface Citation { activity: string; institution: string; text: string; doi: string }

export interface ModelEntry {
  member: string;
  licence_ok: boolean;
  /** Current licence from the CMIP6 controlled vocabulary; it supersedes the files' own "license" attribute (CMIP6 terms of use 6.2). */
  licence?: { id: string; history: string; url: string; source: string };
  /** The "license" attributes found in the (older) files themselves, kept for the record. */
  licences: string[];
  /** institution_id(s) of the model (CMIP6_CVs source_id) with their names (institution_id). */
  institutions?: { id: string; name: string }[];
  /** CMIP6 Citation Service data references of the activities and institutions read (CMIP: historical; ScenarioMIP: SSPs). */
  citations?: Citation[];
  deltas: Record<Scenario, Record<Horizon, Record<keyof MonthlyDeltas, number[][]>>>;
}

export interface DeltaFile {
  version: number;
  created: string;
  /** SHA-256 of the canonical JSON of the file without "sha256" and "created" (written by the script; used as the version). */
  sha256?: string;
  source: string;
  cv?: { repo: string; commit: string; files: string[] };
  acknowledgement?: string;
  references?: { key: string; text: string; doi: string }[];
  baseline: [number, number];
  horizons: Record<Horizon, [number, number]>;
  cities: { key: string; lat: number; lon: number }[];
  models: Record<string, ModelEntry>;
}

/**
 * TCR (K) per model and where it comes from. Rule: IPCC AR6 WGI Table 7.SM.5 (Chapter 7 Supplementary
 * Material, p. 7SM-13; itself compiled from Schlund et al. 2020, Meehl et al. 2020 and Zelinka et al.
 * 2020) where it gives a TCR; otherwise Meehl et al. (2020, Sci. Adv. 6:eaba1981) Table 2; otherwise
 * the model has no published TCR here and is left out of the screened set.
 */
export const TCR_SOURCES: Record<string, { tcr: number | null; source: string }> = {
  "ACCESS-CM2": { tcr: 2.10, source: "AR6 7.SM.5" },
  "CNRM-CM6-1": { tcr: 2.14, source: "AR6 7.SM.5" },
  "CNRM-CM6-1-HR": { tcr: 2.48, source: "AR6 7.SM.5" },
  "CNRM-ESM2-1": { tcr: 1.86, source: "AR6 7.SM.5" },
  "CanESM5": { tcr: 2.74, source: "AR6 7.SM.5" },
  "CanESM5-CanOE": { tcr: null, source: "not in AR6 7.SM.5 or Meehl 2020 Table 2" },
  "EC-Earth3": { tcr: 2.30, source: "AR6 7.SM.5 (ECS blank there)" },
  "EC-Earth3-Veg": { tcr: 2.62, source: "AR6 7.SM.5" },
  "EC-Earth3-Veg-LR": { tcr: null, source: "not in AR6 7.SM.5 or Meehl 2020 Table 2" },
  "FGOALS-g3": { tcr: 1.54, source: "AR6 7.SM.5" },
  // The row has one number and no ECS or feedbacks (no abrupt-4xCO2 analysis), so it sits in the TCR column.
  "FIO-ESM-2-0": { tcr: 2.22, source: "AR6 7.SM.5 (only value of the row)" },
  "GFDL-CM4": { tcr: 2.1, source: "Meehl 2020 Table 2 (blank in AR6 7.SM.5)" },
  "GFDL-ESM4": { tcr: 1.6, source: "Meehl 2020 Table 2 (blank in AR6 7.SM.5)" },
  "GISS-E2-1-G": { tcr: 1.80, source: "AR6 7.SM.5" },
  "HadGEM3-GC31-LL": { tcr: 2.55, source: "AR6 7.SM.5" },
  "INM-CM4-8": { tcr: 1.33, source: "AR6 7.SM.5" },
  "INM-CM5-0": { tcr: null, source: "blank in AR6 7.SM.5 and Meehl 2020 Table 2" },
  "IPSL-CM6A-LR": { tcr: 2.32, source: "AR6 7.SM.5" },
  "KACE-1-0-G": { tcr: 2.04, source: "AR6 7.SM.5 (Meehl 2020: 1.4)" },
  "MIROC6": { tcr: 1.55, source: "AR6 7.SM.5" },
  "MPI-ESM1-2-HR": { tcr: 1.66, source: "AR6 7.SM.5" },
  "MPI-ESM1-2-LR": { tcr: 1.84, source: "AR6 7.SM.5" },
  "MRI-ESM2-0": { tcr: 1.64, source: "AR6 7.SM.5" },
  "UKESM1-0-LL": { tcr: 2.79, source: "AR6 7.SM.5" },
};
/** TCR (K) of the models that have one (from TCR_SOURCES). */
export const TCR: Record<string, number> = Object.fromEntries(
  Object.entries(TCR_SOURCES).filter(([, v]) => v.tcr != null).map(([k, v]) => [k, v.tcr as number]),
);
export const TCR_LIKELY: [number, number] = [1.4, 2.2];

export function ensembleModels(f: DeltaFile, kind: EnsembleKind): string[] {
  return Object.entries(f.models)
    .filter(([name, m]) => m.licence_ok && (kind === "all" || (TCR[name] != null && TCR[name] >= TCR_LIKELY[0] && TCR[name] <= TCR_LIKELY[1])))
    .map(([name]) => name)
    .sort();
}

export const SCENARIO_LABEL: Record<Scenario, string> = { ssp245: "SSP2-4.5", ssp585: "SSP5-8.5" };

export const DELTA_KEYS: (keyof MonthlyDeltas)[] = ["tas", "tasmax", "tasmin", "hurs", "clt", "psl", "rsds", "sfcWind"];

/** RangeError unless scenario, horizon and ensemble are known values. */
export function checkChoice(sc: unknown, hz: unknown, kind: unknown): void {
  if (!SCENARIOS.includes(sc as Scenario)) throw new RangeError(`unknown future-climate scenario ${String(sc)}`);
  if (!HORIZONS.includes(hz as Horizon)) throw new RangeError(`unknown future-climate horizon ${String(hz)}`);
  if (!ENSEMBLES.includes(kind as EnsembleKind)) throw new RangeError(`unknown future-climate model set ${String(kind)}`);
}

/** One model's monthly deltas at a city. */
export function modelDeltas(f: DeltaFile, name: string, ci: number, sc: Scenario, hz: Horizon): MonthlyDeltas {
  const d = f.models[name]?.deltas?.[sc]?.[hz];
  if (!d) throw new RangeError(`no ${sc} ${hz} signals for ${name}`);
  const out = {} as MonthlyDeltas;
  for (const k of DELTA_KEYS) {
    const row = d[k]?.[ci];
    if (!row || row.length !== 12) throw new RangeError(`no ${k} signal for ${name}`);
    out[k] = [...row];
  }
  return out;
}

/** Ensemble-mean monthly deltas for one city, and every member's own deltas (for the model spread). */
export function ensembleDeltas(f: DeltaFile, city: string, sc: Scenario, hz: Horizon, kind: EnsembleKind = "screened"): { deltas: MonthlyDeltas; models: string[]; perModel: MonthlyDeltas[] } {
  checkChoice(sc, hz, kind);
  const ci = f.cities.findIndex((c) => c.key === city);
  if (ci < 0) throw new RangeError(`no future-climate signals for ${city}`);
  const models = ensembleModels(f, kind);
  if (models.length === 0) throw new RangeError("no models in the ensemble");
  const perModel = models.map((name) => modelDeltas(f, name, ci, sc, hz));
  const out = Object.fromEntries(DELTA_KEYS.map((k) => [k, new Array(12).fill(0)])) as unknown as MonthlyDeltas;
  for (const d of perModel) for (const k of DELTA_KEYS) for (let m = 0; m < 12; m++) out[k][m] += d[k][m] / models.length;
  return { deltas: out, models, perModel };
}

export const LICENCE_URL = {
  ccBy: "https://creativecommons.org/licenses/by/4.0/",
  cc0: "https://creativecommons.org/publicdomain/zero/1.0/",
};

/** "CSIRO-ARCCSS ACCESS-CM2": institution_id(s) and source_id of each model (for short credits). */
export function modelCreditNames(f: DeltaFile, models: string[]): string[] {
  return models.map((m) => {
    const ids = (f.models[m]?.institutions ?? []).map((i) => i.id);
    return ids.length ? `${m} (${ids.join("/")})` : m;
  });
}

/**
 * The short attribution (panel after a run, and the EPW header COMMENTS 1): data, creators
 * (model and institution ids), licence with its URL, changes, and where the full citation list is.
 */
export function cmip6Attribution(f: DeltaFile, models: string[], sc?: Scenario, hz?: Horizon): string {
  const cc0 = models.filter((m) => f.models[m]?.licence?.id.startsWith("CC0"));
  const note = cc0.length ? ` (${cc0.join(", ")}: CC0 1.0 ${LICENCE_URL.cc0})` : "";
  const period = hz ? `${f.horizons[hz][0]}-${f.horizons[hz][1]} vs ${f.baseline[0]}-${f.baseline[1]}` : "future vs today";
  const exp = sc ? `${SCENARIO_LABEL[sc]} ` : "";
  return `Contains CMIP6 model output (Eyring et al. 2016 doi:10.5194/gmd-9-1937-2016; ${exp}ScenarioMIP and historical runs) from ${modelCreditNames(f, models).join(", ")}, licensed CC BY 4.0 ${LICENCE_URL.ccBy}${note}. Changed by Noor: monthly change factors ${period}, interpolated to the city and averaged over the models, applied by Belcher et al. 2005 morphing. Data citations, institutions and the WCRP/ESGF acknowledgement: Noor Methods/credits (CMIP6-CREDITS.txt).`;
}

export function morphLabel(f: DeltaFile, sc: Scenario, hz: Horizon, models: string[], kind: EnsembleKind) {
  const [a, b] = f.horizons[hz];
  return {
    description: `${SCENARIO_LABEL[sc]} ${hz}s (${a}-${b} vs ${f.baseline[0]}-${f.baseline[1]}), mean of ${models.length} CMIP6 models${kind === "screened" ? " screened by transient climate response (TCR) 1.4-2.2 K" : ""}`,
    tag: `CMIP6-${sc.toUpperCase()}-${hz}`,
    credits: [cmip6Attribution(f, models, sc, hz)],
  };
}
