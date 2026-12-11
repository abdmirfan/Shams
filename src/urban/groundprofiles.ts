/**
 * Ground build-ups for the surface-temperature model (U4): which layers lie under each ground
 * material of the library, down to the model depth. The top layer's properties come from the
 * material library (M1); the build-ups (thicknesses, sand bed) are typical constructions, stated
 * as assumed on the Methods page.
 *
 * Below every surface layer lies moist alluvial soil (silty clay, λ 1.5 W/m·K, 3.0 MJ/m³K: the
 * library's "grass" soil, ISO 10456 / ISO 13370 clay or silt), as under most of Baghdad, where
 * the water table is shallow.
 */
import { energyRoughness } from "../materials/energy";
import { getMaterial, prop } from "../materials/library";
import type { GroundLayer, GroundProfile } from "./groundtemp";

/** Build-up of one library ground material: [material id, thickness m] from the top, then moist soil. */
interface BuildUp { layers: [string, number][]; evaporation: GroundProfile["evaporation"]; mixedTop?: boolean }

export const GROUND_BUILDUPS: Record<string, BuildUp> = {
  "asphalt-new": { layers: [["asphalt-new", 0.1]], evaporation: "none" },
  "asphalt-aged": { layers: [["asphalt-aged", 0.1]], evaporation: "none" },
  // Concrete tiles or pavers (about 50 mm) laid on a 30 mm sand bed.
  "paving-concrete": { layers: [["paving-concrete", 0.05], ["ground-sand", 0.03]], evaporation: "none" },
  "paving-light": { layers: [["paving-light", 0.05], ["ground-sand", 0.03]], evaporation: "none" },
  // Dry top 0.3 m over moist soil.
  "ground-soil-dry": { layers: [["ground-soil-dry", 0.3]], evaporation: "none" },
  "ground-sand": { layers: [["ground-sand", 0.3]], evaporation: "none" },
  // Irrigated lawn: moist soil to the surface; evaporation at the surface.
  grass: { layers: [], evaporation: "grass" },
  // Pool or fountain basin: 0.5 m of well-mixed water over moist soil.
  water: { layers: [["water", 0.5]], evaporation: "water", mixedTop: true },
};

/** Ground materials offered in the panel, in this order. */
export const GROUND_MATERIAL_IDS = Object.keys(GROUND_BUILDUPS);

const SUBSTRATE = "grass"; // moist silty clay properties (see the header)

function layerOf(id: string, thickness: number, mixed = false): GroundLayer | null {
  const k = prop(id, "conductivity"), rho = prop(id, "density"), c = prop(id, "specificHeat");
  if (!(k! > 0 && rho! > 0 && c! > 0)) return null;
  return { k: k!, rho: rho!, c: c!, thickness, ...(mixed ? { mixed: true } : {}) };
}

export interface ResolvedProfile {
  profile: GroundProfile;
  /** The library material that sets the surface (albedo, emissivity, roughness). */
  surfaceId: string;
  /** Thermal layers that had no library value and were replaced (listed to the user). */
  defaulted: string[];
}

/**
 * The profile for a surface material. A library ground material uses its build-up; any other
 * material with thermal properties lies 50 mm thick on moist soil; a material without them
 * (e.g. the generic ground) gets the dry-soil build-up under its own surface optics.
 */
export function groundProfile(id: string): ResolvedProfile {
  const m = getMaterial(id);
  const defaulted: string[] = [];
  const b = GROUND_BUILDUPS[id];
  let layers: GroundLayer[] = [];
  let evaporation: GroundProfile["evaporation"] = "none";
  if (b) {
    layers = b.layers.map(([lid, t], i) => layerOf(lid, t, i === 0 && !!b.mixedTop)!);
    evaporation = b.evaporation;
  } else {
    const own = layerOf(id, 0.05);
    if (own) layers = [own];
    else {
      layers = [layerOf("ground-soil-dry", 0.3)!];
      defaulted.push(id);
    }
  }
  layers.push(layerOf(SUBSTRATE, 2)!);
  const solAbs = prop(id, "solAbs") ?? 0.7;
  const emissivity = prop(id, "emissivity") ?? 0.9;
  if (prop(id, "solAbs") == null || prop(id, "emissivity") == null) defaulted.push(`${id}: optics`);
  return {
    profile: { layers, solAbs, emissivity, roughness: evaporation === "water" ? "VerySmooth" : m ? energyRoughness(id).value : "MediumRough", evaporation },
    surfaceId: id, defaulted,
  };
}
