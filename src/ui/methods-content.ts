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
import { TREE_PRESETS } from "../urban/trees";
import { otherReleaseNotes, weatherElevationLimit, weatherMethod } from "./methods-weather";

export type SectionId = "model" | "materials" | "sun" | "sunHours" | "radiation" | "pv" | "sky" | "solarAccess" | "trees" | "groundTemp" | "outdoorComfort" | "daylight" | "windrose" | "psychro" | "monthly" | "comfort" | "weather";
export const SECTION_IDS: SectionId[] = ["model", "materials", "sun", "sunHours", "radiation", "pv", "sky", "solarAccess", "trees", "groundTemp", "outdoorComfort", "daylight", "windrose", "psychro", "monthly", "comfort", "weather"];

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
  eplus242: "U.S. Department of Energy (2024). EnergyPlus Version 24.2 Engineering Reference: Outside Surface Heat Balance (DOE-2 and TARP convection, Walton natural convection, MoWiTT forced convection, surface roughness multipliers), Local Wind Speed Calculations (terrain exponents and boundary-layer thickness) and Conduction Finite Difference Solution Algorithm. Also used as the reference program for the validation (EnergyPlus 24.2.0, BSD-3).",
  walton83: "Walton, G.N. (1983). Thermal Analysis Research Program reference manual. NBSIR 83-2655, National Bureau of Standards (natural convection on tilted surfaces; the constants as quoted by the EnergyPlus Engineering Reference).",
  yazdanian94: "Yazdanian, M., Klems, J.H. (1994). Measurement of the exterior convective film coefficient for windows in low-rise buildings. ASHRAE Transactions 100(1), 1087-1096 (MoWiTT: windward a = 3.26, b = 0.89).",
  asce05: "ASCE-EWRI (2005). The ASCE Standardized Reference Evapotranspiration Equation. American Society of Civil Engineers (surface resistance of a short irrigated grass: 50 s/m by day, 200 s/m at night, hourly time step).",
  allen98: "Allen, R.G., Pereira, L.S., Raes, D., Smith, M. (1998). Crop evapotranspiration: guidelines for computing crop water requirements. FAO Irrigation and Drainage Paper 56 (saturation vapour pressure, eq. 11; psychrometric relations).",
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
  oke81: "Oke, T.R. (1981). Canyon geometry and the nocturnal urban heat island: comparison of scale model and field observations. Journal of Climatology 1(3).",
  johnson84: "Johnson, G.T., Watson, I.D. (1984). The determination of view-factors in urban canyons. Journal of Climate and Applied Meteorology 23(2).",
  bre209: "Littlefair, P. (2022). Site layout planning for daylight and sunlight: a guide to good practice (BR 209), 3rd ed., Appendix A. BRE.",
  moon42: "Moon, P., Spencer, D.E. (1942). Illumination from a non-uniform sky. Illuminating Engineering 37(10); CIE S 011/E:2003 (ISO 15469:2004), Spatial distribution of daylight: CIE standard general sky (standard overcast sky).",
  lindberg11: "Lindberg, F., Grimmond, C.S.B. (2011). The influence of vegetation and building morphology on shadow patterns and mean radiant temperatures in urban areas: model development and evaluation. Theoretical and Applied Climatology 105(3-4), 311-323. doi:10.1007/s00704-010-0382-8 (SOLWEIG).",
  konarska14: "Konarska, J., Lindberg, F., Larsson, A., Thorsson, S., Holmer, B. (2014). Transmissivity of solar radiation through crowns of single urban trees: application for outdoor thermal comfort modelling. Theoretical and Applied Climatology 117. (Title, authors and year as recalled; volume and pages not confirmed.)",
  acero25: "Acero, J.A., Kestel, P.K., Norford, L.K. (2025). Transmissivity of solar radiation and the influence of diffuse radiation in different trees inside a tropical urban park. Urban Climate 62, 102506. (Reported range 9.4 to 30.1 %.)",
  lachapelle23: "Lachapelle, J.A., Krayenhoff, E.S., Middel, A., Coseo, P., Warland, J. (2023). Maximizing the pedestrian radiative cooling benefit per street tree. Landscape and Urban Planning 230, 104608. doi:10.1016/j.landurbplan.2022.104608. (That the paper gives 8 m as municipal spacing is not confirmed: the abstract page read gives no spacing.)",
  ward98: "Ward, G., Shakespeare, R. (1998). Rendering with Radiance: the art and science of lighting visualization. Morgan Kaufmann; and the Radiance reference manual (gensky, gendaylit, gendaymtx, oconv, rtrace, rcontrib; the plastic and glass materials). Radiance is used as built from the LBNL source (BSD-style Radiance Software License).",
  subramaniam17: "Subramaniam, S. (2017). Daylighting simulations with Radiance using matrix-based methods. Lawrence Berkeley National Laboratory (the daylight coefficient, three-phase and direct-sun methods).",
  lm83: "IES (2012). LM-83-12, IES Spatial Daylight Autonomy (sDA) and Annual Sunlight Exposure (ASE); revised as ANSI/IES LM-83-23 (2023). Illuminating Engineering Society.",
  nabil05: "Nabil, A., Mardaljevic, J. (2005). Useful daylight illuminance: a new paradigm for assessing daylight in buildings. Lighting Research & Technology 37(1), 41-59.",
  reinhart01: "Reinhart, C.F., Walkenhorst, O. (2001). Validation of dynamic RADIANCE-based daylight simulations for a test office with external blinds. Energy and Buildings 33(7), 683-697 (daylight autonomy).",
  rogers06: "Rogers, Z. (2006). Daylighting metric development using daylight autonomy calculations in the Sensor Placement Optimization Tool. Architectural Energy Corporation (continuous daylight autonomy).",
  knowles81: "Knowles, R.L. (1981). Sun Rhythm Form. MIT Press.",
  capeluto01: "Capeluto, I.G., Shaviv, E. (2001). On the use of 'solar volume' for determining the urban fabric. Solar Energy 70(3).",
  dobos14: "Dobos, A.P. (2014). PVWatts Version 5 Manual. NREL/TP-6A20-62641. National Renewable Energy Laboratory (PVWatts: DC model, loss list, inverter curve with its DC rating P_ac0/η_nom, module types).",
  gilman18: "Gilman, P., Dobos, A., DiOrio, N., Freeman, J., Janzou, S., Ryberg, D. (2018). SAM Photovoltaic Model Technical Reference Update. NREL/TP-6A20-67399 (NOCT cell temperature model, section 10.6).",
  desoto06: "De Soto, W., Klein, S.A., Beckman, W.A. (2006). Improvement and validation of a model for photovoltaic array performance. Solar Energy 80(1).",
  saidan16: "Saidan, M., Albaali, A.G., Alasis, E., Kaldellis, J.K. (2016). Experimental study on the effect of dust deposition on solar photovoltaic panels in desert environment. Renewable Energy 92 (field test in Baghdad).",
  hegazy01: "Hegazy, A.A. (2001). Effect of dust accumulation on solar transmittance through glass covers of plate-type collectors. Renewable Energy 22(4), 525-540 (dust lowers the transmittance of a collector's glass cover).",
  passias84: "Passias, D., Källbäck, B. (1984). Shading effects in rows of solar cell panels. Solar Cells 11(3), 281-291 (masking angle of a row of tilted panels; as implemented in pvlib.shading).",
  appelbaum79: "Appelbaum, J., Bany, J. (1979). Shadow effect of adjacent solar collectors in large scale systems. Solar Energy 23(6), 497-507 (shaded fraction of a row from the sun's profile angle).",
  jacobson18: "Jacobson, M.Z., Jadhav, V. (2018). World estimates of PV optimal tilt angles and ratios of sunlight incident upon tilted and tracked PV panels relative to horizontal panels. Solar Energy 169.",
  ieashc04: "IEA Solar Heating and Cooling Programme, ESTIF and partner associations (2004). Converting solar thermal collector area into installed capacity (m² to kWth). Agreed in Gleisdorf, 2004, sections 3.3 and 3.4.",
  iso9806: "ISO 9806 (2017). Solar energy: solar thermal collectors: test methods (the quasi-steady-state efficiency curve; EN 12975 before it).",
  pvlib: "Holmgren, W.F., Hansen, C.W., Mikofski, M.A. (2018). pvlib python: a python package for modeling solar energy systems. Journal of Open Source Software 3(29), 884. Version 0.16 was run only to produce reference numbers; none of its code is used.",
  cosgrove03: "Cosgrove, B.A. et al. (2003). Real-time and retrospective forcing in the North American Land Data Assimilation System (NLDAS) project. Journal of Geophysical Research 108(D22), 8842.",
  iso2533: "ISO 2533 (1975). Standard Atmosphere (lapse rate 6.5 K/km in the troposphere).",
  boe07: "Boé, J., Terray, L., Habets, F., Martin, E. (2007). Statistical and dynamical downscaling of the Seine basin climate for hydro-meteorological studies. International Journal of Climatology 27(12).",
  isdlite: "NOAA National Centers for Environmental Information (n.d.). Integrated Surface Database, ISD-Lite (hourly), via NOAA Open Data Dissemination. Not original NOAA data after correction; no endorsement implied.",
  wmo40: "WMO (1995). Resolution 40 (Cg-XII): WMO policy and practice for the exchange of meteorological and related data and products; WMO (2021) Unified Data Policy, Resolution 1 (Cg-Ext(2021)).",
  erbs82: "Erbs, D.G., Klein, S.A., Duffie, J.A. (1982). Estimation of the diffuse radiation fraction for hourly, daily and monthly-average global radiation. Solar Energy 28(4).",
  engerer2: "Bright, J.M., Engerer, N.A. (2019). Engerer2: global re-parameterisation, update, and validation of an irradiance separation model at different temporal resolutions. Journal of Renewable and Sustainable Energy 11(3).",
  dirint: "Perez, R., Ineichen, P., Maxwell, E., Seals, R., Zelenka, A. (1992). Dynamic global-to-direct irradiance conversion models. ASHRAE Transactions 98(1).",
  iso15927: "ISO 15927-4 (2005). Hygrothermal performance of buildings: calculation and presentation of climatic data, Part 4: hourly data for assessing the annual energy use for heating and cooling.",
  fanger: "Fanger, P.O. (1970). Thermal Comfort. Danish Technical Press.",
  iso7730: "ISO 7730 (2005). Ergonomics of the thermal environment: analytical determination of thermal comfort using PMV and PPD.",
  ashrae55: "ASHRAE (2020). Standard 55-2020, Thermal Environmental Conditions for Human Occupancy.",
  dedear: "de Dear, R., Brager, G. (1998). Developing an adaptive model of thermal comfort and preference. ASHRAE Transactions 104(1).",
  brode12: "Bröde, P., Fiala, D., Błażejczyk, K., Holmér, I., Jendritzky, G., Kampmann, B., Tinz, B., Havenith, G. (2012). Deriving the operational procedure for the Universal Thermal Climate Index (UTCI). International Journal of Biometeorology 56(3), 481-494 (the 210-term operational polynomial, its input limits).",
  blazejczyk13: "Błażejczyk, K., Jendritzky, G., Bröde, P., Fiala, D., Havenith, G., Epstein, Y., Psikuta, A., Kampmann, B. (2013). An introduction to the Universal Thermal Climate Index (UTCI). Geographia Polonica 86(1), 5-10 (the ten stress categories). (Authors, title and pages as recalled; not checked against the paper.)",
  hoppe92: "Höppe, P. (1992). Ein neues Verfahren zur Bestimmung der mittleren Strahlungstemperatur im Freien. Wetter und Leben 44, 147-151 (the six-direction method). (As recalled; not checked against the paper.)",
  thorsson07: "Thorsson, S., Lindberg, F., Eliasson, I., Holmer, B. (2007). Different methods for estimating the mean radiant temperature in an outdoor urban setting. International Journal of Climatology 27, 1983-1993 (the six-direction method with the weights 0.22 and 0.06 and the shortwave absorptance 0.70). (Authors and title as recalled; not checked against the paper.)",
  lindberg08: "Lindberg, F., Holmer, B., Thorsson, S. (2008). SOLWEIG 1.0: modelling spatial variations of 3D radiant fluxes and mean radiant temperature in complex urban settings. International Journal of Biometeorology 52, 697-713.",
  pythermalcomfort: "Tartarini, F., Schiavon, S. (2020). pythermalcomfort: a Python package for thermal comfort research. SoftwareX 12, 100578. Version 4.8.1 (MIT) was run only to produce reference numbers; its UTCI expression was expanded into the coefficient table of src/climate/utci.ts and the two are compared (test/utci.test.ts).",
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
        id: "pv",
        title: "Solar energy: photovoltaic yield and solar hot water",
        method:
          "For every cell of the chosen surfaces (roofs, roofs and facades, or all analysis surfaces) Noor adds up a whole typical year hour by hour. Each daylight hour gives the cell three kinds of light: the direct sun (one ray from the cell to the exact NOAA sun position at hh:30, blocked by the model), the diffuse sky (the Perez all-weather sky of that hour on [[145]] or [[577]] patches, one ray per cell and patch) and light reflected from a ground of reflectance [[0.2]]. The panel faces the side of the cell that sees more sky, so a flipped normal does no harm. Each direction crosses the module glass with its own reflection loss (the physical incidence-angle modifier of De Soto et al. 2006, glass [[n = 1.526]], with an anti-reflective coating of [[n = 1.29]]), so low sun and light from the sides count correctly. The cell temperature comes from the NOCT model of NREL's System Advisor Model (Gilman et al. 2018), with the nominal temperature [[49 °C]] for flush panels and [[45 °C]] on racks (chosen cell by cell, so a run with racks on flat roofs still treats pitched roofs and facades as flush), and the climate file's 10 m wind scaled to the panel ([[0.51]] for one storey or lower, [[0.61]] for two storeys or higher; the class changes at [[5 m]] above the model's lowest point, so a model placed at the site's elevation is not taken for a tower). DC power is the PVWatts form (Dobos 2014) with the module type's efficiency ([[19]], [[21]] or [[18 %]]) and temperature coefficient. The cells add up hour by hour into one system; the PVWatts losses are then applied as a product, and the inverter's part-load curve and its limit at the AC rating turn DC into AC. As in PVWatts, the AC rating is the array's DC power divided by the DC/AC ratio (default [[1.2]]), and the inverter's DC rating is that AC rating divided by the nominal efficiency [[0.96]]; AC is clipped at the AC rating. Shading is zero in the loss list because Noor traces it. Dust uses the Baghdad field test of Saidan et al. (2016): panel efficiency fell [[6.24 %]] after one day, [[11.8 %]] after a week and [[18.74 %]] after a month without cleaning; the mean loss over a cleaning cycle (straight lines between the measured points, nothing just after cleaning) is [[3.1 %]] cleaned daily, [[8.2 %]] weekly and [[13.6 %]] monthly, against PVWatts' [[2 %]], which suits frequent rain. These dust values rest on one campaign: three modules left outdoors in Baghdad and then measured in a solar simulator at normal incidence, with the season and the tilt not stated, so the loss for a given site and year can differ a lot (a [[6 %]] loss after a single day points to a dust event, not an average day), and the yield scales almost one-to-one with the setting. In solar hot water the same percentage is taken as the loss of light through the collector's glass cover (Hegazy 2001 measured dust lowering the transmittance of collector covers), so it multiplies only the optical term, q = η0 (1 − s) Ge − a1 ΔT − a2 ΔT²; the heat-loss terms do not shrink with dust, so the useful heat falls by more than s. Racks on flat roofs (slope up to [[10°]]) take the tilt and direction you set, or the optimum tilt for the latitude (Jacobson and Jadhav 2018; [[28.4°]] in Baghdad) facing the equator; rows are spaced so they do not shade each other on 21 December at solar noon (or at 9:00 or 15:00 for racks facing east or west, where noon says nothing), which gives the panel area per m² of roof (the ground coverage ratio). The rows still shade one another on other days and in the morning and evening, so Noor calculates it with the standard two-dimensional row geometry (Appelbaum and Bany 1979; Passias and Källbäck 1984, as in pvlib's shading functions): for each hour the sun's profile angle (its elevation seen along the rows) gives the share of the row in the shadow of the row in front, and that share is taken off the direct sun; each sky patch in front of the rack is weighted by the share of the row that sees it past the row in front, so the low sky and the horizon band are partly hidden. The roof under the rack reflects light onto the panels with the roof's reflectance (default: the ground's [[0.2]]). The tilt-and-direction chart and the best orientation come from an unshaded sweep (tilt [[0–90°]] in [[5°]] steps, direction [[0–350°]] in [[10°]] steps) in the same climate. A cell is usable when its yield reaches [[80 %]] of that best unshaded yield; only usable cells count in the capacity, area and energy of the system. Solar hot water replaces the electrical chain with the collector efficiency curve per m² of aperture and the typical collectors of the IEA SHC programme (2004): glazed flat plate, evacuated tube and unglazed, at a mean fluid temperature of [[50 °C]] ([[30 °C]] unglazed) or the one you enter. The result is the heat a collector can deliver, not the heat a household uses.",
        sources: ["dobos14", "gilman18", "desoto06", "saidan16", "hegazy01", "appelbaum79", "passias84", "jacobson18", "ieashc04", "iso9806", "perez93", "noaa", "pvlib", "era5"],
        limits: [
          "This is an estimate with a typical-year uncertainty of about [[±10 %]] (the order of magnitude NREL quotes for PVWatts). It includes dust, heat and inverter losses, takes shading from the model, and has no snow.",
          "Shading is exact for the sun and sky rays of the model, but a cell is one test point: a shadow narrower than a cell can be missed or over-counted. Reflections between surfaces are not counted, so light walls near a panel add a little that is not shown.",
          "Cells are not wired: the system adds each cell's output as if every panel worked independently, so partial shading of a string is not modelled beyond the [[2 %]] mismatch loss. Panels cover the whole cell (flush) or the rack coverage ratio (racks); real roofs lose area to edges, chimneys and walkways.",
          "Racks apply only to roofs with a slope up to [[10°]] and are assumed to fill the roof evenly: edge effects (the first and last row), the roof's finite size and the rows' own shade on the roof are not traced. Row shading is the linear two-dimensional estimate (rows of unlimited length, no tracking of shaded cells in a string); the electrical loss from partly shaded strings comes on top of it and is not modelled.",
          "Dust is one yearly average per cleaning interval from one field campaign in Baghdad ([[2016]]; season and tilt not stated, measured at normal incidence on modules). In another city, or after rain, the loss differs, and it is the largest single loss in the default chain. Snow is [[0]]. For collectors the same percentage is applied as a loss of cover transmission, which is an assumption.",
          "The sun is at hh:30 of each hourly record; the hourly irradiance is spread over the hour as one value. The ERA5 climate file is a typical year, not a measured one; its radiation for Iraq can differ from ground values by [[5 to 15 %]], mainly because of dust (see Weather data).",
          "Solar hot water is the heat output of the collector curve in every hour with sun, with a fixed mean water temperature; storage, pipes, pumps, heat demand and hours when the collector is not wanted are not modelled. Evacuated tubes use plain-glass reflection as a flat plate does. The unglazed collector's [[20 W/m²K]] is for a wind of [[1.5 m/s]] and does not change with the wind; with a mean water temperature of [[30 °C]] and a warmer air temperature the curve adds heat from the air (q above η0 G), which is physically right for an unglazed pool collector.",
          "The tilt chart is for an unshaded panel on an open site and does not include the building's own shadows.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["Annual DC yield of unshaded planes, Baghdad (tilts 0–90°, several directions)", "pvlib 0.16 (SPA sun, Perez 1990 transposition, physical IAM, SAM NOCT, PVWatts DC), same climate file and module", "[[10]] planes", "within [[1.3 %]] (test limit [[2 %]])"],
            ["Annual plane-of-array irradiance, same planes", "pvlib", "[[10]] planes", "within [[2 %]] (test limit)"],
            ["Beam (direct) component of the irradiance", "pvlib", "[[10]] planes", "within [[0.05 %]]"],
            ["Ground-reflected component", "pvlib", "[[10]] planes", "within [[1 %]]"],
            ["Sky-diffuse component", "pvlib (Perez 1990 transposition)", "[[10]] planes", "[[−5.4 %]] to [[+2.1 %]]"],
            ["Monthly DC yield", "pvlib", "[[10]] planes × [[12]] months", "within [[5 %]] on tilted planes; up to [[8 %]] on vertical walls in the months with little sun (north wall in summer, south wall in June)"],
            ["Glazed flat-plate collector, useful heat at [[50 °C]]", "pvlib's irradiance with the same collector curve", "planes with tilt up to [[60°]]", "within [[3 %]]"],
            ["Inverter AC output with the AC rating kWp/R", "pvlib inverter.pvwatts (P_dc0 = P_ac0/η_n)", "DC/AC ratios [[1.2]], [[1.5]], [[2.0]] × [[6]] loads", "within [[1e-9]] kW per kWp"],
            ["Roof racks at [[30°]] facing south, Baghdad, annual irradiance on the panel", "pvlib unshaded plane with ground reflection, minus its row-shading estimate (Passias masking angle: [[1.3 %]] to [[3.1 %]])", "[[1]] rack field (GCR [[0.61]])", "Noor [[4.3 %]] below the unshaded plane (pvlib's estimate: [[3.2 %]] to [[5.0 %]] below)"],
          ],
          note: "Planes: tilts 0, 20, 33, 45 and 90° facing south, 90° facing east, west and north, 30° facing south-east and 60° facing south-west. The sky-diffuse difference is the difference of the models, not an error: Noor uses the Perez 1993 all-weather sky patch by patch (as Radiance and Ladybug do), while PVWatts and pvlib use the Perez 1990 transposition. It shows most on vertical walls when they see little sun, where diffuse light is most of what they get. The shaded case (several cells, a tower casting shade, flipped normals) is checked against Noor's own unshaded kernel in the test suite; a long wall to the south was also checked against pvlib's irradiance with an analytic horizon mask (Noor [[1.1 to 1.9 %]] lower in irradiance, the size of the Perez 1990 / 1993 difference). The row shading of racks is checked as in the last row. Not yet compared with a measured PV plant in Iraq.",
        },
      },
      {
        id: "sky",
        title: "Sky view: sky view factor, sky exposure and the street canyon",
        method:
          "The sky view factor (SVF) of a surface is the share of the radiation leaving it that reaches the sky: (1/π) times the integral of cos θ over the visible sky, θ measured from the surface's normal (Oke 1981; Johnson & Watson 1984). An open horizontal cell has [[1]], an open vertical wall [[0.5]] (it sees half the sky; the rest is ground). It is the number used for longwave exchange, mean radiant temperature and night cooling. Noor evaluates it with [[2048]] directions (or [[1024]] or [[4096]]) of a golden-angle (Fibonacci) lattice on the upper hemisphere, each standing for the same solid angle [[2π/N]], so the integral is a plain sum; each ray is blocked by any surface of the model. A surface cell uses the face that sees more sky; ground cells use their upper side, by default at pedestrian height [[1.1 m]] (or [[0 m]]). Sky exposure (Advanced) is the plain share of the sky dome that is visible, without the cosine: for a canyon of H/W [[0.5]] it is [[0.50]] where the SVF is [[0.71]]. With [[2048]] directions the sum differs from the analytic canyon floor by at most [[0.006]] for H/W [[0.25]] to [[4]], at any north angle (the lattice's worst case is [[0.0053]], H/W [[2]] at [[37.5°]]); a [[145]]-patch sky would differ by up to [[0.041]]. The street canyon tool takes two clicked ground points on a street's centre line, samples it about every [[2 m]] at [[1.1 m]], and at each sample casts a horizontal ray to each side to find the wall, then raises the ray in [[5°]] steps until it stops hitting the facing obstruction and halves the last step ten times to find the wall top. It reports the street width W, the wall heights H, H/W, the street's orientation from true north (using the project's north angle), the traced SVF next to the analytic value at the same height, cos(atan(2(H − 1.1)/W)) (H/W itself is measured from the ground, as Oke defines it), and the summer shaded hours: the hours of 21 July, [[10:00]] to [[17:00]] (every 15 minutes), with the sun above the horizon minus the hours the sample point is in the sun.",
        sources: ["oke81", "johnson84", "noaa"],
        limits: [
          "Walls are found with rays from the sample point: a gap, a gate, an arcade or a tree trunk in the model is a wall where the ray hits it. A building behind a gap is not taken for the wall (only hits within [[4 m]] of the wall's distance count), so a deep pitched roof is measured up to [[4 m]] behind the eave.",
          "A street side with no wall within [[100 m]] has no W and no H/W; the averages use only samples with a wall on both sides, and the result says how many. H/W is the mean height over the mean width.",
          "The canyon formula is for the centre line of an infinitely long, symmetric canyon with the same wall height on both sides; Noor evaluates it at [[1.1 m]], the height of the traced value (at the floor, cos(atan(2H/W)), it would be [[0.01]] to [[0.08]] lower for usual streets). The traced value sees the real street, so the two differ where the street is short, open at the ends or not symmetric. The street line is saved with the project.",
          "The ground is the lowest point of the model; a street on a slope or a model on a raised plot needs its heights read with that in mind.",
          "SVF is a geometric sky share, not a radiation or a temperature. Surface cells count the sky on the side their normal faces most; imported meshes with flipped normals can be read from the wrong face.",
          "Shaded hours are for one day (21 July) at the sample points, with the sun position of the NOAA formula in Iraqi standard time; they say nothing about a whole summer or about cloud and dust.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["SVF at the floor centre of an infinite street canyon, H/W [[0.25]] to [[4]]", "cos(atan(2H/W)) (Oke 1981)", "[[5]] canyons, and H/W [[2]] at north [[37.5°]]", "within [[0.006]] (test limit [[0.01]])"],
            ["The [[2048]]-direction sum alone (no rays), north angles [[0°]] to [[180°]] every [[0.5°]]", "cos(atan(2H/W))", "[[5]] × [[360]]", "[[0.0053]] (test limit [[0.006]])"],
            ["Sky exposure, canyon H/W [[0.5]]", "(π − 2 atan(2H/W)) / π = [[0.50]]", "[[1]]", "within [[0.01]] (test limit)"],
            ["Open horizontal cell, open vertical wall", "[[1]] and [[0.5]]", "[[2]]", "within [[0.0005]] and [[0.005]] (test limits)"],
          ],
          note: "These are tests of the code against analytic values. SVF has not been compared with Ladybug's or another program's SVF on a real model yet.",
        },
      },
      {
        id: "solarAccess",
        title: "Solar access: vertical sky component and solar envelope",
        method:
          "Vertical sky component (VSC, BRE 209): the illuminance a window plane receives directly from a CIE standard overcast sky, as a share of what an unobstructed horizontal plane gets from the whole sky. The overcast sky's luminance rises with altitude γ as L(γ) = Lz (1 + 2 sin γ) / 3 (Moon & Spencer 1942; CIE), so the unobstructed horizontal illuminance is (7/9) π Lz. Noor sums the visible directions of the same equal-solid-angle hemisphere as the sky view factor, each weighted by (1 + 2 sin γ)/3 and by the cosine of its angle to the cell's normal. An open vertical window then gets [[39.6 %]], the figure BRE 209 quotes, and an open roof light [[100 %]]. Both faces of each cell are tested and the face that receives more of the sky is reported, so a flipped imported normal does no harm (the inner face of a closed building sees nothing). The map runs [[0]] to [[40 %]] with the BRE guideline [[27 %]] marked, and \"Vertical faces only\" hides the cells with |nz| > [[0.3]]. The summary gives the share of window cells at or above the guideline, counting only the vertical cells (|nz| ≤ [[0.3]]) whatever the map shows, since BRE 209 §2.2.7 applies the test to windows. BRE 209 §2.2.7 calls an existing window noticeably affected when its VSC is below [[27 %]] and below [[0.8]] times its former value; Noor shows only the [[27 %]] test, so the ratio needs a run before and a run after the change. Solar envelope (Knowles 1981; Capeluto & Shaviv 2001): you draw the site's boundary on the ground, and courtyards as holes in it; Noor places a lattice of square cells over it (spacing [[1 m]], made coarser when the site would hold more than [[250,000]] points). The rights envelope is the tallest volume that casts no shadow on the protected surfaces at any counted sun position; the collection envelope is the lowest volume from which the sun is seen over the obstacles at every one of them. A mass of height h at a point p shades every point q on the horizontal half-line running from p away from the sun that lies below the sun ray, so h ≤ qz + d tan α, d being the horizontal distance from p to q. Noor reports one height per cell that holds for the whole cell, not only its centre: a mass filling the cell shades along the half-lines of all its points, so the protected points a cell can shade are those in the cell itself (d = 0) and in the strips swept back from its edges that face away from the sun, d then being the distance to that edge along the sun's direction. Each protected triangle is clipped to those regions; on each the bound is linear, so its smallest value is at a corner of the clipped polygon. The heights are exact for the given triangles and counted sun positions, with no rays and no sampling, and a protected window narrower than the spacing is still caught. The collection envelope is the mirror image: the strips in front of the cell and the largest qz − d tan α. Protected surfaces (rights) and obstacles (collection) are the context surfaces (role Context), except those over the site and the ground. The importer gives the Context role to the ground, the terrain and existing buildings too; protecting the ground under the site would make every height [[0]], and buildings on the site are what the new building replaces. So a context triangle whose plan overlaps the site by more than [[1 cm]] is left out (a neighbour's wall on the boundary line stays), and so is a near-horizontal face (normal within [[10°]] of vertical) whose highest point is at most [[0.3 m]] above the ground level, the higher of the base height and the lowest context point over the site; the panel says how many were left out, and Advanced can protect the ground around the site (BRE 209 amenity areas). Presets: winter sun for neighbours, [[21 Dec 09:00–15:00]] (default), and year-round sun, [[21 Dec]] and [[21 Jun]] [[09:00–15:00]], every [[15 min]]; a custom date range and hours is in Advanced. Sun positions below [[10°]] do not count (BRE 209, 2022, §3.3.8: \"sunlight at an altitude of 10° or less does not count\"); the panel shows how many of the listed positions counted and warns when none did. Advanced sets the minimum altitude; a cut-off of ± hours around apparent solar noon (Knowles; Boulder uses ±2 h on 21 December); a shadow fence (Knowles), which protects the site boundary at a height above the base (Boulder: 12 ft, [[3.7 m]]) instead of the neighbouring surfaces, each boundary segment for the suns on the site's side of it; and a filter that protects only faces within [[90°]] of due south and horizontal faces (BRE 209 §3.2.2–3.2.3; northern hemisphere; it reads the triangles' winding). The run's choices are written in the CSV. Heights are above the base height (default [[0]]) and capped at the height cap (default [[30 m]]). The summary gives the buildable volume (the rights envelope), its highest and mean height, the cells where no protected surface limits the height (so the cap sets it), conflicts where the collection height exceeds the rights height, and the sun position (date and local time) that sets the height at the highest limited cell or at a point you pick. The site and its courtyards are saved with the project.",
        sources: ["bre209", "moon42", "knowles81", "capeluto01", "noaa"],
        limits: [
          "Conservative by design: a protected surface is protected at every counted sun position, even when existing buildings already shade it, or when it faces away from the sun (imported normals are not reliable enough to decide that; the BRE south-facing filter in Advanced reads them anyway). The envelope can therefore be lower than strictly necessary, never higher.",
          "The envelope has no legal standing: it is a design aid. Local rules, setbacks and the neighbours' real rights are not in it. Every kept context triangle is protected, roofs and ground-floor walls included, so a low neighbour with a large roof limits the site more than its windows alone would; trees set to Context are protected too, crowns included.",
          "The rights envelope of a site with no context building is the height cap everywhere; the collection envelope with no obstacle is [[0]].",
          "VSC is a sky-light measure on one overcast sky. It ignores reflections from the ground and buildings, glazing, and sunlight; it is not a daylight factor. A cell is read on the face that sees more sky, so a window cell inside a closed building reports [[0]]. Only the absolute [[27 %]] test is shown, not BRE's [[0.8]] × former value.",
          "VSC is evaluated at the cell centre, which for a coarse grid can be a wall piece wider than a window.",
          "Heights hold for whole cells, so both envelopes are conservative by up to the cell's width along the sun's direction times tan α, and conflicts grow with the spacing; a finer spacing gives a closer massing. Volumes count the cells whose centre is inside the site whole, boundary cells included. The context filter is geometric: ground on a slope more than [[0.3 m]] above the ground level stays protected, and context that only touches the site boundary is kept. The memory the workers need grows with the number of counted sun positions times the neighbouring triangles; a long custom period on a large context can be refused.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["VSC of an open vertical window and an open roof light", "[[39.6 %]] and [[100 %]] (BRE 209)", "[[2]]", "within [[0.5]] percentage points (test limit)"],
            ["VSC behind a long obstruction at [[25°]]", "numerical integration of the same overcast-sky formula", "[[1]]", "within [[0.5]] percentage points (test limit)"],
            ["Rights envelope below a protected line, one sun and several suns, raised and sloped protected surfaces", "hand-computed heights", "[[5]] scenes", "[[0.01 m]] (test limit)"],
            ["Collection envelope behind a wall", "H − d tan α", "[[1]]", "[[0.000001 m]]"],
            ["Cell heights against dense samples of the pointwise height inside each cell (random scenes; oblique and axis-aligned suns; cells [[0.5]] to [[2 m]])", "pointwise exact heights on a [[25]] × [[25]] grid per cell, edges included", "[[720]] cells", "never above a sample (rights) or below one (collection)"],
            ["A protected triangle lying in the vertical plane of the sun", "15 tan α = [[8.660]]", "[[1]]", "[[0.00001 m]]"],
            ["A [[0.4 m]] protected window between [[1 m]] lattice points", "2 + 19.5 tan α", "[[2]] cells", "caught, [[0.000001 m]]"],
            ["A context ground plane under the site", "the same scene without it", "[[1]]", "identical heights (it was [[0]] everywhere before)"],
            ["Shadow fence on a square site, winter sun", "fence height + d tan α to the north, east and west boundaries", "[[100]] cells", "[[0.0005 m]] (test limit)"],
          ],
          note: "These are tests of the code against hand geometry and analytic values. The envelopes have not been compared with another program's solar envelope on a real site yet.",
        },
      },
      {
        id: "trees",
        title: "Trees (U3): crowns as light filters",
        method:
          "A tree is a parametric object, not a mesh: an opaque trunk (a vertical cylinder from the ground to the crown base) and a crown solid, an ellipsoid or a cone, that lets a share τ of the light through. Noor follows SOLWEIG's single-value canopy transmissivity (Lindberg & Grimmond 2011; Konarska et al. 2014): τ applies once each time a ray crosses a crown, whatever the length of the path inside it, and the same τ is used for the direct sun and for every diffuse sky direction. A ray that crosses two crowns gets τ1 × τ2; a ray that hits a trunk is blocked. Buildings are traced first: a direction a building blocks stays blocked, and only a direction that reaches the sky is multiplied by the crowns it crosses. The default τ of a dense crown is [[0.05]], between SOLWEIG's [[3 %]] and the [[9 to 30 %]] measured for six park trees (Acero et al. 2025, 9.4 to 30.1 %). Deciduous trees use a second value, τ without leaves, in the leaf-off months; the default months are [[December to February]], assumed for common deciduous street trees in Baghdad, and you can change them. Trees are placed by clicking the ground (the ground is the model's lowest point) or every N m along a street edge (default [[8 m]], the first tree half a spacing in; the municipal spacing is taken from Lachapelle et al. 2023, not confirmed in the text read). They are site objects: they are kept when the model changes and saved in the project. A mesh in the model that is a tree is also an opaque obstacle, so \"Find tree meshes in the model\" lists them and places a tree object at each, but you must set those layers to Ignore or hide them. Presets (typical mature sizes are assumed and editable per tree):",
        sources: ["lindberg11", "konarska14", "acero25", "lachapelle23"],
        limits: [
          "Not modelled: the cooling of the air by evapotranspiration, light scattered inside the crown towards the ground beyond what the effective τ already includes, crowns emitting longwave radiation at anything but air temperature, and wind.",
          "τ is one effective number per crown. Real crowns are denser in the middle and open at the edge, and transmit more when the sun is low or the sky is cloudy; Acero et al. (2025) found [[9 to 30 %]] between trees and with the share of diffuse light.",
          "The τ of date palms ([[0.30]]) and eucalyptus ([[0.20]]) is assumed: no measured value was found in the literature searched. Field test suggested for palms: on a clear day, put one pyranometer under the crown and one beside it in full sun, log both every minute through the day, and take τ as the ratio of the two (average over several hours, away from sunrise and sunset); repeat with the leaves wet and dry, and for a young and a mature palm.",
          "The crown is a simple ellipsoid or cone: real crowns are irregular. Trees stand on one ground level, not on a terrain model: a clicked tree on the model's lowest point, a tree found in the model at that object's lowest point.",
          "How each analysis uses the trees. Sun hours: each visible sun position counts its time × the τ of the crowns on its ray (equivalent sun hours: 1 h through a crown with τ [[0.3]] counts [[0.3 h]]). Radiation: the period's sky is split into its leaf-on and leaf-off months and each part goes through the matching τ. PV and solar hot water: the same for the sky, and the sun is traced every hour. Sky view: the crowns with leaves, or without leaves if you choose. The street canyon tool measures the buildings only and leaves trees out. Ground temperature: sun and sky through the crowns as in Radiation, hour by hour. A cell inside a trunk sees nothing and reads 0 (sun, sky) in every analysis. Light reflected by the ground is not reduced by the trees' shade on the ground. Solar access (rights envelope, VSC) leaves trees out for now. BRE 209 ignores deciduous trees in these checks but includes evergreens, especially a dense evergreen belt planted as a windbreak or for privacy (as reported in secondary sources, not yet checked against the BRE text): model such a belt as context geometry.",
          "Change the trees and the Sun hours, Radiation, PV, Sky view and Ground temperature results are dropped and must be run again.",
          "Not compared with measurements of shade or radiation under trees in Iraq.",
        ],
        extra: TREE_PRESETS.map((p) => `[[τ ${p.tree.tauLeaf}]] · ${p.names.en}: ${p.tauBasis === "literature" ? "from the literature" : "assumed"}. ${p.note}`),
      },
      {
        id: "trees",
        title: "الأشجار (U3): التيجان كمرشّحات للضوء",
        method:
          "الشجرة كائن بارامتري لا مجسّم: جذع معتم (أسطوانة رأسية من الأرض إلى قاعدة التاج) وتاج صلب، إهليلجي أو مخروطي، يمرّر نسبة τ من الضوء. ويتبع نور نهج SOLWEIG بقيمة نفاذية واحدة للمظلة (Lindberg & Grimmond 2011؛ Konarska وآخرون 2014): تُطبَّق τ مرة واحدة كلما عبر شعاع تاجاً، مهما كان طول مساره داخله، وتُستعمل τ نفسها للشمس المباشرة ولكل اتجاه من السماء المنتشرة. والشعاع الذي يعبر تاجين يصير τ1 × τ2؛ والذي يصيب جذعاً يُحجب. وتُتتبَّع المباني أولاً: فالاتجاه الذي يحجبه مبنى يبقى محجوباً، ولا يُضرب بالتيجان التي يعبرها إلا اتجاه يصل إلى السماء. وقيمة τ الافتراضية لتاج كثيف [[0.05]]، بين [[3 %]] في SOLWEIG و[[9 إلى 30 %]] المقاسة لست أشجار في متنزه (Acero وآخرون 2025: من 9.4 إلى 30.1 %). وتستعمل الأشجار المتساقطة الأوراق قيمة ثانية، τ بلا أوراق، في أشهر تساقط الأوراق؛ والأشهر الافتراضية [[كانون الأول إلى شباط]]، وهي مفترضة لأشجار الشوارع المتساقطة الشائعة في بغداد ويمكنك تغييرها. وتوضع الأشجار بالنقر على الأرض (والأرض أخفض نقطة في النموذج) أو كل N م على حافة شارع (الافتراضي [[8 م]] وتقف أول شجرة على نصف تباعد؛ والتباعد البلدي مأخوذ من Lachapelle وآخرين 2023 ولم يُتحقق منه في النص المقروء). والأشجار كائنات موقع: تبقى عند تغيّر النموذج وتُحفظ في المشروع. أما مجسّم الشجرة في النموذج فهو أيضاً عائق معتم، لذا يسرد «ابحث عن مجسمات الأشجار في النموذج» ما يطابق ويضع كائن شجرة عند كلٍّ منها، لكن عليك ضبط تلك الطبقات على «تجاهل» أو إخفاؤها. القوالب (الأحجام الناضجة النموذجية مفترضة وقابلة للتعديل لكل شجرة):",
        sources: ["lindberg11", "konarska14", "acero25", "lachapelle23"],
        limits: [
          "غير مُنمذج: تبريد الهواء بالنتح والتبخر، والضوء المتناثر داخل التاج نحو الأرض زيادة على ما تشمله τ الفعّالة، وإشعاع التيجان الطويل الموجة بغير درجة حرارة الهواء، والرياح.",
          "τ رقم فعّال واحد لكل تاج. والتيجان الحقيقية أكثف في الوسط وأخف عند الحافة، وتمرّر أكثر عند انخفاض الشمس أو غيم السماء؛ ووجد Acero وآخرون (2025) [[9 إلى 30 %]] بين الأشجار ومع حصة الضوء المنتشر.",
          "τ نخيل التمر ([[0.30]]) واليوكالبتوس ([[0.20]]) مفترضة: لم نجد قيمة مقاسة في الأدبيات التي بحثنا فيها. اختبار حقلي مقترح للنخيل: في يوم صافٍ ضع مقياس إشعاع (بيرانومتر) تحت التاج وآخر بجانبه في الشمس الكاملة، وسجّل كليهما كل دقيقة طوال اليوم، وخذ τ نسبةَ القراءتين (متوسط عدة ساعات بعيداً عن الشروق والغروب)؛ وكرّر والسعف مبلل وجاف، ولنخلة فتية وأخرى ناضجة.",
          "التاج إهليلج أو مخروط بسيط، والتيجان الحقيقية غير منتظمة. والأشجار واقفة على منسوب أرض واحد لا على نموذج تضاريس: الشجرة الموضوعة بالنقر على أخفض نقطة في النموذج، والشجرة المكتشفة في النموذج على أخفض نقطة في ذلك الكائن.",
          "كيف يستعمل كل تحليل الأشجار. ساعات الشمس: كل موقع شمس مرئي يُحسب زمنه × τ التيجان على شعاعه (ساعات شمس مكافئة: ساعة عبر تاج نفاذيته [[0.3]] تُحسب [[0.3 ساعة]]). الإشعاع: تُقسَم سماء الفترة إلى أشهر الأوراق وأشهر التساقط ويمرّ كل جزء عبر τ المناسبة. الألواح الكهروضوئية والسخان الشمسي: كذلك للسماء، وتُتتبَّع الشمس كل ساعة. رؤية السماء: التيجان بأوراقها، أو بلا أوراق إن اخترت. أداة الوادي الحضري تقيس المباني فقط ولا تشمل الأشجار. حرارة الأرض: الشمس والسماء عبر التيجان كما في الإشعاع، ساعةً بساعة. والخلية الواقعة داخل جذع لا ترى شيئاً فتقرأ 0 (شمس، سماء) في كل تحليل. ولا يُخفَّض الضوء المنعكس عن الأرض بظل الأشجار على الأرض. أما الوصول إلى الشمس (غلاف الحقوق وVSC) فيستبعد الأشجار حالياً. ويتجاهل BRE 209 الأشجار المتساقطة الأوراق في هذه الفحوص لكنه يُدخل دائمة الخضرة، ولا سيما الحزام الكثيف منها المزروع مصدّاً للرياح أو للخصوصية (بحسب مصادر ثانوية، لم يُتحقق منه في نص BRE بعد): نمذج مثل هذا الحزام كهندسة سياق.",
          "تغيير الأشجار يُسقط نتائج ساعات الشمس والإشعاع والألواح الكهروضوئية ورؤية السماء وحرارة الأرض فتجب إعادة تشغيلها.",
          "لم تُقارَن بقياسات الظل أو الإشعاع تحت الأشجار في العراق.",
        ],
        extra: TREE_PRESETS.map((p) => `[[τ ${p.tree.tauLeaf}]] · ${p.names.ar}: ${p.tauBasis === "literature" ? "من الأدبيات" : "مفترضة"}.`),
      },
      {
        id: "groundTemp",
        title: "Ground temperature (U4): surface temperature of paving, soil, grass and water",
        method:
          "Each ground cell is a column of ground [[2 m]] deep, solved in one dimension (heat flows only up and down) by implicit finite volumes: nodes [[4 mm]] apart at the surface and at every change of material, growing by [[×1.25]] downwards ([[23]] to [[43]] nodes), a time step of [[5 min]] and two linearised passes per step. The bottom is held at the annual mean air temperature of the climate file. The model starts from a straight line between the first air temperature and the bottom, repeats the first day until no node changes by more than [[0.01 K]] from one repeat to the next (at most [[20]] times, as EnergyPlus warms up), then runs through [[30]] days of the file's real weather before the day shown (you can set [[3]] to [[60]]); only the last day is shown. Against a [[300]]-day run this start is within [[0.04 K]] (five materials, four seasons, Baghdad). The air temperature is interpolated linearly inside each hour (the file's values are at the end of each hour); the other weather values hold for the whole hour. The surface balance is α·G + ε·[F_sky·L_sky + (1 − F_sky)·σ·Ta⁴] − ε·σ·Ts⁴ − h_c·(Ts − Ta) − λE = conduction into the ground, with α the material's solar absorptance (1 − albedo), ε its emissivity, L_sky the file's horizontal infrared radiation, Ta the air temperature and σ the Stefan-Boltzmann constant. G is the sun and sky that reach the cell: the direct normal radiation times the cosine of the sun's angle for every hour the sun is visible from the cell, plus the diffuse sky of the Perez model split into [[145]] Tregenza patches, each visible patch counted with its cosine; both pass through tree crowns at the crown's transmittance τ (the leafless τ in leaf-off months). F_sky is the cell's cosine-weighted sky view (crowns counted by their τ); the rest of the view (buildings, trees) is taken to radiate at air temperature. Convection is DOE-2 as in EnergyPlus: h_c = h_n + R_f·(√(h_n² + (a·V^b)²) − h_n), with Walton's natural convection for an upward surface, h_n = 9.482·|ΔT|^⅓/(7.238 − 1) when the surface is warmer than the air and 1.810·|ΔT|^⅓/(1.382 + 1) when cooler, MoWiTT's windward a = [[3.26]], b = [[0.89]], and the roughness multiplier R_f of the material (Walton's six classes). Walton's classes were measured on building materials, so the value for grass (medium rough, R_f [[1.52]]) and water (very smooth, [[1.00]]) is a convention, not a measurement. V is the wind of the file (at [[10 m]] over open country) brought to [[1.1 m]] over the site's terrain with the EnergyPlus power law, V = V₁₀·(270/10)^0.14·(1.1/δ)^α, α and δ [[0.22]] and [[370 m]] for suburbs ([[0.14]], [[270 m]] open; [[0.33]], [[460 m]] city centre). Evaporation λE is used for grass and water only: λE = ρ·c_p·(e_s(Ts) − e_a)/(γ·(r_a + r_s)), with r_a = ρ·c_p/h_c, e_s from the Tetens formula of FAO-56, e_a from the air's relative humidity, and r_s [[50 s/m]] by day and [[200 s/m]] at night for an irrigated lawn (ASCE-EWRI 2005), [[0]] for water. Water is a single well-mixed layer [[0.5 m]] deep. Build-ups (assumed, typical): asphalt [[100 mm]]; concrete or light paving [[50 mm]] on a [[30 mm]] sand bed; dry soil and sand [[300 mm]]; grass on moist soil to the surface; every build-up on moist silty clay (λ [[1.5 W/m·K]], ρ [[1800 kg/m³]], c [[1670 J/kg·K]]) to [[2 m]]. Thermal properties, absorptance, emissivity and roughness come from the material library. Cells are of two kinds. The model's own ground surfaces: analysis surfaces that face up within [[30°]] and lie within [[0.3 m]] of the ground (paving or lawn slabs, pools), each cell on its own material. And the ground grid around them at the model's lowest point (cells inside building footprints left out), on the open-ground material you choose, or on the material of a context surface (or one wound face-down) lying on it within [[0.3 m]], the highest when several do; a ground cell under an upward analysis surface is left out, because that surface's own cell stands for it. Cells that see no sky at all, such as a floor slab inside a building, are left out. A material that is not one of the ground build-ups is laid [[50 mm]] thick on the moist soil, and one with no thermal values in the library is replaced by dry soil, as the results say. A tilted cell (up to [[30°]]) also gets the sunlight reflected by the open ground, ρ·GHI·(1 − cos Σ)/2 with ρ [[0.2]] as in EnergyPlus, its tilt in the convection, and, of its sky view, only the share √((1 + cos Σ)/2) at the sky's temperature, the rest at air temperature (EnergyPlus). Cells with the same material, orientation, sun, sky and trees share one solution.",
        sources: ["eplus242", "walton83", "yazdanian94", "asce05", "allen98", "perez93", "tregenza87", "noaa"],
        limits: [
          "One dimension per cell: no heat flows sideways, so the edge of a shadow is sharp in the ground temperature too, and a cell does not warm its neighbour.",
          "Walls and trees around a cell are taken to radiate at air temperature. In a narrow street the sunlit walls are hotter than the air, so the ground there is somewhat cooler in the model than in reality, mostly at night; sunlight reflected by the walls onto the ground is not counted either.",
          "One wind speed for the whole site, from the climate file, reduced to [[1.1 m]] by the terrain; the shelter of buildings and trees is not modelled, so a closed courtyard loses heat by convection as fast as an open square.",
          "Grass is an irrigated lawn that never runs short of water; dry or dormant grass behaves like dry soil, so pick that instead. Water is a still pool, well mixed, with no pump, inflow or shade from its edges; evaporation uses the same convection coefficient as the dry ground.",
          "The build-ups and the [[2 m]] depth with a fixed bottom temperature are assumptions. The ground grid is flat at the model's lowest point: it does not follow a terrain model, and raised plazas or roofs are not ground cells.",
          "The EnergyPlus Engineering Reference prints Walton's constant as 7.283 in its chapter on outside surfaces, but the EnergyPlus program (and the same reference for inside surfaces) uses 7.238. Noor uses 7.238, as the program does. The two differ by less than [[0.06 K]] in the surface temperature.",
          "Not compared with measured surface temperatures in Iraq.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["Asphalt [[100 mm]] on soil, open, Baghdad 11 to 31 July, same climate file and properties", "EnergyPlus 24.2.0 (conduction finite difference, DOE-2 convection, suburbs), outside face temperature", "[[504]] hours", "RMSE [[0.22 °C]], mean [[−0.11 °C]]; daily peaks within [[0.48 °C]] (test limits [[0.3]], [[0.2]] and [[0.7 °C]])"],
            ["Deep soil under a daily sine of sunshine with a fixed convection coefficient", "closed-form periodic solution (hour means)", "[[24]] hours", "[[0.053 °C]] on an amplitude of [[11.5 °C]]"],
            ["Energy balance over a day: gains at the surface against heat conducted into the ground and stored", "the same run's fluxes", "[[1]] day", "[[0.3 %]]"],
            ["Time step [[5 min]] against [[1 min]]; [[36]] nodes against [[109]]", "the finer run", "a hot July day", "[[0.10 °C]]; [[0.03 °C]]"],
            ["Start-up: warm-up and [[30]] days of weather", "a [[300]]-day run", "[[5]] materials × [[4]] seasons", "[[0.04 °C]] ([[10]] days without warm-up: [[0.82 °C]])"],
            ["3 January, so the run starts in December of the file", "the same model fed the wrapped hours independently", "[[24]] hours", "[[0.00 °C]]"],
            ["An open cell run through the analysis pipeline (rays, sky, workers)", "the same model fed with independently summed sun and sky", "[[24]] hours", "[[0.00 °C]]"],
          ],
          note: "Baghdad, 21 July (air [[32.6]] to [[45.3 °C]]), open cells: aged asphalt [[31]] to [[72 °C]], concrete paving [[30]] to [[66 °C]], light paving [[29]] to [[54 °C]], dry soil [[27]] to [[71 °C]], irrigated grass [[24]] to [[39 °C]], a pool [[30]] to [[35 °C]]. A wall's afternoon shade lowered the asphalt at 15:00 from [[61]] to [[47 °C]], and a dense crown lowered the daily peak from [[71]] to [[42 °C]].",
        },
      },
      {
        id: "outdoorComfort",
        title: "Outdoor comfort (U1): mean radiant temperature and felt temperature (UTCI) at pedestrian height",
        method:
          "A standing person is placed [[1.1 m]] above the centre of every ground cell that sees the sky, and for each hour of the chosen day Noor works out the person's mean radiant temperature T_mrt and, from it, the Universal Thermal Climate Index (UTCI). The ground cells are those of the ground temperature analysis (the open ground grid and the model's ground surfaces, on the open-ground material you choose); a cell that sees less than [[0.1 %]] of the sky is inside a building and gets no person. Surfaces: the ground is run as in the ground temperature analysis ([[30]] days of the file's weather before the day shown; you can set [[3]] to [[60]]). Every other surface cell of the model, context included, is run by the same one-dimensional model with its own sun, sky view and trees, and takes its profile from its material and its normal: a surface whose normal is within [[45°]] of straight up is a roof, within [[45°]] of straight down a soffit, and any other a wall. If the surface material is the outer layer of a construction of that kind in the library, that construction is used (layers from outside to inside, air gaps and bridged layers as ISO 6946 resistances); if not, the default of the kind: a [[240 mm]] brick wall for walls, and the roof slab for roofs and, reversed, soffits (the results list the materials that fell back on a default). The outside optics (solar absorptance, emissivity, roughness) are always the surface material's own. Glass is one [[6 mm]] pane of solar absorptance 1 − τ_sol − ρ_sol of the glazing unit ([[0.1]] if the library has none), emissivity [[0.84]] and an inside film that reproduces the unit's U value ([[5.8 W/m²K]] if the library has none); it is an opaque surface at its own temperature. The inside of these surfaces is held at the indoor air temperature you set ([[25 °C]] by default, [[10]] to [[40]]) through an inside film of [[0.13 m²K/W]]. Their wind is the file's wind brought to the cell's height above the ground (at least [[1 m]]), with MoWiTT's windward and leeward sides, and tilted cells also receive the sunlight reflected by open ground, as in the ground temperature analysis. They are run for [[4]] days before the day shown, not [[30]]: their inside face is held at the indoor temperature, so they forget their start within days, and [[4]] days are within [[0.0009 K]] of [[60]] days (a [[240 mm]] brick wall and a roof slab, four days of the year, Baghdad). The open reference, against which the panel says how much cooler a place is, is a flat cell of the open-ground material with the whole sky, the sun and no tree, run like the ground; its person sees only sky and that ground. What a person sees: from the person, [[290]] directions are traced once, the [[145]] Tregenza patch centres and their mirror images below the horizon, each with its solid angle. In each direction the closest hit among all the triangles of the model and the ground plane at the model's ground level is found (a glass triangle blocks like any other). The hit point takes the hourly temperature and sunlight of the nearest surface cell within [[1.5]] cell sizes whose normal faces the ray. Where no cell is that near, a hit on the ground plane takes the open ground (its temperature and sunlight), and any other hit is taken at air temperature with no reflected sunlight and counted as unmatched (the panel warns above [[5 %]] of the rays). A direction that hits nothing is sky above the horizon and open ground below it. What a direction sends in hour h: sky, the Perez diffuse irradiance of the patch (on a surface facing it, as for the ground cells), counted on a plane with its cosine, and for longwave the file's horizontal infrared radiation L_sky as an isotropic radiance L_sky/π. A surface cell or the open ground: the longwave ε·σ·Ts⁴/π it emits plus (1 − ε)·σ·Ta⁴/π of the air's longwave it reflects, and the shortwave it reflects, (1 − α)·E/π, with α its solar absorptance and E the shortwave that reached the cell in that hour (sun, sky and ground-reflected light, trees applied, as in its surface run); the surface is Lambertian and sunlight makes one bounce only. Air (a hit with no cell): σ·Ta⁴/π. Tree crowns between the person and the hit pass the fraction τ of what is behind them (the product of the τ of each crown crossed, the leafless value in leaf-off months; [[0]] if a trunk is on the ray) and radiate at air temperature over the rest, 1 − τ; they reflect no sunlight. The direct sun is added separately in every hour with the sun up: DNI·cos on each plane that faces the sun, if a ray from the person to the sun meets no triangle (through crowns at τ). Planes and T_mrt: the radiances are summed into the irradiance on six planes of the person, facing +x, −x, +y, −y (the model's horizontal axes), up and down. The weight of a direction on a plane is its cosine times its solid angle, scaled so that each plane's weights sum to exactly π (the [[290]] directions alone sum to between [[0.991]] and [[1.005]] π); a uniform radiance L then gives πL on every plane, and a person inside a uniform enclosure gets exactly its temperature. The sky's diffuse shortwave is counted with D times the cosine instead. With K_i and L_i the shortwave and longwave irradiance on plane i, the absorbed radiation is S = α_k·Σ F_i·K_i + ε_p·Σ F_i·L_i and T_mrt = (S/(ε_p·σ))^¼ − 273.15, with F = [[0.22]] for each of the four sides and [[0.06]] up and down (they add to 1), α_k = [[0.70]] the person's shortwave absorptance and ε_p = [[0.95]] their longwave emissivity (Höppe 1992; Thorsson et al. 2007; the SOLWEIG values, Lindberg et al. 2008). UTCI: UTCI = Ta + a [[210]]-term polynomial in the air temperature Ta, the 10 m wind v, D = T_mrt − Ta and the vapour pressure P_a (Bröde et al. 2012); the coefficients are entered as data and checked against pythermalcomfort. In one hour Ta, v and P_a are the same for every person, so the polynomial is collapsed to [[7]] coefficients in D and each person-hour is a 7-term Horner sum. Ta, wind and humidity are the climate file's values for the hour; the wind is the file's [[10 m]] wind, as the index was fitted, not a wind at [[1.1 m]]. The polynomial holds for Ta [[−50]] to [[50 °C]], T_mrt − Ta [[−30]] to [[70 K]], wind [[0.5]] to [[17 m/s]], relative humidity [[0]] to [[100 %]] and vapour pressure up to [[5 kPa]]. A wind under [[0.5 m/s]] (calm) is evaluated at [[0.5 m/s]], shown, and counted in the panel (the share of person-hours); a value outside the range for any other reason is left blank and never extrapolated. Stress categories are those of Błażejczyk et al. (2013): bounds [[−40]], [[−27]], [[−13]], [[0]], [[9]], [[26]], [[32]], [[38]] and [[46 °C]], the upper edge belonging to the lower category. The map shows UTCI at an hour, the highest UTCI of the day, the hours of the day with UTCI of [[38 °C]] or more (strong heat stress or worse; blank hours are not counted), UTCI minus the open reference's at an hour, T_mrt at an hour or the highest T_mrt of the day. The panel adds the means over the persons weighted by cell area, the open reference's values, how much cooler than open ground the persons are on average, and the share of area in each stress category.",
        sources: ["thorsson07", "hoppe92", "lindberg08", "lindberg11", "brode12", "blazejczyk13", "pythermalcomfort", "perez93", "tregenza87", "eplus242", "walton83", "yazdanian94"],
        limits: [
          "Radiation between surfaces is one bounce, and every surface is Lambertian: no reflection from facade to facade beyond the first, none from tree crowns (they only transmit and emit), and no specular reflection, so a sunlit glass facade does not throw a bright patch onto the street. A narrow street with bright walls is where the missing bounces matter most.",
          "Glass is an opaque surface for longwave, at the temperature of its own pane. The sunlight a glass cell gives back is taken as one minus its solar absorptance, which includes the part of the sunlight the glass really transmits, so a glass facade returns more diffuse sunlight than real glass does. The transmission of sunlight into rooms, and the heat it adds to the room, are not part of this analysis. Context layers marked as letting sunlight through (context glass) are left out of the model altogether: they neither block nor are seen.",
          "The wind is the climate file's [[10 m]] wind, the same everywhere and at every height: the shelter, channelling and acceleration of the streets are not modelled, and a calm hour in the file is calm for the whole site. The surface temperatures use that wind brought to the cell's height by the terrain you choose.",
          "A person's own shadow on the ground is not modelled: the ground under and around the person is as warm as the unshaded cell. The person is the six-plane standing person of the method (sides along the model's axes, body centre at [[1.1 m]]); sitting, walking or a child are not offered, and the index assumes its own reference person (walking at about [[4 km/h]], clothing adapted to the air temperature), not a person standing still in the sun.",
          "The sky is split into [[145]] patches and the surroundings into [[290]] directions, each patch spanning [[12°]] of altitude and [[12°]] to [[60°]] of azimuth (the top cap is [[12°]] across): a narrow feature (a thin pole, a narrow gap) is seen as a patch or not at all, and the surface cell a hit point takes is the nearest one within [[1.5]] cell sizes, so at an edge it can be a cell on the neighbouring face that also faces the ray.",
          "The air temperature of an hour in the longwave terms and in UTCI is the file's value for that hour (the end of the hour, the file's convention) without interpolation, while the surface model interpolates it linearly inside the hour; the mean air temperature of the hour differs from the value used by about half the hour's change.",
          "The indoor air temperature is one value for all buildings ([[25 °C]] by default): a heated or cooled building and an empty one are not told apart, and the default constructions ([[240 mm]] brick, roof slab) stand in for every surface whose material is not the outer layer of a library construction.",
          "A crown is a transmittance and an emitter at air temperature: the sunlight scattered inside a crown that lights its underside, and its own sunlit leaves, are not modelled.",
          "Not compared with measurements in Iraq. Not yet compared with SOLWEIG or another model on the same case: the checks below are closed forms, independent sums, and the direction of the expected change.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["Closest hit of a ray from a point (box, sphere and ground slab)", "brute force over every triangle", "[[2000]] random rays, [[914]] of them hit", "[[3.6 × 10⁻¹⁵ m]] (test limit [[10⁻⁴ m]])"],
            ["The plane weights of the [[290]] directions", "the exact value π, for a uniform radiance", "[[6]] planes", "sums equal π to [[10]] decimals (the unscaled sums are [[0.991]] to [[1.005]] π)"],
            ["A person inside a uniform enclosure ([[8 × 8 × 4 m]] box of [[0.5 m]] cells): black at [[35 °C]], air [[20 °C]]; grey ε [[0.9]] at [[50 °C]], air [[30 °C]]", "the closed form T_mrt = ((ε·σ·Ts⁴ + (1 − ε)·σ·Ta⁴)/σ)^¼ − 273.15", "[[2]] enclosures, [[3]] persons, [[24]] hours; no unmatched ray", "within [[0.00005 K]] (test limit)"],
            ["Open flat ground at night (air [[28 °C]], sky infrared [[380 W/m²]], ground [[31 °C]], ε [[0.95]])", "the closed form (½·(L_sky + L_ground)/σ)^¼ − 273.15", "[[1]] case", "within [[0.00005 K]] (test limit)"],
            ["Open ground by day through the worker pool (Baghdad, 21 July, ground [[30]] to [[55 °C]])", "an independent sum of the sky patches, the sun and the ground on the six planes", "[[24]] hours, [[2]] persons", "[[0.00000 K]] (test limit [[0.001 K]]); noon T_mrt [[65.1 °C]] at air [[45.3 °C]]"],
            ["A [[10 m]] cube on dry soil, Baghdad, 21 July [[16:00]], [[2 m]] cells, [[2 m]] from the walls", "the open reference of the same run (no measurement exists for this case): the direction and size of the expected change", "[[1]] case; no unmatched ray", "sunlit west side [[68.4 °C]], open [[61.8]], shaded east side [[43.7]], air [[43.2]]; UTCI open [[47.6 °C]]; the test requires west at least [[1 K]] above open, east at least [[10 K]] below, UTCI equal to the polynomial within [[0.0005 °C]], and a warm west side at night"],
            ["A [[10 × 10 × 12 m]] tower and a lawn through the whole panel (importer, materials, [[1 m]] cells), persons [[1.5 m]] from the tower", "the same open reference", "[[4954]] persons, [[832]] wall cells", "[[16:00]] UTCI: west [[49.1 °C]] (T_mrt [[68.8]]), open [[47.6]] ([[61.8]]), east [[43.9]] ([[43.2]]); the test requires east more than [[3 K]] below open and west T_mrt above open"],
            ["Building spin-up of [[4]] days", "[[60]] days", "[[240 mm]] brick wall and roof slab, [[4]] days of the year, [[24]] hours", "[[0.0009 K]] (test limit [[0.01 K]])"],
            ["A west brick wall, Baghdad, 1 to 31 July, inside held at [[25 °C]], with EnergyPlus's incident solar", "EnergyPlus 24.2.0 (conduction finite difference, DOE-2 windward and leeward), outside face temperature", "[[744]] hours", "RMSE [[0.169 K]], mean [[0.045 K]], worst hour [[0.76 K]], worst daily peak [[0.60 K]] (test limits [[0.3]], [[0.15]], [[0.9 K]])"],
            ["The [[210]]-term UTCI polynomial, with its limits", "pythermalcomfort 4.8.1 (MIT), polynomial everywhere", "[[4500]] inputs including Baghdad extremes", "[[5.4 × 10⁻¹¹ °C]] (test limit [[0.01]])"],
            ["The hour collapse to [[7]] coefficients", "the direct 210-term evaluation", "the same [[4500]] inputs", "[[1.4 × 10⁻¹¹ °C]] (test limit [[10⁻⁹]])"],
            ["Ta [[45 °C]], T_mrt [[75 °C]], wind [[1 m/s]], RH [[15 %]]", "the Ladybug reference value [[52.19 °C]]", "[[1]] case", "[[52.1898 °C]]: within [[0.01 °C]] (the test limit)"],
          ],
          note: "Baghdad, 21 July [[16:00]], a [[10 m]] cube on dry soil: the person [[2 m]] from the shaded east wall is at T_mrt [[43.7 °C]] against [[61.8 °C]] on open ground, and the person [[2 m]] from the sunlit west wall at [[68.4 °C]]; air [[43.2 °C]]. The ground temperature model they use is validated in the ground temperature section; the wall model is checked in the EnergyPlus row above.",
        },
      },
      {
        id: "daylight",
        title: "Daylight: daylight factor, illuminance at a moment and annual metrics",
        method:
          "Daylight is calculated with Radiance (Ward & Shakespeare 1998), the programs bundled with the desktop app, from the model's own geometry and materials. Sensors are placed on the floor: the upward-facing cells (normal within about [[25°]] of vertical) of the analysis layers you tick, on the usual grid of cells ([[0.5 m]] by default), lifted by the work-plane height ([[0.75 m]] by default) and facing up. Every triangle of the model, analysis and context, goes to Radiance. An opaque material becomes plastic with the material's visible reflectance ρ (and its specularity and roughness when the library has them); a glazing becomes glass with the transmissivity that gives the glazing's visible transmittance Tn at normal incidence, from the formula of the Radiance manual, which allows for the two surface reflections. Materials with identical values share one modifier. A material that has no sourced value takes the stated generic default, and the results list those materials. The sensors read the irradiance on their upper side, and the illuminance is E = 179 (0.265 R + 0.670 G + 0.065 B) lux, with 179 lm/W the luminous efficacy Radiance uses for white light. Daylight factor: the CIE standard overcast sky (Moon & Spencer 1942) has a luminance that rises with altitude γ as L(γ) = Lz (1 + 2 sin γ) / 3, which gives an unobstructed horizontal plane a sky illuminance of [[10,000 lux]] (gensky with a horizontal diffuse irradiance of [[55.866 W/m²]]); the daylight factor of a sensor is its illuminance divided by that, in per cent, so DF = E / 100. The ground below the horizon glows with the reflectance you set ([[0.2]] by default). The summary gives the mean DF and the share of the floor area with DF of [[2 %]] or more, both weighted by cell area. Illuminance at a moment: a CIE clear sky with sun, intermediate sky or overcast sky (gensky) with the sun position of the NOAA formula for the site, or the Perez all-weather sky (Perez et al. 1993, gendaylit) of one hour of the weather file from its direct normal and diffuse horizontal radiation, with the sun in the middle of the hour as gendaymtx puts it. Rays use no irradiance cache ([[-aa 0]]) and [[6]] ambient bounces with [[4096]] divisions at standard quality, [[8]] and [[16384]] at high quality, so every sensor is its own Monte Carlo estimate. Annual daylight: the method of daylight coefficients with the sun added back exactly (Subramaniam 2017). The sky is split into [[145]] Tregenza patches and the ground ([[146]] sources); rcontrib gives, for every sensor and patch, the irradiance per unit radiance of that patch after all bounces (DCtot). gendaymtx gives the radiance of every patch in every hour of the weather file (Stot, with the sun spread over the nearest patches) and the sun alone (Sdir). The patch-smeared sun is taken out with a direct-only coefficient from a second run with black opaque surfaces and one bounce (DCdir), and put back exactly with one solar source per daylight hour at its true position (SUN, from rcontrib with no bounces), which keeps sharp sun patches on the floor and makes the sunlight exposure right. The illuminance of sensor s in hour h is E(s, h) = 179 Σc wc [ DCtot·Stot − DCdir·Sdir + SUN ], where the sums run over the patches p, c is the colour channel and wc are the photopic weights [[0.265]], [[0.670]], [[0.065]]. The hours are the records of the weather file (hh:00 to hh+1:00, local standard time, the sun at hh:30). Annual rays use [[-ab 6 -ad 32768 -lw 1e-6]] at standard quality ([[-ab 8 -ad 65536 -lw 1e-7]] at high), chosen by repeated runs so the hourly illuminance repeats within about [[2 %]], and about [[0.5 s]] of one core per sensor. Sensors are traced in chunks of [[1,000]]; each chunk is combined into hourly illuminance and reduced to its per-sensor metrics in an analysis worker, so the window stays responsive and only the metrics, never sensors × [[8,760]] hours, are kept. Metrics over the occupied hours (default every day [[8:00]] to [[18:00]], [[3,650]] hours, as IES LM-83): daylight autonomy DA is the share of occupied hours with illuminance of [[300 lx]] or more (Reinhart & Walkenhorst 2001); continuous DA gives partial credit, the mean over occupied hours of min(1, E/[[300]]) (Rogers 2006); useful daylight illuminance UDI is the share of occupied hours below [[100 lx]], from [[100]] to [[3000 lx]] (useful) and above [[3000 lx]] (Nabil & Mardaljevic 2005); spatial daylight autonomy sDA300/50 % is the share of the floor area (cells weighted by area) where DA reaches [[50 %]] (IES LM-83); annual sunlight exposure ASE1000,250 is the share of the floor area that gets [[1000 lx]] or more of direct sunlight, with no reflections, for more than [[250]] occupied hours (IES LM-83). The map shows one of DA, cDA, the three UDI shares or the ASE hours of each sensor, and the summary gives their area-weighted means and the two areas.",
        sources: ["ward98", "subramaniam17", "moon42", "perez93", "tregenza87", "lm83", "reinhart01", "rogers06", "nabil05", "noaa", "gendaymtx"],
        limits: [
          "The LM-83 rule for operable blinds is not applied yet: sDA is reported with the blinds open all year, which is the more favourable reading for daylight and the less favourable one for glare. ASE counts direct sun with no blinds, as LM-83 prescribes.",
          "Materials are grey: only the visible reflectance and transmittance are used, not colour, and glass is Radiance's clear glass (no scattering, no angular curve beyond its own Fresnel model). Perforated screens such as shanasheel are treated as their solid material. Furniture, people and anything not in the model are absent; the reflectance of walls and floors is the library's value for the material assigned to them, so check the materials before reading the numbers.",
          "Sensors are one point per cell at the work-plane height; a cell cut by a wall keeps a test point on the floor. Floors whose normal points down are not found (a closed room modelled with outward normals has its floor facing down). Up to [[20,000]] sensors at standard quality and [[10,000]] at high are accepted; an annual run of that size takes hours.",
          "Radiance is a Monte Carlo method: two runs of the same model differ a little. The hourly illuminance of the annual method agrees with a point-in-time Radiance run of the same hour within [[3]] to [[6 %]]; the worst case is the hour when the sun is at the edge of a window, [[±5 %]], where the smeared and the exact sun differ most. Annual DA repeats within [[0.6]] percentage points over repeated runs.",
          "The sky of the annual run is the Perez sky built from the file's direct and diffuse radiation with the short sun formula of gendaymtx (up to [[1.1°]] from NOAA's); the CIE point-in-time skies use NOAA's. ERA5 is a typical year, not a measured one, and its diffuse and direct radiation carry the limits of the file (see Weather).",
          "The occupied hours are the same every day of the year, weekends and holidays included, as LM-83 counts them; change them under Advanced for another schedule. The daylight factor here is the plain DF of a standard overcast sky: the EN 17037 target levels and their median over the reference plane are not calculated in this panel.",
        ],
        validation: {
          head: ["What was compared", "Against", "Cases", "Largest difference"],
          rows: [
            ["DF of an open horizontal sensor; of an open vertical sensor over a black ground", "[[100 %]]; the VSC [[39.6 %]] of BRE 209", "[[2]]", "[[0.17]] and [[0.09]] percentage points (test limits [[0.5]] and [[0.3]])"],
            ["DF under an off-centre roof opening in a black box, north angle [[0°]] and [[37°]]", "numerical integration of the CIE overcast sky through the opening", "[[2]]", "[[0.4 %]] (test limit [[3 %]])"],
            ["DF behind a long obstruction at [[25°]] in front of a vertical window", "quadrature of the same sky ([[27.3 %]])", "[[1]]", "[[0.21]] percentage points (test limit [[0.3]])"],
            ["Hourly illuminance of the annual method, room [[6 × 5 × 3 m]] with a south window, Baghdad: winter noon, summer noon and the cloudiest hour", "Radiance point-in-time run (gendaylit and rtrace) of the same hour and sensors", "[[3]] sensors × [[3]] hours", "[[3]] to [[6 %]]; [[±5 %]] at the winter hour with the sun at the window edge (test limits [[8 %]] and [[15 %]])"],
            ["DA, UDI and ASE over repeated annual runs, [[100]] sensors", "the same run repeated", "repeats", "DA within [[0.6]] points, UDI within [[1.6]] points, ASE hours identical"],
            ["DA, cDA, UDI, sDA and ASE on constructed hourly series", "hand counts", "[[2]] sensors", "exact"],
          ],
          note: "These compare Noor's use of Radiance with analytic values and with Radiance itself; the metrics are checked against hand counts. The panel's daylight factor in a simple room was compared with the same Radiance call made without the panel. Results have not been compared with measured illuminance or with another program's results on a real building.",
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
          "The EN 16798-1 adaptive model is not offered. Outdoor comfort (UTCI) is a separate analysis: see Outdoor comfort (U1).",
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
        sources: ["era5", "iso15927", "cosgrove03", "iso2533", "boe07", "isdlite", "wmo40", "erbs82", "engerer2", "dirint"],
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
        id: "pv",
        title: "الطاقة الشمسية: إنتاج الألواح الكهروضوئية والماء الساخن بالطاقة الشمسية",
        method:
          "لكل خلية من الأسطح المختارة (الأسقف، أو الأسقف والواجهات، أو كل أسطح التحليل) يجمع نور سنة نموذجية كاملة ساعةً بساعة. في كل ساعة نهار تتلقى الخلية ثلاثة أنواع من الضوء: الشمس المباشرة (شعاع واحد من الخلية إلى موقع الشمس الدقيق وفق NOAA عند [[hh:30]]، يحجبه النموذج)، والسماء المنتشرة (سماء بيريز لكل الأحوال الجوية لتلك الساعة على [[145]] أو [[577]] رقعة، بشعاع لكل خلية ورقعة)، والضوء المنعكس من أرض انعكاسيتها [[0.2]]. يواجه اللوح الوجهَ الذي يرى سماءً أكثر من الخلية، فلا يضرّ عمودٌ مقلوب. ويعبر كل اتجاه زجاج اللوح بفقد الانعكاس الخاص به (معامل زاوية السقوط الفيزيائي عند De Soto وآخرين 2006، زجاج [[n = 1.526]] مع طلاء مانع للانعكاس [[n = 1.29]])، فيُحتسب ضوء الشمس المنخفضة والضوء الآتي من الجوانب احتساباً صحيحاً. وتُحسب حرارة الخلية بنموذج NOCT في برنامج System Advisor Model من NREL (Gilman وآخرون 2018)، بحرارة اسمية [[49 °م]] للألواح الملاصقة و[[45 °م]] على الحوامل (تُختار لكل خلية، فتبقى الأسقف المائلة والواجهات ملاصقة حتى لو فُعّلت الحوامل على الأسقف المسطحة)، وبرياح الملف المناخي على ارتفاع [[10 م]] مضروبة في معامل [[0.51]] لطابق واحد أو أقل و[[0.61]] لطابقين أو أكثر؛ ويتغير الصنف عند [[5 م]] فوق أخفض نقطة في النموذج، فلا يُعدّ نموذجٌ موضوع عند ارتفاع الموقع برجاً. وقدرة التيار المستمر بصيغة PVWatts (Dobos 2014) بكفاءة نوع اللوح ([[19]] أو [[21]] أو [[18 %]]) ومعامل حرارته. تُجمع الخلايا ساعةً بساعة في منظومة واحدة؛ ثم تُطبَّق فواقد PVWatts حاصلَ ضرب، ويحوّل منحنى الحمل الجزئي للعاكس وحدّه عند القدرة المتناوبة التيار المستمر إلى متناوب. وكما في PVWatts، القدرة المتناوبة المقنَّنة هي قدرة المصفوفة بالتيار المستمر مقسومة على نسبة DC/AC (الافتراضية [[1.2]])، وقدرة العاكس المقنَّنة بالتيار المستمر هي هذه القدرة مقسومة على الكفاءة الاسمية [[0.96]]؛ ويُقصّ التيار المتناوب عند القدرة المتناوبة المقنَّنة. والتظليل صفر في قائمة الفواقد لأن نور يتتبّعه. ويعتمد الغبار على الاختبار الميداني في بغداد (Saidan وآخرون 2016): هبطت كفاءة اللوح [[6.24 %]] بعد يوم و[[11.8 %]] بعد أسبوع و[[18.74 %]] بعد شهر دون تنظيف؛ ومتوسط الفقد على دورة التنظيف (خطوط مستقيمة بين النقاط المقيسة، ولا فقد بعد التنظيف مباشرة) هو [[3.1 %]] مع التنظيف اليومي و[[8.2 %]] مع الأسبوعي و[[13.6 %]] مع الشهري، مقابل [[2 %]] في PVWatts الملائمة للأمطار المتكررة. وتقوم هذه القيم على حملة قياس واحدة: ثلاثة ألواح تُركت في الهواء الطلق في بغداد ثم قيست في محاكٍ شمسي عند السقوط العمودي، دون ذكر الفصل ولا الميل؛ فقد يختلف الفقد لموقع وسنة معيّنين كثيراً (فقد [[6 %]] بعد يوم واحد يشير إلى عاصفة غبار لا إلى يوم عادي)، وتتناسب النتيجة تقريباً طردياً مع هذا الإعداد. وفي الماء الساخن بالطاقة الشمسية تُعدّ النسبة نفسها فقداً في نفاذ الضوء عبر غطاء المجمّع الزجاجي (قاس Hegazy 2001 هبوط نفاذية أغطية المجمّعات بالغبار)، فتضرب الحد البصري وحده، q = η0 (1 − s) Ge − a1 ΔT − a2 ΔT²؛ ولا تتناقص حدود الفقد الحراري مع الغبار، فتهبط الحرارة المفيدة أكثر من s. وتأخذ الحوامل على الأسقف المسطحة (ميلها حتى [[10°]]) الميل والاتجاه اللذين تحددهما، أو الميل الأمثل لخط العرض (Jacobson وJadhav 2018؛ [[28.4°]] في بغداد) نحو خط الاستواء؛ وتُباعَد الصفوف بحيث لا يظلّل بعضها بعضاً في 21 كانون الأول عند الظهر الشمسي (أو عند الساعة 9:00 أو 15:00 للحوامل المتجهة شرقاً أو غرباً حيث لا يفيد الظهر)، وهذا يعطي مساحة الألواح لكل م² من السقف (نسبة تغطية الأرض). وتظلّل الصفوف بعضها في أيام أخرى وفي الصباح والمساء، لذلك يحسبه نور بالهندسة الثنائية الأبعاد المعتادة للصفوف (Appelbaum وBany 1979؛ Passias وKällbäck 1984، كما في دوال التظليل في pvlib): لكل ساعة تعطي زاوية مقطع الشمس (ارتفاعها مرئياً على امتداد الصفوف) نسبة الصف الواقعة في ظل الصف الذي أمامه، وتُطرح هذه النسبة من الشمس المباشرة؛ وتُوزَن كل رقعة سماء أمام الحامل بنسبة الصف التي ترى الرقعة فوق الصف الأمامي، فيُحجب جزء من السماء المنخفضة وحزام الأفق. ويعكس السقف تحت الحامل الضوء على الألواح بانعكاسية السقف (الافتراضية انعكاسية الأرض [[0.2]]). ويأتي مخطط الميل والاتجاه وأفضل توجيه من مسح غير مظلَّل (الميل [[0–90°]] بخطوة [[5°]]، والاتجاه [[0–350°]] بخطوة [[10°]]) في المناخ نفسه. وتكون الخلية صالحة إذا بلغ إنتاجها [[80 %]] من أفضل إنتاج غير مظلَّل؛ والخلايا الصالحة وحدها تُحتسب في قدرة المنظومة ومساحتها وطاقتها. أما الماء الساخن بالطاقة الشمسية فيستبدل بالسلسلة الكهربائية منحنى كفاءة المجمّع لكل م² من فتحته والمجمّعات النموذجية لبرنامج IEA SHC (2004): اللوح المسطح المزجّج، والأنابيب المفرغة، وغير المزجّج، عند متوسط حرارة مائع [[50 °م]] ([[30 °م]] لغير المزجّج) أو القيمة التي تُدخلها. والنتيجة هي الحرارة التي يستطيع المجمّع تسليمها لا الحرارة التي تستهلكها الأسرة.",
        sources: ["dobos14", "gilman18", "desoto06", "saidan16", "hegazy01", "appelbaum79", "passias84", "jacobson18", "ieashc04", "iso9806", "perez93", "noaa", "pvlib", "era5"],
        limits: [
          "هذا تقدير بعدم يقين لسنة نموذجية بحدود [[±10 %]] (رتبة المقدار التي تذكرها NREL لـ PVWatts). يشمل فواقد الغبار والحرارة والعاكس، ويأخذ التظليل من النموذج، ولا ثلج فيه.",
          "التظليل دقيق لأشعة الشمس والسماء في النموذج، لكن الخلية نقطة اختبار واحدة: فقد يفوت ظلٌّ أضيق من الخلية أو يُحتسب أكثر مما هو. ولا تُحتسب الانعكاسات بين الأسطح، فالجدران الفاتحة قرب اللوح تضيف قليلاً مما لا يظهر.",
          "الخلايا غير موصولة: تجمع المنظومة إنتاج كل خلية كما لو عمل كل لوح مستقلاً، فلا يُنمذج التظليل الجزئي لسلسلة ألواح إلا بفقد عدم التطابق ([[2 %]]). وتغطي الألواح الخلية كلها (الملاصقة) أو نسبة تغطية الحوامل؛ أما الأسقف الحقيقية فتفقد مساحة للحواف والمداخن والممرات.",
          "تنطبق الحوامل على الأسقف التي ميلها حتى [[10°]] فقط، ويُفترض أنها تملأ السقف بانتظام: لا تُتتبَّع آثار الحواف (الصف الأول والأخير) ولا محدودية السقف ولا ظل الصفوف نفسه على السقف. وتظليل الصفوف تقدير خطي ثنائي الأبعاد (صفوف غير محدودة الطول، دون تتبع الخلايا المظلَّلة في السلسلة)؛ أما الفقد الكهربائي من تظليل جزئي لسلاسل الألواح فيأتي فوقه ولا يُنمذج.",
          "الغبار متوسط سنوي واحد لكل فترة تنظيف من حملة ميدانية واحدة في بغداد ([[2016]]؛ لم يُذكر الفصل ولا الميل، وقيست الألواح عند السقوط العمودي). وفي مدينة أخرى أو بعد المطر يختلف الفقد، وهو أكبر فقد منفرد في السلسلة الافتراضية. والثلج [[0]]. وفي المجمّعات تُطبَّق النسبة نفسها فقداً في نفاذ الغطاء، وهذا افتراض.",
          "الشمس عند [[hh:30]] من كل سجل ساعي، والإشعاع الساعي يُوزَّع على الساعة قيمةً واحدة. والملف المناخي ERA5 سنة نموذجية لا مقيسة؛ وقد يختلف إشعاعه في العراق عن القيم الأرضية بنحو [[5 إلى 15 %]]، أساساً بسبب الغبار (انظر بيانات الطقس).",
          "الماء الساخن هو ناتج حرارة منحنى المجمّع في كل ساعة فيها شمس، بحرارة ماء متوسطة ثابتة؛ ولا يُنمذج الخزان ولا الأنابيب ولا المضخات ولا الطلب على الحرارة ولا الساعات التي لا يُراد فيها المجمّع. وتستعمل الأنابيب المفرغة انعكاس الزجاج العادي كما اللوح المسطح. ومعامل [[20 واط/م²/كلفن]] للمجمّع غير المزجّج لرياح [[1.5 م/ث]] ولا يتغير بالرياح؛ ومع متوسط حرارة ماء [[30 °م]] وهواء أدفأ يضيف المنحنى حرارة من الهواء (q فوق η0 G)، وهذا صحيح فيزيائياً لمجمّع مسبح غير مزجّج.",
          "مخطط الميل للوح غير مظلَّل في موقع مفتوح، ولا يشمل ظلال المبنى نفسه.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["الإنتاج السنوي بالتيار المستمر لمستويات غير مظلَّلة، بغداد (ميول [[0–90°]]، اتجاهات عدة)", "pvlib 0.16 (شمس SPA، تحويل Perez 1990، IAM فيزيائي، NOCT من SAM، DC من PVWatts)، الملف المناخي واللوح نفسهما", "[[10]] مستويات", "ضمن [[1.3 %]] (حد الاختبار [[2 %]])"],
            ["الإشعاع السنوي على مستوى اللوح، المستويات نفسها", "pvlib", "[[10]] مستويات", "ضمن [[2 %]] (حد الاختبار)"],
            ["مركّبة الإشعاع المباشر", "pvlib", "[[10]] مستويات", "ضمن [[0.05 %]]"],
            ["مركّبة المنعكس من الأرض", "pvlib", "[[10]] مستويات", "ضمن [[1 %]]"],
            ["مركّبة السماء المنتشرة", "pvlib (تحويل Perez 1990)", "[[10]] مستويات", "من [[−5.4 %]] إلى [[+2.1 %]]"],
            ["الإنتاج الشهري بالتيار المستمر", "pvlib", "[[10]] مستويات × [[12]] شهراً", "ضمن [[5 %]] للمستويات المائلة؛ وحتى [[8 %]] للجدران الرأسية في الأشهر قليلة الشمس (الجدار الشمالي صيفاً والجنوبي في حزيران)"],
            ["مجمّع مسطح مزجّج، الحرارة المفيدة عند [[50 °م]]", "إشعاع pvlib مع منحنى المجمّع نفسه", "مستويات ميلها حتى [[60°]]", "ضمن [[3 %]]"],
            ["خرج العاكس بالتيار المتناوب مع القدرة المتناوبة المقنَّنة kWp/R", "pvlib inverter.pvwatts (P_dc0 = P_ac0/η_n)", "نسب DC/AC: [[1.2]] و[[1.5]] و[[2.0]] × [[6]] أحمال", "ضمن [[1e-9]] كيلوواط لكل kWp"],
            ["حوامل سقف بميل [[30°]] نحو الجنوب، بغداد، الإشعاع السنوي على اللوح", "مستوى pvlib غير مظلَّل مع انعكاس الأرض، مطروحاً منه تقدير pvlib لتظليل الصفوف (زاوية Passias للحجب: [[1.3 %]] إلى [[3.1 %]])", "[[1]] حقل حوامل (التغطية [[0.61]])", "نور أقل بـ [[4.3 %]] من المستوى غير المظلَّل (تقدير pvlib: أقل بـ [[3.2 %]] إلى [[5.0 %]])"],
          ],
          note: "المستويات: ميل [[0]] و[[20]] و[[33]] و[[45]] و[[90°]] نحو الجنوب، و[[90°]] نحو الشرق والغرب والشمال، و[[30°]] نحو الجنوب الشرقي و[[60°]] نحو الجنوب الغربي. فرق السماء المنتشرة هو فرق النماذج لا خطأ: يستعمل نور سماء بيريز 1993 لكل الأحوال الجوية رقعةً رقعة (كما Radiance وLadybug)، بينما تستعمل PVWatts وpvlib تحويل بيريز 1990. ويظهر أكثر على الجدران الرأسية حين ترى شمساً قليلة، فيكون الضوء المنتشر معظم ما تناله. أما الحالات المظلَّلة (عدة خلايا، برج يلقي ظلاً، أعمدة مقلوبة) فتُقارَن في الاختبارات بنواة نور غير المظلَّلة نفسها؛ وقورن جدار طويل جنوباً أيضاً بإشعاع pvlib مع قناع أفق تحليلي (نور أقل بـ [[1.1 إلى 1.9 %]] في الإشعاع، بحجم فرق بيريز 1990 و1993). وتظليل صفوف الحوامل يُفحص كما في الصف الأخير. ولم تُجرَ بعدُ مقارنة بمحطة كهروضوئية مقيسة في العراق.",
        },
      },
      {
        id: "sky",
        title: "رؤية السماء: معامل رؤية السماء وانكشاف السماء والشارع",
        method:
          "معامل رؤية السماء (SVF) لسطح هو نسبة الإشعاع المغادر له التي تصل إلى السماء: [[1/π]] في تكامل [[cos θ]] على السماء المرئية، وθ تُقاس من عمودي السطح (Oke 1981؛ Johnson وWatson 1984). تساوي الخلية الأفقية المفتوحة [[1]]، والجدار الرأسي المفتوح [[0.5]] (يرى نصف السماء والباقي أرض). وهو الرقم المستعمل في التبادل الإشعاعي طويل الموجة ودرجة الحرارة الإشعاعية المتوسطة والتبريد الليلي. يحسبه نور بـ[[2048]] اتجاهاً (أو [[1024]] أو [[4096]]) من شبكة الزاوية الذهبية (فيبوناتشي) على نصف الكرة العلوي، يمثل كل منها الزاوية المجسمة نفسها [[2π/N]]، فيصير التكامل مجموعاً بسيطاً؛ ويحجب كل شعاع أي سطح في النموذج. تستعمل خلية السطح الوجه الذي يرى سماءً أكثر، وخلايا الأرض وجهها العلوي، وافتراضياً على ارتفاع المشاة [[1.1 م]] (أو [[0 م]]). أما انكشاف السماء (متقدم) فهو النسبة الصرفة المرئية من قبة السماء دون جيب التمام: لشارع نسبته H/W [[0.5]] يساوي [[0.50]] بينما SVF [[0.71]]. وبـ[[2048]] اتجاهاً يختلف المجموع عن القيمة التحليلية لأرضية الشارع بما لا يزيد على [[0.006]] لنسب H/W من [[0.25]] إلى [[4]] عند أي زاوية شمال (أسوأ حالة للشبكة [[0.0053]]، H/W [[2]] عند [[37.5°]])؛ بينما تختلف سماء من [[145]] رقعة بما يصل إلى [[0.041]]. تأخذ أداة الشارع نقطتين تنقر عليهما على الأرض على المحور الأوسط للشارع، وتأخذ عينة كل نحو [[2 م]] على ارتفاع [[1.1 م]]، وفي كل عينة تطلق شعاعاً أفقياً إلى كل جانب لإيجاد الجدار، ثم ترفع الشعاع بخطوات [[5°]] حتى يتوقف عن إصابة العائق المقابل، وتنصّف الخطوة الأخيرة عشر مرات لإيجاد أعلى الجدار. وتعرض عرض الشارع W وارتفاع الجدران H والنسبة H/W واتجاه الشارع من الشمال الحقيقي (بزاوية الشمال في المشروع) ومعامل رؤية السماء المتتبَّع إلى جانب القيمة التحليلية عند الارتفاع نفسه [[cos(atan(2(H − 1.1)/W))]] (أما H/W فتُقاس من الأرض كما يعرّفها Oke) وساعات الظل الصيفية: ساعات 21 تموز من [[10:00]] إلى [[17:00]] (كل 15 دقيقة) التي تكون فيها الشمس فوق الأفق ناقص الساعات التي تكون فيها نقطة العينة في الشمس.",
        sources: ["oke81", "johnson84", "noaa"],
        limits: [
          "تُوجد الجدران بأشعة من نقطة العينة: فالفتحة أو البوابة أو الرواق أو جذع الشجرة في النموذج جدار حيث يصيبه الشعاع. ولا يؤخذ مبنى خلف فتحة على أنه الجدار (تُحتسب فقط الإصابات ضمن [[4 م]] من مسافة الجدار)، فيُقاس السقف المائل العميق حتى [[4 م]] خلف الحافة.",
          "الجانب الذي لا جدار فيه ضمن [[100 م]] لا W له ولا H/W؛ وتستعمل المتوسطات العينات ذات الجدار على الجانبين فقط، وتذكر النتيجة عددها. والنسبة H/W هي متوسط الارتفاع على متوسط العرض.",
          "صيغة الشارع للمحور الأوسط لشارع طويل بلا نهاية ومتناظر بارتفاع الجدارين نفسه؛ ويحسبها نور على ارتفاع [[1.1 م]]، ارتفاع القيمة المتتبَّعة (وعند الأرضية، [[cos(atan(2H/W))]]، تكون أقل بـ[[0.01]] إلى [[0.08]] في الشوارع المعتادة). وترى القيمة المتتبَّعة الشارع الحقيقي، فتختلف القيمتان حيث يكون الشارع قصيراً أو مفتوح الطرفين أو غير متناظر. ويُحفظ خط الشارع مع المشروع.",
          "الأرض هي أخفض نقطة في النموذج؛ فالشارع على منحدر أو النموذج على قطعة مرتفعة يُقرأ بحذر.",
          "معامل رؤية السماء نسبة هندسية للسماء لا إشعاع ولا درجة حرارة. وتحسب خلية السطح السماء على الجهة التي يواجهها عمودها أكثر؛ وقد تُقرأ الشبكات المستوردة ذات الأعمدة المقلوبة من الوجه الخطأ.",
          "ساعات الظل ليوم واحد (21 تموز) عند نقاط العينات، بموضع الشمس من صيغة NOAA بالتوقيت القياسي العراقي؛ ولا تدل على صيف كامل ولا على الغيوم والغبار.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["SVF عند مركز أرضية شارع لا نهائي، H/W من [[0.25]] إلى [[4]]", "cos(atan(2H/W)) (Oke 1981)", "[[5]] شوارع، وH/W [[2]] عند زاوية شمال [[37.5°]]", "ضمن [[0.006]] (حد الاختبار [[0.01]])"],
            ["مجموع الـ[[2048]] اتجاهاً وحده (بلا أشعة)، زوايا شمال من [[0°]] إلى [[180°]] كل [[0.5°]]", "cos(atan(2H/W))", "[[5]] × [[360]]", "[[0.0053]] (حد الاختبار [[0.006]])"],
            ["انكشاف السماء، شارع H/W [[0.5]]", "(π − 2 atan(2H/W)) / π = [[0.50]]", "[[1]]", "ضمن [[0.01]] (حد الاختبار)"],
            ["خلية أفقية مفتوحة وجدار رأسي مفتوح", "[[1]] و[[0.5]]", "[[2]]", "ضمن [[0.0005]] و[[0.005]] (حدود الاختبار)"],
          ],
          note: "هذه اختبارات للشيفرة مقابل قيم تحليلية. ولم يُقارَن SVF بعدُ مع SVF في Ladybug أو برنامج آخر على نموذج حقيقي.",
        },
      },
      {
        id: "solarAccess",
        title: "الوصول إلى الشمس: مركّبة السماء الرأسية والمغلَّف الشمسي",
        method:
          "مركّبة السماء الرأسية (VSC، BRE 209): الإضاءة التي يتلقاها مستوى نافذة مباشرة من سماء CIE القياسية الملبّدة بالغيوم، كنسبة من الإضاءة التي يتلقاها مستوى أفقي غير محجوب من السماء كلها. تزداد سطوعية السماء الملبّدة مع الارتفاع γ بحسب [[L(γ) = Lz (1 + 2 sin γ) / 3]] (Moon وSpencer 1942؛ CIE)، فتكون الإضاءة الأفقية غير المحجوبة [[(7/9) π Lz]]. يجمع نور الاتجاهات المرئية من نصف الكرة متساوي الزاوية المجسمة نفسه المستعمل في معامل رؤية السماء، موزونة كل منها بـ[[(1 + 2 sin γ)/3]] وبجيب تمام زاويتها مع عمودي الخلية. فتحصل النافذة الرأسية المفتوحة على [[39.6 %]]، وهو الرقم الذي يذكره BRE 209، وفتحة السقف المفتوحة على [[100 %]]. يُختبر وجها كل خلية ويُعرض الوجه الذي يتلقى من السماء أكثر، فلا يضر العمود المقلوب في النماذج المستوردة (والوجه الداخلي لمبنى مغلق لا يرى شيئاً). تمتد الخريطة من [[0]] إلى [[40 %]] مع علامة الحد الإرشادي [[27 %]]، و«الأوجه الرأسية فقط» تُخفي الخلايا ذات [[|nz| > 0.3]]. ويعطي الملخص نسبة خلايا النوافذ عند الحد الإرشادي أو فوقه، ولا يعدّ إلا الخلايا الرأسية ([[|nz| ≤ 0.3]]) أياً كان ما تعرضه الخريطة، لأن BRE 209 §2.2.7 يطبّق الاختبار على النوافذ. ويَعدّ BRE 209 §2.2.7 النافذة القائمة متأثرة تأثراً ملحوظاً حين تكون VSC أقل من [[27 %]] وأقل من [[0.8]] من قيمتها السابقة؛ ويعرض نور اختبار [[27 %]] وحده، فالنسبة تحتاج حساباً قبل التغيير وحساباً بعده. المغلَّف الشمسي (Knowles 1981؛ Capeluto وShaviv 2001): ترسم حدود الموقع على الأرض، والأفنية كفتحات فيه؛ فيضع نور عليه شبكة من خلايا مربعة (تباعد [[1 م]]، ويُكبَّر إذا احتوى الموقع أكثر من [[250,000]] نقطة). مغلَّف الحقوق هو أعلى حجم لا يلقي ظلاً على الأسطح المحمية عند أي موضع شمس محتسب؛ ومغلَّف الاستقبال هو أخفض حجم ترى منه الشمس فوق العوائق عند كل موضع منها. تظلّل كتلة بارتفاع h عند نقطة p كل نقطة q على نصف المستقيم الأفقي الخارج من p بعيداً عن الشمس وتقع تحت شعاع الشمس، فيكون [[h ≤ qz + d tan α]]، وd البعد الأفقي من p إلى q. ويعطي نور ارتفاعاً واحداً لكل خلية صالحاً للخلية كلها لا لمركزها فقط: فالكتلة التي تملأ الخلية تظلّل على أنصاف المستقيمات من كل نقاطها، فالنقاط المحمية التي يمكن للخلية أن تظلّلها هي التي في الخلية نفسها ([[d = 0]]) وفي الأشرطة الممتدة إلى الخلف من حوافها المعرضة عن الشمس، وd حينئذٍ البعد إلى تلك الحافة في اتجاه الشمس. ويُقصّ كل مثلث محمي على تلك المناطق؛ والحد خطي على كل منها، فأصغر قيمة عند رأس من رؤوس المضلع المقصوص. فالارتفاعات دقيقة للمثلثات ومواضع الشمس المحتسبة المعطاة، بلا أشعة ولا عينات، وتُلتقط النافذة المحمية الأضيق من التباعد. ومغلَّف الاستقبال صورته المعكوسة: الأشرطة أمام الخلية وأكبر قيمة لـ[[qz − d tan α]]. الأسطح المحمية (الحقوق) والعوائق (الاستقبال) هي أسطح السياق (دور «سياق») ما عدا الواقعة فوق الموقع والأرض. فالمستورد يعطي دور «سياق» للأرض والتضاريس والمباني القائمة أيضاً؛ وحماية الأرض تحت الموقع تجعل كل ارتفاع [[0]]، والمباني القائمة على الموقع هي ما يحل محله المبنى الجديد. لذلك يُستبعد مثلث السياق الذي يتداخل مسقطه مع الموقع بأكثر من [[1 سم]] (ويبقى جدار الجار القائم على خط الحد)، والوجه شبه الأفقي (عموده ضمن [[10°]] من الرأسي) الذي لا تعلو أعلى نقطة فيه مستوى الأرض بأكثر من [[0.3 م]]، ومستوى الأرض هو الأعلى من ارتفاع القاعدة وأخفض نقطة سياق فوق الموقع؛ وتذكر اللوحة عدد المستبعد، ويمكن من «متقدم» حماية الأرض حول الموقع (مساحات المنفعة في BRE 209). الإعدادات المسبقة: شمس الشتاء للجيران [[21 كانون الأول 09:00–15:00]] (الافتراضي)، وشمس السنة كلها [[21 كانون الأول]] و[[21 حزيران]] [[09:00–15:00]]، كل [[15 دقيقة]]؛ وفي «متقدم» مدى تواريخ وساعات مخصص. ولا تُحتسب مواضع الشمس تحت [[10°]] (BRE 209، 2022، §3.3.8: «لا يُحتسب ضوء الشمس عند ارتفاع 10° أو أقل»)؛ وتعرض اللوحة كم موضعاً احتُسب من المدرجة وتنبّه حين لا يُحتسب أي منها. ويضبط «متقدم» أدنى ارتفاع؛ وحداً بساعات ± حول الظهر الشمسي الظاهري (Knowles؛ تستعمل بولدر ±2 ساعة في 21 كانون الأول)؛ وسياج ظل (Knowles) يحمي حدود الموقع على ارتفاع فوق القاعدة (بولدر: 12 قدماً، [[3.7 م]]) بدلاً من أسطح الجيران، كل قطعة من الحد للشموس الواقعة على جهة الموقع منها؛ ومرشّحاً لا يحمي إلا الأوجه التي تواجه الجنوب ضمن [[90°]] والأوجه الأفقية (BRE 209 §3.2.2–3.2.3؛ نصف الكرة الشمالي؛ يعتمد على ترتيب رؤوس المثلثات). وتُكتب اختيارات الحساب في ملف CSV. الارتفاعات فوق ارتفاع القاعدة (الافتراضي [[0]]) وتُقطع عند حد الارتفاع (الافتراضي [[30 م]]). يعطي الملخص الحجم القابل للبناء (مغلَّف الحقوق) وأعلى ارتفاع ومتوسطه والخلايا التي لا يحدّها سطح محمي (فيحدّها حد الارتفاع) والتعارضات حيث يتجاوز ارتفاع الاستقبال ارتفاع الحقوق، وموضع الشمس (التاريخ والوقت المحلي) الذي يحدد الارتفاع عند أعلى خلية محدودة أو عند نقطة تختارها. ويُحفظ الموقع وأفنيته مع المشروع.",
        sources: ["bre209", "moon42", "knowles81", "capeluto01", "noaa"],
        limits: [
          "تحفظي عن قصد: السطح المحمي محمي عند كل موضع شمس محتسب، حتى لو ظلّلته مبانٍ قائمة أصلاً أو كان معرضاً عن الشمس (فأعمدة الأسطح المستوردة غير موثوقة بما يكفي للحكم؛ ومرشّح الجنوب من BRE في «متقدم» يقرؤها مع ذلك). فقد يكون المغلَّف أخفض مما يلزم، ولا يكون أعلى أبداً.",
          "ليس للمغلَّف صفة قانونية: إنه أداة تصميم. فلا تدخل فيه الأنظمة المحلية ولا الارتدادات ولا حقوق الجيران الفعلية. وكل مثلث سياق مُبقى محمي، بما في ذلك الأسقف وجدران الطابق الأرضي، فجار منخفض ذو سقف واسع يقيّد الموقع أكثر مما تفعل نوافذه وحدها؛ والأشجار المضبوطة على «سياق» محمية أيضاً بتيجانها.",
          "مغلَّف الحقوق لموقع بلا مبنى سياق يساوي حد الارتفاع في كل مكان؛ ومغلَّف الاستقبال بلا عوائق يساوي [[0]].",
          "VSC مقياس لضوء السماء تحت سماء ملبّدة واحدة. فلا يشمل الانعكاس عن الأرض والمباني ولا التزجيج ولا أشعة الشمس؛ وهو ليس معامل ضوء النهار. وتُقرأ الخلية على الوجه الذي يرى سماءً أكثر، فخلية النافذة داخل مبنى مغلق تعطي [[0]]. ويُعرض اختبار [[27 %]] المطلق وحده، لا شرط BRE الثاني [[0.8]] × القيمة السابقة.",
          "تُقيَّم VSC عند مركز الخلية، وقد تكون في شبكة خشنة قطعة جدار أعرض من النافذة.",
          "الارتفاعات صالحة لخلايا كاملة، فكلا المغلَّفين تحفظي بما يصل إلى عرض الخلية في اتجاه الشمس مضروباً في [[tan α]]، وتزداد التعارضات مع التباعد؛ والتباعد الأدق يعطي كتلة أقرب. وتُحسب في الأحجام كاملةً الخلايا التي يقع مركزها داخل الموقع، بما فيها خلايا الحدود. ومرشّح السياق هندسي: فالأرض على منحدر أعلى من مستوى الأرض بأكثر من [[0.3 م]] تبقى محمية، والسياق الذي يلامس حد الموقع فقط يُبقى. وتنمو الذاكرة التي تحتاجها عمليات الحساب مع عدد مواضع الشمس المحتسبة مضروباً في مثلثات الجيران، فقد تُرفض فترة مخصصة طويلة على سياق كبير.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["VSC لنافذة رأسية مفتوحة وفتحة سقف مفتوحة", "[[39.6 %]] و[[100 %]] (BRE 209)", "[[2]]", "ضمن [[0.5]] نقطة مئوية (حد الاختبار)"],
            ["VSC خلف عائق طويل بزاوية [[25°]]", "تكامل عددي لصيغة السماء الملبّدة نفسها", "[[1]]", "ضمن [[0.5]] نقطة مئوية (حد الاختبار)"],
            ["مغلَّف الحقوق تحت خط محمي، شمس واحدة وعدة شموس، وأسطح محمية مرفوعة ومائلة", "ارتفاعات محسوبة يدوياً", "[[5]] مشاهد", "[[0.01 م]] (حد الاختبار)"],
            ["مغلَّف الاستقبال خلف جدار", "H − d tan α", "[[1]]", "[[0.000001 م]]"],
            ["ارتفاعات الخلايا مقابل عينات كثيفة من الارتفاع النقطي داخل كل خلية (مشاهد عشوائية؛ شموس مائلة وموازية للمحاور؛ خلايا من [[0.5]] إلى [[2 م]])", "ارتفاعات نقطية دقيقة على شبكة [[25]] × [[25]] لكل خلية بما فيها الحواف", "[[720]] خلية", "لا تعلو أي عينة (الحقوق) ولا تنزل عن أي عينة (الاستقبال)"],
            ["مثلث محمي يقع في المستوى الرأسي للشمس", "[[15 tan α = 8.660]]", "[[1]]", "[[0.00001 م]]"],
            ["نافذة محمية بعرض [[0.4 م]] بين نقاط شبكة كل [[1 م]]", "[[2 + 19.5 tan α]]", "خليتان", "تُلتقط، [[0.000001 م]]"],
            ["مستوى أرض سياقي تحت الموقع", "المشهد نفسه دونه", "[[1]]", "ارتفاعات متطابقة (كانت [[0]] في كل مكان قبلاً)"],
            ["سياج ظل على موقع مربع، شمس الشتاء", "ارتفاع السياج + [[d tan α]] إلى الحدود الشمالية والشرقية والغربية", "[[100]] خلية", "[[0.0005 م]] (حد الاختبار)"],
          ],
          note: "هذه اختبارات للشيفرة مقابل هندسة يدوية وقيم تحليلية. ولم تُقارَن المغلَّفات بعدُ مع مغلَّف شمسي من برنامج آخر على موقع حقيقي.",
        },
      },
      {
        id: "groundTemp",
        title: "حرارة الأرض (U4): حرارة سطح الرصف والتربة والعشب والماء",
        method:
          "كل خلية أرض عمود من الأرض بعمق [[2 م]] يُحلّ في بُعد واحد (الحرارة تنتقل صعوداً ونزولاً فقط) بطريقة الحجوم المحددة الضمنية: عُقد تبعد [[4 مم]] عند السطح وعند كل تغيّر في المادة وتزداد بنسبة [[×1.25]] نحو الأسفل (من [[23]] إلى [[43]] عقدة)، وخطوة زمنية [[5 دقائق]] مع تمريرتين خطّيتين في كل خطوة. ويُثبَّت القاع عند المتوسط السنوي لحرارة الهواء في ملف المناخ. ويبدأ النموذج من خط مستقيم بين أول حرارة للهواء والقاع، ويكرّر اليوم الأول حتى لا تتغير أي عقدة بأكثر من [[0.01 K]] بين تكرار وآخر (بحد أقصى [[20]] مرة، كما يفعل EnergyPlus في الإحماء)، ثم يجري عبر [[30]] يوماً من الطقس الفعلي للملف قبل اليوم المعروض (يمكنك اختيار [[3]] إلى [[60]])؛ ولا يُعرض إلا اليوم الأخير. ومقارنةً بتشغيل لمدة [[300]] يوم، تبقى هذه البداية ضمن [[0.04 K]] (خمس مواد وأربعة فصول، بغداد). وتُستكمَل حرارة الهواء خطّياً داخل كل ساعة (قيم الملف في نهاية كل ساعة)؛ وتبقى قيم الطقس الأخرى ثابتة طوال الساعة. وموازنة السطح هي α·G + ε·[F_sky·L_sky + (1 − F_sky)·σ·Ta⁴] − ε·σ·Ts⁴ − h_c·(Ts − Ta) − λE = التوصيل إلى الأرض، حيث α امتصاصية المادة الشمسية (1 − الألبيدو) وε انبعاثيتها وL_sky الإشعاع تحت الأحمر الأفقي في الملف وTa حرارة الهواء وσ ثابت ستيفان-بولتزمان. وG هو الشمس والسماء الواصلتان إلى الخلية: الإشعاع المباشر العمودي مضروباً في جيب تمام زاوية الشمس لكل ساعة تُرى فيها الشمس من الخلية، مضافاً إليه السماء المنتشرة بنموذج Perez مقسّمة إلى [[145]] رقعة Tregenza، تُحسب كل رقعة مرئية بجيب تمامها؛ ويمرّ كلاهما عبر تيجان الأشجار بنفاذية التاج τ (وτ العارية في أشهر التساقط). وF_sky معامل رؤية السماء للخلية موزوناً بجيب التمام (والتيجان محسوبة بـ τ)؛ ويُعدّ باقي المنظر (المباني والأشجار) مشعّاً بحرارة الهواء. والحمل الحراري بطريقة DOE-2 كما في EnergyPlus: h_c = h_n + R_f·(√(h_n² + (a·V^b)²) − h_n)، مع الحمل الطبيعي لـ Walton لسطح متجه إلى الأعلى، h_n = 9.482·|ΔT|^⅓/(7.238 − 1) حين يكون السطح أسخن من الهواء و1.810·|ΔT|^⅓/(1.382 + 1) حين يكون أبرد، وقيم MoWiTT لجهة الرياح a = [[3.26]] وb = [[0.89]]، ومعامل الخشونة R_f للمادة (فئات Walton الست). وقد قيست فئات Walton على مواد البناء، فقيمتها للعشب (خشن متوسط، R_f [[1.52]]) وللماء (أملس جداً، [[1.00]]) اصطلاح لا قياس. وV رياح الملف (على [[10 م]] فوق أرض مفتوحة) منقولة إلى [[1.1 م]] فوق تضاريس الموقع بقانون القوى في EnergyPlus، V = V₁₀·(270/10)^0.14·(1.1/δ)^α، وα وδ هما [[0.22]] و[[370 م]] للضواحي ([[0.14]] و[[270 م]] للأرض المفتوحة؛ [[0.33]] و[[460 م]] لمركز المدينة). ويُستعمل التبخر λE للعشب والماء فقط: λE = ρ·c_p·(e_s(Ts) − e_a)/(γ·(r_a + r_s))، حيث r_a = ρ·c_p/h_c وe_s من صيغة Tetens في FAO-56 وe_a من الرطوبة النسبية للهواء، وr_s يساوي [[50 ث/م]] نهاراً و[[200 ث/م]] ليلاً للعشب المروي (ASCE-EWRI 2005) و[[0]] للماء. والماء طبقة واحدة تامة الخلط بعمق [[0.5 م]]. وطبقات الأرض (مفترضة، نموذجية): إسفلت [[100 مم]]؛ رصف خرساني أو فاتح [[50 مم]] على فرشة رمل [[30 مم]]؛ تربة جافة ورمل [[300 مم]]؛ عشب على تربة رطبة حتى السطح؛ وكل ذلك فوق طين غريني رطب (λ [[1.5 واط/م·ك]]، ρ [[1800 كغ/م³]]، c [[1670 جول/كغ·ك]]) حتى [[2 م]]. وتؤخذ الخصائص الحرارية والامتصاصية والانبعاثية والخشونة من مكتبة المواد. والخلايا نوعان. أسطح الأرض في النموذج نفسه: أسطح التحليل المتجهة إلى الأعلى بميل لا يزيد على [[30°]] وعلى ارتفاع لا يزيد على [[0.3 م]] فوق الأرض (بلاطات رصف أو عشب، أحواض)، وكل خلية على مادتها. وشبكة الأرض حولها عند أخفض نقطة في النموذج (وتُستبعد الخلايا داخل مساقط المباني)، على مادة الأرض المكشوفة التي تختارها، أو على مادة سطح سياق (أو سطح وجهه إلى الأسفل) يقع عليها ضمن [[0.3 م]]، والأعلى إن تعدّدت؛ وتُستبعد خلية الأرض الواقعة تحت سطح تحليل متجه إلى الأعلى لأن خلية ذلك السطح تمثّلها. وتُستبعد الخلايا التي لا ترى السماء إطلاقاً، كبلاطة أرضية داخل مبنى. والمادة التي ليست من طبقات الأرض توضع بسمك [[50 مم]] على التربة الرطبة، وما لا قيم حرارية له في المكتبة يُستبدل بتربة جافة كما تذكر النتائج. وتنال الخلية المائلة (حتى [[30°]]) أيضاً ضوء الشمس المنعكس من الأرض المكشوفة، ρ·GHI·(1 − cos Σ)/2 مع ρ = [[0.2]] كما في EnergyPlus، ويدخل ميلها في الحمل الحراري، ولا يُحسب من رؤيتها للسماء بحرارة السماء إلا الحصة √((1 + cos Σ)/2) والباقي بحرارة الهواء (EnergyPlus). والخلايا المتشابهة في المادة والاتجاه والشمس والسماء والأشجار تتشارك حلاً واحداً.",
        sources: ["eplus242", "walton83", "yazdanian94", "asce05", "allen98", "perez93", "tregenza87", "noaa"],
        limits: [
          "بُعد واحد لكل خلية: لا تنتقل الحرارة جانبياً، لذا تكون حافة الظل حادة في حرارة الأرض أيضاً، ولا تدفّئ الخلية جارتها.",
          "تُعدّ الجدران والأشجار حول الخلية مشعّة بحرارة الهواء. وفي الشارع الضيق تكون الجدران المشمسة أسخن من الهواء، فتكون الأرض هناك في النموذج أبرد قليلاً منها في الواقع، ولا سيما ليلاً؛ ولا يُحسب أيضاً ضوء الشمس المنعكس عن الجدران على الأرض.",
          "سرعة رياح واحدة للموقع كله، من ملف المناخ، مخفّضة إلى [[1.1 م]] بحسب التضاريس؛ ولا يُنمذج احتماء المكان بالمباني والأشجار، فيفقد الفناء المغلق حرارته بالحمل بالسرعة نفسها التي تفقدها ساحة مفتوحة.",
          "العشب مرجة مروية لا ينقصها الماء أبداً؛ والعشب الجاف أو الساكن يسلك سلوك التربة الجافة فاختر تلك بدلاً منه. والماء حوض ساكن تام الخلط بلا مضخة ولا تدفق ولا ظل من حوافه؛ ويستعمل التبخر معامل الحمل نفسه للأرض الجافة.",
          "طبقات الأرض وعمق [[2 م]] بحرارة قاع ثابتة افتراضات. وشبكة الأرض مستوية عند أخفض نقطة في النموذج: لا تتبع نموذج تضاريس، والساحات المرتفعة والسطوح ليست خلايا أرض.",
          "يطبع المرجع الهندسي لـ EnergyPlus ثابت Walton بقيمة 7.283 في فصل الأسطح الخارجية، لكن برنامج EnergyPlus (والمرجع نفسه للأسطح الداخلية) يستعمل 7.238. ويستعمل نور 7.238 كما يفعل البرنامج. والفرق بينهما أقل من [[0.06 K]] في حرارة السطح.",
          "لم تُقارَن بحرارة أسطح مقاسة في العراق.",
        ],
        validation: {
          head: ["ما قورن", "مقابل", "الحالات", "أكبر فرق"],
          rows: [
            ["إسفلت [[100 مم]] على تربة، مكشوف، بغداد من 11 إلى 31 تموز، بملف المناخ والخصائص نفسها", "EnergyPlus 24.2.0 (الفروق المحددة للتوصيل، حمل DOE-2، ضواحٍ)، حرارة الوجه الخارجي", "[[504]] ساعة", "جذر متوسط مربع الخطأ [[0.22 °م]]، والمتوسط [[−0.11 °م]]؛ والقمم اليومية ضمن [[0.48 °م]] (حدود الاختبار [[0.3]] و[[0.2]] و[[0.7 °م]])"],
            ["تربة عميقة تحت شمس يومية جيبية مع معامل حمل ثابت", "الحل الدوري المغلق (متوسطات ساعية)", "[[24]] ساعة", "[[0.053 °م]] على سعة [[11.5 °م]]"],
            ["موازنة الطاقة خلال يوم: المكاسب عند السطح مقابل الحرارة الموصولة إلى الأرض والمخزونة", "تدفقات التشغيل نفسه", "يوم [[1]]", "[[0.3 %]]"],
            ["خطوة [[5 دقائق]] مقابل [[1 دقيقة]]؛ [[36]] عقدة مقابل [[109]]", "التشغيل الأدق", "يوم حار من تموز", "[[0.10 °م]]؛ [[0.03 °م]]"],
            ["البداية: الإحماء و[[30]] يوماً من الطقس", "تشغيل لمدة [[300]] يوم", "[[5]] مواد × [[4]] فصول", "[[0.04 °م]] ([[10]] أيام بلا إحماء: [[0.82 °م]])"],
            ["3 كانون الثاني، فيبدأ التشغيل في كانون الأول من الملف", "النموذج نفسه مغذّى بالساعات الملتفّة بشكل مستقل", "[[24]] ساعة", "[[0.00 °م]]"],
            ["خلية مكشوفة عبر خط التحليل كاملاً (الأشعة، السماء، العمليات الخلفية)", "النموذج نفسه مغذّى بشمس وسماء مجموعتين بشكل مستقل", "[[24]] ساعة", "[[0.00 °م]]"],
          ],
          note: "بغداد، 21 تموز (الهواء من [[32.6]] إلى [[45.3 °م]])، خلايا مكشوفة: إسفلت قديم من [[31]] إلى [[72 °م]]، رصف خرساني من [[30]] إلى [[66 °م]]، رصف فاتح من [[29]] إلى [[54 °م]]، تربة جافة من [[27]] إلى [[71 °م]]، عشب مروي من [[24]] إلى [[39 °م]]، حوض ماء من [[30]] إلى [[35 °م]]. وخفّض ظل جدار بعد الظهر الإسفلت عند الساعة 15:00 من [[61]] إلى [[47 °م]]، وخفّض تاج كثيف القمة اليومية من [[71]] إلى [[42 °م]].",
        },
      },
      {
        id: "outdoorComfort",
        title: "الراحة الحرارية في الخارج (U1): متوسط درجة الحرارة المشعّة والحرارة المحسوسة (UTCI) على مستوى المشاة",
        method:
          "يوضع شخص واقف على ارتفاع [[1.1 م]] فوق مركز كل خلية أرض ترى السماء، ويحسب نور لكل ساعة من اليوم المختار متوسط درجة الحرارة المشعّة T_mrt لذلك الشخص، ومنها المؤشر العالمي للمناخ الحراري (UTCI). وخلايا الأرض هي خلايا تحليل حرارة الأرض (شبكة الأرض المكشوفة وأسطح الأرض في النموذج، على مادة الأرض المكشوفة التي تختارها)؛ والخلية التي ترى أقل من [[0.1 %]] من السماء تقع داخل مبنى فلا يوضع فيها شخص. الأسطح: تُحسب الأرض كما في تحليل حرارة الأرض ([[30]] يوماً من طقس الملف قبل اليوم المعروض؛ ويمكنك اختيار [[3]] إلى [[60]]). وكل خلية سطح أخرى في النموذج، السياق منها أيضاً، تُحسب بالنموذج أحادي البُعد نفسه بشمسها ورؤيتها للسماء وأشجارها، وتأخذ مقطعها من مادتها ومن عمودها: السطح الذي يميل عموده عن الاتجاه إلى الأعلى بما لا يزيد على [[45°]] سقف، وعن الاتجاه إلى الأسفل بما لا يزيد على [[45°]] باطن السقف، وغير ذلك جدار. فإن كانت مادة السطح هي الطبقة الخارجية لتركيب من نوعه في المكتبة استُعمل ذلك التركيب (طبقاته من الخارج إلى الداخل، والفجوات الهوائية والطبقات المجسَّرة كمقاومات ISO 6946)؛ وإلا فالتركيب الافتراضي لنوعه: جدار من الطابوق [[240 مم]] للجدران، وبلاطة السقف للأسقف ولباطن السقف معكوسةً (وتذكر النتائج المواد التي رجعت إلى قيمة افتراضية). أما الخصائص الخارجية (الامتصاصية الشمسية والانبعاثية والخشونة) فهي دائماً خصائص مادة السطح نفسها. والزجاج لوح واحد بسمك [[6 مم]] وامتصاصيته الشمسية 1 − τ_sol − ρ_sol لوحدة التزجيج ([[0.1]] إن لم تكن في المكتبة)، وانبعاثيته [[0.84]]، وطبقة هوائية داخلية تعيد إنتاج معامل U للوحدة ([[5.8 واط/م²·ك]] إن لم يكن في المكتبة)؛ وهو سطح معتم عند حرارته الخاصة. ويُثبَّت داخل هذه الأسطح عند حرارة هواء الداخل التي تحددها ([[25 °م]] افتراضياً، من [[10]] إلى [[40]]) عبر طبقة داخلية مقدارها [[0.13 م²·ك/واط]]. ورياحها رياح الملف منقولة إلى ارتفاع الخلية فوق الأرض (لا أقل من [[1 م]])، مع جهتي الريح والظل الريحي لـ MoWiTT، وتنال الخلايا المائلة أيضاً ضوء الشمس المنعكس من الأرض المكشوفة كما في تحليل حرارة الأرض. وتُشغَّل لمدة [[4]] أيام قبل اليوم المعروض لا [[30]]: فوجهها الداخلي مثبَّت عند حرارة الداخل فتنسى بدايتها خلال أيام، و[[4]] أيام تبقى ضمن [[0.0009 K]] من [[60]] يوماً (جدار طابوق [[240 مم]] وبلاطة سقف، أربعة أيام من السنة، بغداد). والمرجع المكشوف، الذي يقول اللوح مقارنةً به كم المكان أبرد، خلية مستوية من مادة الأرض المكشوفة ترى السماء كلها والشمس ولا شجرة فيها، تُشغَّل كالأرض؛ ولا يرى شخصها غير السماء وتلك الأرض. ما يراه الشخص: تُتتبَّع من الشخص [[290]] اتجاه مرة واحدة، هي مراكز رقع Tregenza الـ[[145]] وصورها المعكوسة تحت الأفق، لكل منها زاويته المجسمة. وفي كل اتجاه يُوجد أقرب إصابة بين كل مثلثات النموذج ومستوى الأرض عند منسوب أرض النموذج (ومثلث الزجاج يحجب كأي مثلث آخر). وتأخذ نقطة الإصابة الحرارة الساعية وضوء الشمس لأقرب خلية سطح ضمن [[1.5]] من حجم الخلية يتجه عمودها نحو الشعاع. وحيث لا توجد خلية بهذا القرب فإصابة مستوى الأرض تأخذ الأرض المكشوفة (حرارتها وضوء الشمس عليها)، وأي إصابة أخرى تؤخذ بحرارة الهواء بلا ضوء شمس منعكس وتُحسب «غير مطابَقة» (ينبّه اللوح إذا زادت على [[5 %]] من الأشعة). والاتجاه الذي لا يصيب شيئاً سماء فوق الأفق وأرض مكشوفة تحته. وما يرسله الاتجاه في الساعة h: السماء، إشعاع Perez المنتشر للرقعة (على سطح يواجهها، كما لخلايا الأرض) ويُحسب على المستوى بجيب تمامه، وللموجات الطويلة الإشعاع تحت الأحمر الأفقي L_sky في الملف كإشعاعية متساوية الاتجاهات [[L_sky/π]]. وخلية السطح أو الأرض المكشوفة: الموجة الطويلة التي تبعثها [[ε·σ·Ts⁴/π]] مضافاً إليها [[(1 − ε)·σ·Ta⁴/π]] مما تعكسه من موجة الهواء الطويلة، والموجة القصيرة التي تعكسها [[(1 − α)·E/π]]، حيث α امتصاصيتها الشمسية وE الإشعاع القصير الذي بلغ الخلية في تلك الساعة (الشمس والسماء والضوء المنعكس من الأرض، مع الأشجار، كما في تشغيل سطحها)؛ والسطح لامبرتي وضوء الشمس يرتد مرة واحدة فقط. والهواء (إصابة بلا خلية): [[σ·Ta⁴/π]]. وتيجان الأشجار بين الشخص والإصابة تمرّر النسبة τ مما خلفها (حاصل ضرب τ كل تاج يعبره الشعاع، وقيمة التاج العاري في أشهر التساقط؛ و[[0]] إن كان جذع على الشعاع) وتشعّ بحرارة الهواء في الباقي، 1 − τ؛ ولا تعكس ضوء الشمس. وتُضاف الشمس المباشرة على حدة في كل ساعة تكون فيها الشمس فوق الأفق: DNI·cos على كل مستوى يواجه الشمس، إذا لم يعترض مثلثٌ شعاعاً من الشخص إلى الشمس (عبر التيجان بـ τ). المستويات وT_mrt: تُجمع الإشعاعيات في إشعاع على ستة مستويات للشخص تواجه +x و−x و+y و−y (المحورين الأفقيين للنموذج) وأعلى وأسفل. ووزن الاتجاه على مستوى هو جيب تمامه في زاويته المجسمة، مقيساً بحيث يساوي مجموع أوزان كل مستوى π تماماً (مجموع الاتجاهات الـ[[290]] وحدها بين [[0.991]] و[[1.005]] π)؛ فتعطي إشعاعية منتظمة L القيمة πL على كل مستوى، ويحصل الشخص داخل حيّز منتظم على حرارته تماماً. أما الإشعاع القصير المنتشر للسماء فيُحسب بـ D في جيب التمام بدلاً من ذلك. وبرمز K_i وL_i للإشعاع القصير والطويل على المستوى i فالإشعاع الممتص [[S = α_k·Σ F_i·K_i + ε_p·Σ F_i·L_i]] و[[T_mrt = (S/(ε_p·σ))^¼ − 273.15]]، مع [[F]] تساوي [[0.22]] لكل جانب من الجوانب الأربعة و[[0.06]] لأعلى وأسفل (مجموعها 1)، و[[α_k = 0.70]] امتصاصية الشخص للموجة القصيرة و[[ε_p = 0.95]] انبعاثيته للموجة الطويلة (Höppe 1992؛ Thorsson وآخرون 2007؛ قيم SOLWEIG، Lindberg وآخرون 2008). UTCI: [[UTCI = Ta]] + متعددة حدود من [[210]] حدود في حرارة الهواء Ta ورياح [[10 م]] v و[[D = T_mrt − Ta]] وضغط البخار P_a (Bröde وآخرون 2012)؛ والمعاملات مُدخلة كبيانات ومفحوصة مقابل pythermalcomfort. وفي الساعة الواحدة تكون Ta وv وP_a نفسها لكل الأشخاص، فتُختزل متعددة الحدود إلى [[7]] معاملات في D، وتكون كل ساعة-شخص مجموع هورنر من 7 حدود. وTa والرياح والرطابوقة هي قيم ملف المناخ للساعة؛ والرياح هي رياح الملف على [[10 م]]، كما ضُبط المؤشر، لا رياح على [[1.1 م]]. وتصح متعددة الحدود لـ Ta من [[−50]] إلى [[50 °م]]، و[[T_mrt − Ta]] من [[−30]] إلى [[70 K]]، والرياح من [[0.5]] إلى [[17 م/ث]]، والرطابوقة النسبية من [[0]] إلى [[100 %]]، وضغط البخار حتى [[5 كيلوباسكال]]. والرياح الأقل من [[0.5 م/ث]] (هدوء) تُقيَّم عند [[0.5 م/ث]] وتُعرض وتُحصى في اللوح (حصة ساعات-الأشخاص)؛ وأي قيمة خارج المدى لسبب آخر تُترك فارغة ولا تُستكمل بالاستقراء. وفئات الإجهاد هي فئات Błażejczyk وآخرين (2013): حدود [[−40]] و[[−27]] و[[−13]] و[[0]] و[[9]] و[[26]] و[[32]] و[[38]] و[[46 °م]]، والحد الأعلى يتبع الفئة الأدنى. وتعرض الخريطة UTCI في ساعة، أو أعلى UTCI في اليوم، أو ساعات اليوم التي يبلغ فيها UTCI [[38 °م]] أو أكثر (إجهاد حراري شديد أو أعلى؛ ولا تُحسب الساعات الفارغة)، أو UTCI ناقص UTCI المرجع المكشوف في ساعة، أو T_mrt في ساعة أو أعلى T_mrt في اليوم. ويضيف اللوح المتوسطات على الأشخاص موزونة بمساحة الخلية، وقيم المرجع المكشوف، ومقدار برودة الأشخاص عن الأرض المكشوفة في المتوسط، وحصة المساحة في كل فئة إجهاد.",
        sources: ["thorsson07", "hoppe92", "lindberg08", "lindberg11", "brode12", "blazejczyk13", "pythermalcomfort", "perez93", "tregenza87", "eplus242", "walton83", "yazdanian94"],
        limits: [
          "التبادل الإشعاعي بين الأسطح ارتداد واحد، وكل سطح لامبرتي: لا انعكاس من واجهة إلى واجهة بعد الأول، ولا من تيجان الأشجار (فهي تمرّر وتبعث فقط)، ولا انعكاس مرآوي، فلا تلقي واجهة زجاجية مشمسة بقعة ساطعة على الشارع. والشارع الضيق ذو الجدران الفاتحة هو الحالة التي تعني فيها الارتدادات الناقصة أكثر.",
          "الزجاج سطح معتم للموجة الطويلة، بحرارة لوحه نفسه. وضوء الشمس الذي تعيده خلية الزجاج يُؤخذ واحداً ناقص امتصاصيتها الشمسية، وهذا يشمل الجزء الذي ينفذه الزجاج فعلاً، فتعيد واجهة زجاجية ضوء شمس منتشراً أكثر مما يعيده الزجاج الحقيقي. ونفاذ ضوء الشمس إلى الغرف والحرارة التي يضيفها إليها ليسا جزءاً من هذا التحليل. أما طبقات السياق المعلَّمة بأنها تمرّر ضوء الشمس (زجاج السياق) فتُترك خارج النموذج كلياً: لا تحجب ولا تُرى.",
          "الرياح هي رياح ملف المناخ على [[10 م]]، نفسها في كل مكان وعلى كل ارتفاع: لا يُنمذج احتماء الشوارع وتوجيهها للريح وتسريعها، والساعة الهادئة في الملف هادئة في الموقع كله. وتستعمل حرارة الأسطح تلك الرياح منقولة إلى ارتفاع الخلية بحسب التضاريس التي تختارها.",
          "ظل الشخص نفسه على الأرض غير منمذج: فالأرض تحت الشخص وحوله بحرارة الخلية غير المظللة. والشخص هو الشخص الواقف بالمستويات الستة في الطريقة (جوانبه على محاور النموذج ومركز جسمه على [[1.1 م]])؛ والجلوس والمشي والطفل غير متاحين، والمؤشر يفترض شخصه المرجعي (يمشي بنحو [[4 كم/س]] وملابسه مكيّفة مع حرارة الهواء) لا شخصاً واقفاً بلا حركة في الشمس.",
          "تُقسَّم السماء إلى [[145]] رقعة والمحيط إلى [[290]] اتجاه، تمتد كل رقعة [[12°]] في الارتفاع وبين [[12°]] و[[60°]] في السمت (والغطاء العلوي بعرض [[12°]])؛ فالعنصر الضيق (عمود رفيع، فتحة ضيقة) يُرى رقعةً أو لا يُرى، والخلية التي تأخذها نقطة الإصابة هي الأقرب ضمن [[1.5]] من حجم الخلية، فعند الحافة قد تكون خلية على الوجه المجاور تواجه الشعاع هي أيضاً.",
          "حرارة الهواء لساعة في حدود الموجة الطويلة وفي UTCI هي قيمة الملف لتلك الساعة (نهاية الساعة، وفق اصطلاح الملف) بلا استكمال، بينما يستكملها نموذج الأسطح خطّياً داخل الساعة؛ ومتوسط حرارة الهواء للساعة يختلف عن القيمة المستعملة بنحو نصف تغيّر الساعة.",
          "حرارة هواء الداخل قيمة واحدة لكل المباني ([[25 °م]] افتراضياً): لا يُفرَّق بين مبنى مكيَّف وآخر خالٍ، وتنوب التراكيب الافتراضية (طابوق [[240 مم]]، بلاطة سقف) عن كل سطح لا تكون مادته الطبقة الخارجية لتركيب في المكتبة.",
          "التاج نفاذية ومصدر بعث بحرارة الهواء: وضوء الشمس المبعثر داخل التاج الذي ينير جهته السفلى وأوراقه المشمسة نفسها غير منمذجين.",
          "لم تُقارَن بقياسات في العراق. ولم تُقارَن بعدُ بـ SOLWEIG أو نموذج آخر في الحالة نفسها: والفحوص أدناه حلول مغلقة ومجاميع مستقلة واتجاه التغير المتوقع.",
        ],
        validation: {
          head: ["ما قورن", "مقابل", "الحالات", "أكبر فرق"],
          rows: [
            ["أقرب إصابة لشعاع من نقطة (صندوق وكرة وبلاطة أرض)", "القوة الغاشمة على كل مثلث", "[[2000]] شعاع عشوائي، أصاب منها [[914]]", "[[3.6 × 10⁻¹⁵ م]] (حد الاختبار [[10⁻⁴ م]])"],
            ["أوزان المستويات للاتجاهات الـ[[290]]", "القيمة المضبوطة π لإشعاعية منتظمة", "[[6]] مستويات", "المجاميع تساوي π إلى [[10]] منازل عشرية (والمجاميع غير المقيسة من [[0.991]] إلى [[1.005]] π)"],
            ["شخص داخل حيّز منتظم (صندوق [[8 × 8 × 4 م]] بخلايا [[0.5 م]]): أسود عند [[35 °م]] والهواء [[20 °م]]؛ ورمادي ε [[0.9]] عند [[50 °م]] والهواء [[30 °م]]", "الحل المغلق [[T_mrt = ((ε·σ·Ts⁴ + (1 − ε)·σ·Ta⁴)/σ)^¼ − 273.15]]", "[[2]] حيّزان، [[3]] أشخاص، [[24]] ساعة؛ بلا شعاع غير مطابَق", "ضمن [[0.00005 K]] (حد الاختبار)"],
            ["أرض مستوية مكشوفة ليلاً (الهواء [[28 °م]]، تحت الأحمر للسماء [[380 واط/م²]]، الأرض [[31 °م]]، ε [[0.95]])", "الحل المغلق [[(½·(L_sky + L_ground)/σ)^¼ − 273.15]]", "حالة [[1]]", "ضمن [[0.00005 K]] (حد الاختبار)"],
            ["أرض مكشوفة نهاراً عبر مجموعة العمليات الخلفية (بغداد، 21 تموز، الأرض من [[30]] إلى [[55 °م]])", "مجموع مستقل للرقع السماوية والشمس والأرض على المستويات الستة", "[[24]] ساعة، شخصان", "[[0.00000 K]] (حد الاختبار [[0.001 K]])؛ وT_mrt عند الظهر [[65.1 °م]] والهواء [[45.3 °م]]"],
            ["مكعب [[10 م]] على تربة جافة، بغداد، 21 تموز [[16:00]]، خلايا [[2 م]]، على بعد [[2 م]] من الجدران", "المرجع المكشوف في التشغيل نفسه (لا قياس لهذه الحالة): اتجاه التغير المتوقع وحجمه", "حالة [[1]]؛ بلا شعاع غير مطابَق", "الجهة الغربية المشمسة [[68.4 °م]]، والمكشوف [[61.8]]، والجهة الشرقية المظللة [[43.7]]، والهواء [[43.2]]؛ وUTCI المكشوف [[47.6 °م]]؛ ويشترط الاختبار أن تعلو الغربية المكشوف بـ[[1 K]] على الأقل وأن تنخفض الشرقية عنه بـ[[10 K]] على الأقل وأن يساوي UTCI متعددة الحدود ضمن [[0.0005 °م]] وأن تكون الغربية دافئة ليلاً"],
            ["برج [[10 × 10 × 12 م]] ومرجة عبر اللوح كاملاً (الاستيراد والمواد وخلايا [[1 م]])، والأشخاص على [[1.5 م]] من البرج", "المرجع المكشوف نفسه", "[[4954]] شخصاً، [[832]] خلية جدار", "UTCI عند [[16:00]]: الغرب [[49.1 °م]] (T_mrt [[68.8]])، والمكشوف [[47.6]] ([[61.8]])، والشرق [[43.9]] ([[43.2]])؛ ويشترط الاختبار أن ينخفض الشرق عن المكشوف بأكثر من [[3 K]] وأن تعلو T_mrt الغربية المكشوف"],
            ["تهيئة المباني بـ[[4]] أيام", "[[60]] يوماً", "جدار طابوق [[240 مم]] وبلاطة سقف، [[4]] أيام من السنة، [[24]] ساعة", "[[0.0009 K]] (حد الاختبار [[0.01 K]])"],
            ["جدار غربي من الطابوق، بغداد، من 1 إلى 31 تموز، الداخل مثبَّت عند [[25 °م]]، بإشعاع EnergyPlus الساقط", "EnergyPlus 24.2.0 (الفروق المحددة للتوصيل، DOE-2 جهة الريح وظلها)، حرارة الوجه الخارجي", "[[744]] ساعة", "جذر متوسط مربع الخطأ [[0.169 K]]، والمتوسط [[0.045 K]]، وأسوأ ساعة [[0.76 K]]، وأسوأ قمة يومية [[0.60 K]] (حدود الاختبار [[0.3]] و[[0.15]] و[[0.9 K]])"],
            ["متعددة حدود UTCI ذات الـ[[210]] حداً وحدودها", "pythermalcomfort 4.8.1 (MIT)، متعددة الحدود في كل مكان", "[[4500]] مُدخل تشمل أقصى حالات بغداد", "[[5.4 × 10⁻¹¹ °م]] (حد الاختبار [[0.01]])"],
            ["اختزال الساعة إلى [[7]] معاملات", "التقييم المباشر بالحدود الـ210", "المُدخلات الـ[[4500]] نفسها", "[[1.4 × 10⁻¹¹ °م]] (حد الاختبار [[10⁻⁹]])"],
            ["Ta [[45 °م]]، T_mrt [[75 °م]]، الرياح [[1 م/ث]]، الرطابوقة [[15 %]]", "قيمة Ladybug المرجعية [[52.19 °م]]", "حالة [[1]]", "[[52.1898 °م]]: ضمن [[0.01 °م]] (حد الاختبار)"],
          ],
          note: "بغداد، 21 تموز [[16:00]]، مكعب [[10 م]] على تربة جافة: الشخص على [[2 م]] من الجدار الشرقي المظلل عند T_mrt [[43.7 °م]] مقابل [[61.8 °م]] على الأرض المكشوفة، والشخص على [[2 م]] من الجدار الغربي المشمس عند [[68.4 °م]]؛ والهواء [[43.2 °م]]. ونموذج حرارة الأرض الذي تستعمله موثَّق في قسم حرارة الأرض؛ ونموذج الجدار مفحوص في صف EnergyPlus أعلاه.",
        },
      },
      {
        id: "daylight",
        title: "ضوء النهار: معامل ضوء النهار والإضاءة في لحظة والمقاييس السنوية",
        method:
          "يُحسب ضوء النهار بـ Radiance (Ward & Shakespeare 1998)، وهي البرامج المرفقة بتطبيق سطح المكتب، من هندسة النموذج ومواده. تُوضع الحسّاسات على الأرضية: خلايا الطبقات التي تعلّمها والمتجهة إلى الأعلى (عمودها ضمن نحو [[25°]] من الرأسي)، على شبكة الخلايا المعتادة ([[0.5 م]] افتراضياً)، مرفوعة بارتفاع مستوى العمل ([[0.75 م]] افتراضياً) ومتجهة إلى الأعلى. ويُرسل إلى Radiance كل مثلث في النموذج، من التحليل والسياق. المادة المعتمة تصبح plastic بانعكاسيتها المرئية [[ρ]] (ومعها اللمعان والخشونة إن كانت في المكتبة)؛ والزجاج يصبح glass بنفاذية تعطي النفاذية المرئية [[Tn]] للزجاج عند السقوط العمودي، بصيغة دليل Radiance التي تحسب الانعكاسين على السطحين. وتشترك المواد ذات القيم المتطابقة في معدِّل واحد. والمادة التي لا قيمة موثّقة لها تأخذ القيمة الافتراضية العامة المعلنة، وتسرد النتائج هذه المواد. تقرأ الحسّاسات الإشعاع على وجهها العلوي، والإضاءة [[E = 179 (0.265 R + 0.670 G + 0.065 B)]] لوكس، حيث [[179 lm/W]] الفعالية الضوئية التي يستعملها Radiance للضوء الأبيض. معامل ضوء النهار: لسماء CIE القياسية الملبّدة (Moon & Spencer 1942) سطوع يزداد مع الارتفاع [[γ]] هكذا: [[L(γ) = Lz (1 + 2 sin γ) / 3]]، فيعطي سطحاً أفقياً غير محجوب إضاءة سماء [[10,000 لوكس]] (gensky مع إشعاع منتشر أفقي [[55.866 W/m²]])؛ ومعامل ضوء النهار للحسّاس هو إضاءته مقسومة على ذلك بالنسبة المئوية، أي [[DF = E / 100]]. وتتوهّج الأرض تحت الأفق بالانعكاسية التي تضبطها ([[0.2]] افتراضياً). يعطي الملخص متوسط DF ونسبة مساحة الأرضية التي معاملها [[2 %]] أو أكثر، وكلاهما موزون بمساحة الخلية. الإضاءة في لحظة: سماء CIE صافية مع الشمس أو متوسطة أو ملبّدة (gensky) بموضع الشمس من صيغة NOAA للموقع، أو سماء Perez لكل الأحوال الجوية (Perez et al. 1993، gendaylit) لساعة من ملف الطقس من إشعاعها المباشر العمودي والمنتشر الأفقي، والشمس في منتصف الساعة كما يضعها gendaymtx. وتستعمل الأشعة بلا ذاكرة إضاءة غير مباشرة ([[-aa 0]]) و[[6]] ارتدادات محيطية بـ[[4096]] تقسيماً في الجودة القياسية، و[[8]] و[[16384]] في العالية، فكل حسّاس تقدير مونت كارلو مستقل. ضوء النهار السنوي: طريقة معاملات ضوء النهار مع إعادة الشمس بدقة (Subramaniam 2017). تُقسَّم السماء إلى [[145]] رقعة تريغنزا والأرض ([[146]] مصدراً)؛ ويعطي rcontrib لكل حسّاس ورقعة الإشعاع لكل وحدة سطوع من تلك الرقعة بعد كل الارتدادات (DCtot). ويعطي gendaymtx سطوع كل رقعة في كل ساعة من ملف الطقس (Stot، والشمس موزعة على أقرب الرقع) والشمس وحدها (Sdir). وتُزال الشمس الموزعة على الرقع بمعامل مباشر فقط من تشغيل ثان بأسطح معتمة سوداء وارتداد واحد (DCdir)، وتُعاد بدقة بمصدر شمسي لكل ساعة نهارية في موضعه الحقيقي (SUN، من rcontrib بلا ارتدادات)، مما يحفظ بقع الشمس الحادة على الأرضية ويصحّح التعرض لضوء الشمس. إضاءة الحسّاس s في الساعة h هي [[E(s, h) = 179 Σc wc (DCtot·Stot − DCdir·Sdir + SUN)]]، حيث تجري المجاميع على الرقع p، وc قناة اللون، وwc أوزان الرؤية الضوئية [[0.265]] و[[0.670]] و[[0.065]]. والساعات هي سجلات ملف الطقس (من hh:00 إلى hh+1:00 بالتوقيت المحلي القياسي، والشمس عند hh:30). وتستعمل الأشعة السنوية [[-ab 6 -ad 32768 -lw 1e-6]] في الجودة القياسية ([[-ab 8 -ad 65536 -lw 1e-7]] في العالية)، اختيرت بتكرار التشغيل ليتكرر الضوء الساعي ضمن نحو [[2 %]]، ونحو [[0.5 ث]] من نواة واحدة لكل حسّاس. وتُتتبَّع الحسّاسات على دفعات من [[1,000]]؛ وتُجمع كل دفعة إلى إضاءة ساعية وتُختزل إلى مقاييس كل حسّاس في عامل تحليل، فتبقى النافذة مستجيبة ولا يُحتفظ إلا بالمقاييس، لا بحسّاسات × [[8,760]] ساعة. المقاييس على ساعات الإشغال (افتراضياً كل يوم من [[8:00]] إلى [[18:00]]، [[3,650]] ساعة، كما في IES LM-83): استقلالية ضوء النهار DA هي نسبة ساعات الإشغال التي تبلغ فيها الإضاءة [[300 لوكس]] أو أكثر (Reinhart & Walkenhorst 2001)؛ وDA المستمرة تعطي نصف الاعتماد، وهي متوسط [[min(1, E/300)]] على ساعات الإشغال (Rogers 2006)؛ وإضاءة النهار المفيدة UDI هي نسبة ساعات الإشغال دون [[100 لوكس]] ومن [[100]] إلى [[3000 لوكس]] (المفيدة) وفوق [[3000 لوكس]] (Nabil & Mardaljevic 2005)؛ والاستقلالية المكانية sDA300/50 % هي نسبة مساحة الأرضية (الخلايا موزونة بالمساحة) التي تبلغ فيها DA نسبة [[50 %]] (IES LM-83)؛ والتعرض السنوي لضوء الشمس ASE1000,250 هو نسبة مساحة الأرضية التي تنال [[1000 لوكس]] أو أكثر من ضوء الشمس المباشر دون انعكاسات لأكثر من [[250]] ساعة إشغال (IES LM-83). وتعرض الخريطة أحد المقاييس: DA أو cDA أو نسب UDI الثلاث أو ساعات ASE لكل حسّاس، ويعطي الملخص متوسطاتها الموزونة بالمساحة والمساحتين.",
        sources: ["ward98", "subramaniam17", "moon42", "perez93", "tregenza87", "lm83", "reinhart01", "rogers06", "nabil05", "noaa", "gendaymtx"],
        limits: [
          "قاعدة LM-83 للستائر القابلة للتشغيل لم تُطبَّق بعد: تُعرض الاستقلالية المكانية والستائر مفتوحة طوال السنة، وهذه قراءة أكثر مواتاة لضوء النهار وأقل مواتاة للإبهار. ويحسب ASE الشمس المباشرة دون ستائر كما يقضي LM-83.",
          "المواد رمادية: تُستعمل الانعكاسية والنفاذية المرئيتان فقط لا اللون، والزجاج هو الزجاج الصافي في Radiance (بلا تشتت ولا منحنى زاوي غير نموذج فرينل فيه). وتُعامل الشاشات المثقبة كالشناشيل كمادتها الصلبة. والأثاث والأشخاص وكل ما ليس في النموذج غائب؛ وانعكاسية الجدران والأرضيات هي قيمة المكتبة للمادة المسندة إليها، فراجع المواد قبل قراءة الأرقام.",
          "الحسّاسات نقطة لكل خلية على ارتفاع مستوى العمل؛ والخلية التي يقطعها جدار تحتفظ بنقطة اختبار على الأرضية. ولا تُعثر على الأرضيات التي يتجه عمودها إلى الأسفل (فالغرفة المغلقة المنمذجة بأعمدة خارجية أرضيتها متجهة إلى الأسفل). ويُقبل حتى [[20,000]] حسّاس في الجودة القياسية و[[10,000]] في العالية؛ وتستغرق دورة سنوية بهذا الحجم ساعات.",
          "Radiance طريقة مونت كارلو: يختلف تشغيلان للنموذج نفسه قليلاً. وتتفق الإضاءة الساعية للطريقة السنوية مع تشغيل Radiance لنقطة زمنية للساعة نفسها ضمن [[3]] إلى [[6 %]]؛ وأسوأ حالة الساعة التي تكون فيها الشمس عند حافة نافذة، [[±5 %]]، حيث يكون الفرق أكبر ما يمكن بين الشمس الموزعة والدقيقة. وتتكرر DA السنوية ضمن [[0.6]] نقطة مئوية في التشغيلات المتكررة.",
          "سماء التشغيل السنوي هي سماء Perez المبنية من الإشعاع المباشر والمنتشر للملف مع صيغة الشمس القصيرة في gendaymtx (حتى [[1.1°]] عن NOAA)؛ وتستعمل سماوات CIE للنقطة الزمنية صيغة NOAA. وERA5 سنة نموذجية لا مقيسة، ويحمل إشعاعها المنتشر والمباشر حدود الملف (انظر الطقس).",
          "ساعات الإشغال هي نفسها كل يوم من السنة، بما فيها عطل نهاية الأسبوع والعطل الرسمية، كما يعدّها LM-83؛ غيّرها في «متقدم» لجدول آخر. ومعامل ضوء النهار هنا هو DF العادي لسماء قياسية ملبّدة: ولا تُحسب في هذه اللوحة مستويات EN 17037 المستهدفة ولا وسيطها على مستوى المرجع.",
        ],
        validation: {
          head: ["ما الذي قورن", "مقارنةً بـ", "عدد الحالات", "أكبر فرق"],
          rows: [
            ["DF لحسّاس أفقي مفتوح؛ ولحسّاس رأسي مفتوح فوق أرض سوداء", "[[100 %]]؛ وVSC [[39.6 %]] في BRE 209", "[[2]]", "[[0.17]] و[[0.09]] نقطة مئوية (حدّا الاختبار [[0.5]] و[[0.3]])"],
            ["DF تحت فتحة سقف غير مركزية في صندوق أسود، بزاوية شمال [[0°]] و[[37°]]", "تكامل عددي لسماء CIE الملبّدة عبر الفتحة", "[[2]]", "[[0.4 %]] (حد الاختبار [[3 %]])"],
            ["DF خلف عائق طويل بزاوية [[25°]] أمام نافذة رأسية", "تكامل عددي للسماء نفسها ([[27.3 %]])", "[[1]]", "[[0.21]] نقطة مئوية (حد الاختبار [[0.3]])"],
            ["الإضاءة الساعية للطريقة السنوية، غرفة [[6 × 5 × 3 م]] بنافذة جنوبية، بغداد: ظهر شتوي وظهر صيفي وأكثر ساعة تلبّداً", "تشغيل Radiance لنقطة زمنية (gendaylit وrtrace) للساعة والحسّاسات نفسها", "[[3]] حسّاسات × [[3]] ساعات", "[[3]] إلى [[6 %]]؛ و[[±5 %]] في ساعة الشتاء حيث الشمس عند حافة النافذة (حدّا الاختبار [[8 %]] و[[15 %]])"],
            ["DA وUDI وASE في تشغيلات سنوية متكررة، [[100]] حسّاس", "التشغيل نفسه مكرراً", "تكرارات", "DA ضمن [[0.6]] نقطة، وUDI ضمن [[1.6]] نقطة، وساعات ASE متطابقة"],
            ["DA وcDA وUDI وsDA وASE على سلاسل ساعية مصطنعة", "عدّ يدوي", "حسّاسان", "مطابقة تامة"],
          ],
          note: "تقارن هذه استعمال نور لـ Radiance بقيم تحليلية وبـ Radiance نفسه؛ وتُفحص المقاييس بالعدّ اليدوي. وقورن معامل ضوء النهار في اللوحة داخل غرفة بسيطة بالاستدعاء نفسه لـ Radiance من دون اللوحة. ولم تُقارن النتائج بإضاءة مقيسة ولا بنتائج برنامج آخر على مبنى حقيقي.",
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
          "النموذج التكيّفي في EN 16798-1 غير متاح. والراحة الخارجية (UTCI) تحليل منفصل: انظر الراحة الحرارية في الخارج (U1).",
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
        sources: ["era5", "iso15927", "cosgrove03", "iso2533", "boe07", "isdlite", "wmo40", "erbs82", "engerer2", "dirint"],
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
