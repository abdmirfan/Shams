/**
 * Data credits printed on exports. The ERA5 attribution is the CC-BY-4.0
 * text from SPEC-v1.md ("Climate data"), kept word for word in English in
 * both languages (the Arabic sheet adds a translation above it).
 */
import { APP_VERSION } from "../project/format";

export { APP_VERSION };

export const ERA5_CREDIT =
  "Contains modified Copernicus Climate Change Service information 2026. Typical year selected (ISO 15927-4), months joined with 6-hour blends and direct normal irradiance derived by Noor (the full list of changes of each release is in its EPW header and on the Methods page); neither the European Commission nor ECMWF is responsible for any use of this information.";

/**
 * Credit for releases whose direct/diffuse split was corrected to satellite data (2026.2d): PVGIS
 * asks to acknowledge the EC JRC; the CM SAF licence requires "copyright (year) EUMETSAT" and asks
 * for the CM SAF acknowledgement and the product DOI.
 */
export const SARAH_CREDIT =
  "Direct/diffuse split corrected to monthly diffuse fractions from PVGIS (Photovoltaic Geographical Information System of the European Commission Joint Research Centre), PVGIS-SARAH3 2005-2023. Satellite data copyright 2023 EUMETSAT: the work performed was done (i.a.) by using data from EUMETSAT's Satellite Application Facility on Climate Monitoring (CM SAF), SARAH-3, doi:10.5676/EUM_SAF_CM/SARAH/V003 (Pfeifroth et al. 2024, ESSD 16, 5243).";
export const SARAH_CREDIT_SHORT = "Radiation split: PVGIS-SARAH3 (EC JRC), satellite data copyright 2023 EUMETSAT (CM SAF)";
/** Releases built with SARAH_CREDIT data. */
export const SATELLITE_RELEASES: ReadonlySet<string> = new Set(["2026.2d"]);
export const satelliteRelease = (release?: string | null): boolean => !!release && SATELLITE_RELEASES.has(release);

export const ERA5_CITATION = "Hersbach et al., ERA5 hourly data on single levels, DOI 10.24381/cds.adbb2d47.";

/**
 * CMIP6 credit for exports that include future-climate results or files (CC BY 4.0, with the
 * CMIP6 Terms of Use acknowledgement). The full per-model list with data-citation DOIs is
 * data/future/CMIP6-CREDITS.txt (also in src/architect/future/credits.ts, CMIP6_CREDITS.text).
 */
export const CMIP6_CREDIT =
  "Future climate: contains CMIP6 model output (the CMIP6 multi-model ensemble; Eyring et al. 2016, doi:10.5194/gmd-9-1937-2016; ScenarioMIP, O'Neill et al. 2016, doi:10.5194/gmd-9-3461-2016), licensed CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/; GISS-E2-1-G: CC0 1.0). Changed by Noor: monthly change factors applied to the ERA5 typical year by morphing (Belcher et al. 2005). Model institutions and data citations: Noor Methods page and CMIP6-CREDITS.txt.";
/** Short form for on-screen chart footers (exports carry CMIP6_CREDIT and the per-model attribution). */
export const CMIP6_CREDIT_SHORT = "Future climate: contains CMIP6 model output (CC BY 4.0), changed by Noor (Belcher et al. 2005 morphing)";
export const CMIP6_ACKNOWLEDGEMENT =
  "We acknowledge the World Climate Research Programme, which, through its Working Group on Coupled Modelling, coordinated and promoted CMIP6. We thank the climate modeling groups for producing and making available their model output, the Earth System Grid Federation (ESGF) for archiving the data and providing access, and the multiple funding agencies who support CMIP6 and ESGF.";
