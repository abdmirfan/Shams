/**
 * Thermal data for the EnergyPlus writer (idf.ts) from Noor's material
 * library: opaque constructions through layerEquivalent() (equivalent
 * homogeneous layers that reproduce the ISO 6946 total resistance, so
 * EnergyPlus's steady-state U matches the U shown in Noor), glazing from the
 * glazing materials' panes (EnergyPlus models the glass layers; every
 * built-in glazing has them) and their whole-unit U, SHGC and VT (shown in
 * Noor; a custom glazing with only these goes to the simple glazing model).
 * For glazing defined by panes, EnergyPlus's window model gives its own U and
 * SHGC, which differ from the EN 673 / EN 410 values shown (Methods page).
 *
 * Nothing is invented: a construction whose layers lack a sourced density or
 * specific heat is refused with the names of what is missing, and the
 * EnergyPlus defaults used for surface absorptances are listed (`defaulted`)
 * for the run log.
 */
import { getConstruction, getMaterial, prop } from "../materials/library";
import { layerEquivalent } from "../materials/energy";
import type { EnergyLayer, ThermalData } from "./idf";

export interface LibraryThermal extends ThermalData {
  /** "construction id: layer name (thermalAbsorptance, ...)" for every default used so far. */
  defaulted(): string[];
}

export function libraryThermal(): LibraryThermal {
  const used = new Set<string>();
  const opaqueCache = new Map<string, { layers: EnergyLayer[]; uValue: number }>();
  return {
    opaque(id) {
      const hit = opaqueCache.get(id);
      if (hit) return hit;
      const c = getConstruction(id);
      if (!c) throw new Error(`Construction ${id} is not in the material library.`);
      const e = layerEquivalent(c);
      if (e.missing.length) throw new Error(`Construction ${id} cannot be simulated: the library has no value for ${e.missing.join(", ")}. Choose another construction or add the values to a custom material.`);
      const layers: EnergyLayer[] = e.layers.map((l) => {
        if (l.type === "airGap") return { kind: "airGap", name: `${l.name} ${Math.round(l.thickness * 1000)}mm`, resistance: l.resistance };
        if (l.defaulted.length) used.add(`${id}: ${l.name} (${l.defaulted.join(", ")})`);
        return {
          kind: "material", name: `${l.name} ${+(l.thickness * 1000).toFixed(1)}mm`, roughness: l.roughness, thickness: l.thickness, conductivity: l.conductivity,
          density: l.density!, specificHeat: l.specificHeat!, thermalAbsorptance: l.thermalAbsorptance, solarAbsorptance: l.solarAbsorptance, visibleAbsorptance: l.visibleAbsorptance,
        };
      });
      const out = { layers, uValue: e.uValue };
      opaqueCache.set(id, out);
      return out;
    },
    glazing(id) {
      const u = prop(id, "uValue"), shgc = prop(id, "shgc"), vt = prop(id, "vt");
      if (u === undefined || shgc === undefined || vt === undefined) throw new Error(`Glazing ${id} needs U, SHGC and VT in the material library.`);
      const spec = getMaterial(id)?.glazing;
      if (!spec) return { u, shgc, vt };
      // Shipped units have air gaps (GlazingSpec).
      return { u, shgc, vt, layers: { panes: spec.panes.map((p) => ({ ...p })), gaps: spec.gaps.map((width) => ({ width, gas: "Air" as const })) } };
    },
    defaulted: () => [...used].sort(),
  };
}
