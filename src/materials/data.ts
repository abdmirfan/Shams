/**
 * The Noor material library, version LIBRARY_VERSION.
 *
 * Every value names its primary source and where in it (table / figure /
 * page). Values that could not be traced to a primary source are listed in
 * `unsourced` and are not shipped (accessors fall back to the stated generic
 * default and say so). Glazing VT / SHGC / U are derived by glazing.ts from
 * the IGDB layers (see library.ts); they are not typed in here.
 *
 * Changing any value: bump LIBRARY_VERSION (projects and exports record it).
 */
import { IGDB } from "./glazing";
import { AIR_GAP } from "./uvalue";
import type { Construction, Material, PropertyKey, PropertyValue, SourceRef, ValueStatus } from "./types";

export const LIBRARY_VERSION = "2026.12-m1.3";

const v = (value: number, status: ValueStatus, sources: [string, string][], note?: string): PropertyValue => ({
  value, status, sources: sources.map(([id, where]): SourceRef => ({ id, where })), ...(note ? { note } : {}),
});

/** Radiance "plastic" with no specular part, as Honeybee's generic modifiers (no measured specularity found for mineral finishes). */
const MATTE = {
  specularity: v(0, "convention", [["hbrad", "generic plastic modifiers (specularity 0)"]], "No measured specularity was found for this finish; matte plastic as Honeybee's generic materials."),
  roughness: v(0, "convention", [["hbrad", "generic plastic modifiers (roughness 0)"]]),
};

// ---------------------------------------------------------------- shared optical values

const BRICK_SOLABS = v(0.57, "checked", [["kotthaus2014", "Table C.1, B014: ceramic (clay) brick, yellow/grey, weathered, dusty, albedo 0.43"], ["oke1987", "urban materials table: brick albedo 0.20–0.40"]],
  "Measured clay bricks (Kotthaus et al. Table C.1): red 0.31–0.35, light red new 0.43, yellow/grey weathered and dusty 0.43; Oke's handbook range 0.20–0.40 is dominated by red brick. Iraqi tabouk is a light buff (yellow) brick that weathers and collects dust, so the measured yellow, weathered, dusty brick is the closest analogue: albedo 0.43, absorptance 0.57 (verification m1.1; was 0.65 from the Oke range). No measurement of Iraqi brick reflectance was found.");
const BRICK_EMIS = v(0.93, "checked", [["cibseC", "Table 3.7: brick 0.93 (normal)"], ["kaloush2008", "Table 3, p. 19: brick, field measurement 0.94"], ["kotthaus2014", "Table C.1: unpainted clay bricks 0.91–0.96"]],
  "Near-normal values: CIBSE 0.93, Kaloush et al. field 0.94, Kotthaus et al. 0.91–0.96, Oke 0.90–0.92; Barreira et al. (emissometer, hemispherical) 0.88. The handbook value 0.93 sits inside the measured range. (m1.1: the earlier citation of Kaloush's 'published 0.93' was a camera maker's list, now replaced by primary sources; value unchanged.)");
const CONCRETE_SOLABS = v(0.65, "checked", [["levinson2002", "Fig. 10: grey-cement concrete, mature, unexposed, all mixes mean albedo 0.35"]],
  "Grey-cement concrete albedo: 0.35 (Levinson & Akbari, mean of mature unexposed grey mixes; all mixes of both cements 0.19–0.77); Kotthaus et al. measured grey concrete 0.21–0.42; Oke 0.10–0.35. Walls are not abraded like pavements, so the unexposed grey-cement mean is used (absorptance 0.65).");
const CONCRETE_EMIS = v(0.93, "checked", [["kotthaus2014", "Table C.1: concrete 0.92 (new) to 0.95 (weathered); cement 0.91–0.95"], ["kaloush2008", "Table 3, p. 19: concrete, field measurements 0.90–0.98"]],
  "Measured: Kotthaus et al. 0.91–0.95, Kaloush et al. 0.90–0.98; Oke's handbook range 0.71–0.90 includes smooth and painted finishes. 0.93 lies inside both measured ranges for plain grey concrete. (m1.1: re-sourced to measurements; value unchanged.)");
const STONE_SOLABS = v(0.52, "checked", [["kotthaus2014", "Table C.1: light-coloured stones on buildings, albedo 0.40–0.68 (median 0.48)"], ["oke1987", "urban materials table: stone albedo 0.20–0.35"]],
  "Measured light stones (Kotthaus et al.): beige sandstone 0.40, light grey sandstone 0.46, white/black granite 0.48, weathered granite 0.54, beige limestone 0.68; dark stones 0.20–0.26. Oke's older handbook range 0.20–0.35 mixes dark stones. Iraqi limestone and marble cladding is light (cream to grey) but dusty, so the median of the measured light stones (0.48) is used, not the single clean beige limestone: absorptance 0.52 (verification m1.1; was 0.65). No measurement of Iraqi stone reflectance was found.");
const STONE_EMIS = v(0.93, "checked", [["kotthaus2014", "Table C.1, S004: limestone, beige, used, 0.93"]],
  "Measured: limestones 0.93 (beige) and 0.94 (grey), sandstones 0.90–0.93, granites 0.89–0.93 (Kotthaus et al., 8–14 µm); Barreira et al. limestone 0.87 by emissometer (hemispherical; their brick reads 0.88 on the same instrument, so stone ≈ brick); Oke 0.85–0.95. The beige limestone, the closest analogue of Iraqi cream limestone and measured on the same basis as the library's brick and concrete values, is used. Marble is the same mineral (calcite). (m1.1: was 0.90, the centre of Oke's range.)");
const CEMENT_OPTICS = {
  solAbs: v(0.71, "checked", [["kotthaus2014", "Table C.1, C001/C003/C005: cement, grey, weathered, albedo 0.29 / 0.23 / 0.41"]],
    "Median of the three weathered grey cement surfaces (albedo 0.29, absorptance 0.71); grey-cement concrete is 0.35 (Levinson & Akbari). Unpainted grey cement render and mortar as laid in Iraq. A painted render takes the paint's value (enter a custom material)."),
  emissivity: v(0.93, "checked", [["cibseC", "Table 3.7: mortar 0.93"], ["barreira2021", "Table 7: mortar 0.93 (emissometer)"], ["kotthaus2014", "Table C.1: cement 0.91–0.95"]],
    "All three sources agree (0.91–0.95)."),
};
const VAPOUR_TIGHT = "Metals and glass are vapour-tight (μ practically infinite in ISO 10456); no number is stored.";

// ---------------------------------------------------------------- thermal building blocks

const CEMENT_SAND = {
  conductivity: v(1.0, "cited", [["iso10456", "Table 3, plasters: cement, sand, 1800 kg/m³"]],
    "Iraqi measurements (Al-Doury et al. 2021, Table 1): 1.2 W/m·K for a rich 1:1 mix at 2070 kg/m³, falling to 0.75 for the leanest mix; the 3:1 mix reads 0.99 in Table 1 but 1.14 in Table 2 of the same paper. ASHRAE 2005 cement/lime mortar and stucco: 0.97 at 1600, 1.4 at 1920 kg/m³. The ISO design value is used: it sits inside the Iraqi range for the usual site mixes."),
  density: v(1800, "cited", [["iso10456", "Table 3, plasters: cement, sand"]]),
  specificHeat: v(1000, "cited", [["iso10456", "Table 3, plasters"]]),
  mu: v(10, "cited", [["iso10456", "Table 3, plasters: μ 10 (dry cup) / 6 (wet cup)"]], "Dry-cup value: Iraqi indoor and outdoor air is dry most of the year."),
};
const BRICK_CP = v(790, "checked", [["ashrae2005", "ch. 25 Table 4: brick, fired clay (790 J/kg·K at every density)"]],
  "ISO 10456 does not tabulate clay masonry (EN 1745 uses 1000 J/kg·K for clay units). ASHRAE's 790 is the value read directly.");
const BRICK_MU = v(10, "checked", [["din4108", "Tabelle 1, row 4.1.2: Vollziegel (solid clay brick) μ 5/10"], ["en1745", "Table A.1: clay masonry units, μ 5/10"]], "5–10 in both standards; the higher value is kept, as is usual for design.");
const PLAIN_CONCRETE = {
  conductivity: v(1.95, "checked", [["ashrae2005", "ch. 25 Table 4: concrete, sand and gravel or stone aggregate, 2240 kg/m³"]],
    "ISO 10456 (unreinforced): 1.65 at 2200, 2.0 at 2400 kg/m³. Iraqi measurements disagree: Al-Doury et al. (2021, Table 1, 4:2:1 mix) adopted 1.49 at 2300 kg/m³ from a hot plate after their hot-wire reading (2.78) came out about 80 % above published values; the earlier Iraqi studies they list (Table 2) give 2.0 at 2250 (Naser) and 2.03 at 2300 kg/m³ (Al-Taie). ASHRAE's sand-and-gravel row is chosen: Iraqi concrete uses river sand and gravel, it agrees with two of the three Iraqi studies, and in-service moisture raises λ above a dry laboratory sample."),
  density: v(2240, "checked", [["ashrae2005", "ch. 25 Table 4: concrete, sand and gravel aggregate"]]),
  specificHeat: v(900, "checked", [["ashrae2005", "ch. 25 Table 4: concrete, sand and gravel aggregate"]], "ISO 10456 uses 1000 J/kg·K for all concretes."),
  mu: v(120, "cited", [["iso10456", "Table 3, concrete 2200 kg/m³: μ 120 (dry) / 70 (wet)"]]),
};
const HARDWOOD = {
  conductivity: v(0.18, "checked", [["iso10456", "Table 3, timber 700 kg/m³ (read in BCA Malta TD-F App. B)"]]),
  density: v(700, "checked", [["iso10456", "Table 3, timber 700 kg/m³"]], "Typical of the hardwoods used for Iraqi joinery and shanasheel; ASHRAE 2005 hardwoods 640–700 kg/m³ at 0.16–0.17 W/m·K agree."),
  specificHeat: v(1600, "checked", [["iso10456", "Table 3, timber"]]),
  mu: v(200, "cited", [["iso10456", "Table 3, timber 700 kg/m³: μ 200 (dry) / 50 (wet)"]]),
  emissivity: v(0.94, "checked", [["cibseC", "Table C3.7: wood (beech) 0.94, normal emissivity (read in the IES VE reproduction of the table, Table 23; the printed Guide was not opened)"]], "The table's row is 'Wood (beech)'; it is used for hardwood and softwood alike. Normal emissivity, the basis of the whole library; for long-wave exchange the table's hemispherical/normal ratio (0.98 rough, 0.95 smooth) gives about 0.89–0.92."),
};
const DRY_SOIL = {
  conductivity: v(0.25, "checked", [["aldoury2021", "Table 1: soil (fill, 'tahwir'), 0.05–0.15 m"]], "Goward (1981) via Heisler & Brazel Table 2-3: dry soil 0.25 W/m·K at 1600 kg/m³ (agrees). Moist soil conducts several times more (ISO 10456 clay/silt 1.5)."),
  density: v(1450, "checked", [["aldoury2021", "Table 1: soil fill"]]),
  specificHeat: v(800, "checked", [["heisler2010", "Table 2-3: soil (dry) 0.80 kJ/kg·K"]]),
  mu: v(50, "cited", [["iso10456", "Table 3, soils: μ 50/50"]]),
};

// ---------------------------------------------------------------- materials

const OPAQUE: Material[] = [
  {
    id: "brick-solid", category: "masonry",
    names: { en: "Fired clay brick, solid (tabouk)", ar: "طابوق طيني محروق مصمت" },
    note: "Iraqi solid fired-clay brick (light buff), as laid in walls and jack arches.",
    props: {
      conductivity: v(0.54, "checked", [["aldoury2021", "Table 1: solid brick (mean of Iraqi samples)"]],
        "Six Iraqi sites (Table 3): 0.456–0.68 W/m·K at 1100–1550 kg/m³. ASHRAE 2005 fired clay 1440–1600 kg/m³: 0.57–0.675. The Iraqi mean is used (local clay and firing)."),
      density: v(1460, "checked", [["aldoury2021", "Table 1: solid brick"]]),
      specificHeat: BRICK_CP, mu: BRICK_MU, solAbs: BRICK_SOLABS, emissivity: BRICK_EMIS, ...MATTE,
    },
    unsourced: ["visRefl"],
  },
  {
    id: "brick-perforated", category: "masonry",
    names: { en: "Fired clay brick, perforated", ar: "طابوق مثقّب" },
    note: "Equivalent conductivity of the whole perforated unit (holes included).",
    props: {
      conductivity: v(0.33, "checked", [["aldoury2021", "Table 4: perforated brick, ten Iraqi sites, 0.29–0.385"]],
        "Median of Table 4 (0.29–0.385 W/m·K). Table 1's unit conductance for a 240 mm unit, 1.37 W/m²K, gives the same 0.33 W/m·K. The authors computed these with the combined method (solid parts measured, holes as air spaces)."),
      density: v(1200, "checked", [["aldoury2021", "Table 1: perforated brick (gross density)"]]),
      specificHeat: BRICK_CP, mu: BRICK_MU, solAbs: BRICK_SOLABS, emissivity: BRICK_EMIS, ...MATTE,
    },
    unsourced: ["visRefl"],
  },
  {
    id: "brick-farshi", category: "finish",
    names: { en: "Brick floor/roof tile (farshi)", ar: "طابوق فرشي" },
    props: {
      conductivity: v(0.49, "checked", [["aldoury2021", "Table 1: farshi brick, 50 mm"]]),
      density: v(1350, "checked", [["aldoury2021", "Table 1: farshi brick"]]),
      specificHeat: BRICK_CP, mu: BRICK_MU, solAbs: BRICK_SOLABS, emissivity: BRICK_EMIS, ...MATTE,
    },
    unsourced: ["visRefl"],
  },
  {
    id: "mortar-cement", category: "masonry",
    names: { en: "Cement–sand mortar / screed", ar: "مونة إسمنتية / سكريد" },
    props: { ...CEMENT_SAND, ...CEMENT_OPTICS, ...MATTE },
    unsourced: ["visRefl"],
  },
  {
    id: "block-hollow-200", category: "masonry",
    names: { en: "Hollow concrete block, 200 mm", ar: "بلوك كونكريتي مجوّف ٢٠ سم" },
    note: "Equivalent conductivity of the hollow unit (cores included); use it only with its own thickness.",
    props: {
      conductivity: v(0.81, "checked", [["maltaTDF", "App. B, walls: hollow concrete block 230 mm single thickness, 1164 kg/m³, λ 0.81 (source SBEM-mt)"]],
        "Sources disagree strongly. Al-Doury et al. (Table 1) give 1.4 W/m²K for a 200 mm Iraqi hollow block (λeq 0.28, R 0.71–0.72 m²K/W), about three times the resistance of comparable dense hollow blocks elsewhere: ASHRAE 2005 200 mm concrete block (sand and gravel, 2–3 cores) about 0.18 m²K/W, ORNL (2001) about 0.27 m²K/W for an uninsulated 300 mm two-core unit, Malta's table 0.22 m²K/W (150 mm) and 0.28 m²K/W (230 mm). The Malta 230 mm single-web row (R 0.25 m²K/W at 200 mm) is used as the closest tabulated dense hollow block; it lies between ASHRAE and ORNL (about 35 % more resistance than ASHRAE). The double-web row (λ 0.86 at 1345 kg/m³, nearer the Iraqi 1440 kg/m³) differs by 6 %. The Iraqi figure needs a second Iraqi measurement before it can be preferred."),
      density: v(1164, "checked", [["maltaTDF", "App. B: hollow concrete block 230 mm (gross density)"]], "Al-Doury et al.: 1440 kg/m³ for the Iraqi 200 mm block."),
      specificHeat: v(1000, "checked", [["maltaTDF", "App. B: hollow concrete block"]]),
      solAbs: CONCRETE_SOLABS, emissivity: CONCRETE_EMIS, ...MATTE,
    },
    unsourced: ["visRefl", "mu"],
  },
  {
    id: "block-solid", category: "masonry",
    names: { en: "Solid concrete block", ar: "بلوك كونكريتي مصمت" },
    props: {
      conductivity: v(1.2, "checked", [["aldoury2021", "Table 2, 'this study': concrete blocks (كتل خرسانية), 1520 kg/m³, 1.2 W/m·K"]],
        "The paper does not say whether the blocks were solid or hollow. For the same 'concrete blocks' row it lists CIBSE 0.51 at 1400 and ASHRAE 0.53 at 1490 kg/m³; 1.2 W/m·K is typical of the dense block concrete itself (ISO 10456: 1.35 at 2000 kg/m³), so the 1520 kg/m³ may be a gross density of hollow units. Kept as the only Iraqi value; to be confirmed by a measurement of a solid Iraqi block."),
      density: v(1520, "checked", [["aldoury2021", "Table 2, 'this study': concrete blocks"]], "See the conductivity note: a solid dense-aggregate block is more likely 1900–2100 kg/m³."),
      specificHeat: v(920, "checked", [["ashrae2005", "ch. 25 Table 4: concrete block, sand and gravel aggregate"]]),
      solAbs: CONCRETE_SOLABS, emissivity: CONCRETE_EMIS, ...MATTE,
    },
    unsourced: ["visRefl", "mu"],
  },
  {
    id: "concrete-plain", category: "concrete",
    names: { en: "Poured concrete, plain", ar: "خرسانة عادية (كونكريت)" },
    props: { ...PLAIN_CONCRETE, solAbs: CONCRETE_SOLABS, emissivity: CONCRETE_EMIS, ...MATTE },
    unsourced: ["visRefl"],
  },
  {
    id: "concrete-reinforced", category: "concrete",
    names: { en: "Reinforced concrete (1 % steel)", ar: "خرسانة مسلّحة" },
    note: "Roof and floor slabs, columns and beams.",
    props: {
      conductivity: v(2.3, "checked", [["iso10456", "Table 3, reinforced concrete with 1 % steel, 2300 kg/m³ (read in BCA Malta TD-F App. B, EN 12524 row)"]],
        "2 % steel: 2.5 W/m·K at 2400 kg/m³. Iraqi slabs are typically about 1 % steel."),
      density: v(2300, "checked", [["iso10456", "Table 3, reinforced concrete 1 % steel"]]),
      specificHeat: v(1000, "checked", [["iso10456", "Table 3, concrete"]]),
      mu: v(130, "cited", [["iso10456", "Table 3, reinforced concrete: μ 130 (dry) / 80 (wet)"]]),
      solAbs: CONCRETE_SOLABS, emissivity: CONCRETE_EMIS, ...MATTE,
    },
    unsourced: ["visRefl"],
  },
  {
    id: "plaster-juss", category: "plaster",
    names: { en: "Juss (gypsum) plaster", ar: "بياض جص" },
    props: {
      conductivity: v(0.36, "checked", [["aldoury2021", "Table 1: ordinary gypsum plaster (juss), 980 kg/m³"]],
        "'Technical' juss: 0.57 at 1200 kg/m³ (same table). ISO 10456 gypsum plastering 1000 kg/m³: 0.40. Ordinary site juss is the common interior finish."),
      density: v(980, "checked", [["aldoury2021", "Table 1: ordinary gypsum plaster"]]),
      specificHeat: v(1000, "cited", [["iso10456", "Table 3, gypsum plastering"]]),
      mu: v(10, "cited", [["iso10456", "Table 3, gypsum plastering: μ 10 (dry) / 6 (wet)"]]),
      ...MATTE,
    },
    unsourced: ["visRefl", "solAbs", "emissivity"],
  },
  {
    id: "plaster-cement", category: "plaster",
    names: { en: "Cement plaster / render", ar: "لبخ إسمنتي" },
    props: { ...CEMENT_SAND, ...CEMENT_OPTICS, ...MATTE },
    unsourced: ["visRefl"],
  },
  {
    id: "limestone-helan", category: "stone",
    names: { en: "Limestone (Helan)", ar: "حجر الحلان" },
    props: {
      conductivity: v(1.13, "checked", [["aldoury2021", "Table 1: Helan limestone"]], "ISO 10456 soft limestone, 1800 kg/m³: 1.1 W/m·K (agrees)."),
      density: v(1680, "checked", [["aldoury2021", "Table 1: Helan limestone"]]),
      specificHeat: v(1000, "checked", [["iso10456", "Table 3, natural stone"]]),
      mu: v(40, "cited", [["iso10456", "Table 3, limestone soft: μ 40 (dry) / 25 (wet)"]]),
      solAbs: STONE_SOLABS, emissivity: STONE_EMIS, ...MATTE,
    },
    unsourced: ["visRefl"],
  },
  {
    id: "limestone-hard", category: "stone",
    names: { en: "Hard limestone cladding", ar: "تكسية حجر جيري صلد" },
    props: {
      conductivity: v(1.7, "checked", [["iso10456", "Table 3, limestone hard, 2200 kg/m³ (read in BCA Malta TD-F App. B)"]]),
      density: v(2200, "checked", [["iso10456", "Table 3, limestone hard"]]),
      specificHeat: v(1000, "checked", [["iso10456", "Table 3, natural stone"]]),
      mu: v(200, "cited", [["iso10456", "Table 3, limestone hard: μ 200 (dry) / 150 (wet)"]]),
      solAbs: STONE_SOLABS, emissivity: STONE_EMIS, ...MATTE,
    },
    unsourced: ["visRefl"],
  },
  {
    id: "marble", category: "stone",
    names: { en: "Marble (Iraqi)", ar: "رخام عراقي" },
    props: {
      conductivity: v(2.5, "checked", [["aldoury2021", "Table 1: Salah al-Din 2.53, Qala'at Dizeh 2.5, Sayed Sadiq 2.4 W/m·K"]],
        "ISO 10456 marble, 2800 kg/m³: 3.5 W/m·K. The Iraqi measured marbles are used."),
      density: v(2700, "checked", [["aldoury2021", "Table 1: Iraqi marbles 2650–2700 kg/m³"]]),
      specificHeat: v(1000, "checked", [["iso10456", "Table 3, natural stone (marble)"]]),
      mu: v(10000, "cited", [["iso10456", "Table 3, marble: μ 10000"]]),
      solAbs: STONE_SOLABS, emissivity: STONE_EMIS, ...MATTE,
    },
    unsourced: ["visRefl"],
  },
  {
    id: "marble-mosul", category: "stone",
    names: { en: "Mosul marble (gypsum alabaster)", ar: "مرمر موصلي (فرش)" },
    note: "Mosul marble is a gypsum alabaster, not a true marble (identification to be confirmed with an Iraqi geological source). Conductivity and density are those of dense gypsum; specific heat and μ could not be sourced.",
    props: {
      conductivity: v(1.32, "checked", [["robertson1988", "Fig. 14, p. 30: gypsum, zero porosity, air in pores"]],
        "No measurement of the building stone itself was found. ISO 10456 'gypsum' rows (0.18–0.56 W/m·K) are for gypsum products, not the dense stone."),
      density: v(2320, "checked", [["hom", "Gypsum: D(meas.) 2.317 g/cm³"]],
        "Mineral density of gypsum; alabaster is a dense, nearly pure gypsum rock, and the conductivity above is likewise the zero-porosity value."),
      solAbs: STONE_SOLABS,
      emissivity: v(0.90, "checked", [["oke1987", "urban materials table: stone 0.85–0.95"]],
        "No emissivity measurement of gypsum rock was found. Gypsum's sulphate band lowers the 8–14 µm emissivity compared with calcite stones (Barreira et al. measured a gypsum product at 0.79, hemispherical), so the limestone value (0.93) is not used; Oke's generic stone value 0.90 is kept and flagged."),
      ...MATTE,
    },
    unsourced: ["visRefl", "specificHeat", "mu"],
  },
  {
    id: "terrazzo", category: "finish",
    names: { en: "Terrazzo / mosaic tile", ar: "كاشي موزائيك (ترازو)" },
    props: {
      conductivity: v(2.02, "checked", [["aldoury2021", "Table 2, 'this study': mosaic tile (كاشي موزائيك), 2230 kg/m³, 2.02 W/m·K"], ["maltaTDF", "App. B, tiles: terrazzo TZ01 (DOE-2/ASHRAE), λ 2.0 at 2243 kg/m³"]],
        "The Iraqi paper gives two values for the same 2230 kg/m³ tile: 0.93 (Table 1) and 2.02 W/m·K (Table 2). 0.93 is below the paper's own cement mortar (0.99–1.2), which a cement tile full of marble chips (marble 2.5) cannot be, so the Table 2 value is used; it agrees with DOE-2/ASHRAE terrazzo (2.0 at 2243; ASHRAE 2005 F18: 1.8 at 2560 kg/m³). CIBSE (in the same Table 2): 1.1 at 2100 kg/m³. (m1.1: was 0.93.)"),
      density: v(2230, "checked", [["aldoury2021", "Tables 1 and 2: mosaic tile"]]),
      specificHeat: v(790, "checked", [["ashrae2005", "ch. 30 Table 19: F18 terrazzo"]]),
      ...MATTE,
    },
    unsourced: ["visRefl", "solAbs", "emissivity", "mu"],
  },
  {
    id: "tile-ceramic", category: "finish",
    names: { en: "Ceramic tile", ar: "كاشي سيراميك" },
    props: {
      conductivity: v(1.3, "checked", [["maltaTDF", "App. B, tiles: ceramic tiles, λ 1.3, 2300 kg/m³ (SBEM-mt)"], ["iso10456", "Table 3, tiles: ceramic/porcelain 2300 kg/m³, λ 1.3"]],
        "m1.1: was 1.56 at 2030 kg/m³ from Al-Doury et al. Table 1, whose row 'الكاشي العادي' means ordinary (cement) floor tile in Iraqi usage, not ceramic; that value belongs to a cement tile. The ceramic/porcelain design value is used."),
      density: v(2300, "checked", [["maltaTDF", "App. B, tiles: ceramic tiles"], ["iso10456", "Table 3, ceramic/porcelain"]]),
      specificHeat: v(840, "cited", [["iso10456", "Table 3, ceramic/porcelain"]], "Malta's SBEM-mt row uses 1000 J/kg·K."),
      emissivity: v(0.92, "checked", [["kotthaus2014", "Table C.1, R001/R002/R004/R007: ceramic roof tiles, new, 0.92–0.93"]],
        "Measured new ceramic tiles 0.92–0.93 (Kotthaus et al.); weathered 0.95; Barreira et al. 0.87 by emissometer (hemispherical); Oke tile 0.90. Glazed and unglazed ceramics read alike in the thermal infrared."),
    },
    note: "Vapour-tight (ISO 10456 gives no finite μ for ceramic/porcelain). Solar absorptance and visible reflectance depend on the glaze colour.",
    unsourced: ["visRefl", "solAbs", "mu", "specularity", "roughness"],
  },
  {
    id: "timber-hard", category: "wood",
    names: { en: "Timber, hardwood", ar: "خشب صلد" },
    props: { ...HARDWOOD },
    unsourced: ["visRefl", "solAbs", "specularity", "roughness"],
  },
  {
    id: "timber-soft", category: "wood",
    names: { en: "Timber, softwood", ar: "خشب لين" },
    props: {
      conductivity: v(0.13, "checked", [["iso10456", "Table 3, timber 500 kg/m³ (read in BCA Malta TD-F App. B)"]]),
      density: v(500, "checked", [["iso10456", "Table 3, timber 500 kg/m³"]]),
      specificHeat: v(1600, "checked", [["iso10456", "Table 3, timber"]]),
      mu: v(50, "cited", [["iso10456", "Table 3, timber 500 kg/m³: μ 50 (dry) / 20 (wet)"]]),
      emissivity: v(0.94, "checked", [["cibseC", "Table C3.7: wood (beech) 0.94, normal emissivity (read in the IES VE reproduction of the table, Table 23; the printed Guide was not opened)"]], "The table's row is 'Wood (beech)'; it is used for hardwood and softwood alike. Normal emissivity, the basis of the whole library; for long-wave exchange the table's hemispherical/normal ratio (0.98 rough, 0.95 smooth) gives about 0.89–0.92."),
    },
    unsourced: ["visRefl", "solAbs", "specularity", "roughness"],
  },
  {
    id: "shanasheel", category: "screen",
    names: { en: "Wooden shanasheel screen", ar: "شناشيل خشبية" },
    note: "A perforated layer: the wood's properties plus an openness factor (open area / screen area). Openness depends on the pattern of each screen and has no published typical value; set it for your project.",
    props: { ...HARDWOOD },
    unsourced: ["openness", "visRefl", "solAbs", "specularity", "roughness"],
  },
  {
    id: "mashrabiya", category: "screen",
    names: { en: "Mashrabiya screen", ar: "مشربية" },
    note: "Turned-wood lattice: the wood's properties plus an openness factor, which depends on the lattice and must be set for the project.",
    props: { ...HARDWOOD },
    unsourced: ["openness", "visRefl", "solAbs", "specularity", "roughness"],
  },
  {
    id: "steel", category: "metal",
    names: { en: "Steel", ar: "حديد (فولاذ)" },
    note: VAPOUR_TIGHT + " Surface optics depend on the finish (galvanised, painted, rusted) and are not given a default.",
    props: {
      conductivity: v(50, "checked", [["maltaTDF", "App. B, metals: mild steel (BR 443)"], ["iso10456", "Table 3, steel"]]),
      density: v(7800, "checked", [["maltaTDF", "App. B, metals: mild steel"]]),
      specificHeat: v(450, "checked", [["maltaTDF", "App. B, metals: mild steel"]]),
    },
    unsourced: ["visRefl", "solAbs", "emissivity", "specularity", "roughness"],
  },
  {
    id: "aluminium", category: "metal",
    names: { en: "Aluminium", ar: "ألمنيوم" },
    note: VAPOUR_TIGHT + " Surface optics depend on the finish (mill, anodised, powder-coated) and are not given a default.",
    props: {
      conductivity: v(160, "checked", [["iso10456", "Table 3, aluminium alloys (read in BCA Malta TD-F App. B, EN 12524 row)"]]),
      density: v(2800, "checked", [["iso10456", "Table 3, aluminium alloys"]]),
      specificHeat: v(880, "checked", [["iso10456", "Table 3, aluminium alloys"]]),
    },
    unsourced: ["visRefl", "solAbs", "emissivity", "specularity", "roughness"],
  },
  {
    id: "eps", category: "insulation",
    names: { en: "Expanded polystyrene (EPS), 20 kg/m³", ar: "بوليسترين ممدّد (ستايروبور)" },
    props: {
      conductivity: v(0.036, "checked", [["ashrae2005", "ch. 25 Table 4: EPS molded beads, 20 kg/m³"]], "16–32 kg/m³: 0.037–0.033 W/m·K."),
      density: v(20, "checked", [["ashrae2005", "ch. 25 Table 4: EPS molded beads"]]),
      specificHeat: v(1210, "checked", [["ashrae2005", "ch. 25 Table 4: EPS"]]),
      mu: v(60, "cited", [["iso10456", "Table 3, expanded polystyrene: μ 60"]]),
    },
    unsourced: ["visRefl", "solAbs", "emissivity"],
  },
  {
    id: "xps", category: "insulation",
    names: { en: "Extruded polystyrene (XPS)", ar: "بوليسترين مبثوق" },
    props: {
      conductivity: v(0.029, "checked", [["ashrae2005", "ch. 25 Table 4: extruded polystyrene, smooth skin"]]),
      density: v(29, "checked", [["ashrae2005", "ch. 25 Table 4: extruded polystyrene"]]),
      specificHeat: v(1210, "checked", [["ashrae2005", "ch. 25 Table 4: extruded polystyrene"]]),
      mu: v(150, "cited", [["iso10456", "Table 3, extruded polystyrene: μ 150"]]),
    },
    unsourced: ["visRefl", "solAbs", "emissivity"],
  },
  {
    id: "bitumen-membrane", category: "membrane",
    names: { en: "Bitumen felt / sheet", ar: "لفائف قيرية (عزل مائي)" },
    props: {
      conductivity: v(0.23, "checked", [["iso10456", "Table 3, bitumen felt/sheet 1100 kg/m³ (read in BCA Malta TD-F App. B, EN 12524 row)"]]),
      density: v(1100, "checked", [["iso10456", "Table 3, bitumen felt/sheet"]]),
      specificHeat: v(1000, "checked", [["iso10456", "Table 3, bitumen"]]),
      mu: v(50000, "cited", [["iso10456", "Table 3, bitumen felt/sheet: μ 50000"]]),
    },
    unsourced: ["visRefl", "solAbs", "emissivity"],
  },
  {
    id: "soil-fill", category: "fill",
    names: { en: "Soil fill, dry (roof)", ar: "تراب تسطيح جاف" },
    props: { ...DRY_SOIL },
    unsourced: ["visRefl", "solAbs", "emissivity"],
  },
];

const GROUND: Material[] = [
  {
    id: "ground-soil-dry", category: "ground",
    names: { en: "Dry soil (bare ground)", ar: "تربة جافة (أرض مكشوفة)" },
    props: {
      ...DRY_SOIL,
      solAbs: v(0.70, "cited", [["oke1987", "Table 1.1: soils, dark and wet 0.05 to light and dry 0.40"]],
        "Oke: soil albedo 0.05 (dark, wet) to 0.40 (light, dry). Iraqi alluvial ground is light brown and dry but rarely as bright as the lightest soils; albedo 0.30 (absorptance 0.70) is used. No measurement of Iraqi soil albedo was found."),
      emissivity: v(0.92, "cited", [["oke1987", "Table 1.1: soils 0.98 (dark, wet) to 0.90 (light, dry); desert 0.84–0.91"]], "Oke pairs 0.90 with light, dry soil and 0.98 with dark, wet soil. Iraqi alluvial ground is a silty clay, darker and less sandy than the light desert soils at the low end, so 0.92 is used. No measurement of Iraqi soil emissivity was found."),
    },
    unsourced: ["visRefl"],
  },
  {
    id: "ground-sand", category: "ground",
    names: { en: "Sand", ar: "رمل" },
    props: {
      conductivity: v(0.24, "checked", [["aldoury2021", "Table 1: river sand"]], "Karbala sand 0.33 W/m·K at 2110 kg/m³ (same table); Goward dry sand 0.33 at 1515 kg/m³."),
      density: v(1690, "checked", [["aldoury2021", "Table 1: river sand"]]),
      specificHeat: v(800, "checked", [["heisler2010", "Table 2-3: sand (dry) 0.80 kJ/kg·K"]]),
      solAbs: v(0.65, "cited", [["oke1987", "Table 1.1: desert 0.20–0.45"]], "Oke: desert albedo 0.20–0.45; dry sand is in the upper part; 0.35 (absorptance 0.65) is used."),
      emissivity: v(0.90, "cited", [["oke1987", "Table 1.1: desert 0.84–0.91"]]),
      mu: v(50, "cited", [["iso10456", "Table 3, soils: sand and gravel, μ 50/50"]]),
    },
    unsourced: ["visRefl"],
  },
  {
    id: "asphalt-new", category: "ground",
    names: { en: "Asphalt, new", ar: "إسفلت جديد" },
    props: {
      solAbs: v(0.95, "checked", [["pomerantz", "'Fresh AC has an albedo of 0.05'"]], "Oke: asphalt 0.05–0.20."),
      emissivity: v(0.95, "checked", [["kaloush2008", "Table 3, p. 19: asphalt, field measurements 0.95–0.971"], ["kotthaus2014", "Table C.1: road asphalt 0.91–0.96"], ["oke1987", "urban materials table: asphalt 0.95"]]),
      conductivity: v(0.70, "checked", [["iso10456", "Table 3, asphalt 2100 kg/m³ (read in BCA Malta TD-F App. B, EN 12524 row)"]], "Goward (1981): 0.745 W/m·K at 2114 kg/m³."),
      density: v(2100, "checked", [["iso10456", "Table 3, asphalt"]]),
      specificHeat: v(1000, "checked", [["iso10456", "Table 3, asphalt"]]),
      mu: v(50000, "cited", [["iso10456", "Table 3, asphalt: μ 50000"]]),
    },
    unsourced: ["visRefl"],
  },
  {
    id: "asphalt-aged", category: "ground",
    names: { en: "Asphalt, aged (over 5 years)", ar: "إسفلت قديم (أكثر من ٥ سنوات)" },
    props: {
      solAbs: v(0.88, "checked", [["pomerantz", "AC pavements more than 5 years old averaged albedo 0.12"]], "Oke: asphalt 0.05–0.20; Kotthaus et al. weathered road asphalt 0.08–0.21. Most Iraqi streets are older than five years."),
      emissivity: v(0.95, "checked", [["kaloush2008", "Table 3, p. 19: asphalt, field measurements 0.95–0.971"], ["kotthaus2014", "Table C.1: road asphalt 0.91–0.96"], ["oke1987", "urban materials table: asphalt 0.95"]]),
      conductivity: v(0.70, "checked", [["iso10456", "Table 3, asphalt"]]),
      density: v(2100, "checked", [["iso10456", "Table 3, asphalt"]]),
      specificHeat: v(1000, "checked", [["iso10456", "Table 3, asphalt"]]),
      mu: v(50000, "cited", [["iso10456", "Table 3, asphalt: μ 50000"]]),
    },
    unsourced: ["visRefl"],
  },
  {
    id: "paving-concrete", category: "ground",
    names: { en: "Concrete paving, grey", ar: "تبليط كونكريتي رمادي" },
    props: {
      ...PLAIN_CONCRETE,
      solAbs: v(0.74, "checked", [["pomerantz", "field-measured concrete pavements 0.18–0.35, average 0.26"]],
        "New hardened concrete averaged 0.36 (Pomerantz et al.); mature unexposed grey-cement mixes 0.35, and the most reflective mixes keep about 70 % of their albedo after weathering, soiling and abrasion combined (Levinson & Akbari 2002, Section 4.2). The in-service field average (0.26) is used: pavements in use are abraded and soiled."),
      emissivity: CONCRETE_EMIS, ...MATTE,
    },
    unsourced: ["visRefl"],
  },
  {
    id: "paving-light", category: "ground",
    names: { en: "Light paving (white-cement concrete)", ar: "تبليط فاتح (إسمنت أبيض)" },
    props: {
      ...PLAIN_CONCRETE,
      solAbs: v(0.46, "checked", [["levinson2002", "Fig. 10: white-cement concrete, all mixes, mature unexposed mean albedo 0.54"]],
        "Smooth white-cement mixes: 0.73 unexposed, 0.70 weathered, 0.64 soiled, 0.47 abraded (Levinson & Akbari, Fig. 10 and App. B); a Lehigh white concrete sample 0.75 (Pomerantz et al.). The all-mix mean (0.54) is used: pavers expose their aggregate and Iraqi dust soils them."),
      emissivity: CONCRETE_EMIS, ...MATTE,
    },
    unsourced: ["visRefl"],
  },
  {
    id: "grass", category: "ground",
    names: { en: "Grass (irrigated lawn)", ar: "عشب (ثيل مروي)" },
    note: "Evaporative cooling of grass is not represented by these properties; it comes with the surface-temperature model (urban stage U4).",
    props: {
      solAbs: v(0.74, "checked", [["oke1987", "urban materials table (reproduction): grass albedo 0.26"]], "Oke Table 1.1: grass 0.16 (long) to 0.26 (short); a mown lawn is short."),
      emissivity: v(0.95, "checked", [["oke1987", "urban materials table (reproduction): grass 0.95"]], "Oke Table 1.1: grass 0.90–0.95."),
      visRefl: v(0.11, "checked", [["jakubiec2022", "Table 3: green plants, n 45, median photopic reflectance 11.3 %"]],
        "Measured green foliage (median of 45 samples, interquartile range 4 %); no lawn-specific photopic measurement was found. Honeybee's generic ground is 0.20."),
      conductivity: v(1.5, "checked", [["maltaTDF", "App. B, infills: soil, clay or silt, λ 1.5 (EN 12524)"], ["iso10456", "Table 3, soils: clay or silt, λ 1.5"]], "Moist (irrigated) silty-clay soil under the turf; dry soil is about 0.25 W/m·K."),
      density: v(1800, "cited", [["iso10456", "Table 3, soils: clay or silt 1200–1800 kg/m³, cp 1670–2500 J/kg·K"]],
        "ISO gives ranges; the pair 1800 kg/m³ × 1670 J/kg·K = 3.0 MJ/m³K matches ISO 13370's heat capacity for clay or silt."),
      specificHeat: v(1670, "cited", [["iso10456", "Table 3, soils: clay or silt"]]),
      mu: v(50, "cited", [["iso10456", "Table 3, soils: μ 50/50"]]),
    },
  },
  {
    id: "water", category: "ground",
    names: { en: "Water (pool, fountain, river)", ar: "ماء (حوض، نافورة، نهر)" },
    note: "Water's albedo rises steeply at low sun; the value is for the high summer sun that matters for heat stress.",
    props: {
      solAbs: v(0.94, "cited", [["oke1987", "Table 1.1: water, small zenith angle 0.03–0.10"]],
        "Oke: 0.03–0.10 at small zenith angles, up to 1.0 at grazing sun. Baghdad's summer midday sun is within about 15° of the zenith, so albedo 0.06 is used (absorptance 0.94)."),
      emissivity: v(0.95, "cited", [["oke1987", "Table 1.1: water 0.92–0.97"]]),
      conductivity: v(0.60, "cited", [["iso10456", "Table 3, water at 10 °C"]]),
      density: v(1000, "cited", [["iso10456", "Table 3, water at 10 °C"]]),
      specificHeat: v(4190, "cited", [["iso10456", "Table 3, water"]]),
    },
    unsourced: ["visRefl"],
  },
];

/** Stated defaults for surfaces no rule could map (Honeybee / EnergyPlus conventions). */
const GENERIC_OPTICS = {
  solAbs: v(0.7, "convention", [["eplusIO", "Material: Solar Absorptance default 0.7"]]),
  emissivity: v(0.9, "convention", [["eplusIO", "Material: Thermal Absorptance default 0.9"]]),
  ...MATTE,
};
const GENERIC: Material[] = [
  { id: "generic-wall", category: "generic", names: { en: "Generic exterior wall (default)", ar: "جدار خارجي عام (افتراضي)" },
    props: { visRefl: v(0.35, "convention", [["hbrad", "generic_wall_exterior_side_0.35"]]), ...GENERIC_OPTICS } },
  { id: "generic-roof", category: "generic", names: { en: "Generic roof (default)", ar: "سقف عام (افتراضي)" },
    props: { visRefl: v(0.35, "convention", [["hbrad", "generic_ceiling_exterior_side_0.35"]]), ...GENERIC_OPTICS } },
  { id: "generic-soffit", category: "generic", names: { en: "Generic soffit / underside (default)", ar: "سطح سفلي عام (افتراضي)" },
    props: { visRefl: v(0.5, "convention", [["hbrad", "generic_floor_exterior_side_0.50"]]), ...GENERIC_OPTICS } },
  { id: "generic-ground", category: "generic", names: { en: "Generic ground (default)", ar: "أرض عامة (افتراضي)" },
    props: { visRefl: v(0.2, "convention", [["hbrad", "generic_floor_0.20 / generic_context_0.20; Ladybug's default ground reflectance"]]), ...GENERIC_OPTICS } },
  { id: "generic-context", category: "generic", names: { en: "Generic context building (default)", ar: "مبنى محيط عام (افتراضي)" },
    props: { visRefl: v(0.2, "convention", [["hbrad", "generic_context_0.20"]]), ...GENERIC_OPTICS } },
  { id: "generic-interior-wall", category: "generic", names: { en: "Generic interior wall (default)", ar: "جدار داخلي عام (افتراضي)" },
    props: { visRefl: v(0.5, "convention", [["hbrad", "generic_wall_0.50"]]), ...GENERIC_OPTICS } },
  { id: "generic-floor", category: "generic", names: { en: "Generic interior floor (default)", ar: "أرضية داخلية عامة (افتراضي)" },
    props: { visRefl: v(0.2, "convention", [["hbrad", "generic_floor_0.20"]]), ...GENERIC_OPTICS } },
  { id: "generic-ceiling", category: "generic", names: { en: "Generic ceiling (default)", ar: "سقف داخلي عام (افتراضي)" },
    props: { visRefl: v(0.8, "convention", [["hbrad", "generic_ceiling_0.80"]]), ...GENERIC_OPTICS } },
  { id: "generic-window", category: "generic", names: { en: "Generic window (default)", ar: "نافذة عامة (افتراضي)" },
    note: "Glass found on import but not identified: Honeybee's generic exterior window (visible transmittance 0.64, Radiance transmissivity 0.698).",
    props: { vt: v(0.64, "convention", [["hbrad", "generic_exterior_window_vis_0.64 (transmittance 0.64, transmissivity 0.698)"]], "m1.1: was 0.60; the 0.64 in Honeybee's modifier name is the visible transmittance."),
      // The same generic double pane's solar values (two panes with their inter-reflection, as glazing.ts):
      // τ = 0.45·0.77/(1 − 0.36·0.07), ρ_out = 0.36 + 0.45²·0.07/(1 − 0.36·0.07). Its VT, 0.71·0.88/(1 − 0.21·0.08) = 0.635, is the 0.64 above.
      solTrans: v(0.355, "convention", [["hbenergy", "Generic Double Pane (Generic Low-e Glass + Generic Clear Glass): 0.3465 / 0.9748"]], "Solar values of the glazing whose visible transmittance the generic window takes (Honeybee's generic exterior window, VT 0.64), so light and solar heat agree."),
      solReflOut: v(0.375, "convention", [["hbenergy", "Generic Double Pane, outside: 0.36 + 0.2025 × 0.07 / 0.9748"]]) } },
];

/** Glazing units: VT, SHGC, U and outside reflectances are derived from the panes in library.ts. */
const GLAZING: Material[] = [
  { id: "glass-single-clear", names: { en: "Single clear glass, 6 mm", ar: "زجاج مفرد شفاف ٦ ملم" }, glazing: { panes: [IGDB.clear6], gaps: [] } },
  { id: "glass-single-bronze", names: { en: "Single tinted glass (bronze), 6 mm", ar: "زجاج مفرد ملوّن (برونزي) ٦ ملم" }, glazing: { panes: [IGDB.bronze6], gaps: [] } },
  { id: "glass-single-green", names: { en: "Single tinted glass (green), 6 mm", ar: "زجاج مفرد ملوّن (أخضر) ٦ ملم" }, glazing: { panes: [IGDB.green6], gaps: [] } },
  { id: "glass-double-clear", names: { en: "Double clear glazing, 6-12-6 air", ar: "زجاج مزدوج شفاف ٦-١٢-٦ هواء" }, glazing: { panes: [IGDB.clear6, IGDB.clear6], gaps: [0.012] } },
  { id: "glass-double-bronze", names: { en: "Double tinted glazing (bronze outer), 6-12-6 air", ar: "زجاج مزدوج ملوّن (برونزي خارجي) ٦-١٢-٦" }, glazing: { panes: [IGDB.bronze6, IGDB.clear6], gaps: [0.012] } },
  { id: "glass-double-green", names: { en: "Double tinted glazing (green outer), 6-12-6 air", ar: "زجاج مزدوج ملوّن (أخضر خارجي) ٦-١٢-٦" }, glazing: { panes: [IGDB.green6, IGDB.clear6], gaps: [0.012] } },
  { id: "glass-double-lowe", names: { en: "Double low-e glazing, 6-12-6 air (coating face 2)", ar: "زجاج مزدوج منخفض الانبعاث ٦-١٢-٦ (الطلاء على الوجه ٢)" }, glazing: { panes: [IGDB.lowe6, IGDB.clear6], gaps: [0.012] } },
].map((g) => ({ ...g, category: "glazing" as const, props: {}, unsourced: ["specularity", "roughness"] as PropertyKey[] }));

export const MATERIALS: Material[] = [...OPAQUE, ...GLAZING, ...GROUND, ...GENERIC];

// ---------------------------------------------------------------- constructions

const BRICK_JOINTS = { material: "mortar-cement", fraction: 0.15 };
const BRICK_NOTE = "Mortar joints: 10 mm joints around a 240 × 115 × 75 mm Iraqi brick cover about 15 % of the wall face (ISO 6946 combined method).";

/** Typical Iraqi build-ups. Thicknesses are typical values (Noor's assumption, editable), not sourced data. */
export const CONSTRUCTIONS: Construction[] = [
  {
    id: "wall-brick-240", kind: "wall",
    names: { en: "Brick wall 240 mm, cement render outside, juss inside", ar: "جدار طابوق ٢٤٠ ملم، لبخ إسمنتي خارجي وجص داخلي" },
    layers: [
      { material: "plaster-cement", thickness: 0.02 },
      { material: "brick-solid", thickness: 0.24, bridge: BRICK_JOINTS },
      { material: "plaster-juss", thickness: 0.02 },
    ],
    note: BRICK_NOTE,
  },
  {
    id: "wall-brick-360", kind: "wall",
    names: { en: "Traditional brick wall 360 mm, juss inside", ar: "جدار طابوق تقليدي ٣٦٠ ملم مع جص داخلي" },
    layers: [
      { material: "brick-solid", thickness: 0.36, bridge: BRICK_JOINTS },
      { material: "plaster-juss", thickness: 0.02 },
    ],
    note: "Older Baghdadi houses: one-and-a-half brick, fair-faced outside. " + BRICK_NOTE,
  },
  {
    id: "wall-block-200", kind: "wall",
    names: { en: "Hollow concrete block wall 200 mm, rendered both sides", ar: "جدار بلوك مجوّف ٢٠٠ ملم مع لبخ من الجهتين" },
    layers: [
      { material: "plaster-cement", thickness: 0.02 },
      { material: "block-hollow-200", thickness: 0.2 },
      { material: "plaster-cement", thickness: 0.02 },
    ],
    note: "The block's equivalent conductivity includes its cores and joints.",
  },
  {
    id: "roof-slab", kind: "roof",
    names: { en: "Concrete slab roof: tiles, mortar, soil fill, bitumen, 150 mm slab, juss", ar: "سقف خرساني: كاشي، مونة، تراب تسطيح، قير، بلاطة ١٥٠ ملم، جص" },
    layers: [
      { material: "terrazzo", thickness: 0.03 },
      { material: "mortar-cement", thickness: 0.03 },
      { material: "soil-fill", thickness: 0.1 },
      { material: "bitumen-membrane", thickness: 0.004 },
      { material: "concrete-reinforced", thickness: 0.15 },
      { material: "plaster-juss", thickness: 0.02 },
    ],
    note: "Common modern Iraqi flat roof without insulation (soil fill laid to falls; mean thickness).",
  },
  {
    id: "roof-slab-insulated", kind: "roof",
    names: { en: "Insulated concrete slab roof (50 mm EPS)", ar: "سقف خرساني معزول (بوليسترين ٥٠ ملم)" },
    layers: [
      { material: "terrazzo", thickness: 0.03 },
      { material: "mortar-cement", thickness: 0.03 },
      { material: "soil-fill", thickness: 0.07 },
      { material: "eps", thickness: 0.05 },
      { material: "bitumen-membrane", thickness: 0.004 },
      { material: "concrete-reinforced", thickness: 0.15 },
      { material: "plaster-juss", thickness: 0.02 },
    ],
    note: "As the slab roof, with 50 mm EPS boards under the fill.",
  },
  {
    id: "roof-traditional", kind: "roof",
    names: { en: "Traditional roof: farshi brick, soil, brick jack arch, juss", ar: "سقف تقليدي: طابوق فرشي، تراب، عقادة طابوق، جص" },
    layers: [
      { material: "brick-farshi", thickness: 0.05 },
      { material: "mortar-cement", thickness: 0.02 },
      { material: "soil-fill", thickness: 0.15 },
      { material: "brick-solid", thickness: 0.12, bridge: BRICK_JOINTS },
      { material: "plaster-juss", thickness: 0.02 },
    ],
    note: "Jack-arch (عقادة) roof; the steel I-beams carrying the arches are a thermal bridge not included here. " + BRICK_NOTE,
  },
  // ------------------------------------------------ floors (outside = lower face, as in EnergyPlus)
  {
    id: "floor-ground-slab", kind: "floor", exposure: "ground",
    names: { en: "Ground floor slab: 100 mm concrete, mortar bed, terrazzo", ar: "أرضية على التربة: خرسانة ١٠٠ ملم، مونة، كاشي موزائيك" },
    layers: [
      { material: "concrete-plain", thickness: 0.1 },
      { material: "mortar-cement", thickness: 0.03 },
      { material: "terrazzo", thickness: 0.03 },
    ],
    note: "Usual Iraqi ground floor laid on compacted fill, without insulation. No U value is shown: the real U of a floor on the ground depends on its size and perimeter (ISO 13370), so only the layers' resistance is given. An energy model must model the ground (EnergyPlus Foundation:Kiva or an F-factor ground floor); a plain Ground boundary holds the slab's underside at a fixed ground temperature and adds no ground resistance.",
  },
  {
    id: "floor-intermediate", kind: "floor", exposure: "interior",
    names: { en: "Intermediate floor: juss ceiling, 150 mm slab, sand fill, mortar, terrazzo", ar: "سقف بين طابقين: جص، بلاطة ١٥٠ ملم، دفن رمل، مونة، كاشي موزائيك" },
    layers: [
      { material: "plaster-juss", thickness: 0.02 },
      { material: "concrete-reinforced", thickness: 0.15 },
      { material: "soil-fill", thickness: 0.05 },
      { material: "mortar-cement", thickness: 0.03 },
      { material: "terrazzo", thickness: 0.03 },
    ],
    note: "Floor between two rooms (lower face first). Fill for pipes under the tiles; dry soil fill properties. Surface resistances on both faces (heat flow downward).",
  },
  {
    id: "floor-exposed", kind: "floor",
    names: { en: "Exposed floor over open air: rendered soffit, 150 mm slab, fill, terrazzo", ar: "أرضية فوق فراغ مفتوح: لبخ سفلي، بلاطة ١٥٠ ملم، دفن، كاشي موزائيك" },
    layers: [
      { material: "plaster-cement", thickness: 0.02 },
      { material: "concrete-reinforced", thickness: 0.15 },
      { material: "soil-fill", thickness: 0.05 },
      { material: "mortar-cement", thickness: 0.03 },
      { material: "terrazzo", thickness: 0.03 },
    ],
    note: "Floor over a passage, carport or cantilever (outside air below), without insulation.",
  },
  // ------------------------------------------------ interior partitions
  {
    id: "partition-brick-120", kind: "wall", exposure: "interior",
    names: { en: "Partition: half-brick 120 mm, juss both sides", ar: "قاطع: طابوق نصف ١٢٠ ملم، جص من الجهتين" },
    layers: [
      { material: "plaster-juss", thickness: 0.02 },
      { material: "brick-solid", thickness: 0.12, bridge: BRICK_JOINTS },
      { material: "plaster-juss", thickness: 0.02 },
    ],
    note: "Most common Iraqi interior partition. " + BRICK_NOTE,
  },
  {
    id: "partition-block-100", kind: "wall", exposure: "interior",
    names: { en: "Partition: concrete block 100 mm, cement plaster both sides", ar: "قاطع: بلوك ١٠٠ ملم، لبخ إسمنتي من الجهتين" },
    layers: [
      { material: "plaster-cement", thickness: 0.015 },
      { material: "block-solid", thickness: 0.1 },
      { material: "plaster-cement", thickness: 0.015 },
    ],
    note: "Concrete block partition (block properties as the solid block entry; see its note on confidence).",
  },
  // ------------------------------------------------ doors
  {
    id: "door-timber", kind: "wall", door: true,
    names: { en: "Exterior door: solid hardwood 45 mm", ar: "باب خارجي: خشب صلد مصمت ٤٥ ملم" },
    layers: [{ material: "timber-hard", thickness: 0.045 }],
    note: "Solid timber leaf; frame and glazed panels not included.",
  },
  {
    id: "door-steel", kind: "wall", door: true,
    names: { en: "Exterior door: steel, two 1.5 mm sheets, 40 mm air core", ar: "باب خارجي: حديد، صفيحتان ١٫٥ ملم، فراغ هوائي ٤٠ ملم" },
    layers: [
      { material: "steel", thickness: 0.0015 },
      { material: AIR_GAP, thickness: 0.04 },
      { material: "steel", thickness: 0.0015 },
    ],
    note: "Hollow steel door with an unfilled core (ISO 6946 unventilated air layer, high-emissivity painted faces). Edge stiffeners bridge the core and are not included.",
  },
];
