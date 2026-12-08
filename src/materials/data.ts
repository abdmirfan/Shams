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
import type { Construction, Material, PropertyKey, PropertyValue, SourceRef, ValueStatus } from "./types";

export const LIBRARY_VERSION = "2026.12-m1";

const v = (value: number, status: ValueStatus, sources: [string, string][], note?: string): PropertyValue => ({
  value, status, sources: sources.map(([id, where]): SourceRef => ({ id, where })), ...(note ? { note } : {}),
});

/** Radiance "plastic" with no specular part, as Honeybee's generic modifiers (no measured specularity found for mineral finishes). */
const MATTE = {
  specularity: v(0, "convention", [["hbrad", "generic plastic modifiers (specularity 0)"]], "No measured specularity was found for this finish; matte plastic as Honeybee's generic materials."),
  roughness: v(0, "convention", [["hbrad", "generic plastic modifiers (roughness 0)"]]),
};

// ---------------------------------------------------------------- shared optical values

const BRICK_SOLABS = v(0.65, "checked", [["oke1987", "urban materials table: brick albedo 0.20–0.40"]],
  "Oke: brick albedo 0.20–0.40, i.e. solar absorptance 0.60–0.80. Iraqi tabouk is a light buff brick (upper end of the albedo range when clean), but walls weather and collect dust; albedo 0.35 is chosen (absorptance 0.65). No measurement of Iraqi brick reflectance was found.");
const BRICK_EMIS = v(0.93, "checked", [["kaloush2008", "Table 3, p. 19: brick, published 0.93, measured 0.94"], ["oke1987", "urban materials table: brick 0.90–0.92"]],
  "Range 0.90–0.94 (Oke 0.90–0.92; Kaloush et al. published 0.93, one field measurement 0.94). The published value used by Kaloush et al. is kept.");
const CONCRETE_SOLABS = v(0.65, "checked", [["levinson2002", "Section 3.2 / Fig. 10: grey-cement concrete, mature, unexposed, all mixes mean albedo 0.35"]],
  "Grey-cement concrete albedo: 0.35 (Levinson & Akbari, mean of mature unexposed mixes; 0.19–0.52 across mixes and exposure); Oke 0.10–0.35 for concrete walls. Walls are not abraded like pavements, so the unexposed grey-cement mean is used (absorptance 0.65).");
const CONCRETE_EMIS = v(0.93, "checked", [["kaloush2008", "Table 3, p. 19: concrete, published 0.93–0.97, measured 0.90–0.98"], ["oke1987", "urban materials table: concrete 0.71–0.90"]],
  "Range 0.71–0.98 across sources (Oke's lower values include smooth and painted finishes). 0.93 is the lowest published value in Kaloush et al. and inside their measured range for ordinary grey concrete.");
const STONE_SOLABS = v(0.65, "checked", [["oke1987", "urban materials table: stone albedo 0.20–0.35"]],
  "Oke: stone albedo 0.20–0.35. Iraqi limestone and marble cladding is light (cream to grey), so the top of the range (0.35) is used: absorptance 0.65. No measurement of Iraqi stone reflectance was found.");
const STONE_EMIS = v(0.90, "checked", [["oke1987", "urban materials table: stone 0.85–0.95"]],
  "Oke: 0.85–0.95. No measured value for limestone or marble was found that would favour either end, so 0.90 (centre) is used and flagged for the verification pass.");
const VAPOUR_TIGHT = "Metals and glass are vapour-tight (μ practically infinite in ISO 10456); no number is stored.";

// ---------------------------------------------------------------- thermal building blocks

const CEMENT_SAND = {
  conductivity: v(1.0, "cited", [["iso10456", "Table 3, plasters: cement, sand, 1800 kg/m³"]],
    "Iraqi measurements (Al-Doury et al. 2021, Table 1): 1.2 W/m·K for a rich 1:1 mix at 2070 kg/m³, falling to 0.75 for lean mixes. ASHRAE 2005 cement/lime mortar and stucco: 0.97 at 1600, 1.4 at 1920 kg/m³. The ISO design value is used: it sits inside the Iraqi range for the usual lean site mixes."),
  density: v(1800, "cited", [["iso10456", "Table 3, plasters: cement, sand"]]),
  specificHeat: v(1000, "cited", [["iso10456", "Table 3, plasters"]]),
  mu: v(10, "cited", [["iso10456", "Table 3, plasters: μ 10 (dry cup) / 6 (wet cup)"]], "Dry-cup value: Iraqi indoor and outdoor air is dry most of the year."),
};
const BRICK_CP = v(790, "checked", [["ashrae2005", "ch. 25 Table 4: brick, fired clay (790 J/kg·K at every density)"]],
  "ISO 10456 does not tabulate clay masonry (EN 1745 uses 1000 J/kg·K for clay units). ASHRAE's 790 is the value read directly.");
const BRICK_MU = v(10, "cited", [["en1745", "Table A.1: clay masonry units, μ 5/10"]], "EN 1745 gives 5–10; the higher value is kept, as is usual for design.");
const PLAIN_CONCRETE = {
  conductivity: v(1.95, "checked", [["ashrae2005", "ch. 25 Table 4: concrete, sand and gravel or stone aggregate, 2240 kg/m³"]],
    "ISO 10456 (unreinforced): 1.65 at 2200, 2.0 at 2400 kg/m³. Iraqi measurement (Al-Doury et al. 2021, Table 1, 4:2:1 mix, hot plate): 1.49 at 2300 kg/m³, but the authors' hot-wire reading for the same concrete was 2.78 and was rejected, so the Iraqi figure is uncertain. ASHRAE's sand-and-gravel row is chosen: Iraqi concrete uses river sand and gravel, and the value lies between the ISO rows for this density."),
  density: v(2240, "checked", [["ashrae2005", "ch. 25 Table 4: concrete, sand and gravel aggregate"]]),
  specificHeat: v(900, "checked", [["ashrae2005", "ch. 25 Table 4: concrete, sand and gravel aggregate"]], "ISO 10456 uses 1000 J/kg·K for all concretes."),
  mu: v(120, "cited", [["iso10456", "Table 3, concrete 2200 kg/m³: μ 120 (dry) / 70 (wet)"]]),
};
const HARDWOOD = {
  conductivity: v(0.18, "checked", [["iso10456", "Table 3, timber 700 kg/m³ (read in BCA Malta TD-F App. B)"]]),
  density: v(700, "checked", [["iso10456", "Table 3, timber 700 kg/m³"]], "Typical of the hardwoods used for Iraqi joinery and shanasheel; ASHRAE 2005 hardwoods 640–700 kg/m³ at 0.16–0.17 W/m·K agree."),
  specificHeat: v(1600, "checked", [["iso10456", "Table 3, timber"]]),
  mu: v(200, "cited", [["iso10456", "Table 3, timber 700 kg/m³: μ 200 (dry) / 50 (wet)"]]),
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
    props: { ...CEMENT_SAND },
    unsourced: ["visRefl", "solAbs", "emissivity"],
  },
  {
    id: "block-hollow-200", category: "masonry",
    names: { en: "Hollow concrete block, 200 mm", ar: "بلوك كونكريتي مجوّف ٢٠ سم" },
    note: "Equivalent conductivity of the hollow unit (cores included); use it only with its own thickness.",
    props: {
      conductivity: v(0.81, "checked", [["maltaTDF", "App. B, walls: hollow concrete block 230 mm single thickness, 1164 kg/m³, λ 0.81 (source SBEM-mt)"]],
        "Sources disagree strongly. Al-Doury et al. (Table 1) give 1.4 W/m²K for a 200 mm Iraqi hollow block (λeq 0.28, R 0.71 m²K/W), about three times the resistance of comparable dense hollow blocks elsewhere: ORNL (2001) finds about 0.27 m²K/W for an uninsulated 300 mm two-core unit, Malta's table 0.22 m²K/W (150 mm) and 0.28 m²K/W (230 mm). The Malta 230 mm row (R 0.25 m²K/W at 200 mm) is used as the closest tabulated dense hollow block; the Iraqi figure needs a second Iraqi measurement before it can be preferred."),
      density: v(1164, "checked", [["maltaTDF", "App. B: hollow concrete block 230 mm (gross density)"]], "Al-Doury et al.: 1440 kg/m³ for the Iraqi 200 mm block."),
      specificHeat: v(1000, "checked", [["maltaTDF", "App. B: hollow concrete block"]]),
      ...MATTE,
    },
    unsourced: ["visRefl", "solAbs", "emissivity", "mu"],
  },
  {
    id: "block-solid", category: "masonry",
    names: { en: "Solid concrete block", ar: "بلوك كونكريتي مصمت" },
    props: {
      conductivity: v(1.2, "checked", [["aldoury2021", "Table 2: solid concrete block, hot wire, 1520 kg/m³"]]),
      density: v(1520, "checked", [["aldoury2021", "Table 2: solid concrete block"]]),
      specificHeat: v(920, "checked", [["ashrae2005", "ch. 25 Table 4: concrete block, sand and gravel aggregate"]]),
      ...MATTE,
    },
    unsourced: ["visRefl", "solAbs", "emissivity", "mu"],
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
    props: { ...CEMENT_SAND, ...MATTE },
    unsourced: ["visRefl", "solAbs", "emissivity"],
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
    note: "Mosul marble is a gypsum alabaster, not a true marble (identification to be confirmed with an Iraqi geological source). Only its conductivity could be sourced.",
    props: {
      conductivity: v(1.32, "checked", [["robertson1988", "Fig. 14, p. 30: gypsum, zero porosity, air in pores"]],
        "No measurement of the building stone itself was found. ISO 10456 'gypsum' rows (0.18–0.56 W/m·K) are for gypsum products, not the dense stone."),
      solAbs: STONE_SOLABS, emissivity: STONE_EMIS, ...MATTE,
    },
    unsourced: ["visRefl", "density", "specificHeat", "mu"],
  },
  {
    id: "terrazzo", category: "finish",
    names: { en: "Terrazzo / mosaic tile", ar: "كاشي موزائيك (ترازو)" },
    props: {
      conductivity: v(0.93, "checked", [["aldoury2021", "Table 1: mosaic (terrazzo) tile"]], "ASHRAE 2005 ch. 30 Table 19 terrazzo: 1.8 W/m·K at 2560 kg/m³. The Iraqi measured tile is used."),
      density: v(2230, "checked", [["aldoury2021", "Table 1: mosaic tile"]]),
      specificHeat: v(790, "checked", [["ashrae2005", "ch. 30 Table 19: F18 terrazzo"]]),
      ...MATTE,
    },
    unsourced: ["visRefl", "solAbs", "emissivity", "mu"],
  },
  {
    id: "tile-ceramic", category: "finish",
    names: { en: "Ceramic tile", ar: "كاشي سيراميك" },
    props: {
      conductivity: v(1.56, "checked", [["aldoury2021", "Table 1: ordinary ceramic tile"]], "ISO 10456 ceramic/porcelain 2300 kg/m³: 1.3 W/m·K. The Iraqi measured tile is used."),
      density: v(2030, "checked", [["aldoury2021", "Table 1: ordinary ceramic tile"]]),
      specificHeat: v(840, "cited", [["iso10456", "Table 3, ceramic/porcelain"]]),
    },
    unsourced: ["visRefl", "solAbs", "emissivity", "mu", "specularity", "roughness"],
  },
  {
    id: "timber-hard", category: "wood",
    names: { en: "Timber, hardwood", ar: "خشب صلد" },
    props: { ...HARDWOOD },
    unsourced: ["visRefl", "solAbs", "emissivity", "specularity", "roughness"],
  },
  {
    id: "timber-soft", category: "wood",
    names: { en: "Timber, softwood", ar: "خشب لين" },
    props: {
      conductivity: v(0.13, "checked", [["iso10456", "Table 3, timber 500 kg/m³ (read in BCA Malta TD-F App. B)"]]),
      density: v(500, "checked", [["iso10456", "Table 3, timber 500 kg/m³"]]),
      specificHeat: v(1600, "checked", [["iso10456", "Table 3, timber"]]),
      mu: v(50, "cited", [["iso10456", "Table 3, timber 500 kg/m³: μ 50 (dry) / 20 (wet)"]]),
    },
    unsourced: ["visRefl", "solAbs", "emissivity", "specularity", "roughness"],
  },
  {
    id: "shanasheel", category: "screen",
    names: { en: "Wooden shanasheel screen", ar: "شناشيل خشبية" },
    note: "A perforated layer: the wood's properties plus an openness factor (open area / screen area). Openness depends on the pattern of each screen and has no published typical value; set it for your project.",
    props: { ...HARDWOOD },
    unsourced: ["openness", "visRefl", "solAbs", "emissivity", "specularity", "roughness"],
  },
  {
    id: "mashrabiya", category: "screen",
    names: { en: "Mashrabiya screen", ar: "مشربية" },
    note: "Turned-wood lattice: the wood's properties plus an openness factor, which depends on the lattice and must be set for the project.",
    props: { ...HARDWOOD },
    unsourced: ["openness", "visRefl", "solAbs", "emissivity", "specularity", "roughness"],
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
      emissivity: v(0.92, "cited", [["oke1987", "Table 1.1: soils 0.90–0.98; desert 0.84–0.91"]], "Dry, light soils sit at the low end of Oke's soil range."),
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
    },
    unsourced: ["visRefl", "mu"],
  },
  {
    id: "asphalt-new", category: "ground",
    names: { en: "Asphalt, new", ar: "إسفلت جديد" },
    props: {
      solAbs: v(0.95, "checked", [["pomerantz", "p. 2: fresh asphalt concrete, albedo 0.05"]], "Oke: asphalt 0.05–0.20."),
      emissivity: v(0.95, "checked", [["kaloush2008", "Table 3, p. 19: asphalt published 0.967–0.970, measured 0.95–0.971"], ["oke1987", "urban materials table: asphalt 0.95"]]),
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
      solAbs: v(0.88, "checked", [["pomerantz", "p. 11: asphalt pavements more than 5 years old averaged albedo 0.12"]], "Oke: asphalt 0.05–0.20. Most Iraqi streets are older than five years."),
      emissivity: v(0.95, "checked", [["kaloush2008", "Table 3, p. 19"], ["oke1987", "urban materials table: asphalt 0.95"]]),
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
      solAbs: v(0.74, "checked", [["pomerantz", "p. 6 and Fig. 1: field-measured concrete pavements 0.18–0.35, average 0.26"]],
        "New hardened concrete averaged 0.36 (Pomerantz, p. 6); mature unexposed grey-cement mixes 0.35 and about 70 % of that after weathering, soiling and abrasion (Levinson & Akbari 2002). The in-service field average (0.26) is used: pavements in use are abraded and soiled."),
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
        "Smooth white-cement mixes: 0.73 unexposed, 0.70 weathered, 0.47 abraded (Levinson & Akbari); a white concrete sample 0.75 (Pomerantz). The all-mix mean (0.54) is used: pavers expose their aggregate and Iraqi dust soils them."),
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
      conductivity: v(1.5, "cited", [["iso10456", "Table 3, soils: clay or silt, λ 1.5"]], "Moist (irrigated) silty-clay soil under the turf; dry soil is about 0.25 W/m·K."),
      density: v(1800, "cited", [["iso10456", "Table 3, soils: clay or silt 1200–1800 kg/m³, cp 1670–2500 J/kg·K"]],
        "ISO gives ranges; the pair 1800 kg/m³ × 1670 J/kg·K = 3.0 MJ/m³K matches ISO 13370's heat capacity for clay or silt."),
      specificHeat: v(1670, "cited", [["iso10456", "Table 3, soils: clay or silt"]]),
      mu: v(50, "cited", [["iso10456", "Table 3, soils: μ 50/50"]]),
    },
    unsourced: ["visRefl"],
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
    note: "Glass found on import but not identified: Honeybee's generic exterior window (visible transmittance 0.60, Radiance transmissivity 0.64).",
    props: { vt: v(0.6, "convention", [["hbrad", "generic_exterior_window_vis_0.64 (transmittance 0.60)"]]) } },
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
];
