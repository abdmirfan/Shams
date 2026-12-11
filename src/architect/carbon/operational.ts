/**
 * Operational carbon: Iraq grid electricity and diesel generators (pure, tested).
 *
 * Every constant names its source and how it was read when this file was written
 * (11 Dec 2026). "checked" = read in the source; "cited" = taken from Noor's licence
 * research note (/research/embodied-carbon-data.md), the primary table could not be
 * opened from the build environment; "assumption" = Noor's editable default.
 */

export type FactorStatus = "checked" | "cited" | "assumption" | "derived";

export interface OpConstant {
  value: number;
  unit: string;
  status: FactorStatus;
  source: string;
  url?: string;
  licence?: string;
}

/** Iraq, carbon intensity of electricity generation, 2024. */
export const IRAQ_GRID_2024: OpConstant = {
  value: 683.1,
  unit: "gCO2e/kWh",
  status: "checked",
  source: "Ember (2026) and other sources – with major processing by Our World in Data, \"Carbon intensity of electricity generation\", Iraq, 2024 (CSV row Iraq,IRQ,2024,683.1)",
  url: "https://ourworldindata.org/grapher/carbon-intensity-electricity",
  licence: "CC BY 4.0",
};

/** Transmission and distribution losses of the Iraqi grid. */
export const IRAQ_TD_LOSSES: OpConstant = {
  value: 0.22,
  unit: "share of generation",
  status: "cited",
  source: "Iraq, First Biennial Transparency Report to the UNFCCC (Sept 2025): transmission and distribution losses about 22 % (as reported in Noor's research note; the BTR table was not re-opened)",
  url: "https://unfccc.int/",
};

/** IPCC 2006 Vol. 2 Ch. 1 Table 1.4 (p. 1.23): gas/diesel oil, default CO2 emission factor (95 % CI 72 600–74 800). */
export const DIESEL_CO2_KG_PER_TJ: OpConstant = {
  value: 74100,
  unit: "kg CO2/TJ (NCV)",
  status: "checked",
  source: "IPCC (2006) Guidelines for National Greenhouse Gas Inventories, Vol. 2, Ch. 1, Table 1.4 (p. 1.23), gas/diesel oil; the same default is used in Ch. 2 Tables 2.2–2.5",
  url: "https://www.ipcc-nggip.iges.or.jp/public/2006gl/vol2.html",
};

/** IPCC 2006 Vol. 2 Ch. 1 Table 1.2 (p. 1.18): gas/diesel oil, default net calorific value (41.4–43.3). */
export const DIESEL_NCV_TJ_PER_GG: OpConstant = {
  value: 43.0,
  unit: "TJ/Gg (= MJ/kg)",
  status: "checked",
  source: "IPCC (2006) Guidelines, Vol. 2, Ch. 1, Table 1.2 (p. 1.18), gas/diesel oil",
  url: "https://www.ipcc-nggip.iges.or.jp/public/2006gl/vol2.html",
};

/**
 * IPCC 2006 Vol. 2 Ch. 2 stationary combustion, gas/diesel oil, CH4 and N2O defaults (kg/TJ).
 * Table 2.2 (energy industries): CH4 3, N2O 0.6. Table 2.5 (residential): CH4 10, N2O 0.6.
 * Status "cited": Ch. 2 could not be opened from the build environment; values from Noor's research note.
 */
export const DIESEL_NON_CO2 = {
  energy: { ch4: 3, n2o: 0.6, table: "Table 2.2 (energy industries)" },
  residential: { ch4: 10, n2o: 0.6, table: "Table 2.5 (residential)" },
  status: "cited" as FactorStatus,
  source: "IPCC (2006) Guidelines, Vol. 2, Ch. 2 (Stationary Combustion), gas/diesel oil",
  url: "https://www.ipcc-nggip.iges.or.jp/public/2006gl/pdf/2_Volume2/V2_2_Ch2_Stationary_Combustion.pdf",
};

/** GWP100 (IPCC AR6 WG1 Ch. 7 Table 7.15): fossil CH4 29.8, N2O 273. Status cited (not re-opened). */
export const GWP100_AR6 = { ch4: 29.8, n2o: 273, status: "cited" as FactorStatus, source: "IPCC AR6 WG1 (2021), Ch. 7, Table 7.15 (GWP100: CH4 fossil 29.8, N2O 273)" };

/** Well-to-tank, 100 % mineral diesel: UK DESNZ 2026 methodology report Table 5 (p. 23). */
export const DIESEL_WTT_KG_PER_GJ: OpConstant = {
  value: 17.5,
  unit: "kgCO2e/GJ (NCV)",
  status: "checked",
  source: "UK DESNZ, Greenhouse gas reporting: conversion factors 2026, methodology report, Table 5 (p. 23), diesel (100 % mineral diesel) WTT, from Exergia, EM Lab and COWI (2015)",
  url: "https://www.gov.uk/government/publications/greenhouse-gas-reporting-conversion-factors-2026",
  licence: "Open Government Licence v3.0",
};

/** Noor assumptions (editable in the panel and marked as assumptions there). */
export const DIESEL_DENSITY_DEFAULT = 0.84; // kg/L, assumption (EN 590 diesel is 0.820–0.845 kg/L at 15 °C)
export const LITRES_PER_KWH_DEFAULT = 0.30; // L per kWh of electricity, assumption (small/medium gensets 0.28–0.35)

export interface OperationalOptions {
  /** Annual delivered electricity, kWh. */
  annualKwh: number;
  /** Share of the electricity from diesel generators (0–1); the rest from the grid. */
  generatorShare: number;
  litresPerKwh: number;
  dieselDensity: number;
  /** Divide the grid factor by (1 − losses): delivered instead of generated electricity. */
  includeLosses: boolean;
  /** Add the diesel well-to-tank (upstream) factor. */
  includeUpstream: boolean;
  /** Which IPCC Ch. 2 table the generator's CH4 / N2O come from. */
  generatorSector: "energy" | "residential";
  studyYears: number;
  /** Grid factor override (gCO2e/kWh), e.g. a newer Ember value; null = IRAQ_GRID_2024. */
  gridOverride: number | null;
}

export interface DieselFactor {
  /** kg diesel per litre (input). */
  density: number;
  /** MJ per litre = density × NCV. */
  mjPerLitre: number;
  co2PerLitre: number;
  ch4n2oPerLitre: number;
  upstreamPerLitre: number;
  /** Total kgCO2e per litre with the chosen options. */
  perLitre: number;
  /** kgCO2e per kWh of electricity. */
  perKwh: number;
}

export function dieselFactor(o: Pick<OperationalOptions, "litresPerKwh" | "dieselDensity" | "includeUpstream" | "generatorSector">): DieselFactor {
  const mjPerLitre = o.dieselDensity * DIESEL_NCV_TJ_PER_GG.value; // kg/L × MJ/kg
  const tjPerLitre = mjPerLitre * 1e-6;
  const co2 = tjPerLitre * DIESEL_CO2_KG_PER_TJ.value;
  const nc = DIESEL_NON_CO2[o.generatorSector];
  const ch4n2o = tjPerLitre * (nc.ch4 * GWP100_AR6.ch4 + nc.n2o * GWP100_AR6.n2o);
  const up = o.includeUpstream ? (mjPerLitre / 1000) * DIESEL_WTT_KG_PER_GJ.value : 0;
  const perLitre = co2 + ch4n2o + up;
  return { density: o.dieselDensity, mjPerLitre, co2PerLitre: co2, ch4n2oPerLitre: ch4n2o, upstreamPerLitre: up, perLitre, perKwh: perLitre * o.litresPerKwh };
}

/** Grid factor in kgCO2e per kWh with the chosen options. */
export function gridFactor(o: Pick<OperationalOptions, "includeLosses" | "gridOverride">): number {
  const g = (o.gridOverride ?? IRAQ_GRID_2024.value) / 1000;
  return o.includeLosses ? g / (1 - IRAQ_TD_LOSSES.value) : g;
}

export interface OperationalResult {
  gridPerKwh: number;
  generator: DieselFactor;
  /** kgCO2e per year: all grid, all generator, and the chosen mix. */
  perYear: { grid: number; generator: number; mix: number };
  /** kgCO2e over the study period (constant factors: no grid decarbonisation is assumed). */
  overStudy: { grid: number; generator: number; mix: number };
  /** Litres of diesel per year in the mix. */
  litresPerYear: number;
}

export function operationalCarbon(o: OperationalOptions): OperationalResult {
  const g = gridFactor(o);
  const d = dieselFactor(o);
  const s = Math.min(1, Math.max(0, o.generatorShare));
  const kwh = Math.max(0, o.annualKwh);
  const perYear = { grid: kwh * g, generator: kwh * d.perKwh, mix: kwh * ((1 - s) * g + s * d.perKwh) };
  const y = Math.max(0, o.studyYears);
  return {
    gridPerKwh: g, generator: d, perYear,
    overStudy: { grid: perYear.grid * y, generator: perYear.generator * y, mix: perYear.mix * y },
    litresPerYear: kwh * s * o.litresPerKwh,
  };
}
