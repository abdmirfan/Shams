/**
 * Settings of the thermal-bridge tool (saved in the project under ProjectState.analyses), the
 * construction choices it offers and the job they make (library constructions resolved here, on
 * the main thread, so the worker gets plain numbers). Cheap: no solving here.
 */
import { CONSTRUCTIONS, getConstruction, prop } from "../../materials/library";
import type { Construction } from "../../materials/types";
import { JUNCTION_TYPES, type JunctionInput, type JunctionType, type Lintel } from "./junctions";
import { modelLayers, withInsulation } from "./layers";

export type HumidityClass = 1 | 2 | 3 | 4 | 5;
export type Dims = "external" | "internal";
export type InsulationMaterial = "eps" | "xps";

export interface BridgeSettings {
  v: 1;
  junction: JunctionType;
  wall: string;
  roof: string;
  floor: string;
  groundFloor: string;
  insulation: InsulationMaterial;
  /** External wall insulation (ETICS) thickness, m (0 = none). */
  wallInsulation: number;
  /** Insulation on the slab edge, m (0 = none). */
  edgeInsulation: number;
  parapet: number;
  lintel: Lintel;
  lintelHeight: number;
  windowSetback: number;
  balconyDepth: number;
  thermalBreak: boolean;
  floorWidth: number;
  groundLambda: number;
  /** Dimension system of the psi used for H_tb. */
  dims: Dims;
  /** Length of this junction in the building (m) and the wall area it belongs to (m²). */
  length: number;
  wallArea: number;
  humidityClass: HumidityClass;
  cooled: boolean;
}

const exterior = (c: Construction) => (c.exposure ?? "exterior") === "exterior" && !c.door;
export const WALLS = () => CONSTRUCTIONS.filter((c) => c.kind === "wall" && exterior(c));
export const ROOFS = () => CONSTRUCTIONS.filter((c) => c.kind === "roof" && exterior(c));
export const FLOORS = () => CONSTRUCTIONS.filter((c) => c.kind === "floor" && c.exposure === "interior");
export const GROUND_FLOORS = () => CONSTRUCTIONS.filter((c) => c.kind === "floor" && c.exposure === "ground");

export function defaultSettings(): BridgeSettings {
  return {
    v: 1, junction: "slab", wall: "wall-brick-240", roof: "roof-slab", floor: "floor-intermediate", groundFloor: "floor-ground-slab",
    insulation: "eps", wallInsulation: 0, edgeInsulation: 0, parapet: 1.0, lintel: "concrete", lintelHeight: 0.2,
    windowSetback: 0.1, balconyDepth: 1.2, thermalBreak: false, floorWidth: 8, groundLambda: 2.0,
    dims: "external", length: 10, wallArea: 30, humidityClass: 2, cooled: true,
  };
}

/** Numeric bounds: [min, max]. */
export const BOUNDS = {
  wallInsulation: [0, 0.3], edgeInsulation: [0, 0.15], parapet: [0, 2], lintelHeight: [0.1, 0.6], windowSetback: [0, 0.5],
  balconyDepth: [0.3, 3], floorWidth: [2, 50], groundLambda: [0.5, 3.5], length: [0, 100000], wallArea: [0.1, 1000000],
} as const satisfies Record<string, readonly [number, number]>;

type Known = (id: string) => boolean;
const inList = (list: () => Construction[]): Known => (id) => list().some((c) => c.id === id);

/** Bounds-checked settings from anything (old project, hand-edited file): bad fields fall back to the default. */
export function normalizeSettings(s: unknown): BridgeSettings {
  const d = defaultSettings();
  const o = s && typeof s === "object" ? (s as Record<string, unknown>) : {};
  const num = (k: keyof typeof BOUNDS) => {
    const v = typeof o[k] === "string" && (o[k] as string).trim() !== "" ? Number(o[k]) : o[k];
    const [lo, hi] = BOUNDS[k];
    return typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : d[k];
  };
  const id = (k: "wall" | "roof" | "floor" | "groundFloor", known: Known) => (typeof o[k] === "string" && known(o[k] as string) ? (o[k] as string) : d[k]);
  const hc = Number(o.humidityClass);
  return {
    v: 1,
    junction: JUNCTION_TYPES.includes(o.junction as JunctionType) ? (o.junction as JunctionType) : d.junction,
    wall: id("wall", inList(WALLS)), roof: id("roof", inList(ROOFS)), floor: id("floor", inList(FLOORS)), groundFloor: id("groundFloor", inList(GROUND_FLOORS)),
    insulation: o.insulation === "eps" || o.insulation === "xps" ? o.insulation : d.insulation,
    wallInsulation: num("wallInsulation"), edgeInsulation: num("edgeInsulation"), parapet: num("parapet"),
    lintel: o.lintel === "concrete" || o.lintel === "steel" || o.lintel === "none" ? o.lintel : d.lintel,
    lintelHeight: num("lintelHeight"), windowSetback: num("windowSetback"), balconyDepth: num("balconyDepth"),
    thermalBreak: typeof o.thermalBreak === "boolean" ? o.thermalBreak : d.thermalBreak,
    floorWidth: num("floorWidth"), groundLambda: num("groundLambda"),
    dims: o.dims === "external" || o.dims === "internal" ? o.dims : d.dims,
    length: num("length"), wallArea: num("wallArea"),
    humidityClass: Number.isInteger(hc) && hc >= 1 && hc <= 5 ? (hc as HumidityClass) : d.humidityClass,
    cooled: typeof o.cooled === "boolean" ? o.cooled : d.cooled,
  };
}

const k = (id: string) => prop(id, "conductivity");
const need = (id: string) => {
  const v = k(id);
  if (!(typeof v === "number" && v > 0)) throw new RangeError(`no conductivity for material "${id}"`);
  return v;
};

/** The solver input for these settings (library layers resolved, insulation added). */
export function junctionInput(s: BridgeSettings): JunctionInput {
  const get = (id: string) => {
    const c = getConstruction(id);
    if (!c) throw new RangeError(`unknown construction "${id}"`);
    return c;
  };
  const wall = get(s.wall), roof = get(s.roof), floor = get(s.floor), ground = get(s.groundFloor);
  return {
    type: s.junction,
    wall: modelLayers(withInsulation(wall, s.insulation, s.wallInsulation), "wall", k),
    roof: modelLayers(roof.layers, "roof", k),
    floor: modelLayers(floor.layers, "floor", k),
    groundFloor: modelLayers(ground.layers, "floor", k),
    insLambda: need(s.insulation), edgeInsulation: s.edgeInsulation, parapet: s.parapet,
    lintel: s.lintel, lintelHeight: s.lintelHeight, windowSetback: s.windowSetback,
    balconyDepth: s.balconyDepth, thermalBreak: s.thermalBreak,
    floorWidth: s.floorWidth, groundLambda: s.groundLambda,
    rcLambda: need("concrete-reinforced"), steelLambda: need("steel"), plainLambda: need("concrete-plain"),
  };
}
