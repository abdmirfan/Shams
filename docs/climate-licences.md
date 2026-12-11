# Climate data licences: can station data correct the built-in files?

Status: research note, 2026-12-08. Not legal advice. Decision needed from the owner (see "Decision").

Question: Noor's built-in typical-year files come from ERA5. The plan is to correct ERA5
temperature and humidity by month-by-hour quantile mapping against hourly station
observations (NOAA ISD / ISD-Lite), then ship the corrected files in a closed-source app that
may be sold. Are we allowed to redistribute files derived from those observations commercially?

## Short answer

- **ERA5: yes.** CC-BY-4.0: commercial use and redistribution of modified data allowed, with
  attribution and a statement that the data were changed (already in every EPW header).
  Elevation adjustment uses ERA5 orography only, so it stays under the same licence. The
  terrain field for 2026.2b came from ARCO-ERA5 (Google's public copy of the same ERA5 data,
  same CC-BY-4.0 terms); each report's `terrain_source` names the copy used.
- **NOAA ISD / ISD-Lite for Iraqi stations: not clearly.** NCEI still publishes the WMO
  Resolution 40 notice for ISD: non-U.S. data may be used within the U.S. or for
  non-commercial international activities without restriction, but *cannot be redistributed
  for commercial purposes*, and anyone redistributing must pass the notice on. The newer NOAA
  Open Data Dissemination (AWS) pages call the same files open / CC0, but NOAA can only waive
  NOAA's own rights; the conditions on non-U.S. data come from the originating country
  (Iraq) through WMO. We found no open licence from Iraq's met service.
- **Whether a quantile-mapped ERA5 file counts as "redistributing the data"** is untested. The
  correction table is built from (and reproduces) the station's month-by-hour distributions, so
  the conservative reading, also the one Copernicus applies to its own station collection, is
  that derived data carry the source's conditions.
- **Conclusion for a product that may be sold:** do not ship ISD-trained corrections by default.
  Ship ERA5 with the elevation adjustment and document the differences (the owner's fallback),
  and keep the correction pipeline ready, switched on only after one of the routes under
  "What would make it clean" is confirmed.

## Sources and what they say

### NOAA / NCEI

1. ISD FTP/HTTPS readme, "IMPORTANT NOTE": the non-U.S. data in ISD "are subject to WMO
   Resolution 40 restrictions" and "cannot be redistributed to other users or customers".
   <https://www.ncei.noaa.gov/pub/data/noaa/readme.txt>
2. NCEI's standard notice for ISD / Global Hourly / GSOD (quoted by the rOpenSci GSODR
   package from the NCEI site): "The following data and products may have conditions placed on
   their international commercial use. They can be used within the U.S. or for non-commercial
   international activities without restriction. The non-U.S. data cannot be redistributed
   for commercial purposes. Re-distribution of these data by others must provide this same
   notification."
   <https://github.com/ropensci/GSODR/blob/main/data-raw/fetch_isd-history.md>
3. ISD is superseded: no updates after 2025-08-24; NCEI's own HTTPS/FTP service for ISD,
   ISD-Lite and ISD CSV was retired on 2026-07-31; the files stay on the NOAA Open Data
   Dissemination (NODD) bucket `s3://noaa-isd-pds/` (ISD-Lite under `isd-lite/`). The successor
   is GHCNh (Global Historical Climatology Network hourly).
   <https://www.nesdis.noaa.gov/news/service-location-change-integrated-surface-data-global-hourly>,
   <https://ncei.noaa.gov/products/global-historical-climatology-network-hourly>
4. NODD registry, ISD: "NOAA data disseminated through NODD are open to the public and can be
   used as desired"; attribution requested; modified data must not be presented as original
   NOAA data. <https://registry.opendata.aws/noaa-isd>
5. NODD registry, GHCNh: CC0-1.0, "There are no restrictions on the use of the data."
   <https://registry.opendata.aws/noaa-ghcnh/> . The GHCNh metadata record itself has only
   warranty/liability text, no WMO clause.
   <https://www.ncei.noaa.gov/metadata/geoportal/rest/metadata/item/gov.noaa.ncdc:C01688/html>
6. data.gov record of the superseded ISD: licence field CC0-1.0 but rights "otherRestrictions".
   <https://catalog.data.gov/dataset/integrated-surface-dataset-global-version-superseded>

Reading: (4)-(6) are NOAA's statements about NOAA's rights in a U.S. Government work. They do
not say that the originating countries' WMO conditions no longer apply, and (1)-(2) are still
published for exactly these files. GHCNh contains the same Iraqi SYNOP/METAR reports, so moving
to GHCNh does not change the provenance of the Iraqi data.

### WMO

7. Resolution 40 (Cg-XII, 1995): Members exchange "essential" data "without charge and with no
   conditions on use"; Annex 1 item 1 of the essential list is "six-hourly surface synoptic data
   from RBSNs". For "additional" data "Members may be justified in placing conditions on their
   re-export for commercial purposes outside of the receiving country".
   <https://community.wmo.int/resolution-40>, <https://community.wmo.int/res-40-annex-i>,
   list of additional data with conditions (by Member):
   <https://old.wmo.int/extranet/pages/prog/www/ois/Operational_Information/AdditionalDataProducts_en.html>
8. WMO Unified Data Policy, Resolution 1 (Cg-Ext(2021)) replaces Resolution 40 (and 25, 60).
   "Core" data "must be exchanged, free and unrestricted, with no conditions on use" ("available
   for use, re-use and sharing without charge and with no conditions on use"). "Recommended"
   data: "Conditions may be placed on their use, for example through licences." Core surface
   data are the observations of the Global Basic Observing Network (GBON, in force
   2023-01-01, specified in WMO-No. 1160) and the climate data defined in WMO-No. 1238;
   attribution is "not considered a condition on use but is strongly encouraged".
   <https://wmo.int/wmo-unified-data-policy-resolution-res1>,
   <https://public.wmo.int/sites/default/files/Cg-Ext2021-d04-1-WMO-UNIFIED-POLICY-FOR-THE-INTERNATIONAL-approved_en_0.pdf>

Reading: under both regimes a subset of the Iraqi data is unconditional: the 00/06/12/18 UTC
SYNOP reports of RBSN stations (Res 40 "essential") and, from 2023, GBON observations (Res 1
"core"). Everything else (the intermediate hourly reports, METARs, non-RBSN stations,
2011-2022 hourly data) may carry conditions set by Iraq.

### Iraq

9. No public data licence or open-data statement from the Iraqi Meteorological Organization
   and Seismology was found. The Open Data Index (2015) rated Iraq's weather data 0 % open
   (not openly licensed, not available in bulk). <https://2015.index.okfn.org/place/iraq/weather/>
10. Copernicus' Global Land Surface Observations data policy (rev. 2, version history to
    2026-05-26), the C3S station collection that includes the same kind of data: stations are
    treated as non-commercial unless the country's open policy is verified; data before 2021
    are assumed non-commercial unless documented otherwise; "all derived data are made
    available with restriction to non-commercial use only". Iraq is not in its table of
    countries with verified open policies.
    <https://xds.ecmwf.int/licences/global-land-observations-data-policy>
11. Not checked (could not open from here): whether Iraq filed a notification of "additional
    data" conditions with WMO (link in 7). Absence of a notification would help, not settle.

## What would make it clean

In order of strength:

1. **Written permission from the Iraqi Meteorological Organization and Seismology** to use
   their hourly observations (as distributed by NOAA) to derive and distribute corrected
   climate files commercially. A one-paragraph letter is enough; ask for attribution text.
   This also opens their non-GTS stations and solar data, if any.
2. **Essential/core data only.** Train on 00, 06, 12, 18 UTC reports of RBSN stations (and,
   from 2023, GBON stations) and interpolate the correction to the other hours.
   `bias_correct.py --hours synoptic` does this. Check each station's RBSN/GBON status in
   WMO OSCAR/Surface first (<https://oscar.wmo.int/surface>). Defensible under WMO rules, but
   NCEI's blanket notice still covers the files, so this is a judgement, not a certainty.
3. **Non-commercial distribution.** If Noor (or a separate build) is free and
   non-commercial, the NCEI notice allows it; pass the notice on in the Methods page.

If none applies: ship ERA5 + elevation adjustment, documented differences, no station data in
the shipped files. Station data may still be used *internally* to measure ERA5's error (as
the TMYx comparison was), because that is use, not redistribution.

## Decision

- Default build: no station correction. What ships is only what `data/epw/releases.json` lists
  (the release manifest; `npm run check:climate`, run by every build, rejects any `c` release,
  TMYx/OneBuilding file or comparison-point build and any EPW in the build that is not listed).
  Station-corrected test builds go to `data/internal/` (git-ignored, never bundled).
- Publishing aggregate comparison statistics of ERA5 against the stations (biases, RMSE, as on the
  Methods page) is fine: they are facts about the data, not the observations themselves.
- `bias_correct.py` and the 2026.2c release name are ready; the owner switches them on after
  choosing route 1, 2 or 3 above.
- Never commit ISD/GHCNh files (`data/isd/` is git-ignored), like ERA5 raw data and TMYx.

## Attribution text (when correction is used)

"Temperature and humidity corrected by quantile mapping against hourly observations of the
Iraqi Meteorological Organization and Seismology, obtained from NOAA NCEI Integrated Surface
Database (ISD-Lite). Not original NOAA data; no endorsement by NOAA or the Iraqi Meteorological
Organization and Seismology is implied." Plus, if relying on the NCEI notice: "The non-U.S.
data cannot be redistributed for commercial purposes. Re-distribution of these data by others
must provide this same notification."

## CMIP6 climate-model data (Future climate panel)

**What ships:** `data/future/cmip6-deltas.json`. It holds monthly change factors derived by Noor from CMIP6 model output (the Pangeo/Google Cloud mirror of ESGF) for the 18 built-in cities, SSP2-4.5 and SSP5-8.5, 2041-2070 and 2071-2100 against 2011-2025. The future weather files the panel saves are ERA5 typical years morphed with these factors (Belcher et al. 2005).

**Licence:**
- The CMIP6 Terms of Use (https://pcmdi.llnl.gov/CMIP6/TermsOfUse/TermsOfUse6-2.html) say the licence in the CMIP6 controlled vocabulary supersedes the files' own "license" attribute.
- Noor uses only models whose CV licence (WCRP-CMIP/CMIP6_CVs `CMIP6_source_id.json`, pinned to commit 78a465a7dabb01e357928ea223bc5da871a6e6dc) is CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/) or CC0 1.0 (https://creativecommons.org/publicdomain/zero/1.0/; GISS-E2-1-G).
- The 24 models in the file are all licensed (23 under CC BY 4.0, 1 under CC0).

**What CC BY 4.0 §3(a) requires, and where Noor does it:**
- **Creators, in the manner the licensor asks.** The CMIP6 Data Citation Guidelines ask for the data citations, the institutions and the acknowledgement.
  - The model names with institution_ids are in each saved EPW (COMMENTS 1).
  - The full list is in `data/future/CMIP6-CREDITS.txt`: institutions with names, and the CMIP6 Citation Service data citations with DOIs (CMIP for historical, ScenarioMIP for the SSPs), taken from CMIP6_CVs `docs/CMIP6_source_id_citation.html` at the pinned commit.
  - The same list is shown in the panel before any run, and in THIRD_PARTY_NOTICES.md.
- **Changes indicated.** EPW COMMENTS 1 and the panel say "Changed by Noor: monthly change factors … applied by Belcher et al. 2005 morphing".
- **Licence URI.** It appears in the EPW COMMENTS 1, the panel and the credits list.
- **Acknowledgement and papers.**
  - The WCRP/ESGF acknowledgement sentence of the Terms of Use is in the credits list and the panel.
  - The papers cited are Eyring et al. 2016 (GMD 9:1937, doi:10.5194/gmd-9-1937-2016) and O'Neill et al. 2016 (ScenarioMIP, GMD 9:3461, doi:10.5194/gmd-9-3461-2016).

**Short credit, in each saved future EPW (COMMENTS 1, commas replaced by semicolons):** "Contains CMIP6 model output (Eyring et al. 2016 doi:10.5194/gmd-9-1937-2016; <SSP> ScenarioMIP and historical runs) from <model (institution)> …, licensed CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ (GISS-E2-1-G: CC0 1.0 https://creativecommons.org/publicdomain/zero/1.0/). Changed by Noor: monthly change factors <period> vs 2011-2025, interpolated to the city and averaged over the models, applied by Belcher et al. 2005 morphing. Data citations, institutions and the WCRP/ESGF acknowledgement: Noor Methods/credits (CMIP6-CREDITS.txt)."
