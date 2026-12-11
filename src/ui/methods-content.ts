/**
 * Text of the in-app "Methods and validation" page, English and Arabic.
 *
 * Every number here comes from a file in this repository: the test files under
 * test/, research/ladybug-methods-and-validation.md, research/validation/ and
 * the climate release report. Nothing is rounded in our favour. Where an
 * analysis has not been compared with Ladybug yet, the text says so.
 *
 * Markup: [[text]] is shown left-to-right inside its own bidi isolate (numbers,
 * file names, author names, units), so Arabic sentences do not scramble it.
 */
import { ERA5_CITATION, ERA5_CREDIT } from "../export/credits";
import { otherReleaseNotes, weatherElevationLimit, weatherMethod } from "./methods-weather";
import { EN as BRIDGES_EN, AR as BRIDGES_AR } from "../architect/bridges/strings";
import { EN as COND_EN, AR as COND_AR } from "../architect/condensation/strings";

export type SectionId = "model" | "materials" | "sun" | "sunHours" | "radiation" | "windrose" | "psychro" | "monthly" | "comfort" | "weather" | "future" | "carbon" | "bridges" | "condensation";
export const SECTION_IDS: SectionId[] = ["model", "materials", "sun", "sunHours", "radiation", "windrose", "psychro", "monthly", "comfort", "weather", "future", "carbon", "bridges", "condensation"];

export interface Validation {
  /** Four column titles: what, against what, cases, largest difference. */
  head: [string, string, string, string];
  rows: [string, string, string, string][];
  note?: string;
}
export interface Section {
  id: SectionId;
  title: string;
  method: string;
  /** Keys into SOURCES. */
  sources: string[];
  limits: string[];
  validation?: Validation;
  /** Extra paragraphs after the lists (weather section). */
  extra?: string[];
}
export interface MethodsContent {
  intro: string;
  contents: string;
  labels: { method: string; sources: string; limits: string; validation: string; planned: string; print: string };
  sections: Section[];
  planned: { title: string; items: string[] };
  weather: { credit: string; creditTitle: string };
}

/** Citations stay in their original language and Latin script in both languages. */
export const SOURCES: Record<string, string> = {
  ifc4: "buildingSMART International (2018). Industry Foundation Classes IFC4 ADD2 TC1 (ISO 16739-1:2018): IfcWindow, IfcCurtainWall, IfcPlate, IfcFurnishingElement, IfcDistributionElement.",
  hbmod: "Ladybug Tools (n.d.). honeybee-radiance modifier library, generic exterior window (read for the default value only; no code is used).",
  noaa: "NOAA Global Monitoring Laboratory (n.d.). Solar Calculation Details. gml.noaa.gov/grad/solcalc/calcdetails.html",
  meeus: "Meeus, J. (1998). Astronomical Algorithms, 2nd ed. Willmann-Bell.",
  spa: "Reda, I., Andreas, A. (2004). Solar position algorithm for solar radiation applications. Solar Energy 76(5).",
  moller: "Möller, T., Trumbore, B. (1997). Fast, minimum storage ray-triangle intersection. Journal of Graphics Tools 2(1).",
  lbdsh: "Ladybug Tools (documentation read 2026-12-06). Direct Sun Hours component, Ladybug Primer (read for the method only; no Ladybug code is used).",
  epw: "U.S. Department of Energy (n.d.). EnergyPlus Auxiliary Programs: Weather file (EPW) data dictionary.",
  perez90: "Perez, R., Ineichen, P., Seals, R., Michalsky, J., Stewart, R. (1990). Modeling daylight availability and irradiance components from direct and global irradiance. Solar Energy 44(5).",
  perez93: "Perez, R., Seals, R., Michalsky, J. (1993). All-weather model for sky luminance distribution: preliminary configuration and validation. Solar Energy 50(3); erratum 51(5).",
  tregenza87: "Tregenza, P.R. (1987). Subdivision of the sky hemisphere for luminance measurements. Lighting Research & Technology 19(1).",
  bourgeois08: "Bourgeois, D., Reinhart, C.F., Ward, G. (2008). Standard daylight coefficient model for dynamic daylighting simulations. Building Research & Information 36(1).",
  kasten66: "Kasten, F. (1966). A new table and approximation formula for the relative optical air mass. Archiv für Meteorologie, Geophysik und Bioklimatologie B14.",
  gendaymtx: "Ward, G. et al. Radiance 6.1 (LBNL), gendaymtx: sky matrix generator (BSD-style Radiance Software License 2.0). Used as the reference our sky is tested against.",
  lbrad: "Ladybug Tools (documentation read 2026-12-08). Incident Radiation and Cumulative Sky Matrix components (read for the method only; no Ladybug code is used).",
  ashrae1: "ASHRAE (2017). Handbook of Fundamentals, ch. 1 Psychrometrics.",
  hyland: "Hyland, R.W., Wexler, A. (1983). Formulations for the thermodynamic properties of the saturated phases of H2O. ASHRAE Transactions 89(2A).",
  psychrolib: "Meyer, D., Thevenard, D. (2019). PsychroLib. Journal of Open Source Software 4(33).",
  givoni92: "Givoni, B. (1992). Comfort, climate analysis and building design guidelines. Energy and Buildings 18(1).",
  lamberts: "Lamberts, R., Dutra, L., Pereira, F. (2014). Eficiência Energética na Arquitetura, 3rd ed.",
  era5: ERA5_CITATION,
  cosgrove03: "Cosgrove, B.A. et al. (2003). Real-time and retrospective forcing in the North American Land Data Assimilation System (NLDAS) project. Journal of Geophysical Research 108(D22), 8842.",
  iso2533: "ISO 2533 (1975). Standard Atmosphere (lapse rate 6.5 K/km in the troposphere).",
  boe07: "Boé, J., Terray, L., Habets, F., Martin, E. (2007). Statistical and dynamical downscaling of the Seine basin climate for hydro-meteorological studies. International Journal of Climatology 27(12).",
  isdlite: "NOAA National Centers for Environmental Information (n.d.). Integrated Surface Database, ISD-Lite (hourly), via NOAA Open Data Dissemination. Not original NOAA data after correction; no endorsement implied.",
  wmo40: "WMO (1995). Resolution 40 (Cg-XII): WMO policy and practice for the exchange of meteorological and related data and products; WMO (2021) Unified Data Policy, Resolution 1 (Cg-Ext(2021)).",
  eyring16: "Eyring, V., Bony, S., Meehl, G.A., Senior, C.A., Stevens, B., Stouffer, R.J., Taylor, K.E. (2016). Overview of the Coupled Model Intercomparison Project Phase 6 (CMIP6) experimental design and organization. Geoscientific Model Development 9, 1937-1958. doi:10.5194/gmd-9-1937-2016",
  oneill16: "O'Neill, B.C. et al. (2016). The Scenario Model Intercomparison Project (ScenarioMIP) for CMIP6. Geoscientific Model Development 9, 3461-3482. doi:10.5194/gmd-9-3461-2016",
  cmip6data: "CMIP6 model output of the models listed in CMIP6-CREDITS.txt (CC BY 4.0 / CC0 1.0), each cited by its CMIP6 Citation Service DOI (10.22033/ESGF/CMIP6.n), via the Pangeo/Google Cloud mirror of ESGF. We acknowledge the World Climate Research Programme, which, through its Working Group on Coupled Modelling, coordinated and promoted CMIP6. We thank the climate modeling groups for producing and making available their model output, the Earth System Grid Federation (ESGF) for archiving the data and providing access, and the multiple funding agencies who support CMIP6 and ESGF.",
  belcher05: "Belcher, S.E., Hacker, J.N., Powell, D.S. (2005). Constructing design weather data for future climates. Building Services Engineering Research and Technology 26(1), 49-61.",
  epwshiftr: "Jia, H., Chong, A. et al. epwshiftr: Create future EnergyPlus Weather files using CMIP6 data (R package; legacy Belcher profile read for the per-field choices, commit 9daaca1; no code is used).",
  ccwwg: "Jentsch, M.F., Bahaj, A.S., James, P.A.B. (2022). Climate change world weather file generator (CCWorldWeatherGen), manual version 1.9. University of Southampton.",
  meehl20: "Meehl, G.A. et al. (2020). Context for interpreting equilibrium climate sensitivity and transient climate response from the CMIP6 Earth system models. Science Advances 6, eaba1981 (Table 2).",
  ar6ch7sm: "Forster, P. et al. (2021). The Earth's Energy Budget, Climate Feedbacks, and Climate Sensitivity, Supplementary Material, Table 7.SM.5. In: Climate Change 2021: The Physical Science Basis (IPCC AR6 WGI).",
  pvgis: "European Commission Joint Research Centre (n.d.). PVGIS 5.3, Photovoltaic Geographical Information System: hourly radiation (seriescalc), PVGIS-SARAH3 2005-2023. joint-research-centre.ec.europa.eu/pvgis",
  sarah3: "Pfeifroth, U. et al. (2024). SARAH-3: satellite-based climate data records of surface solar radiation. Earth System Science Data 16, 5243-5265. Data: EUMETSAT CM SAF, doi:10.5676/EUM_SAF_CM/SARAH/V003; copyright 2023 EUMETSAT.",
  kasten89: "Kasten, F., Young, A.T. (1989). Revised optical air mass tables and approximation formula. Applied Optics 28(22), 4735-4738.",
  clf26: "Waldman, B., Habchi, R., Palmeri, J. (2025). 2025 CLF North American Material Baselines Report (Tables ES.1-ES.3). Carbon Leadership Forum. doi:10.6084/m9.figshare.30979495.v1. CC BY-SA 4.0.",
  oekobaudat: "BMWSB / BBSR (n.d.). ÖKOBAUDAT, generic datasets (EN 15804). www.oekobaudat.de. Fetched on the user's computer; values unmodified.",
  ember26: "Ember (2026) and other sources, with major processing by Our World in Data. Carbon intensity of electricity generation (Iraq, 2024). CC BY 4.0.",
  iraqbtr25: "Republic of Iraq (2025). First Biennial Transparency Report to the UNFCCC, section 1.4.3.3 (technical transmission and distribution losses).",
  ipcc2006: "IPCC (2006). Guidelines for National Greenhouse Gas Inventories, Vol. 2 Energy: Ch. 1 Tables 1.2 and 1.4; Ch. 2 Tables 2.2 and 2.5.",
  ar6gwp: "Forster, P. et al. (2021). The Earth's energy budget, climate feedbacks and climate sensitivity. IPCC AR6 WG1 Ch. 7, Table 7.15 (GWP100).",
  desnz26: "DESNZ (2026). UK Government GHG Conversion Factors for Company Reporting 2026, methodology report, Table 5 (diesel well-to-tank); full set, sheets \"Freighting goods\" and \"WTT- delivery vehs & freight\" (A4 defaults). OGL v3.0.",
  iso6946: "ISO 6946 (2017). Building components and building elements: thermal resistance and thermal transmittance, calculation methods.",
  iso10211: "ISO 10211 (2017). Thermal bridges in building construction: heat flows and surface temperatures, detailed calculations.",
  iso13788: "ISO 13788 (2012). Hygrothermal performance of building components and building elements: internal surface temperature to avoid critical surface humidity and interstitial condensation, calculation methods.",
  iso13370: "ISO 13370 (2017). Thermal performance of buildings: heat transfer via the ground, calculation methods.",
  iso10077b: "ISO 10077-2 (2017). Thermal performance of windows, doors and shutters: calculation of thermal transmittance, Part 2: numerical method for frames.",
  en15026: "EN 15026 (2007). Hygrothermal performance of building components and building elements: assessment of moisture transfer by numerical simulation.",
  nyberg11: "Nyberg, H. (2011). Thermal bridges at foundations: evaluation of heat calculation methods. MSc thesis 2011:146, Chalmers University of Technology.",
  en15978: "CEN (2011). EN 15978: Sustainability of construction works. Assessment of environmental performance of buildings. Calculation method.",
  olsson25: "Olsson et al. (2025). Global fired-clay brick study, Environmental Science & Technology (cited for the range only; CC BY-NC-ND, its numbers are not used).",
  hausfather22: "Hausfather, Z., Marvel, K., Schmidt, G.A., Nielsen-Gammon, J.W., Zelinka, M. (2022). Climate simulations: recognize the 'hot model' problem. Nature 605, 26-29.",
  clark78: "Clark, G., Allen, C. (1978). The estimation of atmospheric radiation for clear and cloudy skies. Proc. 2nd National Passive Solar Conference (AS/ISES), 675-678.",
  erbs82: "Erbs, D.G., Klein, S.A., Duffie, J.A. (1982). Estimation of the diffuse radiation fraction for hourly, daily and monthly-average global radiation. Solar Energy 28(4).",
  engerer2: "Bright, J.M., Engerer, N.A. (2019). Engerer2: global re-parameterisation, update, and validation of an irradiance separation model at different temporal resolutions. Journal of Renewable and Sustainable Energy 11(3).",
  dirint: "Perez, R., Ineichen, P., Maxwell, E., Seals, R., Zelenka, A. (1992). Dynamic global-to-direct irradiance conversion models. ASHRAE Transactions 98(1).",
  iso15927: "ISO 15927-4 (2005). Hygrothermal performance of buildings: calculation and presentation of climatic data, Part 4: hourly data for assessing the annual energy use for heating and cooling.",
  fanger: "Fanger, P.O. (1970). Thermal Comfort. Danish Technical Press.",
  iso7730: "ISO 7730 (2005). Ergonomics of the thermal environment: analytical determination of thermal comfort using PMV and PPD.",
  ashrae55: "ASHRAE (2020). Standard 55-2020, Thermal Environmental Conditions for Human Occupancy.",
  dedear: "de Dear, R., Brager, G. (1998). Developing an adaptive model of thermal comfort and preference. ASHRAE Transactions 104(1).",
};

const era5Credit = { credit: ERA5_CREDIT + " " + ERA5_CITATION };

export const methodsContent: { en: MethodsContent; ar: MethodsContent } = {
  // =====================================================================================
  en: {
    intro:
      "This page explains, for every analysis in Noor, which method it uses, where the method comes from, what it assumes, and how it was checked with real numbers. Noor's calculations are written from published methods; Ladybug Tools was run only to produce reference numbers, and none of its code is used. Where something has not been checked yet, it says so.",
    contents: "Contents",
    labels: { method: "Method", sources: "Sources", limits: "Assumptions and limits", validation: "Validation", planned: "Planned", print: "Print" },
    sections: [
      {
        id: "model",
        title: "Model import: buildings, context and glass",
        method:
          "Objects come from the file: Rhino objects, IFC elements, OBJ groups and glTF/FBX/DAE nodes. A layer that holds a single object (an STL, or a whole site exported as one mesh) is split into connected pieces in the import worker. Vertices are joined when they lie within a millionth of the model's size. Triangles are joined across edges that exactly two triangles share. Before that, every closed shell gets one winding: the winding is carried across those edges, faces that meet at an edge used by three or more triangles (a party wall) are turned the fewest times needed for them to pair, and a closed shell whose signed volume is negative is turned outwards as a whole. Around such an edge, the faces are sorted by angle and each face is paired with the next one inside the same solid, so a row of touching houses gives one piece per house even when some were saved inside out. Pieces that are not closed (single walls, ground, open surfaces) are joined to everything they touch, so an open model is never cut into more pieces than the old vertex-based method gave. Objects can be grouped as one building, or split back, from the selection; grouping is never automatic. Objects stacked on the same footprint (60 % plan overlap, top within 5 cm or 0.2 % of the model size of the next one's bottom) are only offered as a suggestion. Box selection tests the objects' triangles: dragged left to right it takes what is entirely inside (window), right to left anything it touches (crossing); a lasso takes what is entirely inside. IFC: furniture and building services (IfcFurnishingElement and IfcDistributionElement with all their subtypes) are left out by default and counted in the import report; roof and outdoor equipment (solar devices, cooling towers, chillers, condensers, rooftop units, tanks, generators) and IfcBuildingElementProxy are always kept. Glass is a material class next to the analysis/context role: IfcWindow (its transparent parts, or the whole window when none is transparent), IfcPlate inside an IfcCurtainWall, a material or layer name containing glass, glazing, glazed, window, vitr, زجاج, شباك or نافذة, or a source opacity below 0.9 (Rhino material transparency is read as opacity = 1 − transparency). Any object can be marked or unmarked as glass by clicking.",
        sources: ["ifc4", "hbmod"],
        limits: [
          "Splitting relies on closed, watertight shells. Open or badly joined geometry stays joined to whatever it touches; group or split it by hand.",
          "Two coincident party-wall faces are interchangeable: either one may close either house. The pieces' shapes are right; which face belongs to which is arbitrary.",
          "Glass detection is by rules; a frame named 'window' or a tinted but opaque panel can be wrong. Check the pale-blue surfaces and click to fix them.",
          "Glass is opaque to shadows and sun hours by default, as in Ladybug. With 'Glass lets sunlight through' it casts no shadow at all (full transmission, no reduction by its transmittance). The same setting applies to radiation. No study yet uses a partial transmittance for glass (Honeybee's visible transmittance 0.64 is kept for the planned Radiance daylight studies).",
          "The IFC filter goes by class only. Rooftop equipment modelled as another services class is left out unless you include services; anything modelled as a proxy is always kept.",
        ],
      },
      {
        id: "materials",
        title: "Materials: library, sources and assignment",
        method:
          "Every surface of the model gets a material from Noor's library. Each material carries ONE value per property: optical (visible reflectance, specularity, roughness, solar absorptance, thermal emissivity; for glazing visible transmittance, SHGC and centre-of-glass U value) and thermal (conductivity λ, density ρ, specific heat c, vapour resistance factor μ as in ISO 10456). Every value has a primary source with its table or page: a standard (ISO 10456, EN 1745, ISO 6946, EN 410, EN 673), a handbook table (ASHRAE Fundamentals) or a peer-reviewed measurement. Iraqi materials come first. Where sources disagree, the value most representative of typical Iraqi construction is chosen, not the midpoint, and the range and the reasoning are written in the note of that value (listed below and in the Sources detail of the Model panel). Each value says how it is backed: checked (read in the source), cited (taken from the source, table still to be re-checked), derived (computed by a standard method) or a stated convention. A value found in no primary source is not shipped; the analyses then use the stated generic default and say so. Glazing VT, SHGC and U are derived from the LBNL IGDB data of each pane with EN 410 (he 23, hi 8 W/m²K, inter-reflections between panes) and EN 673 (vertical glazing, 15 K across, 283 K mean, air gap by the Nusselt correlation). Construction U values follow ISO 6946 (Rsi 0.13 wall, 0.10 roof upward, 0.17 floor; Rse 0.04), with the combined method (mean of the upper and lower limits) for bridged layers such as brickwork with mortar joints. On import each surface gets a material in this order: the IFC material (IfcMaterial, the layers of an IfcMaterialLayerSet, profiles, constituents, lists), then the material name in the file, then the layer name (not for IFC, whose layers are storey and class), then transparency (glass), then colour (only upward faces at ground level: clear green is grass, clear blue water, near-black asphalt), and last a stated default by role and orientation (Honeybee's generic modifiers: wall 0.35, roof 0.35, underside 0.50, ground and context 0.20 visible reflectance; window VT 0.64). Names are matched in English and Arabic, including common Iraqi words (طابوق، فرشي، جص، لبخ، شناشيل، حلان، كاشي). A layer can be given one material, and single objects by clicking; a clicked material beats the layer's, which beats the automatic one. The panel shows how each material was chosen. Materials, custom materials and the library version are saved in the project file, the library version is printed on every exported PDF, and the library version with the materials in use is written into every exported CSV.",
        sources: [],
        limits: [
          "Visible reflectance has no primary source for most real building materials (it depends on the actual finish and colour); those materials use the stated generic default until a measured value is entered as a custom material.",
          "Rows marked 'cited' were taken from standards whose printed tables could not be opened when the library was built. An independent verification pass (library 2026.12-m1.1) re-read every other value in its source and corrected: brick solar absorptance 0.65 → 0.57 and light stone 0.65 → 0.52 (measured urban materials, Kotthaus et al. 2014), stone emissivity 0.90 → 0.93 (measured limestone), terrazzo conductivity 0.93 → 2.02 W/m·K (the Iraqi paper's second table, agreeing with ASHRAE/DOE-2), ceramic tile 1.56 → 1.3 W/m·K (the Iraqi row was a cement tile), and the generic window VT 0.60 → 0.64 (Honeybee). It added sourced values for cement render, mortar, blocks and ceramic tile (absorptance, emissivity), grass visible reflectance, Mosul marble density and sand μ. Emissivities now rest on measurements or handbooks, not on a camera maker's list. The 'cited' ISO 10456 rows (mostly μ) still await the printed table. Library 2026.12-m1.2 adds the thermal emissivity of timber, 0.94 (CIBSE Guide C, the same basis as the other emissivities), also used by the wooden screens.",
          "Several Iraqi thermal values come from one hot-wire study (Al-Doury et al. 2021) on a few samples; real products vary, notably juss plaster and hollow blocks.",
          "Energy simulations model glazing from its panes and gaps with EnergyPlus's own window model (NFRC-type conditions, pane conductivity 0.9 W/m·K from IGDB), not from the EN 673 / EN 410 values shown. The two methods differ: double clear glazing is [[2.87]] W/m²K in Noor and [[2.69]] W/m²K in EnergyPlus; SHGC agrees within [[0.02]]. A custom glazing given only U, SHGC and VT uses EnergyPlus's simple glazing model, which ran up to [[6.5 %]] warmer in cooling than the same glass as layers in the BESTEST cases.",
          "Glazing values are centre of glass at normal incidence; frames and angle dependence are not included.",
          "Emissivities are normal emissivities (as tabulated in CIBSE Guide C Table C3.7 and the other sources). For long-wave exchange over the whole hemisphere they are somewhat lower: the table's own ratio is 0.98 for rough and 0.95 for smooth non-metallic surfaces, so timber at 0.94 is about 0.89 to 0.92.",
          "Name matching is by keywords. A name such as 'Material 5' says nothing and gets a default; check the In use list and click to correct.",
          "The analyses in this version do not use materials yet; the library and the per-surface assignment are in place for the radiation, daylight and urban comfort studies that follow.",
        ],
      },
      {
        id: "sun",
        title: "Sun & shadows",
        method:
          "The sun's altitude and azimuth are calculated from the date, clock time, latitude, longitude and time zone with the NOAA Solar Calculator equations (a simplified form of Meeus). The result includes NOAA's correction for atmospheric refraction. Sunrise and sunset are found with the sun's centre 0.833° below the horizon. The time zone comes from the chosen site, never from the computer's clock, and the model's north angle turns the sun path counter-clockwise from the +Y axis, as in Rhino and Ladybug.",
        sources: ["noaa", "meeus", "spa"],
        limits: [
          "The sun is a point, not a disc: shadow edges are sharp and there is no penumbra.",
          "Shadows on screen are drawn by the graphics card (shadow mapping). They are an illustration; the numbers in Noor come from the ray-casting analyses (Sun Hours).",
          "NOAA states an accuracy of about 0.0167° for latitudes within 72° and years 1800 to 2100.",
          "Iraq is UTC+3 without daylight saving; the time bar can show solar time instead of clock time.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["Altitude and azimuth, hourly, 10 Iraqi cities, 2026", "NREL SPA (via pvlib)", "[[40,830]]", "[[0.013°]] altitude, [[0.048°]] azimuth"],
            ["Altitude and azimuth, five Iraqi cities", "Ladybug (ladybug-core 0.44.36)", "[[2,880]]", "[[0.0017°]] altitude, [[0.0023°]] azimuth"],
            ["Sunrise, solar noon and sunset (0.833°)", "Ladybug", "[[60]] city-days", "[[0.77 min]] (Ladybug rounds to the minute)"],
          ],
          note: "The test limits are 0.05° against SPA, 0.02° against Ladybug and 1.5 minutes for sunrise and sunset.",
        },
      },
      {
        id: "sunHours",
        title: "Sun hours",
        method:
          "For the chosen period, sun positions are sampled 1, 2, 4 or 6 times an hour (4 by default). Each sample at which the sun's apparent altitude is above 0° is worth 1/n hour. Each flat face of the model (all the triangles that lie in one plane, so hidden triangulation lines do not matter) is cut into near-square cells lined up with its edges, like Ladybug's grid; cells along the outline are cut to the face. A cell is given the hour if it faces the sun and a ray from its centre, moved 0.01 m along its normal, reaches the sun without hitting any geometry, context buildings included. The ray tests run on a bounding volume hierarchy (BVH) on parallel workers, and the cell values are shown as a false-colour map. The colours are the Ladybug Tools colour sets (Ecotect for sun hours, as in LB Direct Sun Hours; others can be chosen), with the stop values re-entered as data from ladybug-core 0.45.5 and blended linearly between stops, as Ladybug does. The climate charts use the same sets where Ladybug does (Original for the wind rose and psychrometric colouring).",
        sources: ["noaa", "moller", "lbdsh"],
        limits: [
          "This is geometry only: no weather, clouds, dust or atmosphere. It counts the hours the sun could reach a cell, not the energy it delivers.",
          "The sun is a point. Time sampling is the main error: at a shadow edge a cell can be wrong by up to half a sampling step (30 minutes at 1 sample an hour, about 7 minutes at 4).",
          "All geometry is opaque, glass too (as in Ladybug), unless 'Glass lets sunlight through' is switched on in the Model panel. Trees are only as good as the model of them. No reflections.",
          "Building surfaces are tested on both sides, so a flipped normal does no harm; the ground is tested on its upper side only.",
          "Cells are squares of the chosen size, or a little smaller so that a whole number fits each face; cells at a face's outline are cut to it and keep their true area. One test point per cell, so a shadow narrower than a cell can be missed or over-counted. Above 200,000 cells Noor coarsens the grid and tells you. Smooth colours blend neighbouring cells for display only; the numbers stay per cell.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["Number of sun-up samples, Baghdad, 21 Dec and 21 Jun, 4 per hour", "Ladybug sun vectors (ladybug-core)", "[[2]] days ([[39]] and [[57]] samples)", "[[0]] samples"],
            ["Average hours on roof and four walls of a 10 m box, 21 Dec and 21 Jun", "Ladybug's Direct Sun Hours method, reproduced step by step in Python", "[[10]] surface averages", "[[0.00 h]] (identical)"],
            ["Average hours on the ground, and on the ground outside the box, same days", "Same", "[[4]] averages ([[1 m]] square grid in both)", "[[0.00 h]] at Ladybug's [[0.1 m]] offset (identical); [[0.001 h]] at Noor's [[0.01 m]]"],
            ["Open ground on 21 June, south wall at the equinox, north wall in December", "Hand calculation (day length, 12 h, 0 h)", "[[3]] cases", "Test limits [[0.25 h]], [[0.5 h]], [[0 h]]; the actual values are not recorded"],
          ],
          note: "Not yet compared with the Ladybug Grasshopper component itself, nor on a real building or courtyard model. That check (planned tolerance 2 % of the period's hours) is still to be done on Windows. The Ladybug side of the box test was reproduced with ladybug-core in Python following the component's steps.",
        },
      },
      {
        id: "radiation",
        title: "Radiation",
        method:
          "Radiation answers how much solar energy falls on each part of the building over a period, in kWh/m² (or as an average in W/m²). First a cumulative sky is made from the climate file: for every hour of the period, the hourly direct and diffuse radiation are spread over the sky with the Perez all-weather sky model (sky clearness and brightness from the two values, the sun's position and the air mass), on [[145]] sky patches (Tregenza) or [[577]] (Reinhart, \"high\"). The diffuse sky is scaled so a flat roof gets exactly the file's diffuse radiation; the direct sun is shared among the [[4]] patches nearest the sun; the ground below the horizon reflects [[20 %]] of the global horizontal radiation by default. This is the same sky Ladybug gets from Radiance's gendaymtx, rewritten here in our own code so it runs everywhere in a fraction of a second. Then, from every grid cell (the same grid as Sun Hours, moved [[0.1 m]] off the surface), one ray goes to the centre of every sky and ground patch. If nothing blocks it, the patch adds its energy times the cosine of its angle to the surface. Every mesh blocks, context buildings included. The rays are kept, so changing only the period or what is shown is quick.",
        sources: ["perez90", "perez93", "tregenza87", "bourgeois08", "kasten66", "gendaymtx", "lbrad", "epw", "era5"],
        limits: [
          "No reflections between surfaces, as in Ladybug's Incident Radiation: light walls of a courtyard or a narrow street reflect sun onto each other, so the real values there are higher (published comparisons: about 10 to 30 % in deep, light courtyards).",
          "The sun is moved to the centres of its [[4]] nearest sky patches (about [[12°]] apart, [[6°]] in high detail), so shadow edges are blurred over roughly a patch. A small shade can look a little larger or smaller than it is. The high-detail sky halves this.",
          "The sky's sun position uses the short formula of Radiance's gendaymtx, so the sky matches Ladybug's; it is up to [[1.1°]] from Noor's NOAA sun (south wall in a year: [[0.95 %]] apart).",
          "All geometry is opaque, glass too. Ground reflectance is one number for all the ground around the site.",
          "Surfaces count the brighter of their two faces, so a flipped normal does no harm on closed buildings; a free-standing sheet (a canopy) shows its brighter face. The ground counts its upper face only.",
          "The climate file is a typical year from ERA5 reanalysis, not a measured station year; its direct radiation is derived. See Climate data.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["Cumulative sky, Baghdad year, every patch, direct and diffuse", "Radiance 6.1a gendaymtx (built from LBNL source), the sky Ladybug uses", "[[145]] and [[577]] patches", "direct [[0.001 %]], diffuse [[0.025 %]] per patch; ground radiance identical"],
            ["Flat open roof, Baghdad year", "Global horizontal radiation in the climate file ([[2,035.6]] kWh/m²)", "[[2]] sky densities", "[[−0.61 %]] (145 patches), [[−0.38 %]] (577)"],
            ["Diffuse part on a flat roof", "Diffuse horizontal radiation in the file ([[498.8]] kWh/m²)", "[[2]]", "[[< 0.001 %]]"],
            ["Unobstructed south wall: ground-reflected part", "ρ × GHI / 2 (a vertical wall sees half the ground)", "[[2]]", "[[−0.6 %]]"],
            ["Sky patch layout (order, azimuths, solid angles)", "Ladybug's patch table (ladybug-core 0.44.36)", "[[145]] + [[577]]", "azimuth [[0°]]; Ladybug aims its rays up to [[1.8°]] lower (its top Tregenza row) at the centroids of its flat dome faces"],
          ],
          note: "Still to do on the laptop: the same model through Ladybug's Incident Radiation component (planned tolerance 2 % for open surfaces, 3 % for the average of a shaded grid).",
        },
      },
      {
        id: "windrose",
        title: "Climate charts: wind rose",
        method:
          "The hourly wind direction and speed in the climate file are sorted into equal sectors centred on north (8, 16 or 36; 16 by default) and into speed bands. Direction is where the wind comes from, in degrees clockwise from north. Hours with a speed below 0.5 m/s are calm and are counted separately (Ladybug counts only 0 m/s as calm, so Noor's calm share is larger). The speed bands are 0.5–2, 2–4, 4–6, 6–8 and above 8 m/s. The chart can be filtered by month, season and hours of the day, and the prevailing direction is the sector with the most hours.",
        sources: ["epw"],
        limits: [
          "ERA5 wind is an average over a grid of about 30 km, at 10 m height in open terrain. It misses local effects such as the Tigris valley, the street layout and the roughness of the city.",
          "The typical year joins twelve real months from different years, so it shows what is typical for each month, not a real sequence of days.",
          "Noor does not correct the wind to other heights.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["Every hour counted exactly once (binned hours plus calm hours)", "Hours in the file", "[[8,760]] hours", "[[0]] hours"],
            ["Mean wind speed", "Mean in the climate release report", "[[8,760]] hours", "below [[0.01 m/s]] (test limit)"],
            ["Sector edges (centred on north: 11.25° starts sector 1)", "Hand-worked angles", "[[8]] angles", "exact"],
          ],
          note: "Not yet compared with Ladybug's wind rose counts.",
        },
      },
      {
        id: "psychro",
        title: "Climate charts: psychrometric chart and Givoni zones",
        method:
          "For every hour of the climate file Noor finds the moist-air state from dry-bulb temperature, relative humidity and the file's station pressure: saturation pressure (Hyland and Wexler), humidity ratio, enthalpy, dew point and wet bulb, using the ASHRAE Handbook 2017 equations in the form published as PsychroLib. Each hour is a point on the chart. The Givoni zones are polygons in dry-bulb temperature and humidity ratio (Givoni 1992, the set for hot developing countries). The table counts the hours that fall inside each strategy zone and those outside.",
        sources: ["ashrae1", "hyland", "psychrolib", "givoni92", "lamberts"],
        limits: [
          "Givoni's 1992 paper states some zone boundaries in words and draws others only in figures. Where the paper gives no number, Noor follows Lamberts et al. (2014), who tabulate the same chart. Other versions of the chart (Givoni 1969, Milne and Givoni 1979) differ.",
          "The zones and the saturation curve are drawn at the mean station pressure of the climate file, and the hours are sorted into zones at that pressure. Each hourly point uses its own hour's station pressure.",
          "Zones overlap: one hour can be covered by several strategies, so the hours in the table do not add up.",
          "The zones show which strategies can bring indoor conditions into comfort; they do not predict the temperature of a particular building.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["Saturation pressure, −20 to 50 °C", "ASHRAE Handbook 2017, Table 3", "[[9]] temperatures", "below [[0.05 %]] (test limit)"],
            ["Saturation pressure, humidity ratio, enthalpy, dew point, wet bulb: −10 to 55 °C, 5 to 100 % RH, at 101,325 and 91,500 Pa", "Ladybug (PsychroLib formulas)", "[[308]]", "[[0.00001 %]] pressure, [[0.005 %]] humidity ratio, [[0.00001 kJ/kg]] enthalpy, [[0.0001 K]] dew point, [[0.048 K]] wet bulb"],
            ["25 °C, 50 % RH, 101,325 Pa: wet bulb", "Ladybug (17.909 °C)", "[[1]]", "within [[0.03 K]] (Ladybug's own iteration stops early)"],
            ["Givoni zones at hand-picked points; zone hours for Baghdad add up to the hours of the year", "Reasoning from Givoni (1992)", "[[11]] points, [[8,760]] hours", "no numeric comparison"],
          ],
          note: "The Givoni zones have not yet been compared with Ladybug or with Climate Consultant. The zone-hours comparison with Ladybug is still open.",
        },
      },
      {
        id: "monthly",
        title: "Climate charts: monthly summary",
        method:
          "For each month of the climate file, Noor shows the mean, highest and lowest dry-bulb temperature, the mean relative humidity, the monthly total of global, direct normal and diffuse horizontal radiation in kWh/m², and the mean wind speed. These are plain sums and averages of the hourly values.",
        sources: ["epw", "era5"],
        limits: [
          "The values describe a typical year built from twelve real months, not any single year.",
          "Radiation in the file is derived from ERA5; see the Weather data section for its limits.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["Monthly temperature, humidity, radiation and wind", "Monthly table written when the climate file was built", "[[12]] months", "below [[0.01 °C]], [[0.1 %]], [[0.1 kWh/m²]], [[0.01 m/s]] (test limits)"],
            ["Annual means and radiation totals", "Climate release report", "[[1]] year", "below [[0.01]] (°C and m/s), [[0.15 kWh/m²]] (test limits)"],
          ],
          note: "This is a consistency check of Noor's reading of the file against the program that built it. It is not an independent comparison.",
        },
      },
      {
        id: "comfort",
        title: "Climate charts: thermal comfort (PMV and adaptive)",
        method:
          "PMV (predicted mean vote) and PPD (predicted percentage dissatisfied) come from Fanger's heat-balance model as written in ISO 7730, with the clothing surface temperature found by iteration. You set air temperature, radiant temperature, air speed, humidity, activity (met) and clothing (clo). The adaptive model follows ASHRAE 55-2020: the neutral temperature is 0.31 × the prevailing mean outdoor temperature + 17.8 °C, with a band of ±3.5 °C for 80 % acceptability or ±2.5 °C for 90 %. The prevailing mean is the average of the daily mean temperatures of the previous 7 days.",
        sources: ["fanger", "iso7730", "ashrae55", "dedear"],
        limits: [
          "Air speed is handled as in ISO 7730 (up to 1 m/s). Noor does not apply the ASHRAE 55 elevated-air-speed correction (SET), which Ladybug does above 0.1 m/s.",
          "PMV is flagged when an input is outside the range of the standard: activity 0.8 to 4 met, clothing 0 to 2 clo, air 10 to 30 °C, radiant 10 to 40 °C, air speed 0 to 1 m/s.",
          "The adaptive model is valid only for a prevailing mean outdoor temperature from 10 to 33.5 °C, and for naturally ventilated spaces whose occupants can open windows and adjust clothing. In Baghdad, July and August are above the limit; Noor shows the values but marks them out of range.",
          "The EN 16798-1 adaptive model and outdoor comfort (UTCI) are not offered.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["PMV and PPD", "ISO 7730:2005 Annex D, Table D.1", "[[9]] cases", "[[0.006]] PMV, [[0.47]] points PPD"],
            ["PMV and PPD, still air (0.1 m/s or less)", "Ladybug (ladybug-comfort 0.18.104)", "[[594]] cases", "[[0.004]] PMV, [[0.09]] points PPD"],
            ["Adaptive neutral temperature, prevailing mean 10 to 33.5 °C", "Ladybug", "[[36]] values", "[[0.00 °C]] (exact)"],
          ],
          note: "Not yet compared with Ladybug above 0.1 m/s air speed (1,782 reference cases exist), because Ladybug uses the SET method there and Noor does not. The test limits are 0.015 PMV and 0.6 PPD points against the ISO table, 0.01 PMV against Ladybug.",
        },
      },
      {
        id: "weather",
        title: "Weather data",
        method:
          weatherMethod("en"),
        sources: ["era5", "iso15927", "cosgrove03", "iso2533", "boe07", "isdlite", "wmo40", "erbs82", "engerer2", "dirint", "pvgis", "sarah3", "kasten89"],
        limits: [
          "ERA5 radiation for Iraq can differ from ground measurements by 5 to 15 %, mainly because of dust. This is the weakest link in any radiation or climate result, and no calculation method removes it. (An estimate from our research notes; Noor has no ground measurements.)",
          "ERA5 is a model on a grid of about 30 km. It does not see the city's heat island, the river or the street.",
          weatherElevationLimit("en"),
          "Direct normal irradiance comes from ERA5's own direct beam. It is 10 to 18 % higher than the Erbs and Engerer2 models would give from the same global radiation, and 3 to 10 % higher than DIRINT; on clear hours it matches the Ineichen clear-sky model within 4 %. The difference is in partly cloudy and hazy hours, where no ground data exist to say which is right, so Noor keeps ERA5's value. This also explains why station-based TMYx files show 4 to 7.5 % less direct radiation.",
          "Releases are refreshed every 6 months and carry a name such as \"Baghdad ERA5 2026.2\" that appears on every result and export. The latest 6 months of ERA5 are never used, because they are preliminary. A saved project keeps the climate file it was made with. A letter after the release (for example 2026.2c) marks a different processing of the same record.",
          "Climate data for a city appears once its file is installed; until then Noor says so, and sun, shadow and sun-hours features still work because they need only the site's latitude and longitude.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["Mean temperature", "OneBuilding TMYx 2011–2025, Baghdad", "[[1]] file", "[[+0.82 °C]] (September [[+1.59 °C]])"],
            ["Global, direct and diffuse radiation", "OneBuilding TMYx 2011–2025, Baghdad", "[[1]] file", "[[−0.6 %]], [[+4.5 %]], [[+1.7 %]]"],
            ["Annual mean temperature, all cities", "OneBuilding TMYx, nearest station", "[[17]] cities", "within [[±0.8 °C]] at [[12]]; Duhok [[+1.6 °C]], Kirkuk [[−1.6 °C]], Hillah [[+1.25 °C]]"],
            ["Global / direct radiation, all cities", "OneBuilding TMYx, nearest station", "[[17]] cities", "global within [[±1.7 %]]; direct [[+4]] to [[+7.5 %]] everywhere"],
            ["Annual mean temperature and humidity at the station's reporting hours", "Station observations 2011–2025 (NOAA ISD-Lite, quality-controlled)", "[[18]] stations", "temperature within [[±0.7 °C]] at [[11]]; largest Al Khalis [[+2.0 °C]] (5 reporting hours a day), Kirkuk [[−1.8 °C]], Hillah [[+1.7 °C]]; humidity within [[±3]] points at [[14]], largest Hillah [[−8.3]], Diwaniyah [[−7.4]]"],
            ["GHI = DNI × cos z + DHI, every daylight hour", "Our own files", "[[18]] files", "[[4.1 W/m²]] (rounding to whole W/m²)"],
          ],
          note: "These comparisons were made with release 2026.2. The TMYx files are not bundled; they were used only for this comparison. They are model-based too, not ground measurements. The station comparison sets one typical year against the 15-year station record, so about ±0.5 °C of each difference is year-to-year variation; the stations are 1 to 14 km from the city points.",
        },
        extra: [
          ...otherReleaseNotes("en"),
          "Elevation adjustment (the lettered \"b\" releases, such as 2026.2b). Temperature is moved from the ERA5 terrain height to the city's elevation with the standard-atmosphere lapse rate of 6.5 K per km; relative humidity is kept the same and the dew point is recomputed from the new temperature; pressure follows the hypsometric equation. This is the method used to downscale the NLDAS forcing data (Cosgrove et al. 2003). One fixed lapse rate is used because no measured monthly lapse rates exist for Iraq.",
          "Station correction (prepared, not in the shipped files). ERA5 describes a cell of about 30 km, not a point, so its hourly values are spread differently from a station's (see the comparison above). Noor's tools can correct temperature and relative humidity by quantile mapping: for each month and each hour of the day, the distribution of ERA5 at the station's grid point is matched to the distribution measured at the station (2011–2025), pooling 15 days either side of the month and the neighbouring hours, and smoothing across neighbouring hours and months. Beyond the measured range the end correction is kept unchanged (Boé et al. 2007), so no new records are invented. Relative humidity stays between 1 and 100 %, and the dew point is recomputed, so it can never exceed the temperature. The correction is applied to every hour of the 15 years before the typical year is chosen, so the typical months are typical of the corrected climate. It is checked by leaving out blocks of years and comparing with the left-out observations.",
          "Why it is not switched on: hourly observations of Iraqi stations come through NOAA with the WMO Resolution 40 notice, which does not allow redistribution for commercial purposes, and no open licence from the Iraqi Meteorological Organization and Seismology was found. Until written permission is obtained (or the correction is limited to the WMO \"essential\" six-hourly reports), the built-in files stay plain ERA5. A corrected release would carry its own name (for example 2026.2c), and projects made with 2026.2 keep 2026.2.",
          "Reference stations (NOAA ISD numbers): Baghdad International Airport 406500, Basrah International 406890, Mosul 406080, Erbil International 406356, Sulaymaniyah 406230, Duhok 406060, Kirkuk 406210, Al Khalis 406380 (for Baqubah), Ramadi 406450, Tikrit 406330, Hillah 406570, Karbala 406560, Najaf 406700, Diwaniyah 406720, Kut 406640, Amarah 406800, Nasiriyah 406760, Samawah 406740. Most report every 3 hours; Baghdad, Basra, Erbil, Najaf and Sulaymaniyah every hour.",
        ],
      },
      {
        id: "future",
        title: "Future climate (CMIP6 morphing)",
        method:
          "The Future climate panel turns the site's typical year into a future weather file by morphing (Belcher et al. 2005). For each calendar month it takes the change between today (2011–2025, the ERA5 typical-year window) and the 2050s (2041–2070) or the 2080s (2071–2100) under SSP2-4.5 or SSP5-8.5 from CMIP6 climate models. It takes one run per model, interpolates to the city (bilinear, weighted by each grid point's land fraction where the model publishes it) and gives each model equal weight. Dry-bulb temperature is shifted by the mean change and its daily range stretched by the change of the daily maximum minus minimum. Relative humidity, pressure and total cloud cover are shifted. Solar radiation and wind speed are scaled by the models' ratios, and the hourly diffuse fraction is kept. The dew point is recomputed from the new temperature and the base hour's humidity shifted by the models' change (ASHRAE 2017 psychrometrics). Opaque cloud keeps its share of total cloud, and the sky's long-wave radiation follows the new temperature, dew point and cloud (Clark and Allen 1978). The default model set keeps only models whose transient climate response (TCR) is in the IPCC AR6 likely range, 1.4–2.2 K (Hausfather et al. 2022). TCR comes from IPCC AR6 Table 7.SM.5, or from Meehl et al. (2020) Table 2 where AR6 has none. That leaves 12 of the 24 licensed models.",
        sources: ["belcher05", "eyring16", "oneill16", "cmip6data", "ar6ch7sm", "meehl20", "hausfather22", "epwshiftr", "ccwwg", "ashrae1", "clark78"],
        limits: [
          "Morphing keeps today's weather sequence. Extremes change only as much as the monthly mean and the daily range; how often and how long hot spells occur stays as today. No urban heat island is added.",
          "The change is relative to today (2011–2025), not to pre-industrial times. A 15-year baseline adds sampling noise of about 0.25 K per model and month, about 0.1 K in the 12-model mean.",
          "The models disagree. The panel shows the range of the individual models under the mean temperature change and the hottest-month change.",
          "The screen is on TCR, not on equilibrium climate sensitivity. Some screened models have an ECS above the AR6 likely range.",
          "Global, direct and diffuse radiation are scaled together, so the diffuse fraction of each hour stays as today. CCWorldWeatherGen recomputes diffuse radiation instead (Boland-Ridley-Lauret).",
          "Total cloud cover is shifted in whole tenths. The rounding is carried from hour to hour so the monthly mean moves by the models' full change; clear hours can gain cloud.",
          "The change of sea-level pressure is applied to station pressure. This is fine for changes of a few hundred Pa.",
          "Basra and other coastal cities: grid points over the sea are given less weight by land fraction. Two models publish no land fraction and use plain bilinear interpolation.",
          "A future file is a projection, not a forecast.",
        ],
      },
      {
        id: "carbon",
        title: "Embodied and operational carbon",
        method:
          "Embodied: each layer becomes a quantity per m² of construction in the factor's own declared unit: mass (thickness × area share × library density), volume, area, or, for insulation declared per m² at RSI 1, area × thickness / λ. That quantity is multiplied by the factor of each life-cycle module. Mortar joints count by their area share; air gaps carry no material. A1–A3, C1–C4 and D come only from the chosen source and only where it gives them. D is shown beside the total and not added to it (EN 15978). A4 = layer mass × Σ(distance × kgCO2e per tonne·km) over the transport legs the user enters. Each leg starts with the DESNZ 2026 factor of its mode including fuel production (lorry 0.12715, rail 0.03274, sea 0.01621 kgCO2e per tonne·km); the user types the distance and can replace the factor, and only legs with a distance count. A bill of quantities multiplies each construction's per-m² result by its area. Each material takes its factor from one source the user picks: the bundled CLF North American baseline (2025 report; some library materials have a default row, chosen as the closest match to Iraqi practice, and the rest show \"no value\" until a source is picked), an ÖKOBAUDAT generic dataset fetched on the user's computer, or the user's own value with its source and region. Operational: annual electricity × the supply factor. Grid: Iraq 2024, 683.1 gCO2e/kWh at generation (Ember via Our World in Data); optionally ÷ (1 − 0.22) for technical grid losses. Diesel generators, per litre: density × 43.0 MJ/kg × 74 100 kgCO2/TJ, plus CH4 and N2O at AR6 GWP100 (29.8 and 273), plus well-to-tank 17.5 kgCO2e/GJ; per kWh = per-litre factor × litres per kWh. The panel compares all-grid, all-generator and the user's mix, per year and over the study period (default 50 years).",
        sources: ["en15978", "clf26", "oekobaudat", "ember26", "iraqbtr25", "ipcc2006", "ar6gwp", "desnz26", "olsson25"],
        limits: [
          "A missing value is reported and never set to zero; a total that lacks some materials is marked ≥. A5 and B1–B7 are not counted.",
          "North American and German averages may differ from Iraqi production. Regional fired-clay brick averages, for example, range from about 0.25 to 0.86 kgCO2e/kg (Olsson et al. 2025). Use a local EPD value where one exists.",
          "Generator defaults of 0.30 L/kWh and 0.84 kg/L are assumptions; they are editable and marked as such.",
          "Only technical grid losses (22 %) are used. Commercial losses (unbilled supply) are electricity that is used, not lost.",
          "Factors are held constant over the study period: future grid decarbonisation is not modelled.",
          "Projects save only the chosen ÖKOBAUDAT dataset (UUID and version), never its values; on another computer it must be fetched again.",
          "The A4 defaults are UK freight averages (DESNZ 2026); replace them with local values where known.",
        ],
      },
      {
        id: "bridges",
        title: BRIDGES_EN.title,
        method: BRIDGES_EN.method,
        sources: ["iso10211", "iso6946", "iso13788", "iso13370", "iso10077b", "nyberg11"],
        limits: [...BRIDGES_EN.limits, BRIDGES_EN.groundNote, BRIDGES_EN.windowNote, BRIDGES_EN.balconyNote],
      },
      {
        id: "condensation",
        title: COND_EN.title,
        method: COND_EN.method,
        sources: ["iso13788", "iso6946", "en15026"],
        limits: [
          "A screening of vapour diffusion by the monthly Glaser method: no rain, solar gain, capillary transport or built-in moisture. For moisture-sensitive constructions use a hygrothermal simulation (EN 15026).",
          "Surface mould is checked on the plain construction only; junctions are checked in the Thermal bridges panel, with the same f_Rsi limit.",
          "Constructions in contact with the ground are not checked.",
        ],
      },
    ],
    planned: {
      title: "Planned analyses",
      items: [
        "Sky dome and radiation rose (they reuse the radiation sky): next.",
        "Daylight: coming in a later version.",
        "Ventilation: coming in a later version.",
      ],
    },
    weather: { creditTitle: "Data credit (CC-BY-4.0)", ...era5Credit },
  },

  // =====================================================================================
  ar: {
    intro:
      "توضّح هذه الصفحة، لكل تحليل في نور، الطريقة المستخدمة ومصدرها العلمي وافتراضاتها وحدودها، وكيف جرى التحقق منها بأرقام حقيقية. حسابات نور مكتوبة اعتماداً على طرائق منشورة؛ وقد استُخدم Ladybug Tools لإنتاج أرقام مرجعية فقط، ولا يُستعمل أي جزء من شيفرته. وحيثما لم يكتمل التحقق من تحليل ما، نذكر ذلك صراحةً.",
    contents: "المحتويات",
    labels: { method: "الطريقة", sources: "المصادر", limits: "الافتراضات والحدود", validation: "التحقق", planned: "مخطط له", print: "طباعة" },
    sections: [
      {
        id: "model",
        title: "استيراد النموذج: المباني والسياق والزجاج",
        method:
          "تأتي العناصر من الملف: عناصر Rhino وعناصر IFC ومجموعات OBJ وعُقد glTF/FBX/DAE. والطبقة التي تحوي عنصراً واحداً (ملف STL، أو موقع كامل صُدّر كشبكة واحدة) تُقسَّم إلى قطع متصلة في عامل الاستيراد. تُدمج الرؤوس التي تقع ضمن جزء من مليون من حجم النموذج، وتُربط المثلثات عبر الحواف التي يتشاركها مثلثان بالضبط. وقبل ذلك يُوحَّد اتجاه كل غلاف مغلق: يُنقل اتجاه الالتفاف عبر تلك الحواف، والأوجه التي تلتقي عند حافة يستخدمها ثلاثة مثلثات أو أكثر (جدار مشترك) تُقلب بأقل عدد يلزم لتتزاوج، والغلاف المغلق ذو الحجم الموقَّع السالب يُقلب كله ليتجه إلى الخارج. وحول مثل تلك الحافة تُرتَّب الأوجه بحسب الزاوية ويُزاوَج كل وجه مع التالي داخل المجسم نفسه، فيعطي صف من البيوت المتلاصقة قطعة لكل بيت حتى لو حُفظ بعضها بأوجه معكوسة. أما القطع غير المغلقة (جدران منفردة، أرض، أسطح مفتوحة) فتُضم إلى كل ما تلمسه، فلا يُقطَّع نموذج مفتوح إلى قطع أكثر مما كانت تعطيه الطريقة القديمة المعتمدة على الرؤوس. يمكن تجميع العناصر المختارة كمبنى واحد أو إعادة فصلها، ولا يحدث التجميع تلقائياً أبداً. والعناصر المتراكبة على المسقط نفسه (تداخل 60 % في المسقط، وأعلى أحدها ضمن 5 سم أو 0.2 % من حجم النموذج من أسفل التالي) تُعرض كاقتراح فقط. يختبر التحديد بالمربع مثلثات العناصر: سحبه من اليسار إلى اليمين يأخذ ما يقع داخله بالكامل، ومن اليمين إلى اليسار كل ما يلمسه؛ والتحديد الحر يأخذ ما يقع داخله بالكامل. في IFC يُستبعد افتراضياً الأثاث وخدمات المبنى (IfcFurnishingElement وIfcDistributionElement بكل أنواعهما الفرعية) ويُعدّ ذلك في تقرير الاستيراد؛ وتبقى دائماً معدات السطح والمعدات الخارجية (الأجهزة الشمسية وأبراج التبريد والمبرّدات والمكثفات ووحدات السطح والخزانات والمولدات) وعناصر IfcBuildingElementProxy. الزجاج صنف مادة مستقل عن دور التحليل/السياق: IfcWindow (أجزاؤه الشفافة، أو النافذة كلها إن لم يكن فيها جزء شفاف)، وIfcPlate داخل IfcCurtainWall، وكل مادة أو طبقة يحوي اسمها glass أو glazing أو glazed أو window أو vitr أو زجاج أو شباك أو نافذة، أو عتامة مصدرية أقل من 0.9 (تُقرأ شفافية مواد Rhino على أنها عتامة = 1 − الشفافية). ويمكن تحديد أي عنصر كزجاج أو إلغاء ذلك بالنقر.",
        sources: ["ifc4", "hbmod"],
        limits: [
          "يعتمد التقسيم على أغلفة مغلقة محكمة. تبقى الهندسة المفتوحة أو سيئة الربط متصلة بما تلمسه؛ جمّعها أو افصلها يدوياً.",
          "وجها الجدار المشترك المتطابقان قابلان للتبادل: قد يُغلق أيٌّ منهما أيَّ بيت. أشكال القطع صحيحة، أما أي الوجهين لأي بيت فاعتباطي.",
          "كشف الزجاج قائم على قواعد؛ فقد يخطئ مع إطار اسمه window أو لوح ملوّن معتم. راجع الأسطح الزرقاء الفاتحة وانقر لتصحيحها.",
          "الزجاج معتم للظلال وساعات الشمس افتراضياً كما في Ladybug. ومع خيار «الزجاج يُنفذ ضوء الشمس» لا يُلقي أي ظل (نفاذ كامل دون تخفيض بنفاذيته). ويسري الإعداد نفسه على الإشعاع. ولا تستخدم أي دراسة حالياً نفاذية جزئية للزجاج (تُحفظ نفاذية Honeybee المرئية البالغة 0.64 لدراسات الإضاءة الطبيعية المخطط لها بـ Radiance).",
          "مرشّح IFC يعتمد على الصنف فقط. معدات السطح المنمذجة بصنف خدمات آخر تُستبعد ما لم تُضمِّن الخدمات؛ وكل ما نُمذج كعنصر عام (Proxy) يبقى دائماً.",
        ],
      },
      {
        id: "materials",
        title: "المواد: المكتبة والمصادر والتعيين",
        method:
          "يأخذ كل سطح في النموذج مادة من مكتبة نور. ولكل مادة قيمة واحدة لكل خاصية: بصرية (الانعكاسية المرئية، واللمعان، والخشونة، والامتصاصية الشمسية، والانبعاثية الحرارية؛ وللزجاج النفاذية المرئية وSHGC وقيمة U في مركز الزجاج) وحرارية (الموصلية λ، والكثافة ρ، والحرارة النوعية c، ومعامل مقاومة بخار الماء μ كما في ISO 10456). لكل قيمة مصدر أولي مع الجدول أو الصفحة: مواصفة قياسية (ISO 10456 وEN 1745 وISO 6946 وEN 410 وEN 673)، أو جدول دليل (ASHRAE Fundamentals)، أو قياس منشور في مجلة محكّمة. وتأتي المواد العراقية أولاً. وحين تختلف المصادر تُختار القيمة الأقرب إلى البناء العراقي المعتاد لا المتوسط، ويُكتب المدى وسبب الاختيار في ملاحظة تلك القيمة (في القائمة أدناه وفي تفاصيل المصادر في لوحة النموذج). وتذكر كل قيمة درجة توثيقها: مُراجَعة في المصدر، أو منقولة (يُراجَع جدولها لاحقاً)، أو محسوبة بطريقة قياسية، أو اصطلاح معلن. والقيمة التي لم توجد في أي مصدر أولي لا تُضمَّن، وتستعمل التحليلات عندئذ القيمة العامة الافتراضية المعلنة وتذكر ذلك. وتُحسب النفاذية المرئية وSHGC وU للزجاج من بيانات كل لوح في قاعدة IGDB لمختبر LBNL وفق EN 410 (he 23 وhi 8 واط/م²·كلفن مع الانعكاسات بين الألواح) وEN 673 (زجاج رأسي، فرق 15 كلفن، متوسط 283 كلفن، والفجوة الهوائية بعلاقة نسلت). وتتبع قيم U للتراكيب ISO 6946 (Rsi 0.13 للجدار و0.10 للسقف و0.17 للأرضية؛ Rse 0.04) مع الطريقة المركبة (متوسط الحدين الأعلى والأدنى) للطبقات المجسّرة كالطابوق مع مفاصل المونة. وعند الاستيراد يأخذ كل سطح مادته بهذا الترتيب: مادة IFC (IfcMaterial وطبقات IfcMaterialLayerSet والمقاطع والمكونات والقوائم)، ثم اسم المادة في الملف، ثم اسم الطبقة (عدا IFC لأن طبقاته هي الطابق والصنف)، ثم الشفافية (الزجاج)، ثم اللون (للأوجه المتجهة إلى الأعلى عند مستوى الأرض فقط: الأخضر الواضح عشب، والأزرق الواضح ماء، والقريب من الأسود إسفلت)، وأخيراً قيمة افتراضية معلنة بحسب الدور والاتجاه (مُعدِّلات Honeybee العامة: انعكاسية مرئية 0.35 للجدار و0.35 للسقف و0.50 للسطح السفلي و0.20 للأرض والسياق؛ ونفاذية مرئية 0.64 للنافذة). وتُطابَق الأسماء بالعربية والإنكليزية ومنها كلمات عراقية شائعة (طابوق، فرشي، جص، لبخ، شناشيل، حلان، كاشي). ويمكن إعطاء طبقة مادة واحدة، وإعطاء عناصر منفردة مادة بالنقر؛ والمادة المعيّنة بالنقر تتقدم على مادة الطبقة، وهذه على الاختيار التلقائي. وتعرض اللوحة طريقة اختيار كل مادة. وتُحفظ المواد والمواد المخصصة ونسخة المكتبة في ملف المشروع، وتُطبع نسخة المكتبة على كل ملف PDF مُصدَّر، وتُكتب نسخة المكتبة مع المواد المستخدمة في كل ملف CSV مُصدَّر.",
        sources: [],
        limits: [
          "لا يوجد مصدر أولي للانعكاسية المرئية لأغلب مواد البناء الحقيقية (فهي تتبع الإكساء واللون الفعليين)؛ فتستعمل تلك المواد القيمة العامة الافتراضية المعلنة إلى أن تُدخَل قيمة مقيسة كمادة مخصصة.",
          "القيم الموسومة «منقولة» أُخذت من مواصفات لم يتسنَّ فتح جداولها المطبوعة عند بناء المكتبة. وقد أعادت مراجعة مستقلة (المكتبة 2026.12-m1.1) قراءة كل قيمة أخرى في مصدرها وصحّحت: الامتصاصية الشمسية للطابوق من 0.65 إلى 0.57 وللحجر الفاتح من 0.65 إلى 0.52 (قياسات مواد حضرية، Kotthaus et al. 2014)، وانبعاثية الحجر من 0.90 إلى 0.93 (حجر جيري مقيس)، وموصلية الكاشي الموزائيك من 0.93 إلى 2.02 واط/م·كلفن (الجدول الثاني في البحث العراقي، ويوافق ASHRAE/DOE-2)، والكاشي السيراميك من 1.56 إلى 1.3 واط/م·كلفن (الصف العراقي كان للكاشي الإسمنتي)، والنفاذية المرئية للنافذة العامة من 0.60 إلى 0.64 (Honeybee). وأضافت قيماً موثقة للبخ الإسمنتي والمونة والبلوك والكاشي السيراميك (الامتصاصية والانبعاثية)، والانعكاسية المرئية للعشب، وكثافة المرمر الموصلي، ومعامل μ للرمل. وصارت قيم الانبعاثية مبنية على قياسات أو أدلة مرجعية لا على قائمة شركة مصنّعة لكاميرات حرارية. وما زالت صفوف ISO 10456 «المنقولة» (أغلبها μ) تنتظر المراجعة مقابل الجدول المطبوع. وتضيف المكتبة 2026.12-m1.2 الانبعاثية الحرارية للخشب، [[0.94]] (دليل CIBSE C، على الأساس نفسه لقيم الانبعاثية الأخرى)، وتُستخدم أيضاً للشناشيل والمشربيات الخشبية.",
          "عدة قيم حرارية عراقية مأخوذة من دراسة واحدة بطريقة السلك الساخن (Al-Doury et al. 2021) على عينات قليلة؛ والمنتجات الفعلية تتفاوت، ولا سيما الجص والبلوك المجوف.",
          "تحاكي حسابات الطاقة الزجاج من ألواحه وفجواته بنموذج النوافذ الخاص بـ EnergyPlus (ظروف من نوع NFRC، وموصلية اللوح [[0.9]] W/m·K من IGDB)، لا من قيم EN 673 / EN 410 المعروضة. والطريقتان تختلفان: الزجاج المزدوج الشفاف [[2.87]] W/m²K في نور و[[2.69]] W/m²K في EnergyPlus، ويتفق SHGC ضمن [[0.02]]. والزجاج المخصص المعطى بقيم U وSHGC وVT فقط يستعمل نموذج الزجاج المبسط في EnergyPlus، وقد أعطى في حالات BESTEST حمل تبريد أعلى بما يصل إلى [[6.5 %]] من الزجاج نفسه مُمثَّلاً بطبقاته.",
          "قيم الزجاج لمركز الزجاج عند السقوط العمودي؛ ولا تشمل الإطارات ولا تأثير زاوية السقوط.",
          "قيم الانبعاثية انبعاثية عمودية (كما في جدول CIBSE Guide C رقم C3.7 والمصادر الأخرى). وللتبادل الحراري طويل الموجة على نصف الكرة كله تكون أقل قليلاً: نسبة الجدول نفسه [[0.98]] للأسطح غير المعدنية الخشنة و[[0.95]] للملساء، فيصبح الخشب عند [[0.94]] نحو [[0.89]] إلى [[0.92]].",
          "مطابقة الأسماء بالكلمات المفتاحية. اسم مثل «Material 5» لا يدل على شيء فيأخذ قيمة افتراضية؛ راجع قائمة المواد المستخدمة وانقر للتصحيح.",
          "لا تستعمل التحليلات في هذه النسخة المواد بعد؛ فالمكتبة والتعيين لكل سطح جاهزان لدراسات الإشعاع والإضاءة الطبيعية والراحة الحضرية القادمة.",
        ],
      },
      {
        id: "sun",
        title: "الشمس والظلال",
        method:
          "يُحسب ارتفاع الشمس وسمتها من التاريخ والوقت وخط العرض وخط الطول والمنطقة الزمنية بمعادلات حاسبة NOAA الشمسية (صيغة مبسّطة من طريقة Meeus)، مع تصحيح الانكسار الجوي الذي يعتمده NOAA. ويُحدَّد الشروق والغروب حين يكون مركز الشمس تحت الأفق بمقدار [[0.833°]]. تؤخذ المنطقة الزمنية من الموقع المختار لا من ساعة الحاسوب، ويدير اتجاه الشمال في النموذج مسار الشمس بعكس اتجاه عقارب الساعة بدءاً من المحور [[+Y]] كما في Rhino وLadybug.",
        sources: ["noaa", "meeus", "spa"],
        limits: [
          "الشمس نقطة لا قرص: حواف الظلال حادة ولا يوجد ظل جزئي (شبه ظل).",
          "الظلال على الشاشة ترسمها بطاقة الرسوميات (خرائط الظل)، وهي للتوضيح فقط؛ أما الأرقام في نور فتأتي من تحليلات تتبّع الأشعة (ساعات الشمس).",
          "يذكر NOAA دقة تقارب [[0.0167°]] لخطوط العرض ضمن [[72°]] وللسنوات من [[1800]] إلى [[2100]].",
          "العراق على التوقيت [[UTC+3]] بلا توقيت صيفي، ويمكن لشريط الوقت عرض الوقت الشمسي بدل وقت الساعة.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["الارتفاع والسمت لكل ساعة، عشر مدن عراقية، 2026", "NREL SPA (عبر pvlib)", "[[40,830]]", "[[0.013°]] للارتفاع، [[0.048°]] للسمت"],
            ["الارتفاع والسمت، خمس مدن عراقية", "Ladybug (ladybug-core 0.44.36)", "[[2,880]]", "[[0.0017°]] للارتفاع، [[0.0023°]] للسمت"],
            ["الشروق والزوال والغروب ([[0.833°]])", "Ladybug", "[[60]] يوماً لمدينة", "[[0.77]] دقيقة (يقرّب Ladybug إلى الدقيقة)"],
          ],
          note: "حدود الاختبار: [[0.05°]] مقابل SPA، و[[0.02°]] مقابل Ladybug، و[[1.5]] دقيقة للشروق والغروب.",
        },
      },
      {
        id: "sunHours",
        title: "ساعات الشمس",
        method:
          "تؤخذ مواضع الشمس في الفترة المختارة [[1]] أو [[2]] أو [[4]] أو [[6]] مرات في الساعة (الافتراضي [[4]])، وتُحتسب كل عيّنة يكون فيها ارتفاع الشمس الظاهري فوق [[0°]] بقيمة [[1/n]] من الساعة. يُقسَّم كل وجه مستوٍ في النموذج (كل المثلثات الواقعة في مستوى واحد، فلا تؤثر خطوط التثليث المخفية) إلى خلايا شبه مربعة موازية لحوافه، كشبكة Ladybug، وتُقصّ الخلايا عند حدود الوجه. وتنال الخلية الساعة إذا كانت متجهة نحو الشمس ووصل شعاع من مركزها (مُزاحاً [[0.01 m]] على عمودها) إلى الشمس دون أن يصطدم بأي هندسة، بما فيها المباني المحيطة. تُجرى اختبارات الأشعة على بنية هرمية للأحجام المحيطة (BVH) بعمليات متوازية، وتُعرض قيم الخلايا خريطةً بألوان زائفة. الألوان هي مجموعات ألوان Ladybug Tools (Ecotect لساعات الشمس كما في LB Direct Sun Hours، ويمكن اختيار غيرها)، أُدخلت قيم نقاطها بياناتٍ من ladybug-core 0.45.5 وتُمزج خطياً بين النقاط كما يفعل Ladybug. وتستخدم مخططات المناخ المجموعات نفسها حيث يستخدمها Ladybug (Original لوردة الرياح والتلوين على المخطط السيكرومتري).",
        sources: ["noaa", "moller", "lbdsh"],
        limits: [
          "التحليل هندسي فقط: بلا طقس أو غيوم أو غبار أو غلاف جوي. فهو يحصي الساعات التي قد تصل فيها الشمس إلى الخلية، لا الطاقة التي تصلها.",
          "الشمس نقطة. وأكبر مصدر للخطأ هو أخذ العيّنات في الزمن: عند حافة الظل قد تخطئ الخلية بما يصل إلى نصف خطوة العيّنة (نحو [[30]] دقيقة عند عيّنة واحدة في الساعة، ونحو [[7]] دقائق عند [[4]]).",
          "كل الهندسة معتمة، والزجاج كذلك (كما في Ladybug)، ما لم يُشغَّل خيار «الزجاج يُنفذ ضوء الشمس» في لوحة النموذج. ودقة الأشجار بقدر دقة نمذجتها. ولا انعكاسات.",
          "تُفحص أسطح المبنى من الجهتين فلا يضرّ عمودٌ مقلوب، أما الأرض فتُفحص من وجهها العلوي فقط.",
          "الخلايا مربعات بالحجم المختار، أو أصغر قليلاً ليتسع الوجه لعدد صحيح منها؛ وتُقصّ الخلايا عند حدود الوجه وتحتفظ بمساحتها الحقيقية. لكل خلية نقطة اختبار واحدة، فقد يُفوَّت ظل أضيق من الخلية أو يُبالغ فيه. وفوق [[200,000]] خلية يُخشِّن نور الشبكة تلقائياً ويخبرك بذلك. خيار الألوان الناعمة يمزج الخلايا المتجاورة للعرض فقط، وتبقى الأرقام لكل خلية.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["عدد عيّنات وجود الشمس، بغداد، 21 كانون الأول و21 حزيران، 4 في الساعة", "متجهات الشمس في Ladybug (ladybug-core)", "يومان ([[39]] و[[57]] عيّنة)", "[[0]] عيّنة"],
            ["متوسط الساعات على السطح العلوي والجدران الأربعة لصندوق [[10 m]]، في اليومين نفسيهما", "طريقة Direct Sun Hours في Ladybug، معاد إنتاجها خطوة بخطوة ببايثون", "[[10]] متوسطات للأسطح", "[[0.00 h]] (مطابق)"],
            ["متوسط الساعات على الأرض، وعلى الأرض خارج الصندوق، في اليومين نفسيهما", "المقارنة نفسها", "[[4]] متوسطات (شبكة مربعات [[1 m]] في الاثنين)", "[[0.00 h]] بإزاحة Ladybug البالغة [[0.1 m]] (مطابق)؛ و[[0.001 h]] بإزاحة نور البالغة [[0.01 m]]"],
            ["أرض مكشوفة في 21 حزيران، والجدار الجنوبي عند الاعتدال، والجدار الشمالي في كانون الأول", "حساب يدوي (طول النهار، 12 ساعة، صفر)", "[[3]] حالات", "حدود الاختبار [[0.25 h]] و[[0.5 h]] و[[0 h]]؛ والقيم الفعلية غير مسجّلة"],
          ],
          note: "لم تُجرَ بعد مقارنة مع مكوّن Ladybug نفسه في Grasshopper، ولا على نموذج مبنى حقيقي أو بيت بفناء. وهذا الفحص (التفاوت المخطط له [[2 %]] من ساعات الفترة) ما زال مطلوباً على Windows. أُعيد إنتاج جانب Ladybug في اختبار الصندوق ببايثون وفق خطوات المكوّن.",
        },
      },
      {
        id: "radiation",
        title: "الإشعاع",
        method:
          "يجيب الإشعاع عن سؤال: كم من طاقة الشمس يسقط على كل جزء من المبنى خلال فترة ما، بوحدة كيلوواط ساعة/م² (أو متوسطاً بالواط/م²). أولاً تُبنى سماء تراكمية من الملف المناخي: في كل ساعة من الفترة يُوزَّع الإشعاع المباشر والمنتشر على السماء بنموذج Perez للسماء في كل الأحوال الجوية (صفاء السماء وسطوعها من القيمتين، وموقع الشمس، وكتلة الهواء)، على [[145]] رقعة سماء (Tregenza) أو [[577]] (Reinhart، «عالية»). تُضبط السماء المنتشرة لكي يتلقى السطح الأفقي إشعاع الملف المنتشر بالضبط، وتُقسَّم الشمس المباشرة على أقرب [[4]] رقع إليها، وتعكس الأرض تحت الأفق [[20 %]] من الإشعاع الأفقي الكلي افتراضياً. هذه هي السماء نفسها التي يحصل عليها Ladybug من برنامج gendaymtx في Radiance، أعدنا كتابتها هنا بشيفرتنا لتعمل في كل مكان خلال جزء من الثانية. ثم من كل خلية في الشبكة (الشبكة نفسها في ساعات الشمس، مُزاحة [[0.1 m]] عن السطح) يُطلق شعاع نحو مركز كل رقعة في السماء والأرض؛ فإن لم يحجبه شيء أضافت الرقعة طاقتها مضروبة في جيب تمام زاويتها مع السطح. كل الهندسة تحجب، ومنها مباني السياق. تُحفظ الأشعة، فيكون تغيير الفترة أو طريقة العرض وحدها سريعاً.",
        sources: ["perez90", "perez93", "tregenza87", "bourgeois08", "kasten66", "gendaymtx", "lbrad", "epw", "era5"],
        limits: [
          "لا انعكاسات بين الأسطح، كما في Incident Radiation في Ladybug: الجدران الفاتحة في الفناء أو الزقاق الضيق تعكس الشمس على بعضها، فالقيم الحقيقية هناك أعلى (تشير مقارنات منشورة إلى نحو [[10]] إلى [[30 %]] في الأفنية العميقة الفاتحة).",
          "تُنقل الشمس إلى مراكز أقرب [[4]] رقع إليها (بينها نحو [[12°]]، و[[6°]] في الدقة العالية)، فتتّسع حواف الظل بقدر رقعة تقريباً، وقد يبدو المظلّل الصغير أكبر أو أصغر قليلاً مما هو. الدقة العالية تقلّل ذلك إلى النصف.",
          "موقع الشمس في السماء محسوب بالمعادلة المختصرة في gendaymtx لتطابق السماء سماء Ladybug، ويبعد حتى [[1.1°]] عن شمس NOAA في نور (الفرق على جدار جنوبي في سنة: [[0.95 %]]).",
          "كل الهندسة معتمة، والزجاج كذلك. وانعكاسية الأرض رقم واحد لكل الأرض حول الموقع.",
          "تُحتسب للأسطح أكثر وجهيها إشعاعاً، فلا يضرّ عمودٌ مقلوب في المباني المغلقة؛ أما السطح المنفرد (كمظلة) فيظهر وجهه الأكثر إشعاعاً. والأرض تُحتسب من وجهها العلوي فقط.",
          "الملف المناخي سنة نموذجية من إعادة تحليل ERA5، لا سنة مقيسة في محطة، وإشعاعه المباشر مشتق. انظر قسم البيانات المناخية.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["السماء التراكمية، سنة بغداد، كل رقعة، مباشر ومنتشر", "gendaymtx من Radiance 6.1a (مبني من مصدر LBNL)، وهي السماء التي يستخدمها Ladybug", "[[145]] و[[577]] رقعة", "المباشر [[0.001 %]] والمنتشر [[0.025 %]] لكل رقعة؛ إشعاع الأرض مطابق"],
            ["سطح أفقي مكشوف، سنة بغداد", "الإشعاع الأفقي الكلي في الملف المناخي ([[2,035.6]] كيلوواط ساعة/م²)", "[[2]] دقة سماء", "[[−0.61 %]] (145 رقعة)، [[−0.38 %]] (577)"],
            ["الجزء المنتشر على سطح أفقي", "الإشعاع الأفقي المنتشر في الملف ([[498.8]] كيلوواط ساعة/م²)", "[[2]]", "[[< 0.001 %]]"],
            ["جدار جنوبي مكشوف: الجزء المنعكس من الأرض", "ρ × GHI / 2 (الجدار الرأسي يرى نصف الأرض)", "[[2]]", "[[−0.6 %]]"],
            ["ترتيب رقع السماء (الترتيب، السمت، الزوايا المجسمة)", "جدول رقع Ladybug (ladybug-core 0.44.36)", "[[145]] + [[577]]", "السمت [[0°]]؛ يوجّه Ladybug أشعته أخفض بما يصل إلى [[1.8°]] (صف Tregenza الأعلى) نحو مراكز أوجه قبّته المستوية"],
          ],
          note: "ما زال مطلوباً على الحاسوب المحمول: تمرير النموذج نفسه في مكوّن Incident Radiation في Ladybug (التفاوت المخطط له [[2 %]] للأسطح المكشوفة و[[3 %]] لمتوسط شبكة مظلّلة).",
        },
      },
      {
        id: "windrose",
        title: "المخططات المناخية: وردة الرياح",
        method:
          "تُرتَّب قراءات اتجاه الرياح وسرعتها في ملف المناخ في قطاعات متساوية متمركزة على الشمال ([[8]] أو [[16]] أو [[36]]؛ الافتراضي [[16]]) وفي فئات للسرعة. الاتجاه هو الجهة التي تأتي منها الريح بالدرجات مع عقارب الساعة من الشمال. الساعات التي تقل سرعتها عن [[0.5 m/s]] ساعات سكون وتُحصى منفصلة (يعدّ Ladybug السرعة [[0 m/s]] وحدها سكوناً، فنسبة السكون في نور أكبر). وفئات السرعة: [[0.5–2]] و[[2–4]] و[[4–6]] و[[6–8]] وأكثر من [[8 m/s]]. يمكن ترشيح المخطط بالشهر أو الفصل أو ساعات اليوم، والاتجاه السائد هو القطاع الذي يضم أكبر عدد من الساعات.",
        sources: ["epw"],
        limits: [
          "رياح ERA5 متوسط على شبكة بطول نحو [[30 km]] وعلى ارتفاع [[10 m]] في أرض مكشوفة. فلا تلتقط المؤثرات المحلية كوادي دجلة وتخطيط الشوارع وخشونة المدينة.",
          "تجمع السنة النموذجية اثني عشر شهراً حقيقياً من سنوات مختلفة، فهي تمثل المعتاد لكل شهر لا تسلسلاً حقيقياً للأيام.",
          "لا يصحّح نور سرعة الرياح إلى ارتفاعات أخرى.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["كل ساعة تُحصى مرة واحدة بالضبط (ساعات القطاعات وساعات السكون)", "ساعات الملف", "[[8,760]] ساعة", "[[0]] ساعة"],
            ["متوسط سرعة الرياح", "المتوسط في تقرير إصدار المناخ", "[[8,760]] ساعة", "أقل من [[0.01 m/s]] (حد الاختبار)"],
            ["حواف القطاعات (المتمركزة على الشمال: الزاوية [[11.25°]] تبدأ القطاع [[1]])", "زوايا محسوبة يدوياً", "[[8]] زوايا", "مطابق"],
          ],
          note: "لم تُقارَن بعد مع أعداد وردة الرياح في Ladybug.",
        },
      },
      {
        id: "psychro",
        title: "المخططات المناخية: المخطط السايكرومتري ونطاقات جيفوني",
        method:
          "لكل ساعة في ملف المناخ يجد نور حالة الهواء الرطب من درجة حرارة المصباح الجاف والرطوبة النسبية وضغط المحطة في الملف: ضغط التشبّع (Hyland وWexler) ونسبة الرطوبة والإنثالبي ونقطة الندى والمصباح الرطب، بمعادلات كتاب ASHRAE Handbook لعام [[2017]] بالصيغة المنشورة في PsychroLib. وتمثل كل ساعة نقطة على المخطط. أما نطاقات جيفوني فمضلّعات في درجة حرارة المصباح الجاف ونسبة الرطوبة (جيفوني [[1992]]، مجموعة البلدان النامية الحارة). ويحصي الجدول الساعات الواقعة داخل كل نطاق استراتيجية وخارجها.",
        sources: ["ashrae1", "hyland", "psychrolib", "givoni92", "lamberts"],
        limits: [
          "يذكر بحث جيفوني [[1992]] بعض حدود النطاقات بالكلمات ويرسم غيرها في الأشكال فقط. وحيث لا يعطي البحث رقماً يتبع نور Lamberts وآخرين ([[2014]])، الذين وضعوا المخطط نفسه في جداول. وتختلف نسخ أخرى من المخطط (جيفوني [[1969]]، وMilne وGivoni [[1979]]).",
          "تُرسم النطاقات ومنحنى التشبّع عند متوسط ضغط المحطة في ملف المناخ، وتُصنَّف الساعات في النطاقات عند هذا الضغط. أما كل نقطة ساعية فتستخدم ضغط المحطة في ساعتها.",
          "النطاقات متداخلة: قد تغطي عدة استراتيجيات الساعة الواحدة، فلا يكون مجموع ساعات الجدول مساوياً لعدد الساعات.",
          "تبيّن النطاقات الاستراتيجيات القادرة على إيصال الظروف الداخلية إلى الراحة، ولا تتنبأ بحرارة مبنى بعينه.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["ضغط التشبّع من [[−20]] إلى [[50 °C]]", "ASHRAE Handbook 2017، الجدول 3", "[[9]] درجات حرارة", "أقل من [[0.05 %]] (حد الاختبار)"],
            ["ضغط التشبّع ونسبة الرطوبة والإنثالبي ونقطة الندى والمصباح الرطب: من [[−10]] إلى [[55 °C]]، ورطوبة نسبية [[5]] إلى [[100 %]]، عند [[101,325]] و[[91,500 Pa]]", "Ladybug (معادلات PsychroLib)", "[[308]]", "[[0.00001 %]] لضغط التشبّع، [[0.005 %]] لنسبة الرطوبة، [[0.00001 kJ/kg]] للإنثالبي، [[0.0001 K]] لنقطة الندى، [[0.048 K]] للمصباح الرطب"],
            ["[[25 °C]] ورطوبة [[50 %]] وضغط [[101,325 Pa]]: المصباح الرطب", "Ladybug ([[17.909 °C]])", "[[1]]", "ضمن [[0.03 K]] (يتوقف تكرار الحساب في Ladybug مبكراً)"],
            ["نطاقات جيفوني عند نقاط مختارة يدوياً؛ وساعات النطاقات في بغداد يطابق مجموعها ساعات السنة", "استدلال من جيفوني (1992)", "[[11]] نقطة، [[8,760]] ساعة", "لا مقارنة عددية"],
          ],
          note: "لم تُقارَن نطاقات جيفوني بعد مع Ladybug ولا مع Climate Consultant. ومقارنة ساعات النطاقات مع Ladybug ما زالت مفتوحة.",
        },
      },
      {
        id: "monthly",
        title: "المخططات المناخية: الملخص الشهري",
        method:
          "لكل شهر في ملف المناخ يعرض نور متوسط درجة حرارة المصباح الجاف وأعلاها وأدناها، ومتوسط الرطوبة النسبية، والمجموع الشهري للإشعاع الكلي والمباشر العمودي والمنتشر الأفقي بوحدة [[kWh/m²]]، ومتوسط سرعة الرياح. وهي مجاميع ومتوسطات بسيطة للقيم الساعية.",
        sources: ["epw", "era5"],
        limits: [
          "تصف القيم سنةً نموذجية مبنية من اثني عشر شهراً حقيقياً، لا سنة بعينها.",
          "الإشعاع في الملف مشتق من ERA5؛ انظر قسم بيانات الطقس لحدوده.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["الحرارة والرطوبة والإشعاع والرياح الشهرية", "الجدول الشهري الذي كُتب عند بناء ملف المناخ", "[[12]] شهراً", "أقل من [[0.01 °C]] و[[0.1 %]] و[[0.1 kWh/m²]] و[[0.01 m/s]] (حدود الاختبار)"],
            ["المتوسطات السنوية ومجاميع الإشعاع", "تقرير إصدار المناخ", "سنة واحدة", "أقل من [[0.01]] (°C وm/s) و[[0.15 kWh/m²]] (حدود الاختبار)"],
          ],
          note: "هذا فحص اتساق لقراءة نور للملف مقابل البرنامج الذي بناه، وليس مقارنة مستقلة.",
        },
      },
      {
        id: "comfort",
        title: "المخططات المناخية: الراحة الحرارية (PMV والتكيّفي)",
        method:
          "يأتي PMV (متوسط التصويت المتوقع) وPPD (النسبة المئوية المتوقعة للمستائين) من نموذج فانغر للاتزان الحراري كما كُتب في ISO 7730، مع إيجاد درجة حرارة سطح الملابس بالتكرار. تحدّد أنت درجة حرارة الهواء ودرجة الحرارة الإشعاعية وسرعة الهواء والرطوبة والنشاط (met) والملابس (clo). أما النموذج التكيّفي فيتبع ASHRAE 55-2020: درجة الحرارة المحايدة تساوي [[0.31]] × متوسط درجة الحرارة الخارجية السائد + [[17.8 °C]]، بنطاق [[±3.5 °C]] لقبول [[80 %]] أو [[±2.5 °C]] لقبول [[90 %]]. والمتوسط السائد هو متوسط المعدلات اليومية للأيام [[7]] السابقة.",
        sources: ["fanger", "iso7730", "ashrae55", "dedear"],
        limits: [
          "تُعالَج سرعة الهواء كما في ISO 7730 (حتى [[1 m/s]]). ولا يطبّق نور تصحيح ASHRAE 55 لسرعة الهواء المرتفعة (SET) الذي يطبّقه Ladybug فوق [[0.1 m/s]].",
          "يُنبَّه إلى PMV حين يخرج مُدخل عن مدى المعيار: النشاط [[0.8]] إلى [[4 met]]، والملابس [[0]] إلى [[2 clo]]، والهواء [[10]] إلى [[30 °C]]، والإشعاعية [[10]] إلى [[40 °C]]، وسرعة الهواء [[0]] إلى [[1 m/s]].",
          "النموذج التكيّفي صالح فقط حين يقع متوسط الحرارة الخارجية السائد بين [[10]] و[[33.5 °C]]، وللفراغات المهوّاة طبيعياً التي يستطيع شاغلوها فتح النوافذ وتعديل ملابسهم. في بغداد يتجاوز تموز وآب هذا الحد؛ فيعرض نور القيم لكنه يعلّمها خارج المدى.",
          "النموذج التكيّفي في EN 16798-1 والراحة الخارجية (UTCI) غير متاحين.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["PMV وPPD", "ISO 7730:2005 الملحق D، الجدول D.1", "[[9]] حالات", "[[0.006]] لـ PMV، [[0.47]] نقطة لـ PPD"],
            ["PMV وPPD في هواء ساكن ([[0.1 m/s]] أو أقل)", "Ladybug (ladybug-comfort 0.18.104)", "[[594]] حالة", "[[0.004]] لـ PMV، [[0.09]] نقطة لـ PPD"],
            ["درجة الحرارة المحايدة التكيّفية، المتوسط السائد من [[10]] إلى [[33.5 °C]]", "Ladybug", "[[36]] قيمة", "[[0.00 °C]] (مطابق)"],
          ],
          note: "لم تُقارَن بعد مع Ladybug عند سرعة هواء أعلى من [[0.1 m/s]] (توجد [[1,782]] حالة مرجعية)، لأن Ladybug يستخدم هناك طريقة SET ولا يستخدمها نور. حدود الاختبار: [[0.015]] لـ PMV و[[0.6]] نقطة لـ PPD مقابل جدول ISO، و[[0.01]] لـ PMV مقابل Ladybug.",
        },
      },
      {
        id: "weather",
        title: "بيانات الطقس",
        method:
          weatherMethod("ar"),
        sources: ["era5", "iso15927", "cosgrove03", "iso2533", "boe07", "isdlite", "wmo40", "erbs82", "engerer2", "dirint", "pvgis", "sarah3", "kasten89"],
        limits: [
          "قد يختلف إشعاع ERA5 في العراق عن القياسات الأرضية بنسبة [[5]] إلى [[15 %]]، وسببه الأساسي الغبار. وهذه أضعف حلقة في أي نتيجة إشعاع أو مناخ، ولا تزيلها أي طريقة حساب. (تقدير من ملاحظاتنا البحثية؛ وليست لدى نور قياسات أرضية.)",
          "ERA5 نموذج على شبكة بطول نحو [[30 km]]، فلا يرى الجزيرة الحرارية للمدينة ولا النهر ولا الشارع.",
          weatherElevationLimit("ar"),
          "يأتي الإشعاع المباشر العمودي من الحزمة المباشرة في ERA5 نفسها. وهو أعلى بنسبة [[10]] إلى [[18 %]] مما يعطيه نموذجا Erbs وEngerer2 من الإشعاع الكلي نفسه، وأعلى بنسبة [[3]] إلى [[10 %]] من DIRINT؛ أما في الساعات الصافية فيطابق نموذج السماء الصافية لـ Ineichen ضمن [[4 %]]. والفرق في الساعات الغائمة جزئياً والمغبرة، حيث لا توجد بيانات أرضية تحسم أيهما الصحيح، لذلك يُبقي نور قيمة ERA5. وهذا يفسّر أيضاً لماذا تُظهر ملفات TMYx المبنية على المحطات إشعاعاً مباشراً أقل بنسبة [[4]] إلى [[7.5 %]].",
          "تُحدَّث الإصدارات كل [[6]] أشهر ولكل إصدار اسم مثل «Baghdad ERA5 2026.2» يظهر على كل نتيجة وتصدير. ولا تُستخدم آخر [[6]] أشهر من ERA5 أبداً لأنها أولية. ويحتفظ المشروع المحفوظ بملف المناخ الذي أُنشئ به. والحرف بعد رقم الإصدار (مثل [[2026.2c]]) يدل على معالجة مختلفة للسجل نفسه.",
          "تظهر بيانات مناخ المدينة حين يُثبَّت ملفها؛ وإلى ذلك الحين يُبلغ نور بذلك، وتبقى ميزات الشمس والظلال وساعات الشمس تعمل لأنها تحتاج خط العرض وخط الطول فقط.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["متوسط درجة الحرارة", "OneBuilding TMYx 2011–2025، بغداد", "ملف واحد", "[[+0.82 °C]] (أيلول [[+1.59 °C]])"],
            ["الإشعاع الكلي والمباشر والمنتشر", "OneBuilding TMYx 2011–2025، بغداد", "ملف واحد", "[[−0.6 %]] و[[+4.5 %]] و[[+1.7 %]]"],
            ["المتوسط السنوي لدرجة الحرارة، كل المدن", "OneBuilding TMYx، أقرب محطة", "[[17]] مدينة", "ضمن [[±0.8 °C]] في [[12]] مدينة؛ دهوك [[+1.6 °C]]، كركوك [[−1.6 °C]]، الحلة [[+1.25 °C]]"],
            ["الإشعاع الكلي والمباشر، كل المدن", "OneBuilding TMYx، أقرب محطة", "[[17]] مدينة", "الكلي ضمن [[±1.7 %]]؛ المباشر أعلى بنسبة [[+4]] إلى [[+7.5 %]] في كل المدن"],
            ["المتوسط السنوي لدرجة الحرارة والرطوبة في ساعات رصد المحطة", "أرصاد المحطات 2011–2025 (NOAA ISD-Lite بعد ضبط الجودة)", "[[18]] محطة", "الحرارة ضمن [[±0.7 °C]] في [[11]] محطة؛ الأكبر الخالص [[+2.0 °C]] ([[5]] ساعات رصد يومياً) وكركوك [[−1.8 °C]] والحلة [[+1.7 °C]]؛ الرطوبة ضمن [[±3]] نقاط في [[14]] محطة، والأكبر الحلة [[−8.3]] والديوانية [[−7.4]]"],
            ["GHI = DNI × cos z + DHI في كل ساعة نهار", "ملفاتنا نفسها", "[[18]] ملفاً", "[[4.1 W/m²]] (التقريب إلى أعداد صحيحة)"],
          ],
          note: "أُجريت هذه المقارنات على الإصدار [[2026.2]]. ملفات TMYx غير مدمجة في البرنامج، واستُخدمت لهذه المقارنة فقط. وهي قائمة على نماذج أيضاً وليست قياسات أرضية. ومقارنة المحطات تضع سنة نموذجية واحدة مقابل سجل المحطة لـ [[15]] سنة، فنحو [[±0.5 °C]] من كل فرق هو تباين بين السنوات؛ وتبعد المحطات [[1]] إلى [[14 km]] عن نقاط المدن.",
        },
        extra: [
          ...otherReleaseNotes("ar"),
          "تصحيح الارتفاع (الإصدارات ذات الحرف b، مثل [[2026.2b]]). تُنقل درجة الحرارة من ارتفاع تضاريس ERA5 إلى ارتفاع المدينة بمعدل التناقص في الغلاف الجوي القياسي [[6.5 K]] لكل كيلومتر؛ وتبقى الرطوبة النسبية كما هي وتُعاد حساب نقطة الندى من درجة الحرارة الجديدة؛ ويتبع الضغط المعادلة الهبسومترية. وهذه هي الطريقة المستخدمة في تصغير مقياس بيانات NLDAS (Cosgrove وآخرون [[2003]]). ويُستخدم معدل ثابت واحد لعدم وجود معدلات شهرية مقيسة للعراق.",
          "التصحيح بالمحطات (مُعدّ، وغير مستخدم في الملفات المدمجة). يصف ERA5 خلية بطول نحو [[30 km]] لا نقطة، فتتوزع قيمه الساعية بشكل مختلف عن قيم المحطة (انظر المقارنة أعلاه). وتستطيع أدوات نور تصحيح درجة الحرارة والرطوبة النسبية بمطابقة التوزيعات الكمّية (quantile mapping): لكل شهر ولكل ساعة من اليوم يُطابَق توزيع ERA5 عند نقطة شبكة المحطة مع التوزيع المقيس في المحطة ([[2011–2025]])، مع جمع [[15]] يوماً على جانبي الشهر والساعات المجاورة، وتنعيم التصحيح عبر الساعات والأشهر المتجاورة. وخارج المدى المقيس يبقى تصحيح الطرف كما هو (Boé وآخرون [[2007]])، فلا تُخترع أرقام قياسية جديدة. وتبقى الرطوبة النسبية بين [[1]] و[[100 %]]، وتُعاد حساب نقطة الندى فلا يمكن أن تتجاوز درجة الحرارة. ويُطبَّق التصحيح على كل ساعة من السنوات الخمس عشرة قبل اختيار السنة النموذجية، فتكون الأشهر النموذجية نموذجية للمناخ المصحَّح. ويُتحقق منه بحجب مجموعات من السنوات ومقارنة النتيجة بأرصادها المحجوبة.",
          "لماذا لم يُفعَّل: تصل الأرصاد الساعية للمحطات العراقية عبر NOAA مع إشعار قرار المنظمة العالمية للأرصاد الجوية رقم [[40]]، الذي لا يسمح بإعادة توزيعها لأغراض تجارية، ولم نجد ترخيصاً مفتوحاً من الهيئة العامة للأنواء الجوية والرصد الزلزالي العراقية. وإلى أن يُحصل على إذن مكتوب (أو يُقصر التصحيح على الأرصاد «الأساسية» كل ست ساعات بحسب المنظمة) تبقى الملفات المدمجة ERA5 كما هو. وسيحمل أي إصدار مصحَّح اسماً خاصاً به (مثل [[2026.2c]])، وتحتفظ المشاريع المنشأة بالإصدار [[2026.2]] به.",
          "المحطات المرجعية (أرقام NOAA ISD): مطار بغداد الدولي [[406500]]، مطار البصرة الدولي [[406890]]، الموصل [[406080]]، مطار أربيل الدولي [[406356]]، السليمانية [[406230]]، دهوك [[406060]]، كركوك [[406210]]، الخالص [[406380]] (لبعقوبة)، الرمادي [[406450]]، تكريت [[406330]]، الحلة [[406570]]، كربلاء [[406560]]، النجف [[406700]]، الديوانية [[406720]]، الكوت [[406640]]، العمارة [[406800]]، الناصرية [[406760]]، السماوة [[406740]]. ترصد أغلبها كل [[3]] ساعات، وترصد بغداد والبصرة وأربيل والنجف والسليمانية كل ساعة.",
        ],
      },
      {
        id: "future",
        title: "المناخ المستقبلي (تحويل CMIP6)",
        method:
          "تحوّل لوحة المناخ المستقبلي السنة النموذجية للموقع إلى ملف طقس مستقبلي بطريقة التحويل (morphing) لـ [[Belcher et al. 2005]]. لكل شهر تقويمي يؤخذ التغيّر بين اليوم ([[2011–2025]]، نافذة السنة النموذجية في ERA5) وخمسينيات القرن ([[2041–2070]]) أو ثمانينياته ([[2071–2100]]) في السيناريو [[SSP2-4.5]] أو [[SSP5-8.5]] من نماذج المناخ CMIP6. يؤخذ تشغيل واحد لكل نموذج، ويُستكمل إلى المدينة (استكمال ثنائي الخطية موزون بنسبة اليابسة في كل نقطة شبكة حيث ينشرها النموذج)، وتُعطى النماذج أوزاناً متساوية. تُزاح درجة حرارة الهواء بمتوسط التغيّر ويُمدَّد مداها اليومي بتغيّر الفرق بين العظمى والصغرى اليوميتين. وتُزاح الرطوبة النسبية والضغط والغطاء الغيمي الكلي. ويُضرب الإشعاع الشمسي وسرعة الرياح بنسب النماذج، مع إبقاء نسبة الإشعاع المنتشر في كل ساعة. ويُعاد حساب نقطة الندى من درجة الحرارة والرطوبة الجديدتين (سايكرومترية [[ASHRAE 2017]]). ويحتفظ الغيم المعتم بنسبته من الغيم الكلي، ويتبع إشعاع السماء الطويل الموجة درجة الحرارة ونقطة الندى والغيم الجديدة ([[Clark & Allen 1978]]). مجموعة النماذج الافتراضية تُبقي النماذج التي تقع استجابتها المناخية العابرة (TCR) ضمن المدى المرجّح في تقرير IPCC AR6، [[1.4–2.2 K]] ([[Hausfather et al. 2022]]). وتؤخذ قيم TCR من الجدول [[7.SM.5]] في AR6، أو من الجدول 2 في [[Meehl et al. 2020]] حيث لا قيمة في AR6. فيبقى [[12]] نموذجاً من [[24]] نموذجاً مرخّصاً.",
        sources: ["belcher05", "eyring16", "oneill16", "cmip6data", "ar6ch7sm", "meehl20", "hausfather22", "epwshiftr", "ccwwg", "ashrae1", "clark78"],
        limits: [
          "يحافظ التحويل على تسلسل الطقس الحالي. تتغيّر القيم القصوى بقدر تغيّر المتوسط الشهري والمدى اليومي فقط، ويبقى تكرار موجات الحر ومدتها كما هما اليوم. لا تُضاف جزيرة حرارة حضرية.",
          "التغيّر نسبةً إلى اليوم ([[2011–2025]]) لا إلى ما قبل العصر الصناعي. يضيف خط أساس من [[15]] سنة ضجيجاً إحصائياً بنحو [[0.25 K]] لكل نموذج وشهر، ونحو [[0.1 K]] في متوسط النماذج الاثني عشر.",
          "النماذج تختلف فيما بينها. تعرض اللوحة مدى النماذج المنفردة تحت تغيّر متوسط درجة الحرارة وتغيّر أشد الشهور حرّاً.",
          "الانتقاء بالاستجابة العابرة لا بحساسية المناخ التوازنية (ECS). لبعض النماذج المنتقاة حساسية توازنية فوق المدى المرجّح في AR6.",
          "يُضرب الإشعاع الكلي والمباشر والمنتشر معاً، فتبقى نسبة المنتشر في كل ساعة كما هي اليوم. أما CCWorldWeatherGen فيعيد حساب الإشعاع المنتشر (Boland-Ridley-Lauret).",
          "يُزاح الغطاء الغيمي الكلي بأعشار كاملة. ويُرحَّل خطأ التقريب من ساعة إلى أخرى ليتحرك المتوسط الشهري بكامل تغيّر النماذج، وقد يظهر غيم في ساعات صافية.",
          "يُطبَّق تغيّر الضغط عند مستوى سطح البحر على ضغط المحطة، وهذا مقبول لتغيّرات من بضع مئات من الباسكال.",
          "البصرة والمدن الساحلية الأخرى: تُعطى نقاط الشبكة البحرية وزناً أقل بحسب نسبة اليابسة. نموذجان لا ينشران نسبة اليابسة فيُستكمَلان استكمالاً ثنائي الخطية عادياً.",
          "الملف المستقبلي إسقاط وليس تنبؤاً.",
        ],
      },
      {
        id: "carbon",
        title: "الكربون المتجسد والتشغيلي",
        method:
          "المتجسد: تتحول كل طبقة إلى كمية لكل م² من الإنشاء بالوحدة المعلنة للمعامل نفسه: الكتلة (السمك × حصة المساحة × كثافة المكتبة)، أو الحجم، أو المساحة، أو للعزل المعلن لكل م² عند مقاومة RSI 1: المساحة × السمك / λ. تُضرب هذه الكمية بمعامل كل مرحلة من دورة الحياة. تُحسب فواصل المونة بحصة مساحتها، ولا تحمل الفجوات الهوائية أي مادة. تؤخذ A1–A3 وC1–C4 وD من المصدر المختار فقط وحيث يعطيها. تُعرض D بجانب المجموع ولا تُضاف إليه (EN 15978). A4 = كتلة الطبقة × مجموع (المسافة × kgCO2e لكل طن·كم) لمراحل النقل التي يدخلها المستخدم. وتبدأ كل مرحلة بمعامل DESNZ 2026 لوسيلتها شاملاً إنتاج الوقود (الشاحنة ‎0.12715‎، القطار ‎0.03274‎، البحر ‎0.01621‎ kgCO2e لكل طن·كم)؛ يكتب المستخدم المسافة ويمكنه تغيير المعامل، ولا تُحسب إلا المراحل التي لها مسافة. يضرب جدول الكميات نتيجة كل إنشاء لكل م² بمساحته. تأخذ كل مادة معاملها من مصدر واحد يختاره المستخدم: خط الأساس لأمريكا الشمالية من CLF المرفق مع البرنامج (تقرير 2025؛ لبعض مواد المكتبة صف افتراضي اختير لأنه الأقرب إلى الممارسة العراقية، والبقية تظهر «بلا قيمة» حتى يُختار مصدر)، أو مجموعة بيانات عامة من ÖKOBAUDAT تُجلب على حاسوب المستخدم، أو قيمة المستخدم نفسه مع مصدرها ومنطقتها. التشغيلي: الكهرباء السنوية × معامل التزويد. الشبكة: العراق 2024، ‎683.1‎ gCO2e/kWh عند التوليد (Ember عبر Our World in Data)، واختيارياً ÷ (1 − 0.22) للفواقد الفنية. المولدات بالديزل لكل لتر: الكثافة × ‎43.0‎ MJ/kg × ‎74 100‎ kgCO2/TJ، مضافاً إليها CH4 وN2O بمعاملات AR6 لمئة عام (29.8 و273)، ومن البئر إلى الخزان ‎17.5‎ kgCO2e/GJ؛ ولكل كيلوواط·ساعة = معامل اللتر × اللترات لكل كيلوواط·ساعة. تقارن اللوحة بين الشبكة وحدها والمولدة وحدها ومزيج المستخدم، سنوياً وعلى مدة الدراسة (50 سنة افتراضياً).",
        sources: ["en15978", "clf26", "oekobaudat", "ember26", "iraqbtr25", "ipcc2006", "ar6gwp", "desnz26", "olsson25"],
        limits: [
          "تُذكر القيمة الناقصة ولا تُعدّ صفراً أبداً، ويُعلَّم المجموع الذي تنقصه بعض المواد بـ ≥. لا تُحسب A5 ولا B1–B7.",
          "قد تختلف متوسطات أمريكا الشمالية وألمانيا عن الإنتاج العراقي. فمتوسطات الطابوق الفخاري المحروق الإقليمية مثلاً تتراوح بين نحو ‎0.25‎ و‎0.86‎ kgCO2e/kg (Olsson et al. 2025). استخدم قيمة EPD محلية حيثما وُجدت.",
          "القيمتان الافتراضيتان للمولدة ‎0.30‎ لتر/كيلوواط·ساعة و‎0.84‎ كغ/لتر افتراضان، قابلان للتعديل ومعلَّمان بذلك.",
          "تُستخدم الفواقد الفنية للشبكة فقط (22 %). أما الفواقد التجارية (التزويد غير المفوتر) فهي كهرباء مستهلكة وليست مفقودة.",
          "تبقى المعاملات ثابتة طوال مدة الدراسة: لا يُنمذَج انخفاض كربون الشبكة مستقبلاً.",
          "لا تحفظ المشاريع إلا مجموعة ÖKOBAUDAT المختارة (المعرّف والإصدار)، لا قيمها؛ وعلى حاسوب آخر يجب جلبها من جديد.",
          "معاملات A4 الافتراضية متوسطات نقل بريطانية (DESNZ 2026)؛ استبدلها بقيم محلية حيثما عُرفت.",
        ],
      },
      {
        id: "bridges",
        title: BRIDGES_AR.title,
        method: BRIDGES_AR.method,
        sources: ["iso10211", "iso6946", "iso13788", "iso13370", "iso10077b", "nyberg11"],
        limits: [...BRIDGES_AR.limits, BRIDGES_AR.groundNote, BRIDGES_AR.windowNote, BRIDGES_AR.balconyNote],
      },
      {
        id: "condensation",
        title: COND_AR.title,
        method: COND_AR.method,
        sources: ["iso13788", "iso6946", "en15026"],
        limits: [
          "فحص أولي لانتشار البخار بطريقة Glaser الشهرية: بلا مطر ولا اكتساب شمسي ولا انتقال شعري ولا رطوبة إنشائية. للإنشاءات الحساسة للرطوبة استخدم محاكاة هيدروحرارية ([[EN 15026]]).",
          "يُفحص العفن السطحي على الإنشاء العادي فقط؛ أما الوصلات فتُفحص في لوحة الجسور الحرارية بحد f_Rsi نفسه.",
          "لا تُفحص الإنشاءات الملامسة للتربة.",
        ],
      },
    ],
    planned: {
      title: "تحليلات مخطط لها",
      items: [
        "قبة السماء ووردة الإشعاع (تعيدان استخدام سماء الإشعاع): قريباً.",
        "الإضاءة الطبيعية: في إصدار لاحق.",
        "التهوية: في إصدار لاحق.",
      ],
    },
    weather: { creditTitle: "إسناد البيانات (CC-BY-4.0)", ...era5Credit },
  },
};
