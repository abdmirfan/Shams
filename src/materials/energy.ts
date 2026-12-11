/**
 * Material and construction data in the form a building energy engine
 * (EnergyPlus / OpenStudio) takes: surface roughness class, homogeneous
 * equivalent layers for bridged layers, air layers as fixed resistances.
 *
 * Read through these accessors only; the numbers stay in data.ts and
 * uvalue.ts so the U value shown to the user and the one the engine sees
 * cannot drift apart.
 */
import { getMaterial, prop } from "./library";
import type { Category, Construction, SourceRef, ValueStatus } from "./types";
import { AIR_GAP, airGapR, constructionUValue, surfaceResistances } from "./uvalue";

/** EnergyPlus Material "Roughness" keywords. */
export type EnergyRoughness = "VeryRough" | "Rough" | "MediumRough" | "MediumSmooth" | "Smooth" | "VerySmooth";

export interface RoughnessValue {
  value: EnergyRoughness;
  status: ValueStatus;
  sources: SourceRef[];
  note?: string;
}

/**
 * Walton (1981) roughness multipliers as tabulated in the EnergyPlus
 * Engineering Reference (Outside Surface Heat Balance, TARP, "Surface
 * Roughness Multipliers"), with the table's example material per class.
 */
export const ROUGHNESS_MULTIPLIER: Record<EnergyRoughness, { rf: number; example: string }> = {
  VeryRough: { rf: 2.17, example: "stucco" },
  Rough: { rf: 1.67, example: "brick" },
  MediumRough: { rf: 1.52, example: "concrete" },
  MediumSmooth: { rf: 1.13, example: "clear pine" },
  Smooth: { rf: 1.11, example: "smooth plaster" },
  VerySmooth: { rf: 1.0, example: "glass" },
};

const TABLE = (cls: EnergyRoughness): SourceRef => ({ id: "eplusEng", where: `Surface Roughness Multipliers (Walton 1981): ${cls}, example material "${ROUGHNESS_MULTIPLIER[cls].example}"` });
const DATASET = (what: string): SourceRef => ({ id: "eplusDatasets", where: what });

/** Per material: the class, whether the table's example material is the same material (checked) or a stated analogue (convention), and why. */
const BY_MATERIAL: Record<string, [EnergyRoughness, ValueStatus, string?]> = {
  "brick-solid": ["Rough", "checked"], "brick-perforated": ["Rough", "checked"], "brick-farshi": ["Rough", "checked"],
  "mortar-cement": ["MediumRough", "convention", "Cement mortar is concrete without coarse aggregate: the concrete class."],
  "block-hollow-200": ["MediumRough", "checked", "Concrete block: the concrete class."], "block-solid": ["MediumRough", "checked", "Concrete block: the concrete class."],
  "concrete-plain": ["MediumRough", "checked"], "concrete-reinforced": ["MediumRough", "checked"],
  "plaster-juss": ["Smooth", "checked", "Juss (gypsum) is trowelled smooth indoors: the smooth-plaster class."],
  "plaster-cement": ["VeryRough", "checked", "Iraqi external cement render is a float- or spatter-finished stucco: the stucco class."],
  "limestone-helan": ["MediumRough", "convention", "Sawn or dressed stone; no stone example in the table, the concrete class is the nearest."],
  "limestone-hard": ["MediumRough", "convention", "Sawn or dressed stone; no stone example in the table, the concrete class is the nearest."],
  "marble": ["Smooth", "convention", "Honed or polished marble cladding: between smooth plaster and glass, the smooth class is used."],
  "marble-mosul": ["MediumRough", "convention", "Mosul marble (فرش) is a soft gypsum alabaster that does not keep a polish outdoors: the concrete class."],
  "terrazzo": ["Smooth", "convention", "Ground and polished terrazzo: the smooth class."],
  "tile-ceramic": ["VerySmooth", "convention", "Glazed ceramic: a glass glaze, the glass class."],
  "timber-hard": ["MediumSmooth", "checked", "Planed timber: the clear-pine class."], "timber-soft": ["MediumSmooth", "checked", "Planed timber: the clear-pine class."],
  "shanasheel": ["MediumSmooth", "checked", "Timber screen: the clear-pine class."], "mashrabiya": ["MediumSmooth", "checked", "Timber screen: the clear-pine class."],
  "steel": ["Smooth", "convention", "Sheet metal. The EnergyPlus datasets give metal surfaces Smooth ('F08 Metal surface', 'Metal Siding'; only 'Metal Roofing' is MediumSmooth)."],
  "aluminium": ["Smooth", "convention", "Sheet metal. The EnergyPlus datasets give metal surfaces Smooth ('F08 Metal surface', 'Metal Siding'; only 'Metal Roofing' is MediumSmooth)."],
  "eps": ["MediumRough", "convention", "Rarely an outside face. The EnergyPlus datasets give insulation boards MediumRough ('I01 25mm insulation board')."],
  "xps": ["MediumRough", "convention", "Rarely an outside face. The EnergyPlus datasets give insulation boards MediumRough ('I01 25mm insulation board')."],
  "bitumen-membrane": ["VeryRough", "convention", "Mineral-surfaced bitumen. The EnergyPlus datasets' 'Roof Membrane' is VeryRough."],
};
const BY_CATEGORY: Record<Category, EnergyRoughness> = {
  masonry: "Rough", concrete: "MediumRough", plaster: "Smooth", stone: "MediumRough", finish: "MediumRough", wood: "MediumSmooth",
  screen: "MediumSmooth", metal: "Smooth", insulation: "MediumRough", membrane: "VeryRough", glazing: "VerySmooth",
  ground: "MediumRough", fill: "MediumRough", generic: "MediumRough",
};

/** The EnergyPlus roughness class of a material (built-in, project or personal). */
export function energyRoughness(id: string): RoughnessValue {
  const own = BY_MATERIAL[id];
  if (own) {
    const [value, status, note] = own;
    const sources = [TABLE(value)];
    if (status === "convention" && note?.includes("datasets")) sources.push(DATASET(note));
    return { value, status, sources, ...(note ? { note } : {}) };
  }
  const m = getMaterial(id);
  const value = m ? BY_CATEGORY[m.category] : "MediumRough";
  return {
    value, status: "convention", sources: [TABLE(value)],
    note: m ? `By category (${m.category}).` : "Unknown material: MediumRough, as Honeybee's and OpenStudio's generic materials.",
  };
}

// ---------------------------------------------------------------- equivalent layers

/** EnergyPlus Material defaults (Input Output Reference), used only where the library has no sourced value; listed in `defaulted`. */
export const ENERGY_DEFAULTS = { thermalAbsorptance: 0.9, solarAbsorptance: 0.7, visibleAbsorptance: 0.7 } as const;

export interface EnergyMaterialLayer {
  type: "material";
  /**
   * Unique across a whole energy model (IDF names are file-wide): plain layers are named by
   * material and thickness, so equal layers share one Material object; bridged layers carry
   * the construction id, since their equivalent conductivity is specific to it.
   * e.g. "brick-solid 240mm", "brick-solid 240mm (bridged 15 % mortar-cement, wall-brick-240)".
   */
  name: string;
  material: string;
  thickness: number; // m
  /** Equivalent conductivity (W/m·K): for a bridged layer, chosen so the homogeneous build-up has the ISO 6946 total resistance. */
  conductivity: number;
  /** Mass-weighted over the bridged area (kg/m³, J/kg·K), so the areal heat capacity is unchanged. Undefined when the library has no value. */
  density?: number;
  specificHeat?: number;
  roughness: EnergyRoughness;
  thermalAbsorptance: number;
  solarAbsorptance: number;
  visibleAbsorptance: number;
  /** Fields filled from ENERGY_DEFAULTS. */
  defaulted: ("thermalAbsorptance" | "solarAbsorptance" | "visibleAbsorptance")[];
  bridge?: { material: string; fraction: number };
}
export interface EnergyAirGapLayer {
  type: "airGap";
  name: string;
  thickness: number;
  /** m²K/W, ISO 6946 Table 8 for the construction's heat-flow direction (EnergyPlus Material:AirGap). */
  resistance: number;
}
export type EnergyLayer = EnergyMaterialLayer | EnergyAirGapLayer;

export interface EnergyConstruction {
  id: string;
  /** Outside first, as EnergyPlus Construction. */
  layers: EnergyLayer[];
  /** ISO 6946 values of the source construction (the equivalent layers reproduce rTotal exactly). */
  uValue: number;
  rTotal: number;
  /** Σ layer resistances, without surface resistances. */
  rLayers: number;
  /** Layers or properties the library has no value for (density / specificHeat); the engine must refuse or ask. */
  missing: string[];
}

/**
 * Homogeneous layers for an energy engine. Each bridged layer gets the
 * equivalent conductivity of the ISO 6946 lower limit, plus a share of the
 * difference between the combined-method total and the lower limit
 * (R_T − R''_T), shared among the bridged layers in proportion to their
 * lower-limit resistance. The layers then carry the ISO 6946 layer
 * resistance R_T − R_s exactly. The engine adds its own surface resistances
 * (EnergyPlus: dynamic convection and radiation, not ISO's fixed 0.13/0.04),
 * so its U differs from Noor's by that difference: up to 5–15 % for thin,
 * low-resistance build-ups such as doors.
 */
export function layerEquivalent(c: Construction): EnergyConstruction {
  const k = (id: string) => prop(id, "conductivity");
  const u = constructionUValue(c.kind, c.layers, k, c.exposure);
  const extra = u.rTotal - u.rLower;
  const bridgedR = c.layers.reduce((s, l, i) => s + (l.bridge ? u.layerR[i] : 0), 0);
  const missing: string[] = [];
  const mm = (t: number) => `${Math.round(t * 10000) / 10}mm`;
  const layers = c.layers.map((l, i): EnergyLayer => {
    if (l.material === AIR_GAP) {
      return { type: "airGap", name: `air gap ${mm(l.thickness)} ${c.kind}`, thickness: l.thickness, resistance: airGapR(l.thickness, c.kind) };
    }
    const r = l.bridge ? u.layerR[i] + (bridgedR > 0 ? (extra * u.layerR[i]) / bridgedR : 0) : u.layerR[i];
    let density = prop(l.material, "density"), specificHeat = prop(l.material, "specificHeat");
    if (l.bridge) {
      const f = l.bridge.fraction;
      const rb = prop(l.bridge.material, "density"), cb = prop(l.bridge.material, "specificHeat");
      if (density != null && specificHeat != null && rb != null && cb != null) {
        const rho = (1 - f) * density + f * rb;
        specificHeat = ((1 - f) * density * specificHeat + f * rb * cb) / rho;
        density = rho;
      } else density = specificHeat = undefined;
    }
    if (density == null) missing.push(`${l.material}: density`);
    if (specificHeat == null) missing.push(`${l.material}: specificHeat`);
    const defaulted: EnergyMaterialLayer["defaulted"] = [];
    const pick = (v: number | undefined, key: keyof typeof ENERGY_DEFAULTS) => {
      if (v != null) return v;
      defaulted.push(key);
      return ENERGY_DEFAULTS[key];
    };
    const visRefl = prop(l.material, "visRefl");
    return {
      type: "material",
      name: l.bridge ? `${l.material} ${mm(l.thickness)} (bridged ${Math.round(l.bridge.fraction * 100)} % ${l.bridge.material}, ${c.id})` : `${l.material} ${mm(l.thickness)}`,
      material: l.material, thickness: l.thickness, conductivity: l.thickness / r,
      ...(density != null ? { density } : {}), ...(specificHeat != null ? { specificHeat } : {}),
      roughness: energyRoughness(l.material).value,
      thermalAbsorptance: pick(prop(l.material, "emissivity"), "thermalAbsorptance"),
      solarAbsorptance: pick(prop(l.material, "solAbs"), "solarAbsorptance"),
      visibleAbsorptance: pick(visRefl != null ? 1 - visRefl : undefined, "visibleAbsorptance"),
      defaulted,
      ...(l.bridge ? { bridge: { ...l.bridge } } : {}),
    };
  });
  const rLayers = u.rTotal - surfaceResistances(c.kind, c.exposure);
  return { id: c.id, layers, uValue: u.uValue, rTotal: u.rTotal, rLayers, missing };
}

/**
 * The same construction seen from the other side, for the second surface of an interzone pair
 * (the ceiling of the room below an intermediate floor, the other face of a partition):
 * EnergyPlus expects the layers reversed. Layer names are kept, so both use the same Material objects.
 */
export function reversedConstruction(e: EnergyConstruction): EnergyConstruction {
  return { ...e, id: `${e.id} (reversed)`, layers: [...e.layers].reverse(), missing: [...e.missing] };
}
