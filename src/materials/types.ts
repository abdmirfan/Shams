/**
 * Material library types (stage M1). Plain data: no THREE, no DOM, so the
 * library runs the same in tests, workers and the app.
 *
 * Accuracy rules (docs/ladybug-parity.md section 12): every shipped value has
 * a primary source with table/page; the user sees ONE value per property; the
 * range across sources and the reasoning for the chosen value live in
 * `note`, shown only on the Methods page and in the source detail popover.
 */

/** Properties a material can carry. Units are fixed per key (PROPERTY_UNITS). */
export type PropertyKey =
  // optical
  | "visRefl" | "specularity" | "roughness" | "solAbs" | "emissivity"
  // glazing (whole glazing unit, centre of glass)
  | "vt" | "shgc" | "uValue" | "solTrans" | "solReflOut" | "visReflOut"
  // thermal
  | "conductivity" | "density" | "specificHeat" | "mu"
  // screens (shanasheel, mashrabiya)
  | "openness";

export const PROPERTY_UNITS: Record<PropertyKey, string> = {
  visRefl: "–", specularity: "–", roughness: "–", solAbs: "–", emissivity: "–",
  vt: "–", shgc: "–", uValue: "W/m²K", solTrans: "–", solReflOut: "–", visReflOut: "–",
  conductivity: "W/m·K", density: "kg/m³", specificHeat: "J/kg·K", mu: "–", openness: "–",
};

/**
 * How a value is backed:
 *  - checked: read in the cited primary source (or a named, faithful reproduction of its table) when the library was built;
 *  - cited: taken from the cited primary source, whose table could not be opened when the library was built
 *    (listed for the independent verification pass);
 *  - derived: computed by Noor with a cited standard method from checked/cited inputs (e.g. EN 410 / EN 673 for glazing);
 *  - convention: a stated default convention (Honeybee / EnergyPlus generic values), used so results compare with those tools.
 */
export type ValueStatus = "checked" | "cited" | "derived" | "convention";

export interface SourceRef {
  /** Key into SOURCES. */
  id: string;
  /** Table / figure / page / row inside that source. */
  where: string;
}

export interface PropertyValue {
  value: number;
  status: ValueStatus;
  sources: SourceRef[];
  /** Range across sources and why this value was chosen (Methods page / source detail only). */
  note?: string;
}

export type Category = "masonry" | "concrete" | "plaster" | "stone" | "finish" | "wood" | "screen" | "metal" | "insulation" | "membrane" | "glazing" | "ground" | "fill" | "generic";

export interface Material {
  id: string;
  names: { en: string; ar: string };
  category: Category;
  props: Partial<Record<PropertyKey, PropertyValue>>;
  /** Properties looked for and not found in any primary source: no value is shipped (accessors fall back to the stated default). */
  unsourced?: PropertyKey[];
  /** General note (what the entry represents, e.g. "light buff Iraqi brick"). */
  note?: string;
  /** Glazing: how VT/SHGC/U were obtained (layer build-up). */
  glazing?: GlazingSpec;
  /** True for materials the user made (saved in the project or the personal library). */
  custom?: boolean;
}

/** One glass pane: LBNL IGDB/WINDOW layer data (spectral averages at normal incidence). */
export interface GlassLayer {
  name: string;
  thickness: number; // m
  conductivity: number; // W/m·K
  solTrans: number;
  solReflFront: number;
  solReflBack: number;
  visTrans: number;
  visReflFront: number;
  visReflBack: number;
  /** Hemispherical infrared emissivity of the front (outdoor-facing) and back face. */
  irFront: number;
  irBack: number;
}

export interface GlazingSpec {
  /** Outside first. */
  panes: GlassLayer[];
  /** Gap widths (m) between panes; gas is air for all shipped units. */
  gaps: number[];
}

/** A layer of a construction, outside first. */
export interface ConstructionLayer {
  material: string;
  thickness: number; // m
  /** A second material bridging the layer over a fraction of the area (mortar joints in brickwork). */
  bridge?: { material: string; fraction: number };
}

export type SurfaceKind = "wall" | "roof" | "floor";

export interface Construction {
  id: string;
  names: { en: string; ar: string };
  kind: SurfaceKind;
  layers: ConstructionLayer[];
  /** Where the build-up comes from (thicknesses are typical values, editable). */
  note: string;
}

export interface SourceEntry {
  citation: string;
  url?: string;
  /** How the source was read when the library was built. */
  access?: string;
}
