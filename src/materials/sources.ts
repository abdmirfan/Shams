/**
 * Sources of the material library. Citations stay in their original
 * language and Latin script (as on the Methods page). `access` says how the
 * table was read when the library was built, so the verification pass knows
 * what still has to be checked against the printed source.
 */
import type { SourceEntry } from "./types";

export const MATERIAL_SOURCES: Record<string, SourceEntry> = {
  iso10456: {
    citation: "ISO 10456:2007. Building materials and products — Hygrothermal properties — Tabulated design values and procedures for determining declared and design thermal values. Table 3 (design thermal values for materials in general building applications).",
    access: "Rows for stone, concrete, metals, timber, asphalt and bitumen read in the reproduction of BCA Malta (2025), Technical Document F Part 1, Appendix B (rows marked EN ISO 10456:2007 / EN 12524). Other rows (plasters, soils, water, glass, ceramics) and all μ values cited from the standard; to be checked against the printed table.",
  },
  maltaTDF: {
    citation: "Building and Construction Authority, Malta (2025). Technical Document F, Part 1: Dwellings — Minimum energy performance requirements and building envelope. Appendix B, material property tables.",
    url: "https://bca.gov.mt/wp-content/uploads/2025/02/Technical-Document-F-Part-1.pdf",
    access: "Read online (Appendix B, rows with their stated source).",
  },
  ashrae2005: {
    citation: "ASHRAE (2005). Handbook — Fundamentals, ch. 25, Table 4: Building and insulating materials, design values (the same data are in the 2021 edition, ch. 26, Table 1); ch. 30, Table 19 (materials of the RTS example constructions).",
    url: "https://github.com/NREL/EnergyPlus/blob/develop/datasets/ASHRAE_2005_HOF_Materials.idf",
    access: "Read in the EnergyPlus dataset ASHRAE_2005_HOF_Materials.idf (U.S. DOE, BSD-3), which transcribes these two tables in SI units; the handbook itself was not opened.",
  },
  aldoury2021: {
    citation: "Al-Doury, M.A., Hasan, A.A., Mohammed, R.K., Al-Jawad, R.H. (2021). Thermal conductivity of building materials in Iraq. Tikrit Journal of Engineering Sciences 28(4): 37–49. doi:10.25130/tjes.28.4.4 (hot-wire measurements of Iraqi materials; hot-plate check for concrete, brick, marble and tile).",
    url: "https://pdfs.semanticscholar.org/7f9d/ff6da17cb6f33fc439bae16d26124b8aff96.pdf",
    access: "Read online (Tables 1, 3 and 4).",
  },
  ornl2001: {
    citation: "Oak Ridge National Laboratory (2001). Steady state thermal performance of concrete masonry walls (whole-wall R-value analysis of 12-inch two-core units).",
    url: "https://corpora.tika.apache.org/base/docs/govdocs1/107/107628.html",
    access: "Read online (Figures 4 and 7).",
  },
  en1745: {
    citation: "EN 1745:2012. Masonry and masonry products — Methods for determining thermal properties. Annex A, Table A.1 (water vapour diffusion factor of clay masonry units).",
    access: "Cited; to be checked against the printed table.",
  },
  iso6946: {
    citation: "ISO 6946:2017. Building components and building elements — Thermal resistance and thermal transmittance — Calculation methods. Section 6.7 (combined method for inhomogeneous layers) and Table 7 (conventional surface resistances: Rsi 0.10 / 0.13 / 0.17 m²K/W for heat flow up / horizontal / down, Rse 0.04).",
    access: "Method and Table 7 values cited; to be checked against the printed standard.",
  },
  en673: {
    citation: "EN 673:2011. Glass in building — Determination of thermal transmittance (U value) — Calculation method (vertical glazing, 15 K across the unit, mean temperature 283 K, he = 25 W/m²K, hi = 3.6 + 4.4 ε/0.837 W/m²K).",
    access: "Method cited; implemented in src/materials/glazing.ts and tested against hand calculations.",
  },
  en410: {
    citation: "EN 410:2011. Glass in building — Determination of luminous and solar characteristics of glazing (multiple reflections between panes; secondary heat transfer with he = 23, hi = 8 W/m²K).",
    access: "Method cited; implemented in src/materials/glazing.ts.",
  },
  igdb: {
    citation: "Lawrence Berkeley National Laboratory, WINDOW / International Glazing Database glass layers CLEAR 6MM, BRONZE 6MM, GREEN 6MM and LoE CLEAR 6MM, as distributed in the EnergyPlus WindowGlassMaterials dataset and in OpenStudio Standards ashrae_90_1.materials.json (BSD-3 data).",
    url: "https://github.com/NREL/openstudio-standards/blob/master/lib/openstudio-standards/standards/ashrae_90_1/data/ashrae_90_1.materials.json",
    access: "Read in the OpenStudio Standards data file.",
  },
  pomerantz: {
    citation: "Pomerantz, M., Akbari, H., Chang, S.-C., Levinson, R., Pon, B. Examples of cooler reflective streets for urban heat-island mitigation: Portland cement concrete and chip seals. Lawrence Berkeley National Laboratory report LBNL-49283.",
    url: "https://eta-publications.lbl.gov/sites/default/files/lbnl-49283.pdf",
    access: "Read online (p. 2, p. 6, p. 11).",
  },
  levinson2002: {
    citation: "Levinson, R., Akbari, H. (2002). Effects of composition and exposure on the solar reflectance of portland cement concrete. Cement and Concrete Research 32: 1679–1698. doi:10.1016/S0008-8846(02)00835-9",
    url: "https://digital.library.unt.edu/ark:/67531/metadc737346/m2/1/high_res_d/820773.pdf",
    access: "Read online (report version: Section 3.2, Figure 10, Appendix B).",
  },
  kaloush2008: {
    citation: "Kaloush, K.E., Carlson, J.D., Golden, J.S., Phelan, P.E. (2008). The thermal and radiative characteristics of concrete pavements in mitigating urban heat island effects. Portland Cement Association, R&D Serial No. 2969.",
    url: "https://www.greenconcrete.info/downloads/7_ConcreteHIRISN2969.pdf",
    access: "Read online (Table 3, p. 19: published and measured emissivity).",
  },
  oke1987: {
    citation: "Oke, T.R. (1987). Boundary Layer Climates, 2nd ed. Methuen / Routledge. Table 1.1 (radiative properties of natural materials) and the table of radiative properties of typical urban materials.",
    access: "Urban rows (concrete, asphalt, tile, brick, stone, glass, grass) read in the reproduction 'The energy budget of the urban surface: two locations in Dublin', Table 1, 'modified from Oke 1987' (MURAL eprint 5602, Maynooth University); natural-surface rows (soil, water) cited from Table 1.1; table numbers and pages to be checked against the book.",
  },
  heisler2010: {
    citation: "Heisler, G.M., Brazel, A.J. (2010). The urban physical environment: temperature and urban heat islands. In: Urban Ecosystem Ecology, Agronomy Monograph 55, ch. 2. Table 2-3 (thermal properties of typical urban interface materials, from Goward 1981).",
    url: "https://www.nrs.fs.usda.gov/pubs/jrnl/2010/nrs_2010_heisler_001rv.pdf",
    access: "Read online (Table 2-3).",
  },
  robertson1988: {
    citation: "Robertson, E.C. (1988). Thermal properties of rocks. U.S. Geological Survey Open-File Report 88-441 (Figure 14, p. 30: gypsum 3.15 mcal/cm·s·°C = 1.32 W/m·K at zero porosity, air in pores).",
    url: "https://pubs.usgs.gov/of/1988/0441/report.pdf",
    access: "Read online (Figure 14).",
  },
  hbrad: {
    citation: "Ladybug Tools. honeybee-radiance default modifier library (honeybee_radiance/lib/modifiers.py): generic_wall_exterior_side_0.35, generic_ceiling_exterior_side_0.35, generic_floor_0.20, generic_wall_0.50, generic_ceiling_0.80, generic_context_0.20, generic_exterior_window_vis_0.64 (plastic modifiers with specularity 0 and roughness 0). Values read as data only; no code is used.",
    url: "https://github.com/ladybug-tools/honeybee-radiance/blob/master/honeybee_radiance/lib/modifiers.py",
    access: "Read in the source file.",
  },
  eplusIO: {
    citation: "U.S. Department of Energy. EnergyPlus Input Output Reference, Material object: defaults Thermal Absorptance 0.9, Solar Absorptance 0.7, Visible Absorptance 0.7.",
    access: "Cited (well-known defaults, also present in OpenStudio Standards generic materials).",
  },
  mosulGeology: {
    citation: "Geological description of 'Mosul marble' (Iraqi farsh / marmar): a gypsum alabaster (calcium sulphate dihydrate) of the Fatha (Lower Fars) Formation.",
    access: "Identification only; to be confirmed with an Iraqi geological source (e.g. Jassim & Goff 2006, Geology of Iraq).",
  },
};
