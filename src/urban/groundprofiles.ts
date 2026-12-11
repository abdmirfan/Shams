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
import { CONSTRUCTIONS } from "../materials/data";
import { energyRoughness, layerEquivalent, reversedConstruction } from "../materials/energy";
import { GLASS_CONDUCTIVITY, gapConductance, glazingPerformance } from "../materials/glazing";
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

// ---------------------------------------------------------------- walls, roofs, glass (U1 stage 2)

/** Inside surface resistance m²K/W (ISO 6946, horizontal heat flow), used for every building surface. */
export const INSIDE_RSI = 0.13;
/** Outside surface resistance m²K/W (ISO 6946) taken off a glazing unit's U to get its inside film. */
export const OUTSIDE_RSE = 0.04;
/**
 * Glass whose solar values are unknown (the generic window found on import): absorptance and outside
 * reflectance of a single clear pane, rounded (IGDB clear 6 mm: 0.154 and 0.071); the rest, 0.82, is
 * transmitted.
 */
export const DEFAULT_GLASS = { solAbs: 0.1, solRefl: 0.08 } as const;

export type BuildingSurfaceKind = "wall" | "roof" | "soffit";

/** Default build-ups when the surface material is not the outer layer of a library construction. */
export const DEFAULT_CONSTRUCTION: Record<BuildingSurfaceKind, string> = { wall: "wall-brick-240", roof: "roof-slab", soffit: "roof-slab" };

export interface ResolvedBuildingProfile extends ResolvedProfile {
  /** Construction used, or "glass". */
  construction: string;
}

/** Glass in the library's sense: a glazing unit, or any material with a visible transmittance. */
export function isGlassMaterial(materialId: string): boolean {
  return !!getMaterial(materialId)?.glazing || prop(materialId, "vt") !== undefined;
}

/** Solar transmittance τ_sol of a surface material: its glass's (as buildingProfile), 0 for anything opaque. */
export function solarTransmittance(materialId: string): number {
  return isGlassMaterial(materialId) ? buildingProfile(materialId, "wall", 25).profile.solTrans ?? 0 : 0;
}

/**
 * The profile of a building surface with an inside at `indoorT` (°C). Glass of the library: its
 * panes and gaps, each pane with its own solar absorptance (the inner pane's below the surface);
 * other glass: one 6 mm pane with the unit's absorptance 1 − τ_sol − ρ_sol. Either way the inside
 * film makes the unit's U value.
 * Otherwise the library construction whose outer layer is the surface material, or the default
 * construction for its kind (a soffit is the roof slab seen from below); its equivalent layers
 * (layerEquivalent: bridged layers and air gaps as ISO 6946 resistances) from outside to inside.
 * The outside optics (absorptance, emissivity, roughness) are always the surface material's own.
 */
export function buildingProfile(materialId: string, kind: BuildingSurfaceKind, indoorT: number, freeStanding = false): ResolvedBuildingProfile {
  const r = enclosedProfile(materialId, kind, indoorT);
  // A free-standing element (garden wall, parapet, canopy, fin; review S5): outdoor air behind it,
  // through the outside surface resistance (ISO 6946 R_se 0.04, convection and longwave together),
  // in place of the room. Its back face's sun is not modelled.
  if (freeStanding) r.profile = { ...r.profile, inner: { t: indoorT, h: 1 / OUTSIDE_RSE, outdoor: true } };
  return r;
}

function enclosedProfile(materialId: string, kind: BuildingSurfaceKind, indoorT: number): ResolvedBuildingProfile {
  const m = getMaterial(materialId);
  const defaulted: string[] = [];
  if (isGlassMaterial(materialId)) {
    const u = prop(materialId, "uValue") ?? 5.8;
    const tau = prop(materialId, "solTrans"), rho = prop(materialId, "solReflOut");
    const emissivity = prop(materialId, "emissivity") ?? 0.84;
    const spec = m?.glazing;
    if (spec && spec.panes.length > 0) {
      // A unit from the library: its panes and gaps as layers, each pane taking its own absorptance
      // (EN 410 / ISO 15099 per-pane values with the reflections between the panes, glazing.ts): the
      // outer pane's on the outside node, the inner pane's on the inner pane, which sends most of it
      // inwards. The gap is a still layer of EN 673's conductance (radiation + gas, at EN 673's 283 K
      // mean and 15 K across, as the library's U value).
      const perf = glazingPerformance(spec);
      const layers: GroundLayer[] = [];
      const innerAbs: { layer: number; share: number }[] = [];
      spec.panes.forEach((pane, i) => {
        if (i > 0) {
          const g = gapConductance(spec.gaps[i - 1], spec.panes[i - 1].irBack, pane.irFront).hs;
          layers.push({ k: spec.gaps[i - 1] * g, rho: 1.2, c: 1005, thickness: spec.gaps[i - 1] });
          innerAbs.push({ layer: layers.length, share: perf.paneAbs[i] });
        }
        layers.push({ k: GLASS_CONDUCTIVITY, rho: 2500, c: 840, thickness: pane.thickness });
      });
      const rLayers = layers.reduce((s, l) => s + l.thickness / l.k, 0);
      const rIn = Math.max(0.05, 1 / u - OUTSIDE_RSE - rLayers);
      return {
        profile: {
          layers, solAbs: perf.paneAbs[0], ...(innerAbs.length ? { innerAbs } : {}), solRefl: perf.solReflOut, solTrans: perf.solTrans,
          emissivity, roughness: "VerySmooth", evaporation: "none", inner: { t: indoorT, h: 1 / rIn },
        },
        surfaceId: materialId, defaulted, construction: "glass",
      };
    }
    // Glass without panes (the generic window, a custom glass): one 6 mm pane whose inside film
    // reproduces the U value, all of the absorptance on it.
    const solAbs = tau !== undefined && rho !== undefined ? Math.max(0, 1 - tau - rho) : DEFAULT_GLASS.solAbs;
    if (tau === undefined || rho === undefined) defaulted.push(`${materialId}: glass absorptance`);
    if (prop(materialId, "uValue") === undefined) defaulted.push(`${materialId}: U value`);
    const t = 0.006, k = 1.0;
    const rIn = Math.max(0.05, 1 / u - OUTSIDE_RSE - t / k);
    const solRefl = rho ?? DEFAULT_GLASS.solRefl;
    return {
      profile: {
        layers: [{ k, rho: 2500, c: 840, thickness: t }], solAbs, solRefl, solTrans: tau ?? Math.max(0, 1 - solAbs - solRefl),
        emissivity, roughness: "VerySmooth", evaporation: "none", inner: { t: indoorT, h: 1 / rIn },
      },
      surfaceId: materialId, defaulted, construction: "glass",
    };
  }
  const want = kind === "soffit" ? "roof" : kind;
  const own = CONSTRUCTIONS.find((c) => c.kind === want && !c.door && c.exposure !== "interior" && c.layers[0]?.material === materialId);
  const cons = own ?? CONSTRUCTIONS.find((c) => c.id === DEFAULT_CONSTRUCTION[kind])!;
  // No library construction faces with this material: the default build-up behind its optics.
  if (!own && materialId) defaulted.push(`${materialId}: construction`);
  let eq = layerEquivalent(cons);
  if (kind === "soffit") eq = reversedConstruction(eq);
  const layers: GroundLayer[] = eq.layers.map((l) => {
    if (l.type === "airGap") return { k: l.thickness / l.resistance, rho: 1.2, c: 1005, thickness: l.thickness };
    if (l.density === undefined || l.specificHeat === undefined) defaulted.push(`${l.material}: heat capacity`);
    return { k: l.conductivity, rho: l.density ?? 1500, c: l.specificHeat ?? 1000, thickness: l.thickness };
  });
  const solAbs = prop(materialId, "solAbs") ?? 0.7;
  const emissivity = prop(materialId, "emissivity") ?? 0.9;
  if (prop(materialId, "solAbs") == null || prop(materialId, "emissivity") == null) defaulted.push(`${materialId}: optics`);
  return {
    profile: { layers, solAbs, emissivity, roughness: m ? energyRoughness(materialId).value : "MediumRough", evaporation: "none", inner: { t: indoorT, h: 1 / INSIDE_RSI } },
    surfaceId: materialId, defaulted, construction: cons.id,
  };
}
