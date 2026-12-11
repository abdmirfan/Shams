/**
 * Attribution lines of every data source the carbon tool can use (shown in the panel's
 * "Data credits" and, through the main build, on the Methods page and in THIRD_PARTY_NOTICES).
 */
import { CLF } from "./clf";
import { OEKOBAUDAT_NOTICE } from "./oekobaudat";
import { DIESEL_CO2_KG_PER_TJ, DIESEL_NON_CO2, DIESEL_WTT_KG_PER_GJ, IRAQ_GRID_2024, IRAQ_TD_LOSSES, IRAQ_TOTAL_LOSSES_2025 } from "./operational";

export interface Credit { id: string; text: string; url: string; licence: string }

export const CARBON_CREDITS: Credit[] = [
  { id: "clf", text: CLF.attribution, url: CLF.sourcePage, licence: "CC BY-SA 4.0" },
  { id: "oekobaudat", text: OEKOBAUDAT_NOTICE, url: "https://www.oekobaudat.de", licence: "ÖKOBAUDAT terms of use (data fetched by the user's copy; not redistributed)" },
  { id: "ember-owid", text: `Electricity carbon intensity: ${IRAQ_GRID_2024.source}. Licensed under CC BY 4.0.`, url: IRAQ_GRID_2024.url!, licence: "CC BY 4.0" },
  { id: "ipcc2006", text: `Diesel combustion: ${DIESEL_CO2_KG_PER_TJ.source}; CH4 and N2O: ${DIESEL_NON_CO2.source}, Tables 2.2 and 2.5; GWP100 from IPCC AR6 WG1 Table 7.15.`, url: DIESEL_CO2_KG_PER_TJ.url!, licence: "IPCC publication (default factors cited)" },
  { id: "desnz2026", text: `Contains public sector information licensed under the Open Government Licence v3.0: ${DIESEL_WTT_KG_PER_GJ.source}; freight factors (A4) from the 2026 full set, sheets “Freighting goods” and “WTT- delivery vehs & freight”.`, url: DIESEL_WTT_KG_PER_GJ.url!, licence: "OGL v3.0" },
  { id: "iraq-btr", text: `Grid losses (technical, used when "include grid losses" is on): ${IRAQ_TD_LOSSES.source}.`, url: IRAQ_TD_LOSSES.url!, licence: "UNFCCC submission (figure cited)" },
  { id: "iraq-moe-2025", text: `Total grid losses, for information only (includes commercial losses; not used in any factor): ${IRAQ_TOTAL_LOSSES_2025.source}.`, url: IRAQ_TOTAL_LOSSES_2025.url!, licence: "news report (figure cited)" },
];
