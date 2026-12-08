/**
 * Data credits printed on exports. The ERA5 attribution is the CC-BY-4.0
 * text from SPEC-v1.md ("Climate data"), kept word for word in English in
 * both languages (the Arabic sheet adds a translation above it).
 */
import { APP_VERSION } from "../project/format";

export { APP_VERSION };

export const ERA5_CREDIT =
  "Contains modified Copernicus Climate Change Service information 2026. Typical year selected (ISO 15927-4), months joined with 6-hour blends and direct normal irradiance derived by Noor (the full list of changes of each release is in its EPW header and on the Methods page); neither the European Commission nor ECMWF is responsible for any use of this information.";

export const ERA5_CITATION = "Hersbach et al., ERA5 hourly data on single levels, DOI 10.24381/cds.adbb2d47.";
